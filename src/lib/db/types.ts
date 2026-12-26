import type { FitnessGoal, FitnessProfile } from "@/lib/profile/profile";
import type { FoodDietFlags, NutrientProfile, PortionDef } from "@/lib/nutrition/types";
import type { RecipeVersion } from "@/lib/nutrition/recipe";
import type { SetKind } from "@/lib/training/overload";
import type { PlannedDay, PlannerInput, SplitKind } from "@/lib/training/planner";
import type { Habit, HabitLog } from "@/lib/habits/habits";
import type { InsightFeedback } from "@/lib/intelligence/engine";
import type { Scenario } from "@/lib/simulator/simulator";
/**
 * EVOLV domain types.
 *
 * Conventions
 * - `date` fields are local calendar days as "yyyy-MM-dd" strings. EVOLV is a
 *   personal journal: a meal eaten on 25 Nov in Kolkata belongs to 25 Nov,
 *   regardless of UTC. Stored as PostgreSQL DATE; strings sort correctly.
 * - `id` is a UUID (records migrated from v1 keep the UUID part of their id).
 * - `createdAt` / `updatedAt` are ISO-8601 instants.
 * - Nutritional numbers are `number | null`. `null` means "not supplied" and
 *   is never treated as zero by analytics.
 */

export type ISODate = string; // yyyy-MM-dd
export type ISOTimestamp = string; // full ISO instant

/** Where a record came from. Drives provenance badges throughout the UI. */
export type RecordSource =
  | "import" // parsed from a pasted daily report
  | "manual" // entered by hand in EVOLV
  | "profile" // created from profile setup
  | "backup" // restored from a backup file (original source is preserved where possible)
  /**
   * Display only: a value read from Apple Health (health_* tables, written by
   * EVOLV Sync). Never stored in EVOLV's own tables; the database rejects it there.
   */
  | "apple_health";

export interface Timestamps {
  createdAt: ISOTimestamp;
  updatedAt: ISOTimestamp;
}

/* ----------------------------------------------------------------- profile */

export type Sex = "male" | "female" | "other";
export type ActivityLevel =
  | "sedentary"
  | "light"
  | "moderate"
  | "very"
  | "extra";
export type ExperienceLevel = "beginner" | "intermediate" | "advanced";

export interface UserProfile extends Timestamps {
  id: string;
  displayName: string | null;
  dateOfBirth: ISODate | null;
  /** Used only when date of birth is absent. */
  ageYears: number | null;
  sex: Sex | null;
  heightCm: number | null;
  primaryGoal: string;
  secondaryGoals: string[];
  activityDevice: string | null;
  country: string | null;
  timezone: string;
  currency: string;
  fitnessExperience: ExperienceLevel | null;
  activityLevel: ActivityLevel | null;
  dietaryPreferences: string | null;
  foodAllergies: string | null;
  foodRestrictions: string | null;
  workoutPreferences: string | null;
  targetTimeline: string | null;
  /** User-supplied maintenance estimate (kcal/day), overrides formula estimates. */
  maintenanceCaloriesOverride: number | null;
  /** V3 fitness profile (validated by src/lib/profile); empty for V2 records. */
  fitness?: Partial<FitnessProfile>;
}

/* ------------------------------------------------------------------- goals */

export interface GoalTargets {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber: number;
  steps: number | null;
  moveCalories: number | null;
  exerciseMinutes: number | null;
  standHours: number | null;
  targetWeightKg: number | null;
  targetWaistCm: number | null;
}

/**
 * A goal version applies from `effectiveFrom` (inclusive) until the next
 * version's `effectiveFrom`. Historical analytics use the version that was
 * in force on each day, so changing targets never rewrites the past.
 */
export interface GoalVersion extends Timestamps, GoalTargets {
  id: string;
  effectiveFrom: ISODate;
  note: string | null;
  source: RecordSource;
}

/* ----------------------------------------------------------------- imports */

export type MealCategory =
  | "breakfast"
  | "morning_snack"
  | "lunch"
  | "evening_snack"
  | "dinner"
  | "other";

export const MEAL_CATEGORIES: MealCategory[] = [
  "breakfast",
  "morning_snack",
  "lunch",
  "evening_snack",
  "dinner",
  "other",
];

export const NUTRIENT_KEYS = [
  "calories",
  "protein",
  "carbs",
  "fat",
  "fiber",
] as const;
export type NutrientKey = (typeof NUTRIENT_KEYS)[number];

export type NutrientValues = Record<NutrientKey, number | null>;

export interface ReportMetadata {
  date: ISODate | null;
  dayOfWeek: string | null;
  timezone: string | null;
  goal: string | null;
  weightKg: number | null;
  heightCm: number | null;
  /** "json" for structured Gemini reports; absent for text reports. */
  format?: "text" | "json";
  /** The JSON report's report_type, e.g. "meal_log". */
  reportType?: string | null;
}

export interface DailyImport extends Timestamps {
  id: string;
  date: ISODate;
  /** Original pasted text, kept verbatim for audit. */
  rawText: string;
  /** Hash of whitespace-normalised raw text. Identical pastes share it. */
  contentHash: string;
  /** Hash of date + entry signatures. Catches re-formatted copies of the same day. */
  fingerprint: string;
  parserVersion: string;
  metadata: ReportMetadata;
  /** Totals exactly as printed in the report (never modified). */
  reportedTotals: NutrientValues;
  reportedTargets: NutrientValues;
  /** Totals computed from parsed entries at import time (for audit). */
  calculatedTotals: NutrientValues;
  energyBalanceText: string | null;
  energyBalanceKcal: number | null;
  notes: string[];
  uncertainties: string[];
  warnings: string[];
  status: "active" | "replaced";
  replacedById: string | null;
  mode: "new" | "replace" | "merge";
  /** The report's own analysis (JSON reports). Absent for text reports and older rows. */
  details?: ImportDetails | null;
}

export interface Range {
  min: number | null;
  max: number | null;
}

/** One row of the report's per-meal table for the whole day. */
export interface MealRow extends NutrientValues {
  entryNumber: number | null;
  mealCategory: MealCategory | null;
  meal: string;
  time: string | null;
}

/** What a structured report says beyond the records EVOLV stores. Reference only. */
export interface ImportDetails {
  dayLabel: string | null;
  reportTime: string | null;
  /** Consumed − target as the report states it: negative = under target, positive = over. */
  variance: NutrientValues | null;
  mealRows: MealRow[];
  weighIn: {
    previousKg: number | null;
    previousDate: ISODate | null;
    baselineKg: number | null;
    deltaFromPreviousKg: number | null;
    deltaFromBaselineKg: number | null;
  } | null;
  energy: {
    bmrKcal: Range | null;
    tdeeKcal: Range | null;
    netKcal: Range | null;
    balanceType: "deficit" | "surplus" | "maintenance" | null;
  } | null;
  awards: string[];
  insights: { strengths: string[]; watchouts: string[]; nextSteps: string[] };
  clarificationQuestion: string | null;
}

/**
 * Per-day override that says which totals represent the day.
 * Only stored when the user chose the report's own totals over the sum of
 * entries; otherwise totals are always derived from food entries.
 */
export interface DailyNutritionSummary extends Timestamps {
  id: string;
  date: ISODate;
  mode: "reported";
  totals: NutrientValues;
  importId: string | null;
}

/* -------------------------------------------------------------------- food */

export interface FoodEntry extends Timestamps, NutrientValues {
  id: string;
  date: ISODate;
  /** "HH:mm" 24h local time, or null when not supplied. */
  time: string | null;
  /** Position within the report / day, used when time is missing. */
  order: number;
  entryNumber: number | null;
  mealCategory: MealCategory;
  /** Original meal label, e.g. "Post-workout". */
  mealLabel: string | null;
  mealName: string;
  description: string | null;
  quantity: string | null;
  brand: string | null;
  foodScore: number | null;
  foodScoreScale: number | null;
  /** Nutrient fields that the report marked as approximate (~, approx, ranges). */
  approximateFields: string[];
  source: RecordSource;
  importId: string | null;
  /** True once a user edited an imported record. */
  corrected: boolean;
  correctedFields: string[];
  /** Snapshot of values as first recorded, kept when a record is corrected. */
  original: Partial<FoodEntry> | null;
  notes: string | null;
  /** Food breakdown from a structured report. Absent for manual and text-imported entries. */
  details?: FoodDetails | null;
}

export type FiberLevel = "high" | "moderate" | "low";

export interface FoodItem extends NutrientValues {
  name: string;
  brand: string | null;
  portion: string | null;
  weightG: number | null;
}

export interface FoodDetails {
  items: FoodItem[];
  proteinRich: boolean | null;
  fiberLevel: FiberLevel | null;
  assumptions: string[];
}

/* ---------------------------------------------------------------- activity */

export interface ActivityEntry extends Timestamps {
  id: string;
  date: ISODate;
  moveCalories: number | null;
  moveGoal: number | null;
  exerciseMinutes: number | null;
  exerciseGoal: number | null;
  standHours: number | null;
  standGoal: number | null;
  steps: number | null;
  distanceKm: number | null;
  source: RecordSource;
  importId: string | null;
  corrected: boolean;
  correctedFields: string[];
  notes: string | null;
}

/* ---------------------------------------------------------------- workouts */

export type WorkoutType =
  | "strength"
  | "walking"
  | "running"
  | "cycling"
  | "swimming"
  | "cardio"
  | "sports"
  | "other";

export const WORKOUT_TYPES: WorkoutType[] = [
  "strength",
  "walking",
  "running",
  "cycling",
  "swimming",
  "cardio",
  "sports",
  "other",
];

export interface WorkoutSession extends Timestamps {
  id: string;
  date: ISODate;
  startTime: string | null;
  name: string;
  type: WorkoutType;
  durationMin: number | null;
  distanceKm: number | null;
  calories: number | null;
  avgHeartRate: number | null;
  avgSpeedKmh: number | null;
  notes: string | null;
  source: RecordSource;
  importId: string | null;
}

export interface WorkoutExercise extends Timestamps {
  id: string;
  sessionId: string;
  exerciseId: string | null;
  name: string;
  muscleGroup: string | null;
  order: number;
  notes: string | null;
  /** V3: exercises sharing a group were done as a superset. */
  supersetGroup?: string | null;
  /** V3: the user reported discomfort during this exercise. */
  discomfort?: boolean;
}

export interface WorkoutSet extends Timestamps {
  id: string;
  sessionId: string;
  workoutExerciseId: string;
  setNumber: number;
  reps: number | null;
  weightKg: number | null;
  restSec: number | null;
  notes: string | null;
  /** V3 live-workout detail; V2 sets are working sets with no effort recorded. */
  kind?: SetKind;
  rpe?: number | null;
  rir?: number | null;
  durationSec?: number | null;
}

export interface ExerciseDefinition extends Timestamps {
  id: string;
  name: string;
  muscleGroup: string;
  equipment: string | null;
  category: "compound" | "isolation" | "bodyweight" | "cardio" | "other";
  builtIn: boolean;
}

/* -------------------------------------------------------------------- body */

export interface WeightEntry extends Timestamps {
  id: string;
  date: ISODate;
  time: string | null;
  weightKg: number;
  source: RecordSource;
  importId: string | null;
  note: string | null;
}

export const MEASUREMENT_KEYS = [
  "waistCm",
  "chestCm",
  "armCm",
  "thighCm",
  "hipCm",
  "bodyFatPct",
] as const;
export type MeasurementKey = (typeof MEASUREMENT_KEYS)[number];

export interface BodyMeasurement
  extends Timestamps,
    Record<MeasurementKey, number | null> {
  id: string;
  date: ISODate;
  source: RecordSource;
  note: string | null;
  /** V3 measurements (cm). */
  neckCm?: number | null;
  shouldersCm?: number | null;
  armLeftCm?: number | null;
  armRightCm?: number | null;
  thighLeftCm?: number | null;
  thighRightCm?: number | null;
  calfLeftCm?: number | null;
  calfRightCm?: number | null;
  /** User-named measurements, cm. */
  custom?: Record<string, number>;
}

export const V3_MEASUREMENT_KEYS = ["neckCm", "shouldersCm", "armLeftCm", "armRightCm", "thighLeftCm", "thighRightCm", "calfLeftCm", "calfRightCm"] as const;

/* ---------------------------------------------------------------- settings */

export type DashboardWidgetId =
  | "intakeLine"
  | "nutrition"
  | "activity"
  | "weight"
  | "meals"
  | "insights"
  | "health";

export interface DashboardWidget {
  id: DashboardWidgetId;
  visible: boolean;
}

export interface AppSettings extends Timestamps {
  id: string;
  theme: "dark" | "light" | "system";
  dashboardWidgets: DashboardWidget[];
  dashboardRangeDays: 7 | 14 | 30;
  lastBackupAt: ISOTimestamp | null;
  backupReminderDays: number;
  /** Calorie "within target" band, as a percentage either side of target. */
  calorieTolerancePct: number;
  /** Backup reminder snoozed until this instant (added in 1.0.1; absent on older records). */
  backupSnoozedUntil?: ISOTimestamp | null;
  /** User opted in to a system notification when a backup is due (added in 1.0.1). */
  backupNotifications?: boolean;
  /** Last time a backup notification was shown, to limit it to once a day. */
  lastBackupNotifiedAt?: ISOTimestamp | null;
  /** Record of the one-time IndexedDB → cloud migration (added in 2.0.0). */
  legacyMigration?: LegacyMigrationRecord | null;
}

export interface LegacyMigrationRecord {
  migratedAt: ISOTimestamp;
  verified: boolean;
  counts: Record<string, number>;
  userAgent: string | null;
}

/* ------------------------------------------------- future health modules */
/* Stored, backed up and exported since 2.0.0; no screens yet. */

export interface HydrationEntry extends Timestamps {
  id: string;
  date: ISODate;
  time: string | null;
  amountMl: number;
  source: RecordSource;
  note: string | null;
}

export interface SleepEntry extends Timestamps {
  id: string;
  /** The day the sleep is attributed to (the morning you woke up). */
  date: ISODate;
  startAt: ISOTimestamp | null;
  endAt: ISOTimestamp | null;
  durationMin: number | null;
  quality: number | null;
  source: RecordSource;
  note: string | null;
}

export interface WellnessEntry extends Timestamps {
  id: string;
  date: ISODate;
  energy: number | null;
  mood: number | null;
  stress: number | null;
  soreness: number | null;
  note: string | null;
}

export interface SupplementEntry extends Timestamps {
  id: string;
  date: ISODate;
  time: string | null;
  name: string;
  dose: string | null;
  note: string | null;
}

export interface FoodLibraryItem extends Timestamps, NutrientValues {
  id: string;
  name: string;
  brand: string | null;
  serving: string | null;
  notes: string | null;
  /** V3: per-100 g nutrients and portions (null/empty on V2 per-serving foods). */
  category?: string | null;
  aliases?: string[];
  per100g?: NutrientProfile | null;
  portions?: PortionDef[];
  densityGPerMl?: number | null;
  foodSource?: "user" | "label" | "recipe" | "history";
  sourceRef?: string | null;
  diet?: FoodDietFlags | null;
}

export interface DailyNote extends Timestamps {
  id: string;
  date: ISODate;
  note: string;
}

/* --------------------------------------------------------------------- V3 */

export interface FitnessGoalRecord extends Timestamps, FitnessGoal {}

export interface RecipeRecord extends Timestamps {
  id: string;
  name: string;
  currentVersion: number;
  archived: boolean;
  timesPrepared: number;
}

export interface RecipeVersionRecord extends Timestamps {
  id: string;
  recipeId: string;
  version: number;
  data: RecipeVersion;
}

export interface MealTemplateItem {
  name: string;
  foodId: string | null;
  grams: number | null;
  nutrients: NutrientProfile;
}

export interface MealTemplate extends Timestamps {
  id: string;
  name: string;
  mealCategory: MealCategory | null;
  items: MealTemplateItem[];
}

export interface HabitRecord extends Timestamps, Habit {
  order: number;
}

export interface HabitLogRecord extends Timestamps, HabitLog {
  id: string;
}

export interface ChallengeRecord extends Timestamps {
  id: string;
  kind: "steps" | "workouts" | "protein" | "sleep" | "hydration" | "custom";
  name: string;
  startDate: ISODate;
  endDate: ISODate;
  target: number;
  unit: string;
  competitors: { name: string; total: number }[];
  notes: string | null;
}

export interface InsightFeedbackRecord extends Timestamps, InsightFeedback {
  id: string;
}

export interface SimulationScenarioRecord extends Timestamps {
  id: string;
  name: string;
  inputs: Scenario;
}

export interface WorkoutPlanRecord extends Timestamps {
  id: string;
  name: string;
  split: SplitKind | "custom";
  active: boolean;
  days: PlannedDay[];
  inputs: Partial<PlannerInput>;
}
