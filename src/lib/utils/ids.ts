/**
 * New record identifier: a random UUID v4, which is the primary-key type in
 * the cloud database. Ids are generated on the client so a parent and its
 * children can be written in one atomic batch, and so a retried request
 * cannot create a second copy. (v1 ids looked like "food_<uuid>"; the prefix
 * argument is accepted for readability at call sites but no longer stored.)
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function newId(_prefix = ""): string {
  const c: Crypto = globalThis.crypto;
  if (typeof c.randomUUID === "function") return c.randomUUID();
  // Older browsers without randomUUID (non-secure contexts): RFC 4122 v4 by hand.
  const b = c.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(s: unknown): boolean {
  return typeof s === "string" && UUID_RE.test(s);
}

/** RFC 4122 name-based UUID (v5, SHA-1). Deterministic: same input, same id. */
export async function uuidV5(name: string, namespace: string): Promise<string> {
  const ns = namespace.replace(/-/g, "");
  const nsBytes = new Uint8Array(16);
  for (let i = 0; i < 16; i++) nsBytes[i] = parseInt(ns.slice(i * 2, i * 2 + 2), 16);
  const nameBytes = new TextEncoder().encode(name);
  const data = new Uint8Array(16 + nameBytes.length);
  data.set(nsBytes);
  data.set(nameBytes, 16);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-1", data)).slice(0, 16);
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const h = Array.from(hash, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

/**
 * cyrb53-based 106-bit hash (two seeded 53-bit halves) rendered as hex.
 * Used for duplicate detection fingerprints — not for security.
 * Synchronous and deterministic in every environment (browser, worker, Node).
 */
export function hashString(input: string): string {
  const cyrb53 = (str: string, seed: number) => {
    let h1 = 0xdeadbeef ^ seed;
    let h2 = 0x41c6ce57 ^ seed;
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
    h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
    h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return 4294967296 * (2097151 & h2) + (h1 >>> 0);
  };
  return (
    cyrb53(input, 0).toString(16).padStart(14, "0") +
    cyrb53(input, 0x9e3779b9).toString(16).padStart(14, "0")
  );
}

/**
 * Deterministic UUID-format id (RFC 9562 version 8, "custom") from a name,
 * built from four independently seeded cyrb53 hashes (≈ 212 bits before
 * truncation to 122). Synchronous, so it can replace newId() inside loops.
 *
 * Used where retries or concurrent duplicates must produce the SAME id, so
 * the database's "skip an id that already exists" makes the second write a
 * no-op. The name must include the user id: ids are global primary keys.
 */
export function derivedUuid(name: string): string {
  const hex = [0, 0x85ebca6b, 0xc2b2ae35, 0x27d4eb2f].map((seed) => hashString(`${seed}|${name}`)).join("");
  const h = hex.slice(0, 32).split("");
  h[12] = "8"; // version 8
  h[16] = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16); // variant 10xx
  const s = h.join("");
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20, 32)}`;
}

/** A deterministic id sequence rooted at a seed: next("food") → stable ids in call order. */
export function idSequence(seed: string): (kind: string) => string {
  const counters = new Map<string, number>();
  return (kind: string) => {
    const n = counters.get(kind) ?? 0;
    counters.set(kind, n + 1);
    return derivedUuid(`${seed}|${kind}|${n}`);
  };
}
