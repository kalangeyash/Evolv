/**
 * Turns a set of records from somewhere else (the v1 IndexedDB database, or
 * a backup file) into records ready for this account's cloud database.
 *
 * 1. Ids. v1 ids look like "food_<uuid>": the UUID part is kept, so records
 *    keep their identity. Ids that are not UUIDs ("primary", "app", ids from
 *    very old browsers) get a deterministic name-based UUID, so a retried
 *    migration always produces the same id and never a duplicate. With
 *    `remapAll`, every id is derived from (account, original id) — used when
 *    the data belongs to a different account.
 * 2. References (food → import, set → exercise → session, …) are rewritten
 *    to the new ids. References to records that do not exist in the source
 *    (possible in v1, e.g. an import deleted earlier) are cleared and counted.
 * 3. Natural keys. Some records are unique per account (profile, settings,
 *    targets per start date, activity per day, exercise name …). If the cloud
 *    already holds one, the incoming record takes the cloud id, and the
 *    conflict policy decides which version wins.
 */
import { isUuid, uuidV5 } from "@/lib/utils/ids";
import { toIsoTs } from "@/lib/cloud/mapper";
import { INSERT_ORDER, TABLES, TABLE_NAMES, type TableName } from "@/lib/cloud/tables";

type Rec = Record<string, unknown>;
export type Dataset = Partial<Record<TableName, Rec[]>>;

/** Namespace for EVOLV name-based ids (random, fixed forever). */
export const EVOLV_ID_NAMESPACE = "5b0f7c1e-6a43-4b8e-9d0f-2f6f1c9a7e31";

export type ConflictPolicy = "newer" | "incoming";

export interface CloudSnapshotRow {
  id: string;
  updatedAt: string | null;
  key: string | null;
  createdAt?: string | null;
  /** Created by "Start fresh" (default profile, settings, targets, library). */
  seeded?: boolean;
}

/**
 * Defaults written by "Start fresh" that nobody has edited since. They hold
 * no user data, so a real record from elsewhere always replaces them, even
 * though the default is newer.
 */
function isUntouchedDefault(row: CloudSnapshotRow): boolean {
  return !!row.seeded && !!row.createdAt && toIsoTs(row.createdAt) === toIsoTs(row.updatedAt);
}
export type CloudSnapshot = Partial<Record<TableName, CloudSnapshotRow[]>>;

/**
 * What the account already holds per day, so a report imported in BOTH the
 * old browser and the cloud is not migrated twice.
 */
export interface CloudDayContext {
  /** Date → id of the cloud's active import for that day. */
  activeImportByDate: Map<string, string>;
  /** "date|time|normalised name|calories" of every cloud food entry. */
  foodSignatures: Set<string>;
}

export function foodSignature(r: Record<string, unknown>): string {
  const name = String(r.mealName ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  return `${r.date}|${r.time ?? ""}|${name}|${r.calories ?? ""}`;
}

/** Records created from an import (dropped when that day's report is already in the account). */
const IMPORT_DERIVED: TableName[] = ["foodEntries", "activityEntries", "workoutSessions", "weightEntries", "dailyNutritionSummaries"];

export interface PlanOptions {
  userId: string;
  remapAll?: boolean;
  /** "newer": keep whichever version was edited last. "incoming": the source wins. */
  policy: ConflictPolicy;
}

export interface PlannedConflict {
  table: TableName;
  sourceId: string;
  cloudId: string;
  winner: "incoming" | "cloud";
  reason: "same id" | "same natural key";
}

export interface MigrationPlan {
  userId: string;
  /** Records to write, with cloud ids and rewritten references. */
  data: Record<TableName, Rec[]>;
  /** Records not written because the cloud already holds an equal or newer version. */
  keptCloud: Record<TableName, string[]>;
  /** Source id → cloud id. */
  idMap: Map<string, string>;
  /** Counts of records read from the source, per table. */
  sourceCounts: Record<TableName, number>;
  danglingRefs: { table: TableName; field: string; count: number }[];
  /**
   * Days whose report is already imported in the account: the old copy of
   * the report is kept as "replaced" (its text is preserved), and the
   * records it created are not added again.
   */
  supersededImports: number;
  /** Records skipped because the account already has the same thing. */
  alreadyInAccount: { table: TableName; count: number }[];
  /** Workout exercises/sets whose session or exercise is missing from the source. */
  orphansDropped: { table: TableName; count: number }[];
  conflicts: PlannedConflict[];
}

export function naturalKeyOf(table: TableName, rec: Rec): string | null {
  const spec = TABLES[table];
  if (spec.singleton) return "singleton";
  if (!spec.naturalKey) return null;
  const parts = spec.naturalKey.keys.map((k) => {
    const v = rec[k];
    const s = v === null || v === undefined ? "" : String(v);
    return spec.naturalKey!.ci ? s.toLowerCase() : s;
  });
  return parts.join("\u0001");
}

/** UUID embedded in a v1 id ("food_<uuid>"), or the id itself if it is a UUID. */
export function embeddedUuid(id: string): string | null {
  if (isUuid(id)) return String(id).toLowerCase();
  const i = id.indexOf("_");
  if (i > 0 && isUuid(id.slice(i + 1))) return id.slice(i + 1).toLowerCase();
  return null;
}

export async function cloudIdFor(sourceId: string, table: TableName, opts: Pick<PlanOptions, "userId" | "remapAll">): Promise<string> {
  if (!opts.remapAll) {
    const u = embeddedUuid(sourceId);
    if (u) return u;
  }
  return uuidV5(`${opts.userId}:${table}:${sourceId}`, EVOLV_ID_NAMESPACE);
}

const emptyRecord = <T,>(make: () => T) => Object.fromEntries(TABLE_NAMES.map((t) => [t, make()])) as Record<TableName, T>;

export async function buildPlan(source: Dataset, cloud: CloudSnapshot, opts: PlanOptions, days?: CloudDayContext): Promise<MigrationPlan> {
  const idMap = new Map<string, string>();
  const plan: MigrationPlan = {
    userId: opts.userId,
    data: emptyRecord<Rec[]>(() => []),
    keptCloud: emptyRecord<string[]>(() => []),
    idMap,
    sourceCounts: emptyRecord<number>(() => 0),
    danglingRefs: [],
    orphansDropped: [],
    supersededImports: 0,
    alreadyInAccount: [],
    conflicts: [],
  };
  const supersededBy = new Map<string, string>(); // source import id → cloud import id

  // Pass 1: ids, natural-key matches and conflict decisions.
  const decisions: { table: TableName; rec: Rec; write: boolean }[] = [];
  for (const table of INSERT_ORDER) {
    const rows = source[table] ?? [];
    plan.sourceCounts[table] = rows.length;
    const cloudRows = cloud[table] ?? [];
    const cloudById = new Map(cloudRows.map((r) => [r.id, r]));
    const cloudByKey = new Map(cloudRows.filter((r) => r.key !== null).map((r) => [r.key!, r]));
    for (const raw of rows) {
      const sourceId = String(raw.id);
      let id = await cloudIdFor(sourceId, table, opts);
      const key = naturalKeyOf(table, raw);
      let match: CloudSnapshotRow | undefined = cloudById.get(id);
      let reason: PlannedConflict["reason"] = "same id";
      if (!match && key !== null) {
        const byKey = cloudByKey.get(key);
        if (byKey) {
          match = byKey;
          reason = "same natural key";
          id = byKey.id;
        }
      }
      idMap.set(`${table}:${sourceId}`, id);
      if (table === "dailyImports" && raw.status === "active" && days) {
        const cloudImport = days.activeImportByDate.get(String(raw.date));
        if (cloudImport && cloudImport !== id) supersededBy.set(sourceId, cloudImport);
      }
      let write = true;
      if (match) {
        const incomingTs = toIsoTs(raw.updatedAt);
        const cloudTs = toIsoTs(match.updatedAt);
        const cloudWins =
          opts.policy === "newer" && !isUntouchedDefault(match) && cloudTs !== null && (incomingTs === null || cloudTs >= incomingTs);
        write = !cloudWins;
        if (reason === "same natural key" || cloudTs !== incomingTs) {
          plan.conflicts.push({ table, sourceId, cloudId: match.id, winner: cloudWins ? "cloud" : "incoming", reason });
        }
      }
      decisions.push({ table, rec: { ...raw, id }, write });
      if (!write) plan.keptCloud[table].push(id);
    }
  }

  // Pass 2: rewrite references now that every id is known.
  const dangling = new Map<string, number>();
  const skipped = new Map<TableName, number>();
  const skip = (t: TableName) => skipped.set(t, (skipped.get(t) ?? 0) + 1);
  for (const d of decisions) {
    if (!d.write) continue;
    const srcImport = d.rec.importId == null ? null : String(d.rec.importId);
    if (srcImport && supersededBy.has(srcImport) && IMPORT_DERIVED.includes(d.table)) {
      skip(d.table);
      continue;
    }
    if (d.table === "foodEntries" && !srcImport && days?.foodSignatures.has(foodSignature(d.rec))) {
      skip(d.table);
      continue;
    }
    const refs = TABLES[d.table].refs ?? {};
    for (const [field, target] of Object.entries(refs) as [string, TableName][]) {
      const v = d.rec[field];
      if (v === null || v === undefined || v === "") {
        d.rec[field] = null;
        continue;
      }
      const mapped = idMap.get(`${target}:${String(v)}`);
      if (mapped) {
        d.rec[field] = mapped;
      } else {
        d.rec[field] = null;
        const k = `${d.table}.${field}`;
        dangling.set(k, (dangling.get(k) ?? 0) + 1);
      }
    }
    if (d.table === "dailyImports") {
      const sourceId = Array.from(supersededBy.keys()).find((k) => idMap.get(`dailyImports:${k}`) === d.rec.id);
      if (sourceId) {
        d.rec.status = "replaced";
        d.rec.replacedById = supersededBy.get(sourceId)!;
        plan.supersededImports++;
      }
    }
    plan.data[d.table].push(d.rec);
  }
  plan.alreadyInAccount = Array.from(skipped, ([table, count]) => ({ table, count }));
  plan.danglingRefs = Array.from(dangling, ([k, count]) => {
    const [table, field] = k.split(".") as [TableName, string];
    return { table, field, count };
  });
  // Children whose parent is mandatory cannot be kept without it.
  const sessions = new Set(plan.data.workoutSessions.map((s) => s.id).concat(plan.keptCloud.workoutSessions));
  const exercises = new Set(plan.data.workoutExercises.map((e) => e.id).concat(plan.keptCloud.workoutExercises));
  const beforeEx = plan.data.workoutExercises.length;
  plan.data.workoutExercises = plan.data.workoutExercises.filter((e) => e.sessionId && sessions.has(e.sessionId as string));
  const keptEx = new Set(plan.data.workoutExercises.map((e) => e.id).concat(plan.keptCloud.workoutExercises));
  const beforeSets = plan.data.workoutSets.length;
  plan.data.workoutSets = plan.data.workoutSets.filter(
    (s) => s.sessionId && s.workoutExerciseId && sessions.has(s.sessionId as string) && exercises.has(s.workoutExerciseId as string) && keptEx.has(s.workoutExerciseId as string),
  );
  if (beforeEx > plan.data.workoutExercises.length) plan.orphansDropped.push({ table: "workoutExercises", count: beforeEx - plan.data.workoutExercises.length });
  if (beforeSets > plan.data.workoutSets.length) plan.orphansDropped.push({ table: "workoutSets", count: beforeSets - plan.data.workoutSets.length });
  return plan;
}

/** Total records the plan will write. */
export function planSize(plan: MigrationPlan): number {
  return TABLE_NAMES.reduce((n, t) => n + plan.data[t].length, 0);
}
