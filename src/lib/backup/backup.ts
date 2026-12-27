/**
 * Personal JSON backups, validated restore, CSV exports and data clearing —
 * now for the cloud database.
 *
 * Do not rely on the database provider for backups: the Supabase Free Plan
 * does not include automatic backups you can restore. The JSON file is your
 * own complete copy.
 *
 * Restore is atomic: the file is fully validated first, then ONE database
 * transaction deletes this account's records and inserts the backup's. If
 * anything fails, the transaction rolls back and your current data stays.
 */
import { z } from "zod";
// Validate without Zod's JIT: its feature probe calls Function(""), which the
// app's Content-Security-Policy (no 'unsafe-eval') blocks. The probe's error is
// caught, but browsers such as Firefox report it as a CSP violation.
z.config({ jitless: true });
import { selectAll } from "@/lib/cloud/read";
import { Tx } from "@/lib/cloud/tx";
import { INSERT_ORDER, LEGACY_TABLE_NAMES, TABLES, TABLE_NAMES, V2_TABLE_NAMES, type TableName } from "@/lib/cloud/tables";
import { buildFreshAccountTx } from "@/lib/account/bootstrap";
import { buildPlan, type MigrationPlan } from "@/lib/migration/plan";
import { currentUserId } from "@/lib/migration/migrate";
import { updateSettings } from "@/lib/db/repos";
import type { ActivityEntry, BodyMeasurement, FoodEntry, WeightEntry, WorkoutExercise, WorkoutSession, WorkoutSet } from "@/lib/db/types";
import { nowIso } from "@/lib/utils/ids";

export { TABLE_NAMES };
export type { TableName };

export const BACKUP_FORMAT = "evolv-backup";
/**
 * 1 = v1 IndexedDB backups (13 tables). 2 = cloud backups (19 tables, owner id).
 * 3 = V3 (29 tables). Older formats restore with the newer tables empty.
 */
export const BACKUP_FORMAT_VERSION = 3;
/** Version of the cloud database schema (supabase/migrations). */
export const CLOUD_SCHEMA_VERSION = 3;

export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  formatVersion: number;
  schemaVersion: number;
  appVersion: string;
  exportedAt: string;
  /** Account the backup was taken from (format 2+). */
  ownerId?: string;
  counts: Partial<Record<TableName, number>>;
  data: Partial<Record<TableName, Record<string, unknown>[]>>;
}

/* ----------------------------------------------------------------- export */

export async function createBackup(): Promise<BackupFile> {
  const ownerId = await currentUserId();
  const data = {} as Record<TableName, Record<string, unknown>[]>;
  const counts = {} as Record<TableName, number>;
  for (const t of TABLE_NAMES) {
    data[t] = await selectAll<Record<string, unknown>>(t);
    counts[t] = data[t].length;
  }
  return {
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_FORMAT_VERSION,
    schemaVersion: CLOUD_SCHEMA_VERSION,
    appVersion: process.env.NEXT_PUBLIC_APP_VERSION ?? "2.0.0",
    exportedAt: nowIso(),
    ownerId,
    counts,
    data,
  };
}

export async function markBackupTaken(at = nowIso()) {
  await updateSettings({ lastBackupAt: at });
}

/* ------------------------------------------------------------- validation */

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "date must be yyyy-MM-dd");
const nullableNum = z.number().finite().nullable();
const optNum = nullableNum.optional();
const base = { id: z.string().min(1), createdAt: z.string(), updatedAt: z.string() };

const schemas: Record<TableName, z.ZodTypeAny> = {
  userProfiles: z.looseObject({ ...base, heightCm: nullableNum }),
  goalVersions: z.looseObject({
    ...base,
    effectiveFrom: isoDate,
    calories: z.number().positive(),
    protein: z.number().positive(),
    carbs: z.number().positive(),
    fat: z.number().positive(),
    fiber: z.number().positive(),
  }),
  dailyImports: z.looseObject({ ...base, date: isoDate, rawText: z.string(), contentHash: z.string(), status: z.enum(["active", "replaced"]) }),
  dailyNutritionSummaries: z.looseObject({ ...base, date: isoDate, mode: z.literal("reported"), totals: z.record(z.string(), nullableNum) }),
  foodEntries: z.looseObject({
    ...base,
    date: isoDate,
    mealName: z.string(),
    mealCategory: z.enum(["breakfast", "morning_snack", "lunch", "evening_snack", "dinner", "other"]),
    order: z.number(),
    calories: nullableNum,
    protein: nullableNum,
    carbs: nullableNum,
    fat: nullableNum,
    fiber: nullableNum,
    source: z.string(),
  }),
  activityEntries: z.looseObject({ ...base, date: isoDate, steps: nullableNum, moveCalories: nullableNum }),
  workoutSessions: z.looseObject({ ...base, date: isoDate, name: z.string(), type: z.string() }),
  workoutExercises: z.looseObject({ ...base, sessionId: z.string(), name: z.string() }),
  workoutSets: z.looseObject({ ...base, sessionId: z.string(), workoutExerciseId: z.string(), reps: nullableNum, weightKg: nullableNum }),
  weightEntries: z.looseObject({ ...base, date: isoDate, weightKg: z.number().positive() }),
  bodyMeasurements: z.looseObject({ ...base, date: isoDate }),
  exerciseLibrary: z.looseObject({ ...base, name: z.string().min(1), muscleGroup: z.string() }),
  applicationSettings: z.looseObject({ ...base }),
  hydrationEntries: z.looseObject({ ...base, date: isoDate, amountMl: z.number().positive() }),
  sleepEntries: z.looseObject({ ...base, date: isoDate, durationMin: optNum }),
  wellnessEntries: z.looseObject({ ...base, date: isoDate }),
  supplementEntries: z.looseObject({ ...base, date: isoDate, name: z.string().min(1) }),
  foodLibrary: z.looseObject({ ...base, name: z.string().min(1) }),
  dailyNotes: z.looseObject({ ...base, date: isoDate, note: z.string() }),
  fitnessGoals: z.looseObject({ ...base, type: z.string(), startDate: isoDate, revisions: z.array(z.looseObject({ effectiveFrom: isoDate, status: z.string(), title: z.string() })).min(1) }),
  recipes: z.looseObject({ ...base, name: z.string().min(1), currentVersion: z.number().int().positive() }),
  recipeVersions: z.looseObject({ ...base, recipeId: z.string().min(1), version: z.number().int().positive(), data: z.looseObject({ ingredients: z.array(z.unknown()) }) }),
  mealTemplates: z.looseObject({ ...base, name: z.string().min(1), items: z.array(z.unknown()).min(1) }),
  habits: z.looseObject({ ...base, name: z.string().min(1), schedule: z.looseObject({ kind: z.enum(["daily", "weekdays", "weekly"]) }), startDate: isoDate }),
  habitLogs: z.looseObject({ ...base, habitId: z.string().min(1), date: isoDate }),
  challenges: z.looseObject({ ...base, name: z.string().min(1), startDate: isoDate, endDate: isoDate, target: z.number().positive() }),
  insightFeedback: z.looseObject({ ...base, insightKey: z.string().min(1), kind: z.enum(["dismissed", "snoozed", "helpful", "irrelevant"]) }),
  simulationScenarios: z.looseObject({ ...base, name: z.string().min(1), inputs: z.looseObject({}) }),
  workoutPlans: z.looseObject({ ...base, name: z.string().min(1), days: z.array(z.unknown()).min(1) }),
};

export interface BackupValidation {
  ok: boolean;
  errors: string[];
  warnings: string[];
  backup: BackupFile | null;
}

/** Largest backup accepted (also bounds what one restore transaction sends). */
export const MAX_BACKUP_BYTES = 40 * 1024 * 1024;

/** Parse and validate a backup file's text. Never touches the database. */
export function validateBackupText(text: string): BackupValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (text.length > MAX_BACKUP_BYTES) {
    return { ok: false, errors: ["This file is larger than any EVOLV backup should be (over 40 MB)."], warnings, backup: null };
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, errors: ["The file is not valid JSON. It may be truncated or not an EVOLV backup."], warnings, backup: null };
  }
  const head = z
    .object({
      format: z.literal(BACKUP_FORMAT),
      formatVersion: z.number().int(),
      schemaVersion: z.number().int(),
      exportedAt: z.string(),
      data: z.record(z.string(), z.array(z.unknown())),
    })
    .safeParse(json);
  if (!head.success) {
    return { ok: false, errors: ["This file is not an EVOLV backup (missing format header or data section)."], warnings, backup: null };
  }
  const b = json as BackupFile;
  if (b.formatVersion > BACKUP_FORMAT_VERSION) {
    errors.push(`This backup was made by a newer version of EVOLV (format ${b.formatVersion}). Update EVOLV before restoring it.`);
  }
  if (b.formatVersion >= 2 && b.schemaVersion > CLOUD_SCHEMA_VERSION) {
    errors.push(`This backup uses database schema ${b.schemaVersion}, newer than this app (${CLOUD_SCHEMA_VERSION}).`);
  }
  const required = b.formatVersion >= 3 ? TABLE_NAMES : b.formatVersion === 2 ? V2_TABLE_NAMES : LEGACY_TABLE_NAMES;
  for (const t of TABLE_NAMES) {
    const rows = b.data[t];
    if (rows === undefined) {
      if (required.includes(t)) errors.push(`Missing table “${t}”.`);
      continue;
    }
    const ids = new Set<string>();
    rows.forEach((row, i) => {
      const r = schemas[t].safeParse(row);
      if (!r.success) {
        if (errors.length < 25) {
          const issue = r.error.issues[0];
          errors.push(`${t} row ${i + 1}: ${issue.path.join(".") || "record"} — ${issue.message}`);
        }
        return;
      }
      const id = (row as { id: string }).id;
      if (ids.has(id)) errors.push(`${t}: duplicate id ${id}.`);
      ids.add(id);
    });
    if (b.counts && typeof b.counts[t] === "number" && b.counts[t] !== rows.length) {
      errors.push(`${t}: header says ${b.counts[t]} records but the file contains ${rows.length}. The file may be truncated.`);
    }
  }
  for (const key of Object.keys(b.data)) {
    if (!(TABLE_NAMES as readonly string[]).includes(key)) warnings.push(`Ignoring unknown section “${key}”.`);
  }
  if (!errors.length) {
    const d = (t: TableName) => b.data[t] ?? [];
    const sessions = new Set(d("workoutSessions").map((s) => s.id as string));
    const exercises = new Set(d("workoutExercises").map((e) => e.id as string));
    for (const e of d("workoutExercises")) {
      if (!sessions.has(e.sessionId as string)) errors.push(`Workout exercise ${e.id} refers to a missing session.`);
    }
    for (const s of d("workoutSets")) {
      if (!exercises.has(s.workoutExerciseId as string)) errors.push(`Workout set ${s.id} refers to a missing exercise.`);
    }
    const imports = new Set(d("dailyImports").map((i) => i.id as string));
    const dangling = d("foodEntries").filter((f) => f.importId && !imports.has(f.importId as string)).length;
    if (dangling) warnings.push(`${dangling} food entr${dangling === 1 ? "y refers" : "ies refer"} to an import that is not in the backup; the entries will be restored without that link.`);
    if (d("userProfiles").length !== 1) errors.push("The backup must contain exactly one profile record.");
    if (!d("goalVersions").length) errors.push("The backup has no goal targets.");
    if (d("applicationSettings").length !== 1) errors.push("The backup must contain exactly one settings record.");
  }
  return { ok: errors.length === 0, errors: errors.slice(0, 30), warnings, backup: errors.length ? null : b };
}

/* ---------------------------------------------------------------- restore */

export interface RestorePreview {
  plan: MigrationPlan;
  /** The file came from a different account (or from v1): ids are re-issued for this account. */
  foreign: boolean;
  formatVersion: number;
}

export async function prepareRestore(backup: BackupFile): Promise<RestorePreview> {
  const userId = await currentUserId();
  const foreign = backup.formatVersion < 2 || !backup.ownerId || backup.ownerId !== userId;
  // Restore replaces everything, so plan against an empty account.
  const plan = await buildPlan(backup.data, {}, { userId, policy: "incoming", remapAll: foreign });
  return { plan, foreign, formatVersion: backup.formatVersion };
}

export interface RestoreResult {
  restored: Partial<Record<TableName, number>>;
  idsReissued: boolean;
  linksCleared: number;
}

/**
 * Replace ALL of this account's data with the backup, atomically. Call only
 * after validateBackupText succeeded and the user confirmed.
 */
export async function restoreBackup(backup: BackupFile): Promise<RestoreResult> {
  const { plan, foreign } = await prepareRestore(backup);
  const tx = new Tx();
  for (const t of [...INSERT_ORDER].reverse()) tx.deleteAll(t);
  // Upsert, not insert-or-skip: any row the database will not accept aborts
  // the whole transaction, so a restore is never partial.
  for (const t of INSERT_ORDER) tx.upsert(t, plan.data[t]);
  const results = await tx.commit({ preserveTimestamps: true });
  const restored: Partial<Record<TableName, number>> = {};
  for (const t of INSERT_ORDER) {
    const n = plan.data[t].length;
    const written = results.filter((r) => r.op === "upsert" && r.table === tableSql(t)).reduce((s, r) => s + r.count, 0);
    if (written !== n) throw new Error(`Restore check failed for ${t}: expected ${n}, wrote ${written}.`);
    if (n) restored[t] = n;
  }
  return { restored, idsReissued: foreign, linksCleared: plan.danglingRefs.reduce((s, d) => s + d.count, 0) };
}

const tableSql = (t: TableName) => TABLES[t].sql;

/* ------------------------------------------------------------------ clear */

/**
 * Erase every record in this account and restore default profile, targets,
 * settings and exercise library. Atomic: either everything is cleared or nothing is.
 */
export async function clearAllData(): Promise<void> {
  const tx = new Tx();
  for (const t of [...INSERT_ORDER].reverse()) tx.deleteAll(t);
  const fresh = buildFreshAccountTx();
  for (const op of fresh.ops) tx.ops.push(op);
  for (const t of fresh.touched) tx.touched.add(t);
  await tx.commit();
}

/* -------------------------------------------------------------------- CSV */

function csvCell(v: unknown): string {
  if (v === null || v === undefined) return "";
  const s = Array.isArray(v) ? v.join("; ") : String(v);
  // Neutralise spreadsheet formula injection, then quote.
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCsv(headers: string[], rows: unknown[][]): string {
  return [headers.map(csvCell).join(","), ...rows.map((r) => r.map(csvCell).join(","))].join("\r\n") + "\r\n";
}

export async function foodCsv(): Promise<string> {
  const rows = await selectAll<FoodEntry>("foodEntries", { order: [["date", "asc"], ["order", "asc"]] });
  return toCsv(
    ["date", "time", "meal_category", "meal_label", "meal_name", "description", "quantity", "brand", "calories_kcal", "protein_g", "carbs_g", "fat_g", "fiber_g", "food_score", "food_score_scale", "approximate_fields", "source", "corrected", "corrected_fields"],
    rows.map((e) => [e.date, e.time, e.mealCategory, e.mealLabel, e.mealName, e.description, e.quantity, e.brand, e.calories, e.protein, e.carbs, e.fat, e.fiber, e.foodScore, e.foodScoreScale, e.approximateFields, e.source, e.corrected, e.correctedFields]),
  );
}

export async function weightCsv(): Promise<string> {
  const rows = await selectAll<WeightEntry>("weightEntries", { order: [["date", "asc"]] });
  return toCsv(["date", "time", "weight_kg", "source", "note"], rows.map((w) => [w.date, w.time, w.weightKg, w.source, w.note]));
}

export async function measurementsCsv(): Promise<string> {
  const rows = await selectAll<BodyMeasurement>("bodyMeasurements", { order: [["date", "asc"]] });
  return toCsv(
    ["date", "waist_cm", "chest_cm", "arm_cm", "thigh_cm", "hip_cm", "body_fat_pct", "source", "note"],
    rows.map((m) => [m.date, m.waistCm, m.chestCm, m.armCm, m.thighCm, m.hipCm, m.bodyFatPct, m.source, m.note]),
  );
}

export async function activityCsv(): Promise<string> {
  const rows = await selectAll<ActivityEntry>("activityEntries", { order: [["date", "asc"]] });
  return toCsv(
    ["date", "move_kcal", "move_goal", "exercise_min", "exercise_goal", "stand_hours", "stand_goal", "steps", "distance_km", "source", "corrected", "corrected_fields"],
    rows.map((a) => [a.date, a.moveCalories, a.moveGoal, a.exerciseMinutes, a.exerciseGoal, a.standHours, a.standGoal, a.steps, a.distanceKm, a.source, a.corrected, a.correctedFields]),
  );
}

export async function workoutCsv(): Promise<string> {
  const [sessions, exercises, sets] = await Promise.all([
    selectAll<WorkoutSession>("workoutSessions", { order: [["date", "asc"]] }),
    selectAll<WorkoutExercise>("workoutExercises"),
    selectAll<WorkoutSet>("workoutSets"),
  ]);
  const rows: unknown[][] = [];
  for (const s of sessions) {
    const exs = exercises.filter((e) => e.sessionId === s.id).sort((a, b) => a.order - b.order);
    const sessionCols = [s.date, s.name, s.type, s.durationMin, s.distanceKm, s.calories, s.avgHeartRate, s.source];
    if (!exs.length) {
      rows.push([...sessionCols, "", "", "", "", "", ""]);
      continue;
    }
    for (const ex of exs) {
      const ss = sets.filter((x) => x.workoutExerciseId === ex.id).sort((a, b) => a.setNumber - b.setNumber);
      if (!ss.length) rows.push([...sessionCols, ex.name, ex.muscleGroup, "", "", "", ""]);
      for (const set of ss) {
        rows.push([...sessionCols, ex.name, ex.muscleGroup, set.setNumber, set.reps, set.weightKg, set.reps !== null && set.weightKg !== null ? set.reps * set.weightKg : ""]);
      }
    }
  }
  return toCsv(
    ["date", "workout", "type", "duration_min", "distance_km", "calories_kcal", "avg_hr_bpm", "source", "exercise", "muscle_group", "set", "reps", "weight_kg", "volume_kg"],
    rows,
  );
}

/* --------------------------------------------------------------- download */

export function downloadText(filename: string, text: string, mime = "application/json") {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
