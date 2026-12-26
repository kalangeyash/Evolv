/**
 * Declarative description of every cloud table: how each camelCase domain
 * field maps to a PostgreSQL column, which fields reference other tables, and
 * which fields form a natural key. Mapping, backup, migration, verification
 * and cache invalidation are all driven from here.
 */

export const TABLE_NAMES = [
  "userProfiles",
  "goalVersions",
  "dailyImports",
  "dailyNutritionSummaries",
  "foodEntries",
  "activityEntries",
  "workoutSessions",
  "workoutExercises",
  "workoutSets",
  "weightEntries",
  "bodyMeasurements",
  "exerciseLibrary",
  "applicationSettings",
  "hydrationEntries",
  "sleepEntries",
  "wellnessEntries",
  "supplementEntries",
  "foodLibrary",
  "dailyNotes",
  // V3 (supabase/migrations/20261226000000_v3_platform.sql)
  "fitnessGoals",
  "recipes",
  "recipeVersions",
  "mealTemplates",
  "habits",
  "habitLogs",
  "challenges",
  "insightFeedback",
  "simulationScenarios",
  "workoutPlans",
] as const;
export type TableName = (typeof TABLE_NAMES)[number];

/** The 13 tables that existed in v1 (IndexedDB) and in v1 backups. */
export const LEGACY_TABLE_NAMES = TABLE_NAMES.slice(0, 13) as readonly TableName[];
/** The 19 tables of the V2 cloud schema (format-2 backups). */
export const V2_TABLE_NAMES = TABLE_NAMES.slice(0, 19) as readonly TableName[];

export type ColKind = "text" | "num" | "int" | "bool" | "date" | "ts" | "json" | "arr";

export interface ColSpec {
  /** Domain field, dot path allowed ("totals.calories"). */
  key: string;
  col: string;
  kind: ColKind;
}

export interface TableSpec {
  name: TableName;
  sql: string;
  cols: ColSpec[];
  /** Domain fields holding ids of rows in another table. */
  refs?: Partial<Record<string, TableName>>;
  /** One row per user. */
  singleton?: boolean;
  /** Fields that are unique per user (besides id). Case-insensitive when `ci`. */
  naturalKey?: { keys: string[]; ci?: boolean };
  /** Column used for date-range reads, if any. */
  dateCol?: string;
  /** Values for NOT NULL columns when a record omits them (older v1 records). */
  defaults?: Record<string, unknown>;
}

const snake = (k: string) => k.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`);
const c = (key: string, kind: ColKind, col?: string): ColSpec => ({ key, kind, col: col ?? snake(key.split(".").pop()!) });
const nutrients = (prefix = ""): ColSpec[] =>
  ["calories", "protein", "carbs", "fat", "fiber"].map((n) => c(prefix + n, "num", n));
const SOURCE = c("source", "text");

export const TABLES: Record<TableName, TableSpec> = {
  userProfiles: {
    name: "userProfiles",
    sql: "profiles",
    singleton: true,
    defaults: { primaryGoal: "", timezone: "Asia/Kolkata", currency: "INR", fitness: {} },
    cols: [
      c("displayName", "text"),
      c("dateOfBirth", "date"),
      c("ageYears", "int"),
      c("sex", "text"),
      c("heightCm", "num"),
      c("primaryGoal", "text"),
      c("secondaryGoals", "arr"),
      c("activityDevice", "text"),
      c("country", "text"),
      c("timezone", "text"),
      c("currency", "text"),
      c("fitnessExperience", "text"),
      c("activityLevel", "text"),
      c("dietaryPreferences", "text"),
      c("foodAllergies", "text"),
      c("foodRestrictions", "text"),
      c("workoutPreferences", "text"),
      c("targetTimeline", "text"),
      c("maintenanceCaloriesOverride", "num"),
      c("fitness", "json"),
    ],
  },
  applicationSettings: {
    name: "applicationSettings",
    sql: "application_settings",
    singleton: true,
    defaults: { theme: "dark", dashboardWidgets: [], dashboardRangeDays: 7, backupReminderDays: 7, calorieTolerancePct: 5 },
    cols: [
      c("theme", "text"),
      c("dashboardWidgets", "json"),
      c("dashboardRangeDays", "int"),
      c("lastBackupAt", "ts"),
      c("backupReminderDays", "int"),
      c("calorieTolerancePct", "num"),
      c("backupSnoozedUntil", "ts"),
      c("backupNotifications", "bool"),
      c("lastBackupNotifiedAt", "ts"),
      c("legacyMigration", "json"),
    ],
  },
  goalVersions: {
    name: "goalVersions",
    sql: "goal_versions",
    naturalKey: { keys: ["effectiveFrom"] },
    dateCol: "effective_from",
    cols: [
      c("effectiveFrom", "date"),
      ...nutrients(),
      c("steps", "num"),
      c("moveCalories", "num"),
      c("exerciseMinutes", "num"),
      c("standHours", "num"),
      c("targetWeightKg", "num"),
      c("targetWaistCm", "num"),
      c("note", "text"),
      SOURCE,
    ],
  },
  dailyImports: {
    name: "dailyImports",
    sql: "daily_imports",
    dateCol: "date",
    defaults: { metadata: {}, reportedTotals: {}, reportedTargets: {}, calculatedTotals: {}, mode: "new", parserVersion: "unknown", fingerprint: "", contentHash: "" },
    refs: { replacedById: "dailyImports" },
    cols: [
      c("date", "date"),
      c("rawText", "text"),
      c("contentHash", "text"),
      c("fingerprint", "text"),
      c("parserVersion", "text"),
      c("metadata", "json"),
      c("reportedTotals", "json"),
      c("reportedTargets", "json"),
      c("calculatedTotals", "json"),
      c("energyBalanceText", "text"),
      c("energyBalanceKcal", "num"),
      c("notes", "arr"),
      c("uncertainties", "arr"),
      c("warnings", "arr"),
      c("status", "text"),
      c("replacedById", "text"),
      c("mode", "text"),
      c("details", "json"),
    ],
  },
  dailyNutritionSummaries: {
    name: "dailyNutritionSummaries",
    sql: "daily_nutrition_summaries",
    defaults: { mode: "reported" },
    naturalKey: { keys: ["date"] },
    dateCol: "date",
    refs: { importId: "dailyImports" },
    cols: [c("date", "date"), c("mode", "text"), ...nutrients("totals."), c("importId", "text")],
  },
  foodEntries: {
    name: "foodEntries",
    sql: "food_entries",
    dateCol: "date",
    defaults: { order: 0, mealCategory: "other", source: "manual" },
    refs: { importId: "dailyImports" },
    cols: [
      c("date", "date"),
      c("time", "text"),
      c("order", "int", "sort_order"),
      c("entryNumber", "int"),
      c("mealCategory", "text"),
      c("mealLabel", "text"),
      c("mealName", "text"),
      c("description", "text"),
      c("quantity", "text"),
      c("brand", "text"),
      ...nutrients(),
      c("foodScore", "num"),
      c("foodScoreScale", "num"),
      c("approximateFields", "arr"),
      SOURCE,
      c("importId", "text"),
      c("corrected", "bool"),
      c("correctedFields", "arr"),
      c("original", "json"),
      c("notes", "text"),
      c("details", "json"),
    ],
  },
  activityEntries: {
    name: "activityEntries",
    sql: "activity_entries",
    naturalKey: { keys: ["date"] },
    dateCol: "date",
    refs: { importId: "dailyImports" },
    cols: [
      c("date", "date"),
      c("moveCalories", "num"),
      c("moveGoal", "num"),
      c("exerciseMinutes", "num"),
      c("exerciseGoal", "num"),
      c("standHours", "num"),
      c("standGoal", "num"),
      c("steps", "num"),
      c("distanceKm", "num"),
      SOURCE,
      c("importId", "text"),
      c("corrected", "bool"),
      c("correctedFields", "arr"),
      c("notes", "text"),
    ],
  },
  exerciseLibrary: {
    name: "exerciseLibrary",
    sql: "exercise_library",
    naturalKey: { keys: ["name"], ci: true },
    cols: [c("name", "text"), c("muscleGroup", "text"), c("equipment", "text"), c("category", "text"), c("builtIn", "bool")],
  },
  workoutSessions: {
    name: "workoutSessions",
    sql: "workout_sessions",
    dateCol: "date",
    refs: { importId: "dailyImports" },
    cols: [
      c("date", "date"),
      c("startTime", "text"),
      c("name", "text"),
      c("type", "text"),
      c("durationMin", "num"),
      c("distanceKm", "num"),
      c("calories", "num"),
      c("avgHeartRate", "num"),
      c("avgSpeedKmh", "num"),
      c("notes", "text"),
      SOURCE,
      c("importId", "text"),
    ],
  },
  workoutExercises: {
    name: "workoutExercises",
    sql: "workout_exercises",
    refs: { sessionId: "workoutSessions", exerciseId: "exerciseLibrary" },
    cols: [
      c("sessionId", "text"),
      c("exerciseId", "text"),
      c("name", "text"),
      c("muscleGroup", "text"),
      c("order", "int", "sort_order"),
      c("notes", "text"),
      c("supersetGroup", "text"),
      c("discomfort", "bool"),
    ],
  },
  workoutSets: {
    name: "workoutSets",
    sql: "workout_sets",
    refs: { sessionId: "workoutSessions", workoutExerciseId: "workoutExercises" },
    cols: [
      c("sessionId", "text"),
      c("workoutExerciseId", "text"),
      c("setNumber", "int"),
      c("reps", "int"),
      c("weightKg", "num"),
      c("restSec", "num"),
      c("notes", "text"),
      c("kind", "text", "set_kind"),
      c("rpe", "num"),
      c("rir", "num"),
      c("durationSec", "num"),
    ],
    defaults: { kind: "working" },
  },
  weightEntries: {
    name: "weightEntries",
    sql: "weight_entries",
    dateCol: "date",
    refs: { importId: "dailyImports" },
    cols: [c("date", "date"), c("time", "text"), c("weightKg", "num"), SOURCE, c("importId", "text"), c("note", "text")],
  },
  bodyMeasurements: {
    name: "bodyMeasurements",
    sql: "body_measurements",
    dateCol: "date",
    cols: [
      c("date", "date"),
      c("waistCm", "num"),
      c("chestCm", "num"),
      c("armCm", "num"),
      c("thighCm", "num"),
      c("hipCm", "num"),
      c("bodyFatPct", "num"),
      SOURCE,
      c("note", "text"),
      c("neckCm", "num"),
      c("shouldersCm", "num"),
      c("armLeftCm", "num"),
      c("armRightCm", "num"),
      c("thighLeftCm", "num"),
      c("thighRightCm", "num"),
      c("calfLeftCm", "num"),
      c("calfRightCm", "num"),
      c("custom", "json"),
    ],
    defaults: { custom: {} },
  },
  hydrationEntries: {
    name: "hydrationEntries",
    sql: "hydration_entries",
    dateCol: "date",
    cols: [c("date", "date"), c("time", "text"), c("amountMl", "num"), SOURCE, c("note", "text")],
  },
  sleepEntries: {
    name: "sleepEntries",
    sql: "sleep_entries",
    dateCol: "date",
    cols: [c("date", "date"), c("startAt", "ts"), c("endAt", "ts"), c("durationMin", "num"), c("quality", "int"), SOURCE, c("note", "text")],
  },
  wellnessEntries: {
    name: "wellnessEntries",
    sql: "wellness_entries",
    naturalKey: { keys: ["date"] },
    dateCol: "date",
    cols: [c("date", "date"), c("energy", "int"), c("mood", "int"), c("stress", "int"), c("soreness", "int"), c("note", "text")],
  },
  supplementEntries: {
    name: "supplementEntries",
    sql: "supplement_entries",
    dateCol: "date",
    cols: [c("date", "date"), c("time", "text"), c("name", "text"), c("dose", "text"), c("note", "text")],
  },
  foodLibrary: {
    name: "foodLibrary",
    sql: "food_library",
    naturalKey: { keys: ["name", "brand"], ci: true },
    defaults: { aliases: [], portions: [], foodSource: "user" },
    cols: [
      c("name", "text"),
      c("brand", "text"),
      c("serving", "text"),
      ...nutrients(),
      c("notes", "text"),
      c("category", "text"),
      c("aliases", "arr"),
      c("per100g", "json", "per100g"),
      c("portions", "json"),
      c("densityGPerMl", "num", "density_g_per_ml"),
      c("foodSource", "text"),
      c("sourceRef", "text"),
      c("diet", "json"),
    ],
  },
  dailyNotes: {
    name: "dailyNotes",
    sql: "daily_notes",
    naturalKey: { keys: ["date"] },
    dateCol: "date",
    cols: [c("date", "date"), c("note", "text")],
  },
  fitnessGoals: {
    name: "fitnessGoals",
    sql: "fitness_goals",
    cols: [c("type", "text"), c("startDate", "date"), c("revisions", "json")],
  },
  recipes: {
    name: "recipes",
    sql: "recipes",
    cols: [c("name", "text"), c("currentVersion", "int"), c("archived", "bool"), c("timesPrepared", "int")],
    defaults: { currentVersion: 1, archived: false, timesPrepared: 0 },
  },
  recipeVersions: {
    name: "recipeVersions",
    sql: "recipe_versions",
    refs: { recipeId: "recipes" },
    naturalKey: { keys: ["recipeId", "version"] },
    cols: [c("recipeId", "text"), c("version", "int"), c("data", "json")],
  },
  mealTemplates: {
    name: "mealTemplates",
    sql: "meal_templates",
    cols: [c("name", "text"), c("mealCategory", "text"), c("items", "json")],
  },
  habits: {
    name: "habits",
    sql: "habits",
    cols: [c("name", "text"), c("schedule", "json"), c("target", "json"), c("startDate", "date"), c("archivedAt", "date"), c("order", "int", "sort_order")],
    defaults: { order: 0 },
  },
  habitLogs: {
    name: "habitLogs",
    sql: "habit_logs",
    dateCol: "date",
    refs: { habitId: "habits" },
    naturalKey: { keys: ["habitId", "date"] },
    cols: [c("habitId", "text"), c("date", "date"), c("done", "bool"), c("rest", "bool"), c("value", "num")],
  },
  challenges: {
    name: "challenges",
    sql: "challenges",
    dateCol: "start_date",
    cols: [c("kind", "text"), c("name", "text"), c("startDate", "date"), c("endDate", "date"), c("target", "num"), c("unit", "text"), c("competitors", "json"), c("notes", "text")],
    defaults: { competitors: [] },
  },
  insightFeedback: {
    name: "insightFeedback",
    sql: "insight_feedback",
    cols: [c("insightKey", "text"), c("fingerprint", "text"), c("kind", "text"), c("until", "date")],
  },
  simulationScenarios: {
    name: "simulationScenarios",
    sql: "simulation_scenarios",
    cols: [c("name", "text"), c("inputs", "json")],
  },
  workoutPlans: {
    name: "workoutPlans",
    sql: "workout_plans",
    cols: [c("name", "text"), c("split", "text"), c("active", "bool"), c("days", "json"), c("inputs", "json")],
    defaults: { active: false, inputs: {} },
  },
};

/** Parents before children: the order to insert in (reverse it to delete). */
export const INSERT_ORDER: TableName[] = [
  "userProfiles",
  "applicationSettings",
  "goalVersions",
  "exerciseLibrary",
  "dailyImports",
  "dailyNutritionSummaries",
  "foodEntries",
  "activityEntries",
  "workoutSessions",
  "workoutExercises",
  "workoutSets",
  "weightEntries",
  "bodyMeasurements",
  "hydrationEntries",
  "sleepEntries",
  "wellnessEntries",
  "supplementEntries",
  "foodLibrary",
  "dailyNotes",
  "fitnessGoals",
  "recipes",
  "recipeVersions",
  "mealTemplates",
  "habits",
  "habitLogs",
  "challenges",
  "insightFeedback",
  "simulationScenarios",
  "workoutPlans",
];

/**
 * Apple Health tables (written by EVOLV Sync on the iPhone). They are kept
 * out of TABLE_NAMES on purpose: Apple Health remains their source of truth,
 * so they are not part of EVOLV backups, restores, migrations or "clear all
 * data" (which would otherwise delete or resurrect another system's records).
 * They are listed here only so cache invalidation and Realtime refresh them.
 */
export const HEALTH_TABLES = {
  healthIntegrations: "health_integrations",
  healthSyncState: "health_sync_state",
  healthSamples: "health_samples",
  healthDailyMetrics: "health_daily_metrics",
  healthWorkouts: "health_workouts",
  healthSyncRuns: "health_sync_runs",
} as const;
export type HealthTableName = keyof typeof HEALTH_TABLES;

/** Anything a cached query can depend on. */
export type CacheTable = TableName | HealthTableName;

const BY_SQL = new Map<string, CacheTable>([
  ...Object.values(TABLES).map((t) => [t.sql, t.name] as [string, CacheTable]),
  ...Object.entries(HEALTH_TABLES).map(([name, sql]) => [sql, name as HealthTableName] as [string, CacheTable]),
]);
export function tableFromSql(sql: string): CacheTable | undefined {
  return BY_SQL.get(sql);
}
