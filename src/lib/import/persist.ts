/**
 * Stage 4 — persistence.
 *
 * Reads the day's current state from the cloud database, decides what to add,
 * replace or skip (rules unchanged from v1), then writes everything as ONE
 * atomic batch. If any write fails, the database rolls the batch back and
 * nothing is saved.
 */
import type {
  ActivityEntry,
  DailyImport,
  DailyNutritionSummary,
  FoodEntry,
  ISODate,
  WeightEntry,
  WorkoutSession,
} from "@/lib/db/types";
import { selectAll, selectById, selectFirst } from "@/lib/cloud/read";
import { Tx } from "@/lib/cloud/tx";
import { NUTRIENT_KEYS } from "@/lib/db/types";
import {
  contentHash,
  entrySignature,
  reportFingerprint,
  validateReport,
  type ParsedReport,
} from "@/lib/parser";
import { newId, nowIso } from "@/lib/utils/ids";
import { normalizeFoodName } from "@/lib/parser/fingerprint";

export type ImportMode = "new" | "replace" | "merge";

export interface DuplicateCheck {
  /** An active import with byte-identical (whitespace-insensitive) text. */
  identical: DailyImport | null;
  /** An active import whose date + entries match, even if formatted differently. */
  sameContent: DailyImport | null;
  /** Active imports for the same date. */
  sameDate: DailyImport[];
  /** Food entries already stored for the date (any source). */
  existingFoodCount: number;
  existingManualFoodCount: number;
  existingActivity: ActivityEntry | null;
  existingWeight: WeightEntry | null;
}

/** Import fields needed for duplicate checks and history (the raw text is fetched on demand). */
export const IMPORT_SUMMARY_FIELDS = [
  "date",
  "contentHash",
  "fingerprint",
  "parserVersion",
  "metadata",
  "reportedTotals",
  "reportedTargets",
  "calculatedTotals",
  "energyBalanceText",
  "energyBalanceKcal",
  "notes",
  "uncertainties",
  "warnings",
  "status",
  "replacedById",
  "mode",
];

const activeImports = (where: (q: import("@/lib/cloud/read").Query) => import("@/lib/cloud/read").Query) =>
  selectAll<DailyImport>("dailyImports", { fields: IMPORT_SUMMARY_FIELDS, where: (q) => where(q).eq("status", "active") });

export async function checkDuplicates(report: ParsedReport, rawText: string): Promise<DuplicateCheck> {
  const hash = contentHash(rawText);
  const date = report.metadata.date;
  const included = report.entries.filter((e) => e.include);
  const fp = date ? reportFingerprint(date, included) : null;

  const [identicalList, sameContentList, sameDate, food, existingActivity, existingWeight] = await Promise.all([
    activeImports((q) => q.eq("content_hash", hash)),
    fp ? activeImports((q) => q.eq("fingerprint", fp)) : Promise.resolve([]),
    date ? activeImports((q) => q.eq("date", date)) : Promise.resolve([]),
    date ? selectAll<FoodEntry>("foodEntries", { fields: ["source"], where: (q) => q.eq("date", date) }) : Promise.resolve([]),
    date ? selectFirst<ActivityEntry>("activityEntries", { where: (q) => q.eq("date", date) }) : Promise.resolve(null),
    date ? selectFirst<WeightEntry>("weightEntries", { where: (q) => q.eq("date", date) }) : Promise.resolve(null),
  ]);
  return {
    identical: identicalList[0] ?? null,
    sameContent: sameContentList[0] ?? null,
    sameDate,
    existingFoodCount: food.length,
    existingManualFoodCount: food.filter((f) => f.source === "manual").length,
    existingActivity,
    existingWeight,
  };
}

/** The original pasted text of an import, kept verbatim for audit. */
export async function getImportRawText(importId: string): Promise<string | null> {
  const row = await selectById<DailyImport>("dailyImports", importId);
  return row?.rawText ?? null;
}

export interface CommitOptions {
  report: ParsedReport;
  rawText: string;
  mode: ImportMode;
  /** Which totals represent the day when they differ. */
  totalsChoice: "calculated" | "reported";
  /** Record the report's body weight as a weigh-in for the date. */
  recordWeight: boolean;
}

export interface CommitResult {
  importId: string;
  date: ISODate;
  added: { food: number; workouts: number; activity: boolean; weight: boolean };
  skipped: { food: number; workouts: number; activityFields: string[] };
  replacedImports: number;
  removedFood: number;
}

export class ImportBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImportBlockedError";
  }
}

/**
 * Persist a reviewed report.
 *
 * - new: there is no active import for the date. Adds everything.
 * - replace: marks earlier imports for the date as replaced (raw text kept),
 *   removes the food, workouts, activity and weight they created, then adds
 *   the new data. Manually entered records are never removed.
 * - merge: keeps everything and adds only entries not already present
 *   (matched by time + name + calories); activity fills blank fields only.
 */
export async function commitImport(opts: CommitOptions): Promise<CommitResult> {
  const { report, rawText, mode, totalsChoice, recordWeight } = opts;
  const validation = validateReport(report);
  if (!validation.canImport) {
    throw new ImportBlockedError(validation.errors.map((e) => e.message).join(" "));
  }
  const date = report.metadata.date!;
  const now = nowIso();
  const importId = newId("imp");
  const included = report.entries.filter((e) => e.include);
  const workouts = report.workouts.filter((w) => w.include);

  const result: CommitResult = {
    importId,
    date,
    added: { food: 0, workouts: 0, activity: false, weight: false },
    skipped: { food: 0, workouts: 0, activityFields: [] },
    replacedImports: 0,
    removedFood: 0,
  };

  // Current state of the day.
  const [activeSameDate, dayFood, dayActivity, daySessions, dayWeights] = await Promise.all([
    activeImports((q) => q.eq("date", date)),
    selectAll<FoodEntry>("foodEntries", { where: (q) => q.eq("date", date) }),
    selectFirst<ActivityEntry>("activityEntries", { where: (q) => q.eq("date", date) }),
    selectAll<WorkoutSession>("workoutSessions", { where: (q) => q.eq("date", date) }),
    selectAll<WeightEntry>("weightEntries", { where: (q) => q.eq("date", date) }),
  ]);

  if (mode === "new" && activeSameDate.length) {
    throw new ImportBlockedError("A report for this date was already imported. Choose replace or merge.");
  }

  const tx = new Tx();
  let existingFood = dayFood;
  let existingActivity = dayActivity;
  let existingSessions = daySessions;
  let existingWeights = dayWeights;

  /* ---------- replace: retire previous imports for the date ---------- */
  if (mode === "replace") {
    const prevIds = new Set(activeSameDate.map((p) => p.id));
    const fromPrev = <T extends { importId: string | null }>(rows: T[]) => rows.filter((r) => r.importId !== null && prevIds.has(r.importId));
    const removedFood = fromPrev(existingFood);
    const removedSessions = fromPrev(existingSessions);
    const removedWeights = fromPrev(existingWeights);
    const removedActivity = existingActivity && existingActivity.importId && prevIds.has(existingActivity.importId) ? existingActivity : null;

    tx.delete("foodEntries", removedFood.map((f) => f.id));
    tx.delete("workoutSessions", removedSessions.map((s) => s.id)); // exercises and sets cascade
    if (removedSessions.length) {
      tx.touched.add("workoutExercises");
      tx.touched.add("workoutSets");
    }
    tx.delete("weightEntries", removedWeights.map((w) => w.id));
    if (removedActivity) tx.delete("activityEntries", removedActivity.id);
    tx.deleteWhere("dailyNutritionSummaries", { date });

    result.removedFood = removedFood.length;
    result.replacedImports = activeSameDate.length;
    existingFood = existingFood.filter((f) => !removedFood.includes(f));
    existingSessions = existingSessions.filter((s) => !removedSessions.includes(s));
    existingWeights = existingWeights.filter((w) => !removedWeights.includes(w));
    if (removedActivity) existingActivity = null;
  }

  /* ------------------------ import record ----------------------- */
  // Inserted first so the rows below can reference it.
  const v = validateReport(report);
  const importRecord: DailyImport = {
    id: importId,
    date,
    rawText,
    contentHash: contentHash(rawText),
    fingerprint: reportFingerprint(date, included),
    parserVersion: report.parserVersion,
    metadata: { ...report.metadata },
    reportedTotals: { ...report.reportedTotals },
    reportedTargets: { ...report.reportedTargets },
    calculatedTotals: v.calculatedTotals,
    energyBalanceText: report.energyBalanceText,
    energyBalanceKcal: report.energyBalanceKcal,
    notes: report.notes,
    uncertainties: report.uncertainties,
    warnings: v.warnings.map((w) => w.message),
    status: "active",
    replacedById: null,
    mode,
    createdAt: now,
    updatedAt: now,
  };
  tx.insert("dailyImports", importRecord as unknown as Record<string, unknown>);
  if (mode === "replace") {
    for (const prev of activeSameDate) {
      tx.update("dailyImports", prev.id, { status: "replaced", replacedById: importId });
    }
  }

  /* ---------------------------- food ---------------------------- */
  const existingSigs = new Set(existingFood.map((f) => entrySignature({ time: f.time, mealName: f.mealName, calories: f.calories })));
  const existingNames = new Set(existingFood.map((f) => `${f.time ?? ""}|${normalizeFoodName(f.mealName)}`));
  let order = existingFood.reduce((m, f) => Math.max(m, f.order), -1) + 1;
  const foodRows: FoodEntry[] = [];
  for (const e of included) {
    if (mode === "merge") {
      const sig = entrySignature(e);
      if (existingSigs.has(sig) || existingNames.has(`${e.time ?? ""}|${normalizeFoodName(e.mealName)}`)) {
        result.skipped.food++;
        continue;
      }
    }
    foodRows.push({
      id: newId("food"),
      date,
      time: e.time,
      order: order++,
      entryNumber: e.entryNumber,
      mealCategory: e.mealCategory,
      mealLabel: e.mealLabel,
      mealName: e.mealName.trim(),
      description: e.description,
      quantity: e.quantity,
      brand: e.brand,
      calories: e.calories,
      protein: e.protein,
      carbs: e.carbs,
      fat: e.fat,
      fiber: e.fiber,
      foodScore: e.foodScore,
      foodScoreScale: e.foodScoreScale,
      approximateFields: e.approximateFields,
      source: "import",
      importId,
      corrected: false,
      correctedFields: [],
      original: null,
      notes: null,
      createdAt: now,
      updatedAt: now,
    });
  }
  tx.insert("foodEntries", foodRows as unknown as Record<string, unknown>[]);
  result.added.food = foodRows.length;

  /* --------------------------- totals --------------------------- */
  if (totalsChoice === "reported" && NUTRIENT_KEYS.some((k) => report.reportedTotals[k] !== null)) {
    if (mode !== "replace") tx.deleteWhere("dailyNutritionSummaries", { date });
    const summary: DailyNutritionSummary = {
      id: newId("sum"),
      date,
      mode: "reported",
      totals: { ...report.reportedTotals },
      importId,
      createdAt: now,
      updatedAt: now,
    };
    tx.insert("dailyNutritionSummaries", summary as unknown as Record<string, unknown>);
  }

  /* -------------------------- activity -------------------------- */
  if (report.activity) {
    const a = report.activity;
    if (!existingActivity) {
      tx.insert("activityEntries", {
        id: newId("act"),
        date,
        ...a,
        source: "import",
        importId,
        corrected: false,
        correctedFields: [],
        notes: null,
        createdAt: now,
        updatedAt: now,
      });
      result.added.activity = true;
    } else {
      // Fill blank fields only; never overwrite values already stored.
      const patch: Partial<ActivityEntry> = {};
      for (const [k, val] of Object.entries(a) as [keyof typeof a, number | null][]) {
        if (val === null) continue;
        if (existingActivity[k] === null) (patch as Record<string, number>)[k] = val;
        else if (existingActivity[k] !== val) result.skipped.activityFields.push(k);
      }
      if (Object.keys(patch).length) {
        tx.update("activityEntries", existingActivity.id, patch, existingActivity.updatedAt);
        result.added.activity = true;
      }
    }
  }

  /* -------------------------- workouts -------------------------- */
  for (const w of workouts) {
    if (mode === "merge" && existingSessions.some((s) => s.type === w.type && s.durationMin === w.durationMin && s.distanceKm === w.distanceKm)) {
      result.skipped.workouts++;
      continue;
    }
    const session: WorkoutSession = {
      id: newId("ws"),
      date,
      startTime: null,
      name: w.name,
      type: w.type,
      durationMin: w.durationMin,
      distanceKm: w.distanceKm,
      calories: w.calories,
      avgHeartRate: w.avgHeartRate,
      avgSpeedKmh: w.durationMin && w.distanceKm ? Math.round((w.distanceKm / (w.durationMin / 60)) * 10) / 10 : null,
      notes: null,
      source: "import",
      importId,
      createdAt: now,
      updatedAt: now,
    };
    tx.insert("workoutSessions", session as unknown as Record<string, unknown>);
    result.added.workouts++;
  }

  /* --------------------------- weight --------------------------- */
  if (recordWeight && report.metadata.weightKg !== null && !existingWeights.length) {
    tx.insert("weightEntries", {
      id: newId("w"),
      date,
      time: null,
      weightKg: report.metadata.weightKg,
      source: "import",
      importId,
      note: "From imported daily report",
      createdAt: now,
      updatedAt: now,
    });
    result.added.weight = true;
  }

  await tx.commit();
  return result;
}

/**
 * Remove an import and everything it created. Manually corrected entries from
 * that import are removed too, since they belong to it; manual entries are not.
 */
export async function deleteImport(importId: string): Promise<void> {
  const [sessions, summaries] = await Promise.all([
    selectAll<WorkoutSession>("workoutSessions", { fields: ["importId"], where: (q) => q.eq("import_id", importId) }),
    selectAll<DailyNutritionSummary>("dailyNutritionSummaries", { fields: ["importId"], where: (q) => q.eq("import_id", importId) }),
  ]);
  const tx = new Tx()
    .deleteWhere("foodEntries", { importId })
    .deleteWhere("activityEntries", { importId })
    .deleteWhere("weightEntries", { importId })
    .delete("workoutSessions", sessions.map((s) => s.id))
    .delete("dailyNutritionSummaries", summaries.map((s) => s.id))
    .delete("dailyImports", importId);
  tx.touched.add("workoutSessions");
  tx.touched.add("workoutExercises");
  tx.touched.add("workoutSets");
  await tx.commit();
}
