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
  BodyMeasurement,
  DailyImport,
  DailyNutritionSummary,
  ExerciseDefinition,
  FoodEntry,
  HydrationEntry,
  ISODate,
  SleepEntry,
  SupplementEntry,
  WeightEntry,
  WellnessEntry,
  WorkoutSession,
} from "@/lib/db/types";
import { selectAll, selectById, selectFirst } from "@/lib/cloud/read";
import { Tx, affected } from "@/lib/cloud/tx";
import { NUTRIENT_KEYS } from "@/lib/db/types";
import {
  contentHash,
  reportFingerprint,
  validateReport,
  type ParsedReport,
} from "@/lib/parser";
import { idSequence, nowIso } from "@/lib/utils/ids";
import { currentUserId } from "@/lib/cloud/session";
import { normalizeFoodName } from "@/lib/parser/fingerprint";
import { foodValuesFrom, planFood, projectDay, type ImportMode } from "./plan";

export type { ImportMode } from "./plan";

/**
 * Body measurements, water, sleep, wellness and supplements have no import_id
 * column, so rows created from a report carry this note to tie them to it.
 */
export const importNoteTag = (importId: string) => `Imported from report ${importId}`;
const isImportTag = (note: string | null | undefined) => !!note && note.startsWith("Imported from report ");

export interface DuplicateCheck {
  /** An active import with byte-identical (whitespace-insensitive) text. */
  identical: DailyImport | null;
  /** An active import whose date + entries match, even if formatted differently. */
  sameContent: DailyImport | null;
  /** Active imports for the same date. */
  sameDate: DailyImport[];
  /** Food entries already stored for the date (any source). */
  existingFoodCount: number;
  /** Those entries in full, so the preview can plan updates and day totals. */
  existingFood: FoodEntry[];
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
    date ? selectAll<FoodEntry>("foodEntries", { where: (q) => q.eq("date", date) }) : Promise.resolve([]),
    date ? selectFirst<ActivityEntry>("activityEntries", { where: (q) => q.eq("date", date) }) : Promise.resolve(null),
    date ? selectFirst<WeightEntry>("weightEntries", { where: (q) => q.eq("date", date) }) : Promise.resolve(null),
  ]);
  return {
    identical: identicalList[0] ?? null,
    sameContent: sameContentList[0] ?? null,
    sameDate,
    existingFoodCount: food.length,
    existingFood: food,
    existingManualFoodCount: food.filter((f) => f.source === "manual").length,
    existingActivity,
    existingWeight,
  };
}

/**
 * One import in full: raw text and the report's analysis (details). Read with
 * select * so it also works before the details column exists.
 */
export async function getImport(importId: string): Promise<DailyImport | null> {
  return selectById<DailyImport>("dailyImports", importId);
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
  /** JSON reports: stored records brought up to date with the newer report. */
  updated: { food: number; activity: boolean; weight: boolean };
  skipped: { food: number; workouts: number; activityFields: string[]; correctedFood: number };
  /** JSON reports: body measurements, water, sleep, wellness, supplements saved. */
  extras: string[];
  replacedImports: number;
  removedFood: number;
  /**
   * True when this exact import had already been saved (another device, or a
   * repeated tap): the database skipped every insert, so nothing was added twice.
   */
  alreadySaved?: boolean;
}

/**
 * The name every id of one import is derived from (BUG-008).
 *
 * Two commits of the same report, against the same starting state of the
 * day, by the same user, get the same ids. The database skips inserts whose
 * id already exists, so a second device (or a repeated tap after a lost
 * response) cannot add the day's meals twice. Any difference (text, mode,
 * user, or the imports already on that date) gives different ids, so
 * legitimate re-imports, replace and merge are unaffected.
 */
export function importSeed(o: { userId: string; date: ISODate; contentHash: string; mode: ImportMode; priorImportIds: string[] }): string {
  return ["evolv-import", o.userId, o.date, o.contentHash, o.mode, [...o.priorImportIds].sort().join(",")].join("|");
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
 *
 * JSON reports (Gemini, one message at a time) differ in merge and new:
 * an entry_number already imported for the date updates that entry (unless
 * the user corrected it), and imported activity takes the newer values.
 */
export async function commitImport(opts: CommitOptions): Promise<CommitResult> {
  const { report, rawText, mode, totalsChoice, recordWeight } = opts;
  const validation = validateReport(report);
  if (!validation.canImport) {
    throw new ImportBlockedError(validation.errors.map((e) => e.message).join(" "));
  }
  const date = report.metadata.date!;
  const now = nowIso();
  const [userId, priorImports] = await Promise.all([
    currentUserId(),
    selectAll<DailyImport>("dailyImports", { fields: ["status"], where: (q) => q.eq("date", date) }),
  ]);
  const newId = idSequence(importSeed({ userId, date, contentHash: contentHash(rawText), mode, priorImportIds: priorImports.map((i) => i.id) }));
  const importId = newId("imp");
  const included = report.entries.filter((e) => e.include);
  const workouts = report.workouts.filter((w) => w.include);

  const result: CommitResult = {
    importId,
    date,
    added: { food: 0, workouts: 0, activity: false, weight: false },
    updated: { food: 0, activity: false, weight: false },
    skipped: { food: 0, workouts: 0, activityFields: [], correctedFood: 0 },
    extras: [],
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

  const isJson = report.format === "json";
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
  const plan = planFood({ entries: report.entries, existing: existingFood, mode, byEntryNumber: isJson });
  // Inserted first so the rows below can reference it.
  const v = validateReport(report, isJson ? { dayEntries: projectDay(existingFood, plan) } : {});
  const importRecord: DailyImport = {
    id: importId,
    date,
    rawText,
    contentHash: contentHash(rawText),
    fingerprint: reportFingerprint(date, included),
    parserVersion: report.parserVersion,
    metadata: { ...report.metadata, ...(isJson ? { format: "json" as const, reportType: report.reportType ?? null } : {}) },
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
    details: report.details ?? null,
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
  let order = existingFood.reduce((m, f) => Math.max(m, f.order), -1) + 1;
  const foodRows: FoodEntry[] = [];
  for (const { entry: e, action } of plan) {
    switch (action.kind) {
      case "insert":
        foodRows.push({
          id: newId("food"),
          date,
          order: order++,
          entryNumber: e.entryNumber,
          ...foodValuesFrom(e),
          source: "import",
          importId,
          corrected: false,
          correctedFields: [],
          original: null,
          createdAt: now,
          updatedAt: now,
        });
        break;
      case "update":
        // The entry now reflects (and belongs to) the newest report.
        tx.update("foodEntries", action.existing.id, { ...foodValuesFrom(e), importId }, action.existing.updatedAt);
        result.updated.food++;
        break;
      case "keep-corrected":
        result.skipped.food++;
        result.skipped.correctedFood++;
        break;
      default:
        result.skipped.food++;
    }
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
      // Text reports fill blank fields only. JSON reports arrive through the
      // day, so imported values take the newer reading, except fields the
      // user corrected or values entered by hand.
      const latestWins = isJson && existingActivity.source === "import";
      const patch: Partial<ActivityEntry> = {};
      let filled = false;
      for (const [k, val] of Object.entries(a) as [keyof typeof a, number | null][]) {
        if (val === null || existingActivity[k] === val) continue;
        if (existingActivity[k] === null) {
          (patch as Record<string, number>)[k] = val;
          filled = true;
        } else if (latestWins && !existingActivity.correctedFields.includes(k)) {
          (patch as Record<string, number>)[k] = val;
          result.updated.activity = true;
        } else result.skipped.activityFields.push(k);
      }
      if (Object.keys(patch).length) {
        tx.update("activityEntries", existingActivity.id, latestWins ? { ...patch, importId } : patch, existingActivity.updatedAt);
        result.added.activity = filled;
      }
    }
  }

  /* -------------------------- workouts -------------------------- */
  const library = workouts.some((w) => w.exercises?.length) ? await selectAll<ExerciseDefinition>("exerciseLibrary", { fields: ["name"] }) : [];
  const libraryId = new Map(library.map((x) => [x.name.trim().toLowerCase(), x.id]));
  for (const w of workouts) {
    const sameStats = (s: WorkoutSession) => s.type === w.type && s.durationMin === w.durationMin && s.distanceKm === w.distanceKm;
    const sameNamed = (s: WorkoutSession) => !!w.startTime && s.startTime === w.startTime && normalizeFoodName(s.name) === normalizeFoodName(w.name);
    if ((mode === "merge" || (isJson && mode === "new")) && existingSessions.some((s) => sameStats(s) || sameNamed(s))) {
      result.skipped.workouts++;
      continue;
    }
    const session: WorkoutSession = {
      id: newId("ws"),
      date,
      startTime: w.startTime ?? null,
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
    (w.exercises ?? []).forEach((ex, i) => {
      const exId = newId("wx");
      tx.insert("workoutExercises", {
        id: exId,
        sessionId: session.id,
        exerciseId: libraryId.get(ex.name.trim().toLowerCase()) ?? null,
        name: ex.name,
        muscleGroup: ex.muscleGroup,
        order: i,
        notes: null,
        createdAt: now,
        updatedAt: now,
      });
      tx.insert(
        "workoutSets",
        ex.sets.map((set, n) => ({
          id: newId("set"),
          sessionId: session.id,
          workoutExerciseId: exId,
          setNumber: n + 1,
          reps: set.reps,
          weightKg: set.weightKg,
          restSec: null,
          notes: null,
          createdAt: now,
          updatedAt: now,
        })),
      );
    });
  }

  /* --------------------------- weight --------------------------- */
  const weightTime = report.extras?.weightTime ?? null;
  if (recordWeight && report.metadata.weightKg !== null && !existingWeights.length) {
    tx.insert("weightEntries", {
      id: newId("w"),
      date,
      time: weightTime,
      weightKg: report.metadata.weightKg,
      source: "import",
      importId,
      note: "From imported daily report",
      createdAt: now,
      updatedAt: now,
    });
    result.added.weight = true;
  } else if (recordWeight && isJson && report.metadata.weightKg !== null) {
    // Gemini corrected a weigh-in it reported earlier the same day.
    const prev = existingWeights.find((w) => w.source === "import");
    if (prev && existingWeights.length === 1 && prev.weightKg !== report.metadata.weightKg) {
      tx.update("weightEntries", prev.id, { weightKg: report.metadata.weightKg, time: weightTime ?? prev.time, importId }, prev.updatedAt);
      result.updated.weight = true;
    }
  }

  /* ---------------------------- extras ---------------------------- */
  if (report.extras) await addExtras(tx, report, date, importId, now, result, newId);

  const results = await tx.commit();
  if (affected(results, "dailyImports", "insert") === 0) {
    // The import row already existed: an identical commit won the race.
    result.alreadySaved = true;
    result.added = { food: 0, workouts: 0, activity: false, weight: false };
    result.updated = { food: 0, activity: false, weight: false };
  }
  return result;
}

/**
 * Body measurements, water, sleep, wellness and supplements from a JSON report.
 * Each is "latest wins" for rows a report created; rows entered by hand are
 * never overwritten (wellness, one row per day, only has its blanks filled).
 */
async function addExtras(tx: Tx, report: ParsedReport, date: ISODate, importId: string, now: string, result: CommitResult, newId: (kind: string) => string) {
  const x = report.extras!;
  const tag = importNoteTag(importId);
  const onDate = <T>(table: "bodyMeasurements" | "hydrationEntries" | "sleepEntries" | "wellnessEntries" | "supplementEntries", want: boolean) =>
    want ? selectAll<T>(table, { where: (q) => q.eq("date", date) }) : Promise.resolve([] as T[]);
  const [measurements, water, sleep, wellness, supplements] = await Promise.all([
    onDate<BodyMeasurement>("bodyMeasurements", !!x.bodyMeasurements),
    onDate<HydrationEntry>("hydrationEntries", x.hydrationMl !== null),
    onDate<SleepEntry>("sleepEntries", !!x.sleep),
    onDate<WellnessEntry>("wellnessEntries", !!x.wellness),
    onDate<SupplementEntry>("supplementEntries", x.supplements.length > 0),
  ]);
  const nonNull = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null)) as Partial<T>;

  if (x.bodyMeasurements) {
    const prev = measurements.find((m) => m.source === "import");
    if (prev) tx.update("bodyMeasurements", prev.id, { ...nonNull(x.bodyMeasurements), note: tag }, prev.updatedAt);
    else tx.insert("bodyMeasurements", { id: newId("bm"), date, ...x.bodyMeasurements, source: "import", note: tag, createdAt: now, updatedAt: now });
    result.extras.push("body measurements");
  }

  if (x.hydrationMl !== null) {
    // Gemini reports the day's water so far: one imported row holds the latest total.
    const prev = water.filter((w) => w.source === "import");
    if (!(prev.length === 1 && prev[0].amountMl === x.hydrationMl)) {
      tx.delete("hydrationEntries", prev.map((w) => w.id));
      tx.insert("hydrationEntries", { id: newId("h2o"), date, time: null, amountMl: x.hydrationMl, source: "import", note: tag, createdAt: now, updatedAt: now });
      result.extras.push("water");
    }
  }

  if (x.sleep) {
    const prev = sleep.find((s) => s.source === "import");
    if (prev) tx.update("sleepEntries", prev.id, { ...x.sleep, note: tag }, prev.updatedAt);
    else tx.insert("sleepEntries", { id: newId("slp"), date, ...x.sleep, source: "import", note: tag, createdAt: now, updatedAt: now });
    result.extras.push("sleep");
  }

  if (x.wellness) {
    const prev = wellness[0];
    if (!prev) {
      tx.insert("wellnessEntries", { id: newId("wel"), date, ...x.wellness, note: tag, createdAt: now, updatedAt: now });
      result.extras.push("wellness");
    } else {
      const fromReport = isImportTag(prev.note);
      const patch = Object.fromEntries(
        Object.entries(nonNull(x.wellness)).filter(([k, v]) => (fromReport ? prev[k as keyof typeof x.wellness] !== v : prev[k as keyof typeof x.wellness] === null)),
      );
      if (Object.keys(patch).length) {
        tx.update("wellnessEntries", prev.id, fromReport ? { ...patch, note: tag } : patch, prev.updatedAt);
        result.extras.push("wellness");
      }
    }
  }

  const fresh = x.supplements.filter((s) => !supplements.some((p) => p.name.trim().toLowerCase() === s.name.trim().toLowerCase() && (p.time ?? null) === s.time));
  if (fresh.length) {
    tx.insert("supplementEntries", fresh.map((s) => ({ id: newId("sup"), date, ...s, note: tag, createdAt: now, updatedAt: now })));
    result.extras.push(`${fresh.length} supplement${fresh.length > 1 ? "s" : ""}`);
  }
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
  const tag = importNoteTag(importId);
  const tx = new Tx()
    .deleteWhere("foodEntries", { importId })
    .deleteWhere("bodyMeasurements", { note: tag })
    .deleteWhere("hydrationEntries", { note: tag })
    .deleteWhere("sleepEntries", { note: tag })
    .deleteWhere("wellnessEntries", { note: tag })
    .deleteWhere("supplementEntries", { note: tag })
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
