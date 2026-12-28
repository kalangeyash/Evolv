import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AssetError, AssetStore, isAbort, messageFor, sha256 } from "./assets";
import type { Catalog3D, Exercise3D } from "./catalog";

/** A small Cache Storage, with a size limit to play "disk full". */
class FakeCache {
  items = new Map<string, ArrayBuffer>();
  limit = Infinity;
  private url = (r: RequestInfo | URL) => new URL(typeof r === "object" && "url" in r ? r.url : String(r), location.href).href;
  async match(r: string) { const b = this.items.get(this.url(r)); return b ? new Response(b.slice(0)) : undefined; }
  async put(r: string, res: Response) {
    const b = await res.arrayBuffer();
    if ([...this.items.values()].reduce((a, x) => a + x.byteLength, 0) + b.byteLength > this.limit) throw new DOMException("full", "QuotaExceededError");
    this.items.set(this.url(r), b);
  }
  async delete(r: string) { return this.items.delete(this.url(r)); }
  async keys() { return [...this.items.keys()].map((url) => ({ url })); }
  async add() {}
}
const stores = new Map<string, FakeCache>();
const cacheStorage = {
  open: async (n: string) => { if (!stores.has(n)) stores.set(n, new FakeCache()); return stores.get(n)!; },
  keys: async () => [...stores.keys()], delete: async (n: string) => stores.delete(n),
};

const text = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
const side = (id: string) => ({ rig: "standing-male", gear: id === "b" ? ["bar"] : [], bytes: 10 });
const ex = (id: string) => ({ id, name: id, male: side(id), female: side(id) }) as unknown as Exercise3D;
const [A, B, C] = [ex("a"), ex("b"), ex("c")];
const disk: Record<string, string> = {
  "clips/a-male.bin": "clip a....", "clips/b-male.bin": "clip b....", "clips/c-male.bin": "clip c....", "skins/male.jpg": "skin",
  "rigs/standing-male.json": "{}", "rigs/standing-male.bin": "rig bytes", "equipment/bar.json": "{}", "equipment/bar.bin": "bar",
};
let served: Record<string, ArrayBuffer>;
let requests: string[];
let gate: Promise<void> | null;
let store: AssetStore;

beforeEach(async () => {
  stores.clear();
  localStorage.clear();
  requests = [];
  gate = null;
  served = Object.fromEntries(Object.entries(disk).map(([k, v]) => [k, text(v)]));
  const files = Object.fromEntries(await Promise.all(Object.entries(disk).map(async ([k, v]) => [k, [v.length, await sha256(text(v))]])));
  const manifest = text(JSON.stringify({ version: "v1", files }));
  served["manifest.json"] = manifest;
  const catalog = { version: "v1", manifestSha256: await sha256(manifest), exercises: [A, B, C] } as unknown as Catalog3D;
  vi.stubGlobal("caches", cacheStorage);
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const path = url.split("/exercise3d/v1/")[1];
    requests.push(path);
    if (gate) await gate;
    if (init?.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    if (!navigator.onLine) throw new TypeError("Failed to fetch");
    return served[path] ? new Response(served[path].slice(0)) : new Response("nope", { status: 404 });
  });
  store = new AssetStore(catalog, "/Evolv");
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const problem = (p: Promise<unknown>) => p.then(() => "none", (e) => (e instanceof AssetError ? e.problem : String(e)));
const cache = () => stores.get("evolv3d-v1")!;
const read = (b: ArrayBuffer) => new TextDecoder().decode(b);

describe("loading", () => {
  it("respects the base path, keeps checked files and reuses them", async () => {
    expect(store.base).toBe("/Evolv/exercise3d/v1");
    expect(read(await store.get("clips/a-male.bin"))).toBe("clip a....");
    await store.get("clips/a-male.bin");
    expect(requests.filter((r) => r === "clips/a-male.bin")).toHaveLength(1);
  });
  it("downloads a file once for simultaneous requests", async () => {
    await Promise.all([store.get("skins/male.jpg"), store.get("skins/male.jpg"), store.get("skins/male.jpg")]);
    expect(requests.filter((r) => r === "skins/male.jpg")).toHaveLength(1);
  });
  it("gives a cancelled request up without disturbing another one for the same file", async () => {
    await store.get("rigs/standing-male.json");
    let open = () => {};
    gate = new Promise((r) => (open = r));
    const stop = new AbortController();
    const first = store.get("skins/male.jpg", stop.signal), second = store.get("skins/male.jpg");
    const failed = first.catch((e) => e);
    stop.abort();
    expect(isAbort(await failed)).toBe(true);
    open();
    expect(read(await second)).toBe("skin");
  });
  it("replaces a damaged copy on the device", async () => {
    await store.get("clips/a-male.bin");
    const url = [...cache().items.keys()].find((k) => k.endsWith("a-male.bin"))!;
    cache().items.set(url, text("clip a...X"));
    expect(read(await store.get("clips/a-male.bin"))).toBe("clip a....");
    expect(read(cache().items.get(url)!)).toBe("clip a....");
  });
  it("never uses or keeps a file that does not match its hash", async () => {
    served["clips/a-male.bin"] = text("tampered!!");
    expect(await problem(store.get("clips/a-male.bin"))).toBe("corrupt");
    expect([...cache().items.keys()].some((k) => k.endsWith("a-male.bin"))).toBe(false);
  });
  it("tells missing, offline and unknown files apart, in words for people", async () => {
    await store.get("skins/male.jpg");
    delete served["clips/a-male.bin"];
    expect(await problem(store.get("clips/a-male.bin"))).toBe("missing");
    expect(await problem(store.get("clips/unknown-male.bin"))).toBe("missing");
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    expect(await problem(store.get("clips/b-male.bin"))).toBe("offline");
    expect(read(await store.get("skins/male.jpg"))).toBe("skin"); // stored: works offline
    expect(messageFor(new AssetError("offline"))).toBe("Connect to the internet to download this exercise.");
    for (const e of [new AssetError("missing", "clips/x.bin"), new Error("TypeError: undefined is not a function")]) expect(messageFor(e)).toBe("Unable to load the demonstration. Please try again.");
  });
  it("still plays when the device cannot store anything", async () => {
    await store.get("rigs/standing-male.json");
    cache().limit = 0;
    expect(read(await store.get("clips/a-male.bin"))).toBe("clip a....");
  });
});

describe("downloads and storage", () => {
  const item = (exercise: Exercise3D) => ({ exercise, body: "male" as const });

  it("reports progress to the end and makes the exercise available", async () => {
    const seen: number[] = [];
    await store.download([item(B)], { onProgress: (d, t) => seen.push(d / t) });
    expect(seen[0]).toBe(0);
    expect(seen.at(-1)).toBe(1);
    expect([...seen].sort((a, b) => a - b)).toEqual(seen);
    expect(await store.has(B, "male")).toBe(true);
    expect(await store.has(A, "male")).toBe(false);
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    expect(read(await store.get("equipment/bar.bin"))).toBe("bar");
  });
  it("fetches only what is not there yet", async () => {
    await store.download([item(A)]);
    requests = [];
    await store.download([item(A), item(C)]);
    expect(requests).toEqual(["clips/c-male.bin"]);
  });
  it("stops when cancelled, and continues later from the finished files", async () => {
    const stop = new AbortController();
    const e = await store.download([item(B)], { signal: stop.signal, onProgress: (d) => { if (d > 0) stop.abort(); } }).catch((x) => x);
    expect(isAbort(e)).toBe(true);
    expect(await store.has(B, "male")).toBe(false);
    const kept = (await store.stored()).size;
    expect(kept).toBeGreaterThan(0);
    await store.download([item(B)]);
    expect(await store.has(B, "male")).toBe(true);
  });
  it("refuses a download that does not fit, before starting", async () => {
    vi.stubGlobal("navigator", { onLine: true, storage: { estimate: async () => ({ quota: 100, usage: 95 }) } });
    expect(await problem(store.download([item(A)]))).toBe("storage");
    expect(requests.filter((r) => r.startsWith("clips/"))).toEqual([]);
  });
  it("says so when storage fills up during a download", async () => {
    await store.get("rigs/standing-male.json");
    cache().limit = [...cache().items.values()].reduce((a, b) => a + b.byteLength, 0) + 5;
    expect(await problem(store.download([item(A)]))).toBe("storage");
  });
  it("removes browsed files first and never the downloaded ones", async () => {
    store.downloads = () => ["a:male"];
    await store.download([item(A)]);
    await store.get("clips/b-male.bin");
    await store.get("clips/c-male.bin");
    expect(await store.trim(10)).toBe(1);
    expect(await store.trim(0)).toBe(1);
    expect(await store.has(A, "male")).toBe(true);
  });
  it("counts and clears what is stored, and drops earlier versions but no other cache", async () => {
    await store.download([item(A)]);
    expect(await store.storedBytes()).toBe(["clips/a-male.bin", "skins/male.jpg", "rigs/standing-male.json", "rigs/standing-male.bin"].reduce((a, f) => a + disk[f].length, 0));
    await cacheStorage.open("evolv3d-v0");
    await cacheStorage.open("evolv-abc123");
    expect(await store.dropOldVersions()).toBe(1);
    expect(stores.has("evolv-abc123")).toBe(true);
    await store.clear();
    expect(stores.has("evolv3d-v1")).toBe(false);
    expect(await store.storedBytes()).toBe(0);
  });
});
