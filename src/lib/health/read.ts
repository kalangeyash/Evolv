import { getSupabase } from "@/lib/supabase/client";
import { toCloudError } from "@/lib/cloud/errors";
import { emitTablesChanged } from "@/lib/cloud/events";
import { PAGE_SIZE, callRpc, type Query } from "@/lib/cloud/read";
import { toIsoTs } from "@/lib/cloud/mapper";
import { HEALTH_TABLES, type HealthTableName } from "@/lib/cloud/tables";
import type { ISODate } from "@/lib/db/types";
import type { HealthDailyMetric, HealthIntegration, HealthSample, HealthSummary, HealthSyncRun, HealthSyncState, HealthWorkout } from "./types";

/**
 * Reads of Apple Health records (RLS: only the signed-in account's rows) and
 * the few actions the website may take: disconnect, delete imported records.
 * Supabase returns at most 1,000 rows per request, so reads page through.
 */

type Row = Record<string, unknown>;

const NUMERIC = new Set([
  "value", "duration_sec", "active_energy_kcal", "basal_energy_kcal", "total_energy_kcal", "distance_km",
  "avg_heart_rate", "max_heart_rate", "records_synced", "reset_generation", "duration_ms", "inserted",
  "updated", "deleted", "skipped", "failed",
]);
const TIMESTAMP = /_at$/;

const camel = (k: string) => k.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());

/** snake_case row → camelCase record; numerics as numbers, instants as ISO strings, dates as yyyy-MM-dd. */
export function fromHealthRow<T>(row: Row): T {
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) {
    if (k === "user_id") continue;
    let val: unknown = v;
    if (v !== null && NUMERIC.has(k)) {
      const n = typeof v === "number" ? v : Number(v);
      val = Number.isFinite(n) ? n : null;
    } else if (v !== null && TIMESTAMP.test(k)) {
      val = toIsoTs(v);
    } else if (v !== null && (k === "date" || k === "history_start")) {
      val = String(v).slice(0, 10);
    }
    out[camel(k)] = val;
  }
  return out as T;
}

interface ReadOpts {
  where?: (q: Query) => Query;
  order?: Array<[string, boolean]>;
  limit?: number;
}

export async function selectHealth<T>(table: HealthTableName, opts: ReadOpts = {}): Promise<T[]> {
  const sb = getSupabase();
  const out: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const want = opts.limit ? Math.min(PAGE_SIZE, opts.limit - out.length) : PAGE_SIZE;
    if (want <= 0) break;
    let q: Query = sb.from(HEALTH_TABLES[table]).select("*");
    if (opts.where) q = opts.where(q);
    for (const [col, asc] of opts.order ?? []) q = q.order(col, { ascending: asc });
    q = q.order("id", { ascending: true }).range(from, from + want - 1);
    const { data, error, status } = await q;
    if (error) throw toCloudError(error, status);
    const rows = (data ?? []) as Row[];
    for (const r of rows) out.push(fromHealthRow<T>(r));
    if (rows.length < want) break;
  }
  return out;
}

const range = (start: ISODate, end: ISODate) => (q: Query) => q.gte("date", start).lte("date", end);

export const listIntegrations = () => selectHealth<HealthIntegration>("healthIntegrations", { order: [["connected_at", false]] });

export const listSyncStates = () => selectHealth<HealthSyncState>("healthSyncState", { order: [["data_type", true]] });

export const listSyncRuns = (limit = 50) => selectHealth<HealthSyncRun>("healthSyncRuns", { order: [["started_at", false]], limit });

export function listDailyMetrics(start: ISODate, end: ISODate, metrics?: readonly string[]): Promise<HealthDailyMetric[]> {
  return selectHealth<HealthDailyMetric>("healthDailyMetrics", {
    where: (q) => {
      const r = range(start, end)(q);
      return metrics?.length ? r.in("metric", metrics as string[]) : r;
    },
    order: [["date", true]],
  });
}

/** Samples of the given types (deleted ones excluded), optionally within a date range. */
export function listSamples(types: readonly string[], start?: ISODate, end?: ISODate): Promise<HealthSample[]> {
  return selectHealth<HealthSample>("healthSamples", {
    where: (q) => {
      let r = q.in("sample_type", types as string[]).is("deleted_at", null);
      if (start) r = r.gte("date", start);
      if (end) r = r.lte("date", end);
      return r;
    },
    order: [["start_at", true]],
  });
}

export function listWorkouts(start?: ISODate, end?: ISODate): Promise<HealthWorkout[]> {
  return selectHealth<HealthWorkout>("healthWorkouts", {
    where: (q) => {
      let r = q.is("deleted_at", null);
      if (start) r = r.gte("date", start);
      if (end) r = r.lte("date", end);
      return r;
    },
    order: [["start_at", true]],
  });
}

export const getHealthSummary = () => callRpc<HealthSummary>("evolv_health_summary");

const ALL_HEALTH: HealthTableName[] = Object.keys(HEALTH_TABLES) as HealthTableName[];

/** Stop future uploads from one iPhone (or all). Imported records are kept. */
export async function disconnectIntegration(integrationId: string | null): Promise<number> {
  const n = await callRpc<number>("evolv_health_disconnect", { p_integration: integrationId });
  emitTablesChanged(["healthIntegrations"]);
  return n;
}

/**
 * Permanently delete every imported Apple Health record of this account.
 * EVOLV's own records (food, Gemini imports, manual entries) are not touched.
 */
export async function deleteImportedHealthData(alsoDisconnect: boolean): Promise<{ samples: number; workouts: number; daily_metrics: number }> {
  const r = await callRpc<{ samples: number; workouts: number; daily_metrics: number }>("evolv_health_delete_data", { also_disconnect: alsoDisconnect });
  emitTablesChanged(ALL_HEALTH);
  return r;
}
