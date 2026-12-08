/**
 * Stands in for src/lib/supabase/client.ts inside EVOLV Core (the iOS
 * bundle). It implements the small part of the supabase-js query builder the
 * shared repositories use (select with filters, ordering and paging, exact
 * counts, and RPC calls) as plain PostgREST requests sent through the native
 * host, which adds the user's access token. Results have supabase-js's
 * `{ data, error, status }` shape, so src/lib/cloud/read.ts, tx.ts and
 * src/lib/health/read.ts run unchanged.
 *
 * The bundler swaps this module in for "@/lib/supabase/client" (see
 * scripts/build-ios-core.mjs). It never sees a key: the host holds the
 * publishable key and the session.
 */
import { host, type HostResponse } from "./host";

export const AUTH_STORAGE_KEY = "evolv-auth";

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

export function assertPublicKey(): void {}
export function supabaseConfig() {
  return { url: "native", key: "native" };
}
export function isSupabaseConfigured() {
  return true;
}

interface PgError {
  message: string;
  code?: string;
  details?: string | null;
  hint?: string | null;
}

export interface PgResult<T = unknown> {
  data: T | null;
  error: PgError | null;
  status: number;
  count?: number | null;
}

/** PostgREST filter value: quote anything that is not a plain token. */
function literal(v: unknown): string {
  if (v === null) return "null";
  const s = String(v);
  return /^[A-Za-z0-9_.:@-]+$/.test(s) ? s : `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

async function send(method: "GET" | "HEAD" | "POST", path: string, body?: unknown, headers?: Record<string, string>): Promise<HostResponse> {
  const raw = await host().request(JSON.stringify({ method, path, body: body === undefined ? undefined : JSON.stringify(body), headers }));
  return JSON.parse(raw) as HostResponse;
}

function toResult<T>(res: HostResponse, head = false): PgResult<T> {
  if (res.status === 0) {
    // Same message shape as a failed fetch in the browser: classified as a network error.
    return { data: null, error: { message: `Failed to fetch: ${res.networkError ?? "network error"}` }, status: 0 };
  }
  const count = res.contentRange ? Number(res.contentRange.split("/")[1]) : null;
  if (res.status >= 200 && res.status < 300) {
    const data = head || !res.body ? null : (JSON.parse(res.body) as T);
    return { data, error: null, status: res.status, count: Number.isFinite(count) ? count : null };
  }
  let err: PgError = { message: `Request failed (${res.status})` };
  try {
    const b = JSON.parse(res.body) as Partial<PgError> & { msg?: string };
    err = { message: b.message ?? b.msg ?? err.message, code: b.code, details: b.details ?? null, hint: b.hint ?? null };
  } catch {
    /* not JSON */
  }
  return { data: null, error: err, status: res.status };
}

export class QueryBuilder<T = unknown> implements PromiseLike<PgResult<T>> {
  private columns = "*";
  private filters: string[] = [];
  private orders: string[] = [];
  private offset: number | null = null;
  private limitTo: number | null = null;
  private head = false;
  private countExact = false;

  constructor(private readonly table: string) {}

  select(columns = "*", opts?: { count?: "exact"; head?: boolean }) {
    this.columns = columns.replace(/\s+/g, "");
    this.head = !!opts?.head;
    this.countExact = opts?.count === "exact";
    return this;
  }

  private add(col: string, op: string, v: unknown) {
    this.filters.push(`${encodeURIComponent(col)}=${encodeURIComponent(`${op}.${literal(v)}`)}`);
    return this;
  }
  eq(col: string, v: unknown) {
    return this.add(col, "eq", v);
  }
  neq(col: string, v: unknown) {
    return this.add(col, "neq", v);
  }
  gt(col: string, v: unknown) {
    return this.add(col, "gt", v);
  }
  gte(col: string, v: unknown) {
    return this.add(col, "gte", v);
  }
  lt(col: string, v: unknown) {
    return this.add(col, "lt", v);
  }
  lte(col: string, v: unknown) {
    return this.add(col, "lte", v);
  }
  is(col: string, v: null | boolean) {
    return this.add(col, "is", v);
  }
  in(col: string, values: unknown[]) {
    this.filters.push(`${encodeURIComponent(col)}=${encodeURIComponent(`in.(${values.map(literal).join(",")})`)}`);
    return this;
  }
  match(m: Record<string, unknown>) {
    for (const [k, v] of Object.entries(m)) this.eq(k, v);
    return this;
  }
  order(col: string, opts?: { ascending?: boolean }) {
    this.orders.push(`${col}.${opts?.ascending === false ? "desc" : "asc"}`);
    return this;
  }
  range(from: number, to: number) {
    this.offset = from;
    this.limitTo = to - from + 1;
    return this;
  }
  limit(n: number) {
    this.limitTo = n;
    return this;
  }

  /** The request path, exposed for tests. */
  path(): string {
    const q = [`select=${encodeURIComponent(this.columns)}`, ...this.filters];
    if (this.orders.length) q.push(`order=${encodeURIComponent(this.orders.join(","))}`);
    if (this.offset !== null) q.push(`offset=${this.offset}`);
    if (this.limitTo !== null) q.push(`limit=${this.limitTo}`);
    return `rest/v1/${this.table}?${q.join("&")}`;
  }

  async execute(): Promise<PgResult<T>> {
    const headers: Record<string, string> = {};
    if (this.countExact) headers.Prefer = "count=exact";
    const res = await send(this.head ? "HEAD" : "GET", this.path(), undefined, headers);
    return toResult<T>(res, this.head);
  }

  then<A = PgResult<T>, B = never>(onfulfilled?: ((v: PgResult<T>) => A | PromiseLike<A>) | null, onrejected?: ((e: unknown) => B | PromiseLike<B>) | null): PromiseLike<A | B> {
    return this.execute().then(onfulfilled, onrejected);
  }
}

export const nativeClient = {
  auth: {
    /** Only the user id is exposed; tokens stay in the native Keychain. */
    async getSession() {
      const id = host().userId();
      return { data: { session: id ? { user: { id } } : null }, error: null };
    },
  },
  from(table: string) {
    return {
      select: (columns?: string, opts?: { count?: "exact"; head?: boolean }) => new QueryBuilder(table).select(columns, opts),
    };
  },
  async rpc<T = unknown>(fn: string, args: Record<string, unknown> = {}): Promise<PgResult<T>> {
    return toResult<T>(await send("POST", `rest/v1/rpc/${fn}`, args));
  },
};

export type NativeClient = typeof nativeClient;

export function getSupabase(): NativeClient {
  return nativeClient;
}

/** Kept for API compatibility with the web module; the native client cannot be replaced. */
export function setSupabaseClient(): void {}
