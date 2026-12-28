/**
 * Downloads, checks and keeps the 3D exercise files on this device.
 *
 * Files are served by EVOLV's own site under a versioned folder and stored
 * in Cache Storage ("evolv3d-<version>"), apart from the app shell's cache.
 * Every file is checked against its SHA-256 before use, also when it comes
 * from the cache, so a damaged file is replaced instead of shown.
 * Nothing here holds personal data and nothing is sent anywhere.
 */
import { filesFor, type Body, type Catalog3D, type Exercise3D } from "./catalog";

export type AssetProblem = "offline" | "network" | "missing" | "corrupt" | "storage" | "cellular";
export class AssetError extends Error {
  readonly problem: AssetProblem;
  constructor(problem: AssetProblem, detail = "") {
    super(`${problem}${detail ? `: ${detail}` : ""}`);
    this.name = "AssetError";
    this.problem = problem;
  }
}

/** What the user is told. Never a URL, status code or stack. */
export function messageFor(e: unknown): string {
  const p = e instanceof AssetError ? e.problem : null;
  if (p === "offline") return "Connect to the internet to download this exercise.";
  if (p === "storage") return "There is not enough free storage on this device. Remove some downloaded exercises and try again.";
  if (p === "cellular") return "Downloads are set to Wi-Fi only.";
  return "Unable to load the demonstration. Please try again.";
}

export const CACHE_PREFIX = "evolv3d-";
/** Files kept from browsing, beyond what the user downloaded on purpose. */
export const BROWSE_LIMIT_BYTES = 80 * 1024 * 1024;
const USED_KEY = "evolv-3d-used";

interface Manifest { version: string; files: Record<string, [bytes: number, sha256: string]> }
interface Pending { promise: Promise<ArrayBuffer>; waiting: number; abort: AbortController }

const abortError = () => new DOMException("Aborted", "AbortError");
export const isAbort = (e: unknown) => e instanceof DOMException && e.name === "AbortError";

export async function sha256(bytes: ArrayBuffer): Promise<string | null> {
  // Only available on https and localhost; elsewhere the size is still checked.
  if (!globalThis.crypto?.subtle) return null;
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(bytes)))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export class AssetStore {
  readonly base: string;
  private readonly catalog: Catalog3D;
  private manifest: Promise<Manifest> | null = null;
  private readonly pending = new Map<string, Pending>();
  private used: Record<string, number> | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(catalog: Catalog3D, base: string) {
    this.catalog = catalog;
    this.base = `${base}/exercise3d/${catalog.version}`;
  }

  get cacheName() {
    return CACHE_PREFIX + this.catalog.version;
  }

  preview(id: string) {
    return `${this.base}/previews/${id}.webp`;
  }

  /** The checked bytes of one file. Simultaneous requests for it share one download. */
  get(path: string, signal?: AbortSignal): Promise<ArrayBuffer> {
    if (signal?.aborted) return Promise.reject(abortError());
    let p = this.pending.get(path);
    if (!p) {
      const abort = new AbortController();
      const promise = this.read(path, abort.signal).finally(() => {
        if (this.pending.get(path)?.abort === abort) this.pending.delete(path);
      });
      promise.catch(() => {});
      p = { promise, waiting: 0, abort };
      this.pending.set(path, p);
    }
    const mine = p;
    mine.waiting++;
    return new Promise<ArrayBuffer>((ok, fail) => {
      const stop = () => {
        // The download itself stops only when nobody wants it any more.
        if (--mine.waiting === 0) {
          mine.abort.abort();
          if (this.pending.get(path) === mine) this.pending.delete(path);
        }
        fail(abortError());
      };
      signal?.addEventListener("abort", stop, { once: true });
      const done = <T,>(f: (v: T) => void) => (v: T) => {
        if (signal?.aborted) return;
        signal?.removeEventListener("abort", stop);
        mine.waiting--;
        f(v);
      };
      mine.promise.then(done(ok), done(fail));
    });
  }

  private async read(path: string, signal: AbortSignal): Promise<ArrayBuffer> {
    const expected = (await this.loadManifest()).files[path];
    if (!expected) throw new AssetError("missing", path);
    const url = `${this.base}/${path}`;
    const cache = await this.open();
    const hit = await cache?.match(url).catch(() => undefined);
    if (hit) {
      const bytes = await hit.arrayBuffer();
      if (await this.valid(bytes, expected)) {
        this.touch(path);
        return bytes;
      }
      await cache!.delete(url).catch(() => false);
    }
    // Second try skips the browser's own cache, in case that holds the damaged copy.
    for (const mode of ["default", "reload"] as const) {
      const bytes = await this.fetch(url, signal, mode);
      if (!(await this.valid(bytes, expected))) continue;
      await this.keep(cache, url, path, bytes);
      return bytes;
    }
    throw new AssetError("corrupt", path);
  }

  private async fetch(url: string, signal: AbortSignal, cache: RequestCache): Promise<ArrayBuffer> {
    try {
      const res = await fetch(url, { signal, cache });
      if (!res.ok) throw new AssetError(res.status === 404 ? "missing" : "network", String(res.status));
      return await res.arrayBuffer();
    } catch (e) {
      if (isAbort(e) || e instanceof AssetError) throw e;
      throw new AssetError(typeof navigator !== "undefined" && navigator.onLine === false ? "offline" : "network");
    }
  }

  private async valid(bytes: ArrayBuffer, [size, hash]: [number, string]) {
    if (bytes.byteLength !== size) return false;
    const actual = await sha256(bytes);
    return actual === null || actual === hash;
  }

  /** The list of files and hashes; its own hash is compiled into the app. */
  private loadManifest(): Promise<Manifest> {
    this.manifest ??= (async () => {
      const url = `${this.base}/manifest.json`;
      const cache = await this.open();
      const good = async (b: ArrayBuffer) => {
        const h = await sha256(b);
        return h === null || h === this.catalog.manifestSha256;
      };
      let bytes = await cache?.match(url).then((r) => r?.arrayBuffer()).catch(() => undefined);
      if (!bytes || !(await good(bytes))) {
        bytes = await this.fetch(url, new AbortController().signal, "no-cache");
        if (!(await good(bytes))) throw new AssetError("corrupt", "manifest");
        await cache?.put(url, new Response(bytes)).catch(() => {});
      }
      return JSON.parse(new TextDecoder().decode(bytes)) as Manifest;
    })().catch((e) => {
      this.manifest = null;
      throw e;
    });
    return this.manifest;
  }

  private open(): Promise<Cache | null> {
    if (typeof caches === "undefined") return Promise.resolve(null);
    return caches.open(this.cacheName).catch(() => null);
  }

  private async keep(cache: Cache | null, url: string, path: string, bytes: ArrayBuffer) {
    if (!cache) return;
    const put = () => cache.put(url, new Response(bytes.slice(0), { headers: { "Content-Length": String(bytes.byteLength) } }));
    try {
      await put();
    } catch {
      // Full: make room once. Playing still works without a stored copy.
      await this.trim(0).catch(() => 0);
      try { await put(); } catch { return; }
    }
    this.touch(path);
  }

  /* -------------------------------------------------- what is stored */

  private usage(): Record<string, number> {
    if (!this.used) {
      try { this.used = JSON.parse(localStorage.getItem(USED_KEY) ?? "{}") as Record<string, number>; } catch { this.used = {}; }
    }
    return this.used;
  }

  private touch(path: string) {
    this.usage()[path] = Math.floor(Date.now() / 1000);
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      try { localStorage.setItem(USED_KEY, JSON.stringify(this.used)); } catch { /* only affects which file is removed first */ }
    }, 1000);
  }

  /** Paths in the device cache. */
  async stored(): Promise<Set<string>> {
    const cache = await this.open();
    if (!cache) return new Set();
    const prefix = new URL(`${this.base}/`, location.href).href;
    return new Set((await cache.keys()).filter((r) => r.url.startsWith(prefix)).map((r) => r.url.slice(prefix.length)));
  }

  async storedBytes(): Promise<number> {
    const paths = await this.stored();
    if (!paths.size) return 0; // Opening Settings must not fetch the list of files for nothing.
    const m = await this.loadManifest().catch(() => null);
    let n = 0;
    for (const p of paths) n += m?.files[p]?.[0] ?? 0;
    return n;
  }

  /** Files downloaded on purpose, which are never removed automatically. */
  pinned(downloads: string[]): Set<string> {
    const byId = new Map(this.catalog.exercises.map((e) => [e.id, e]));
    const out = new Set<string>();
    for (const d of downloads) {
      const [id, body] = d.split(":") as [string, Body];
      const e = byId.get(id);
      if (e) for (const f of filesFor(this.catalog, e, body)) out.add(f);
    }
    return out;
  }

  downloads: () => string[] = () => [];

  /** Removes the longest-unused browsed files until they fit in `limit` bytes. */
  async trim(limit = BROWSE_LIMIT_BYTES): Promise<number> {
    const cache = await this.open();
    if (!cache) return 0;
    const [paths, m] = await Promise.all([this.stored(), this.loadManifest()]);
    const pinned = this.pinned(this.downloads());
    const used = this.usage();
    const loose = [...paths].filter((p) => m.files[p] && !pinned.has(p)).sort((a, b) => (used[a] ?? 0) - (used[b] ?? 0));
    let bytes = loose.reduce((a, p) => a + m.files[p][0], 0);
    let removed = 0;
    for (const p of loose) {
      if (bytes <= limit) break;
      if (await cache.delete(`${this.base}/${p}`)) { bytes -= m.files[p][0]; removed++; delete used[p]; }
    }
    return removed;
  }

  /** Deletes caches of earlier 3D versions. Downloads have to be made again after an upstream update. */
  async dropOldVersions(): Promise<number> {
    if (typeof caches === "undefined") return 0;
    const old = (await caches.keys()).filter((k) => k.startsWith(CACHE_PREFIX) && k !== this.cacheName);
    await Promise.all(old.map((k) => caches.delete(k)));
    return old.length;
  }

  async clear() {
    this.used = {};
    try { localStorage.removeItem(USED_KEY); } catch { /* nothing stored */ }
    if (typeof caches !== "undefined") await caches.delete(this.cacheName);
    this.manifest = null;
  }

  async has(e: Exercise3D, body: Body): Promise<boolean> {
    const s = await this.stored();
    return filesFor(this.catalog, e, body).every((f) => s.has(f));
  }

  /* ------------------------------------------------------- downloads */

  /**
   * Downloads everything these exercises need for offline use. Files that
   * finished stay stored when it is cancelled or fails, so trying again
   * continues where it stopped.
   */
  async download(items: { exercise: Exercise3D; body: Body }[], opts: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {}): Promise<void> {
    const { signal, onProgress } = opts;
    if (typeof caches === "undefined") throw new AssetError("storage");
    const [m, have] = await Promise.all([this.loadManifest(), this.stored()]);
    const files = [...new Set(items.flatMap((i) => filesFor(this.catalog, i.exercise, i.body)))];
    const size = (f: string) => {
      const e = m.files[f];
      if (!e) throw new AssetError("missing", f);
      return e[0];
    };
    const total = files.reduce((a, f) => a + size(f), 0);
    const todo = files.filter((f) => !have.has(f));
    let done = total - todo.reduce((a, f) => a + size(f), 0);
    const estimate = await navigator.storage?.estimate?.().catch(() => null);
    if (estimate?.quota && total - done > estimate.quota - (estimate.usage ?? 0)) throw new AssetError("storage");
    onProgress?.(done, total);
    const queue = [...todo];
    const cache = await this.open();
    const worker = async () => {
      for (let f = queue.shift(); f; f = queue.shift()) {
        for (let attempt = 0; ; attempt++) {
          try {
            await this.get(f, signal);
            break;
          } catch (e) {
            if (isAbort(e) || !(e instanceof AssetError) || e.problem !== "network" || attempt >= 2) throw e;
            await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
            if (signal?.aborted) throw abortError();
          }
        }
        if (!(await cache?.match(`${this.base}/${f}`))) throw new AssetError("storage");
        done += size(f);
        onProgress?.(done, total);
      }
    };
    const stop = (e: unknown) => {
      queue.length = 0;
      throw e;
    };
    await Promise.all(Array.from({ length: Math.min(4, todo.length) }, () => worker().catch(stop)));
    // Small list pictures, so the library looks right offline. Not essential.
    await Promise.all(items.map(({ exercise }) => cache?.add(this.preview(exercise.id)).catch(() => {})));
  }
}

let store: AssetStore | null = null;
export function assetStore(catalog: Catalog3D): AssetStore {
  store ??= new AssetStore(catalog, process.env.NEXT_PUBLIC_BASE_PATH ?? "");
  return store;
}

/** True when the browser says this is a mobile-data connection. Most browsers do not say; then false. */
export function onCellular(): boolean {
  const c = (navigator as Navigator & { connection?: { type?: string } }).connection;
  return c?.type === "cellular";
}
