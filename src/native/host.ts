/**
 * The contract between EVOLV Core (this TypeScript, bundled to one script and
 * run by JavaScriptCore inside the iOS app) and its native host (Swift).
 *
 * JavaScriptCore is a bare JS engine: no fetch, timers, crypto or console.
 * The host provides the few primitives EVOLV's shared code needs, and every
 * database request goes through the host so it carries the signed-in user's
 * access token (refreshed by the app's AuthClient, kept in the Keychain).
 */

export interface HostRequest {
  method: "GET" | "HEAD" | "POST";
  /** Path below the Supabase URL, e.g. "rest/v1/food_entries?select=*". */
  path: string;
  /** JSON request body (POST). */
  body?: string;
  /** Extra request headers, e.g. Prefer: count=exact. */
  headers?: Record<string, string>;
}

export interface HostResponse {
  /** HTTP status; 0 when the request never reached the server (offline, timeout). */
  status: number;
  body: string;
  /** The Content-Range response header (PostgREST row counts). */
  contentRange?: string | null;
  /** Set when status is 0: what went wrong on the device side. */
  networkError?: string | null;
}

export interface EvolvHost {
  /** Performs an authenticated HTTP request to the EVOLV Supabase project. */
  request(req: string): Promise<string>;
  /** RFC 4122 v4 UUID from the platform's secure random generator. */
  uuid(): string;
  /** Runs `fn` after `ms` milliseconds (used for retry back-off). */
  setTimeout(fn: () => void, ms: number): void;
  log(level: string, message: string): void;
  /** The signed-in user's id (backups record their owner), or null. */
  userId(): string | null;
}

declare global {
  var __evolvHost: EvolvHost | undefined;
}

export function host(): EvolvHost {
  const h = globalThis.__evolvHost;
  if (!h) throw new Error("EVOLV Core is running without a native host.");
  return h;
}

/**
 * Installs the globals EVOLV's shared modules expect (crypto.randomUUID,
 * setTimeout, console) when they are missing, as they are in JavaScriptCore.
 * In Node/vitest they already exist and are left alone.
 */
export function installPolyfills() {
  const g = globalThis as Record<string, unknown>;
  if (typeof g.setTimeout !== "function") {
    g.setTimeout = (fn: () => void, ms?: number) => {
      host().setTimeout(fn, ms ?? 0);
      return 0;
    };
    g.clearTimeout = () => {};
  }
  if (typeof g.crypto !== "object" || typeof (g.crypto as Crypto | undefined)?.randomUUID !== "function") {
    g.crypto = {
      randomUUID: () => host().uuid(),
      getRandomValues: <T extends ArrayBufferView>(arr: T): T => {
        const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
        const hex = host().uuid().replace(/-/g, "") + host().uuid().replace(/-/g, "");
        for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice((i * 2) % 64, ((i * 2) % 64) + 2), 16);
        return arr;
      },
    };
  }
  if (typeof g.console !== "object") {
    const log = (level: string) => (...args: unknown[]) => host().log(level, args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
    g.console = { log: log("info"), info: log("info"), warn: log("warn"), error: log("error"), debug: log("debug") };
  }
}
