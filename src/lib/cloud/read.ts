import { getSupabase } from "@/lib/supabase/client";
import { toCloudError } from "./errors";
import { colOf, fromRow } from "./mapper";
import { TABLES, type TableName } from "./tables";

/**
 * Read helpers. Supabase caps a single response at 1,000 rows (the API's
 * max_rows), so every multi-row read pages through results with a stable
 * order instead of silently truncating.
 */

// The query builder's generic types depend on a generated schema; the
// repository layer filters with column names from the table specs instead.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Query = any;

export const PAGE_SIZE = 1000;

export interface SelectOptions {
  /** Domain fields to fetch (id and timestamps are always included). Default: all. */
  fields?: string[];
  /** Apply filters using SQL column names, e.g. q => q.gte("date", start). */
  where?: (q: Query) => Query;
  /** Domain fields to order by; id is always the final tie-breaker. */
  order?: Array<[string, "asc" | "desc"]>;
  /** Stop after this many rows. */
  limit?: number;
}

function columnList(table: TableName, fields?: string[]): string {
  if (!fields) return "*";
  const cols = new Set(["id", "created_at", "updated_at"]);
  for (const f of fields) {
    const spec = TABLES[table].cols.filter((c) => c.key === f || c.key.startsWith(`${f}.`));
    if (!spec.length) cols.add(colOf(table, f));
    for (const c of spec) cols.add(c.col);
  }
  return Array.from(cols).join(",");
}

export async function selectAll<T>(table: TableName, opts: SelectOptions = {}): Promise<T[]> {
  const sb = getSupabase();
  const out: T[] = [];
  const cols = columnList(table, opts.fields);
  for (let from = 0; ; from += PAGE_SIZE) {
    const want = opts.limit ? Math.min(PAGE_SIZE, opts.limit - out.length) : PAGE_SIZE;
    if (want <= 0) break;
    let q: Query = sb.from(TABLES[table].sql).select(cols);
    if (opts.where) q = opts.where(q);
    for (const [k, dir] of opts.order ?? []) q = q.order(colOf(table, k), { ascending: dir === "asc" });
    q = q.order("id", { ascending: true }).range(from, from + want - 1);
    const { data, error, status } = await q;
    if (error) throw toCloudError(error, status);
    const rows = (data ?? []) as Record<string, unknown>[];
    for (const r of rows) out.push(fromRow<T>(table, r));
    if (rows.length < want) break;
  }
  return out;
}

export async function selectFirst<T>(table: TableName, opts: Omit<SelectOptions, "limit"> = {}): Promise<T | null> {
  const rows = await selectAll<T>(table, { ...opts, limit: 1 });
  return rows[0] ?? null;
}

export async function selectById<T>(table: TableName, id: string): Promise<T | null> {
  return selectFirst<T>(table, { where: (q) => q.eq("id", id) });
}

export async function countRows(table: TableName, where?: (q: Query) => Query): Promise<number> {
  let q: Query = getSupabase().from(TABLES[table].sql).select("id", { count: "exact", head: true });
  if (where) q = where(q);
  const { count, error, status } = await q;
  if (error) throw toCloudError(error, status);
  return count ?? 0;
}

export async function callRpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error, status } = await getSupabase().rpc(fn, args ?? {});
  if (error) throw toCloudError(error, status);
  return data as T;
}
