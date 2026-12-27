/**
 * EVOLV repositories — every read and write of health records goes through
 * these functions (and src/lib/import/persist.ts for report imports).
 *
 * Storage is the Supabase cloud database. Reads use RLS-protected queries;
 * writes are atomic batches (see Tx). Validation and business rules live
 * here, unchanged from v1, so the UI never talks to the database directly.
 */
import type {
  ActivityEntry,
  AppSettings,
  BodyMeasurement,
  DailyNutritionSummary,
  ExerciseDefinition,
  FoodEntry,
  GoalTargets,
  GoalVersion,
  ISODate,
  NutrientKey,
  NutrientValues,
  UserProfile,
  WeightEntry,
  WorkoutExercise,
  WorkoutSession,
  WorkoutSet,
} from "./types";
import { V3_MEASUREMENT_KEYS } from "./types";
import { newId, nowIso } from "@/lib/utils/ids";
import { isISODate } from "@/lib/utils/dates";
import { ValidationError } from "@/lib/cloud/errors";
import { countRows, selectAll, selectById, selectFirst } from "@/lib/cloud/read";
import { Tx } from "@/lib/cloud/tx";

export { ValidationError };

/* ----------------------------------------------------------------- helpers */

function assertDate(d: string, label = "Date") {
  if (!isISODate(d)) throw new ValidationError(`${label} must be a valid date.`);
}

function assertNonNegative(v: number | null | undefined, label: string) {
  if (v === null || v === undefined) return;
  if (!Number.isFinite(v) || v < 0) {
    throw new ValidationError(`${label} must be a non-negative number.`);
  }
}

function assertText(v: string | null | undefined, label: string, max = 2000) {
  if (v != null && v.length > max) throw new ValidationError(`${label} is too long (max ${max.toLocaleString("en-IN")} characters).`);
}

/* ----------------------------------------------------------------- profile */

export async function getProfile(): Promise<UserProfile | null> {
  return selectFirst<UserProfile>("userProfiles");
}

export async function getSettings(): Promise<AppSettings | null> {
  return selectFirst<AppSettings>("applicationSettings");
}

export async function updateProfile(patch: Partial<Omit<UserProfile, "id" | "createdAt">>): Promise<void> {
  if (patch.heightCm !== undefined && patch.heightCm !== null) {
    if (patch.heightCm < 100 || patch.heightCm > 250) {
      throw new ValidationError("Height must be between 100 and 250 cm.");
    }
  }
  if (patch.dateOfBirth) assertDate(patch.dateOfBirth, "Date of birth");
  if (patch.ageYears !== undefined && patch.ageYears !== null) {
    if (patch.ageYears < 10 || patch.ageYears > 110) {
      throw new ValidationError("Age must be between 10 and 110.");
    }
  }
  assertText(patch.displayName, "Name", 120);
  const profile = await getProfile();
  if (!profile) throw new ValidationError("Your profile has not been set up yet.");
  const { updatedAt: _ignored, ...fields } = patch as Partial<UserProfile>;
  void _ignored;
  await new Tx().update("userProfiles", profile.id, fields).commit();
}

/* ------------------------------------------------------------------- goals */

export async function listGoalVersions(): Promise<GoalVersion[]> {
  return selectAll<GoalVersion>("goalVersions", { order: [["effectiveFrom", "asc"]] });
}

export function validateGoalTargets(t: GoalTargets) {
  const required: (keyof GoalTargets)[] = ["calories", "protein", "carbs", "fat", "fiber"];
  for (const k of required) {
    const v = t[k];
    if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) {
      throw new ValidationError(`${k} target must be a positive number.`);
    }
  }
  for (const k of Object.keys(t) as (keyof GoalTargets)[]) {
    assertNonNegative(t[k] as number | null, k);
  }
}

/**
 * Save targets effective from a date. A version already starting on that
 * date is updated in place; otherwise a new version is inserted. Earlier
 * versions are untouched, so past days keep the targets that applied then.
 */
export async function saveGoalVersion(targets: GoalTargets, effectiveFrom: ISODate, note: string | null): Promise<string> {
  assertDate(effectiveFrom, "Effective date");
  validateGoalTargets(targets);
  const existing = await selectFirst<GoalVersion>("goalVersions", { where: (q) => q.eq("effective_from", effectiveFrom) });
  if (existing) {
    await new Tx().update("goalVersions", existing.id, { ...targets, note }).commit();
    return existing.id;
  }
  const id = newId("goal");
  const now = nowIso();
  await new Tx()
    .insert("goalVersions", { ...targets, id, effectiveFrom, note, source: "manual", createdAt: now, updatedAt: now })
    .commit();
  return id;
}

export async function deleteGoalVersion(id: string): Promise<void> {
  const count = await countRows("goalVersions");
  if (count <= 1) {
    throw new ValidationError("At least one set of targets must remain.");
  }
  await new Tx().delete("goalVersions", id).commit();
}

/* ---------------------------------------------------------------- settings */

export async function updateSettings(patch: Partial<Omit<AppSettings, "id" | "createdAt">>): Promise<void> {
  const settings = await getSettings();
  if (!settings) throw new ValidationError("Your settings have not been set up yet.");
  const { updatedAt: _ignored, ...fields } = patch as Partial<AppSettings>;
  void _ignored;
  await new Tx().update("applicationSettings", settings.id, fields).commit();
}

/* -------------------------------------------------------------------- food */

export type FoodInput = Pick<
  FoodEntry,
  "date" | "time" | "mealCategory" | "mealLabel" | "mealName" | "description" | "quantity" | "brand" | "foodScore" | "foodScoreScale" | "notes"
> &
  NutrientValues;

const NUTRIENT_FIELDS = ["calories", "protein", "carbs", "fat", "fiber"] as const;

function validateFood(input: Partial<FoodInput>) {
  if (input.date !== undefined) assertDate(input.date);
  if (input.mealName !== undefined && !input.mealName.trim()) {
    throw new ValidationError("Meal name is required.");
  }
  if (input.time !== undefined && input.time !== null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(input.time)) {
    throw new ValidationError("Time must be in HH:mm format.");
  }
  for (const k of NUTRIENT_FIELDS) assertNonNegative(input[k], k);
  if (input.calories != null && input.calories > 10000) {
    throw new ValidationError("Calories for a single entry look implausible (over 10,000 kcal).");
  }
  assertText(input.mealName, "Meal name", 500);
  assertText(input.description, "Description");
  assertText(input.notes, "Notes");
}

async function nextFoodOrder(date: ISODate): Promise<number> {
  const last = await selectFirst<FoodEntry>("foodEntries", {
    fields: ["order"],
    where: (q) => q.eq("date", date),
    order: [["order", "desc"]],
  });
  return last ? last.order + 1 : 0;
}

export async function addFoodEntry(input: FoodInput, opts: { approximateFields?: NutrientKey[] } = {}): Promise<string> {
  validateFood(input);
  const now = nowIso();
  const id = newId("food");
  const order = await nextFoodOrder(input.date);
  await new Tx()
    .insert("foodEntries", {
      ...input,
      id,
      order,
      entryNumber: null,
      approximateFields: opts.approximateFields ?? [],
      source: "manual",
      importId: null,
      corrected: false,
      correctedFields: [],
      original: null,
      createdAt: now,
      updatedAt: now,
    })
    .commit();
  return id;
}

const TRACKED_FOOD_FIELDS: (keyof FoodInput)[] = [
  "date",
  "time",
  "mealCategory",
  "mealName",
  "description",
  "quantity",
  "brand",
  "foodScore",
  ...NUTRIENT_FIELDS,
];

/**
 * Update a food entry. For imported entries the first correction snapshots
 * the original values and the record is flagged as manually corrected, so
 * provenance survives edits. The write is rejected if another device changed
 * the entry after it was read (pass `expectUpdatedAt` from the form to also
 * catch changes made while the form was open).
 */
export async function updateFoodEntry(id: string, patch: Partial<FoodInput>, expectUpdatedAt?: string): Promise<void> {
  validateFood(patch);
  const current = await selectById<FoodEntry>("foodEntries", id);
  if (!current) throw new ValidationError("That food entry no longer exists.");
  const changed = TRACKED_FOOD_FIELDS.filter(
    (k) => k in patch && (patch as Record<string, unknown>)[k] !== (current as unknown as Record<string, unknown>)[k],
  );
  const update: Partial<FoodEntry> = { ...patch };
  if (current.source !== "manual" && changed.length) {
    update.corrected = true;
    update.correctedFields = Array.from(new Set([...current.correctedFields, ...changed]));
    if (!current.original) {
      const snapshot: Partial<FoodEntry> = {};
      for (const k of TRACKED_FOOD_FIELDS) {
        (snapshot as Record<string, unknown>)[k] = (current as unknown as Record<string, unknown>)[k];
      }
      update.original = snapshot;
    }
    // A corrected value is no longer the report's approximation.
    update.approximateFields = current.approximateFields.filter((f) => !changed.includes(f as keyof FoodInput));
  }
  await new Tx().update("foodEntries", id, update, expectUpdatedAt ?? current.updatedAt).commit();
}

export async function deleteFoodEntry(id: string): Promise<void> {
  await new Tx().delete("foodEntries", id).commit();
}

/* ---------------------------------------------------------------- summaries */

export async function setReportedTotalsOverride(date: ISODate, totals: NutrientValues, importId: string | null) {
  assertDate(date);
  const existing = await selectFirst<DailyNutritionSummary>("dailyNutritionSummaries", { where: (q) => q.eq("date", date) });
  const tx = new Tx();
  if (existing) {
    tx.update("dailyNutritionSummaries", existing.id, { totals, importId });
  } else {
    const now = nowIso();
    tx.insert("dailyNutritionSummaries", { id: newId("sum"), date, mode: "reported", totals, importId, createdAt: now, updatedAt: now });
  }
  await tx.commit();
}

export async function clearTotalsOverride(date: ISODate) {
  await new Tx().deleteWhere("dailyNutritionSummaries", { date }).commit();
}

/* ---------------------------------------------------------------- activity */

export type ActivityInput = Pick<
  ActivityEntry,
  "moveCalories" | "moveGoal" | "exerciseMinutes" | "exerciseGoal" | "standHours" | "standGoal" | "steps" | "distanceKm" | "notes"
>;

const ACTIVITY_FIELDS: (keyof ActivityInput)[] = [
  "moveCalories",
  "moveGoal",
  "exerciseMinutes",
  "exerciseGoal",
  "standHours",
  "standGoal",
  "steps",
  "distanceKm",
];

function validateActivity(a: Partial<ActivityInput>) {
  for (const k of ACTIVITY_FIELDS) assertNonNegative(a[k] as number | null, k);
  if (a.standHours != null && a.standHours > 24) {
    throw new ValidationError("Stand hours cannot exceed 24.");
  }
  if (a.exerciseMinutes != null && a.exerciseMinutes > 1440) {
    throw new ValidationError("Exercise minutes cannot exceed 1,440 in a day.");
  }
  assertText(a.notes, "Notes");
}

/** Create or edit the single activity record for a day (manual entry). */
export async function saveActivityForDate(date: ISODate, input: Partial<ActivityInput>, expectUpdatedAt?: string) {
  assertDate(date);
  validateActivity(input);
  const existing = await selectFirst<ActivityEntry>("activityEntries", { where: (q) => q.eq("date", date) });
  const tx = new Tx();
  if (existing) {
    const changed = ACTIVITY_FIELDS.filter((k) => k in input && input[k] !== existing[k]);
    const update: Partial<ActivityEntry> = { ...input };
    if (existing.source !== "manual" && changed.length) {
      update.corrected = true;
      update.correctedFields = Array.from(new Set([...existing.correctedFields, ...changed]));
    }
    tx.update("activityEntries", existing.id, update, expectUpdatedAt ?? existing.updatedAt);
  } else {
    const now = nowIso();
    tx.insert("activityEntries", {
      id: newId("act"),
      date,
      moveCalories: null,
      moveGoal: null,
      exerciseMinutes: null,
      exerciseGoal: null,
      standHours: null,
      standGoal: null,
      steps: null,
      distanceKm: null,
      notes: null,
      ...input,
      source: "manual",
      importId: null,
      corrected: false,
      correctedFields: [],
      createdAt: now,
      updatedAt: now,
    });
  }
  await tx.commit();
}

export async function deleteActivity(id: string) {
  await new Tx().delete("activityEntries", id).commit();
}

/* -------------------------------------------------------------------- body */

export async function addWeight(date: ISODate, weightKg: number, note: string | null = null, time: string | null = null) {
  assertDate(date);
  if (!Number.isFinite(weightKg) || weightKg < 25 || weightKg > 350) {
    throw new ValidationError("Weight must be between 25 and 350 kg.");
  }
  assertText(note, "Note");
  const now = nowIso();
  const id = newId("w");
  await new Tx()
    .insert("weightEntries", { id, date, time, weightKg, source: "manual", importId: null, note, createdAt: now, updatedAt: now })
    .commit();
  return id;
}

export async function updateWeight(id: string, patch: Partial<Pick<WeightEntry, "date" | "weightKg" | "note" | "time">>, expectUpdatedAt?: string) {
  if (patch.date) assertDate(patch.date);
  if (patch.weightKg !== undefined && (patch.weightKg < 25 || patch.weightKg > 350)) {
    throw new ValidationError("Weight must be between 25 and 350 kg.");
  }
  assertText(patch.note, "Note");
  await new Tx().update("weightEntries", id, patch, expectUpdatedAt).commit();
}

export async function deleteWeight(id: string) {
  await new Tx().delete("weightEntries", id).commit();
}

export type MeasurementInput = Omit<BodyMeasurement, "id" | "createdAt" | "updatedAt" | "source">;

function validateMeasurement(m: Partial<MeasurementInput>) {
  if (m.date) assertDate(m.date);
  for (const k of ["waistCm", "chestCm", "armCm", "thighCm", "hipCm", ...V3_MEASUREMENT_KEYS] as const) {
    const v = m[k];
    if (v != null && (v < 10 || v > 300)) throw new ValidationError(`${k} must be between 10 and 300 cm.`);
  }
  if (m.bodyFatPct != null && (m.bodyFatPct < 2 || m.bodyFatPct > 70)) {
    throw new ValidationError("Body fat must be between 2% and 70%.");
  }
  assertText(m.note, "Note");
}

export async function addMeasurement(m: MeasurementInput) {
  validateMeasurement(m);
  const values = [m.waistCm, m.chestCm, m.armCm, m.thighCm, m.hipCm, m.bodyFatPct, ...V3_MEASUREMENT_KEYS.map((k) => m[k])];
  if (values.every((v) => v == null)) {
    throw new ValidationError("Enter at least one measurement.");
  }
  const now = nowIso();
  const id = newId("m");
  await new Tx().insert("bodyMeasurements", { ...m, id, source: "manual", createdAt: now, updatedAt: now }).commit();
  return id;
}

export async function updateMeasurement(id: string, patch: Partial<MeasurementInput>, expectUpdatedAt?: string) {
  validateMeasurement(patch);
  await new Tx().update("bodyMeasurements", id, patch, expectUpdatedAt).commit();
}

export async function deleteMeasurement(id: string) {
  await new Tx().delete("bodyMeasurements", id).commit();
}

/* ---------------------------------------------------------------- workouts */

export interface SetDraft {
  reps: number | null;
  weightKg: number | null;
  restSec: number | null;
  notes: string | null;
}

export interface ExerciseDraft {
  exerciseId: string | null;
  name: string;
  muscleGroup: string | null;
  notes: string | null;
  sets: SetDraft[];
}

export type SessionDraft = Omit<WorkoutSession, "id" | "createdAt" | "updatedAt" | "source" | "importId"> & {
  exercises: ExerciseDraft[];
};

function validateSession(s: SessionDraft) {
  assertDate(s.date);
  if (!s.name.trim()) throw new ValidationError("Workout name is required.");
  for (const k of ["durationMin", "distanceKm", "calories", "avgHeartRate", "avgSpeedKmh"] as const) {
    assertNonNegative(s[k], k);
  }
  assertText(s.notes, "Notes");
  s.exercises.forEach((ex, i) => {
    if (!ex.name.trim()) throw new ValidationError(`Exercise ${i + 1} needs a name.`);
    ex.sets.forEach((set, j) => {
      assertNonNegative(set.reps, `Set ${j + 1} reps`);
      assertNonNegative(set.weightKg, `Set ${j + 1} weight`);
      if (set.reps != null && !Number.isInteger(set.reps)) {
        throw new ValidationError(`Set ${j + 1} of ${ex.name}: reps must be a whole number.`);
      }
    });
  });
}

/** Write a session with its exercises and sets atomically. Pass `id` to replace an existing one. */
export async function saveWorkoutSession(draft: SessionDraft, id?: string, expectUpdatedAt?: string): Promise<string> {
  validateSession(draft);
  const now = nowIso();
  const sessionId = id ?? newId("ws");
  const { exercises, ...sessionFields } = draft;
  const tx = new Tx();
  const existing = id ? await selectById<WorkoutSession>("workoutSessions", id) : null;
  if (id && !existing) throw new ValidationError("That workout no longer exists — it may have been deleted on another device.");
  if (existing) {
    tx.update("workoutSessions", sessionId, sessionFields, expectUpdatedAt);
    // Sets go with their exercises (ON DELETE CASCADE).
    tx.deleteWhere("workoutExercises", { sessionId });
    tx.touched.add("workoutSets");
  } else {
    const session: WorkoutSession = { ...sessionFields, id: sessionId, source: "manual", importId: null, createdAt: now, updatedAt: now };
    tx.insert("workoutSessions", session as unknown as Record<string, unknown>);
  }
  const exRows: WorkoutExercise[] = [];
  const setRows: WorkoutSet[] = [];
  exercises.forEach((ex, i) => {
    const exId = newId("we");
    exRows.push({ id: exId, sessionId, exerciseId: ex.exerciseId, name: ex.name.trim(), muscleGroup: ex.muscleGroup, order: i, notes: ex.notes, createdAt: now, updatedAt: now });
    ex.sets.forEach((s, j) =>
      setRows.push({ id: newId("set"), sessionId, workoutExerciseId: exId, setNumber: j + 1, reps: s.reps, weightKg: s.weightKg, restSec: s.restSec, notes: s.notes, createdAt: now, updatedAt: now }),
    );
  });
  tx.insert("workoutExercises", exRows as unknown as Record<string, unknown>[]);
  tx.insert("workoutSets", setRows as unknown as Record<string, unknown>[]);
  await tx.commit();
  return sessionId;
}

export async function deleteWorkoutSession(id: string) {
  const tx = new Tx().delete("workoutSessions", id);
  tx.touched.add("workoutExercises");
  tx.touched.add("workoutSets");
  await tx.commit();
}

export async function saveExerciseDefinition(def: Pick<ExerciseDefinition, "name" | "muscleGroup" | "equipment" | "category">, id?: string) {
  const name = def.name.trim();
  if (!name) throw new ValidationError("Exercise name is required.");
  assertText(name, "Exercise name", 200);
  const lib = await selectAll<ExerciseDefinition>("exerciseLibrary", { fields: ["name"] });
  const clash = lib.find((e) => e.name.toLowerCase() === name.toLowerCase() && e.id !== id);
  if (clash) throw new ValidationError(`“${name}” is already in the library.`);
  if (id) {
    await new Tx().update("exerciseLibrary", id, { ...def, name }).commit();
    return id;
  }
  const newIdValue = newId("ex");
  const now = nowIso();
  await new Tx().insert("exerciseLibrary", { ...def, name, id: newIdValue, builtIn: false, createdAt: now, updatedAt: now }).commit();
  return newIdValue;
}

export async function deleteExerciseDefinition(id: string) {
  // Logged workouts keep the exercise name; the link is cleared by the
  // database (ON DELETE SET NULL), so history is not lost.
  const tx = new Tx().delete("exerciseLibrary", id);
  tx.touched.add("workoutExercises");
  await tx.commit();
}
