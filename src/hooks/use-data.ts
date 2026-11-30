"use client";
import { useQuery } from "@tanstack/react-query";
import type {
  ActivityEntry,
  AppSettings,
  BodyMeasurement,
  DailyImport,
  DailyNutritionSummary,
  ExerciseDefinition,
  FoodEntry,
  GoalVersion,
  ISODate,
  UserProfile,
  WeightEntry,
  WorkoutExercise,
  WorkoutSession,
  WorkoutSet,
} from "@/lib/db/types";
import { callRpc, selectAll, selectFirst } from "@/lib/cloud/read";
import type { CacheTable, TableName } from "@/lib/cloud/tables";
import { IMPORT_SUMMARY_FIELDS } from "@/lib/import/persist";
import { isISODate } from "@/lib/utils/dates";

/**
 * Cloud queries for the UI. Results live only in memory (never written to
 * the device) and are refreshed when this device saves something, when
 * another device does (Realtime), when the app regains focus, and when the
 * connection returns — see SyncManager.
 *
 * As with v1's live queries, `undefined` means "still loading" and must be
 * distinguished from an empty result.
 */

export function useCloud<T>(key: unknown[], tables: CacheTable[], fn: () => Promise<T>, enabled = true): T | undefined {
  return useQuery({ queryKey: key, queryFn: fn, meta: { tables }, enabled }).data;
}

const byDate = (start: ISODate, end: ISODate) => (q: import("@/lib/cloud/read").Query) => q.gte("date", start).lte("date", end);
const validRange = (start: ISODate, end: ISODate) => isISODate(start) && isISODate(end) && start <= end;

export const useProfile = () => useCloud(["userProfiles"], ["userProfiles"], () => selectFirst<UserProfile>("userProfiles"));
export const useSettings = () => useCloud(["applicationSettings"], ["applicationSettings"], () => selectFirst<AppSettings>("applicationSettings"));
export const useGoals = () => useCloud(["goalVersions"], ["goalVersions"], () => selectAll<GoalVersion>("goalVersions", { order: [["effectiveFrom", "asc"]] }));

export const useFoodForDate = (date: ISODate) =>
  useCloud(["foodEntries", "date", date], ["foodEntries"], () =>
    selectAll<FoodEntry>("foodEntries", { where: (q) => q.eq("date", date), order: [["order", "asc"]] }),
  );

/** Food entries between two dates (inclusive). Returns [] for an invalid range. */
export const useFoodRange = (start: ISODate, end: ISODate) =>
  useCloud(["foodEntries", "range", start, end], ["foodEntries"], () =>
    validRange(start, end) ? selectAll<FoodEntry>("foodEntries", { where: byDate(start, end), order: [["date", "asc"], ["order", "asc"]] }) : Promise.resolve([]),
  );

export const useOverridesRange = (start: ISODate, end: ISODate) =>
  useCloud(["dailyNutritionSummaries", "range", start, end], ["dailyNutritionSummaries"], () =>
    validRange(start, end) ? selectAll<DailyNutritionSummary>("dailyNutritionSummaries", { where: byDate(start, end) }) : Promise.resolve([]),
  );

export const useOverrideForDate = (date: ISODate) =>
  useCloud(["dailyNutritionSummaries", "date", date], ["dailyNutritionSummaries"], () =>
    selectFirst<DailyNutritionSummary>("dailyNutritionSummaries", { where: (q) => q.eq("date", date) }),
  );

export const useActivityRange = (start: ISODate, end: ISODate) =>
  useCloud(["activityEntries", "range", start, end], ["activityEntries"], () =>
    validRange(start, end) ? selectAll<ActivityEntry>("activityEntries", { where: byDate(start, end), order: [["date", "asc"]] }) : Promise.resolve([]),
  );

export const useActivityForDate = (date: ISODate) =>
  useCloud(["activityEntries", "date", date], ["activityEntries"], () =>
    selectFirst<ActivityEntry>("activityEntries", { where: (q) => q.eq("date", date) }),
  );

/** All weigh-ins (about one row a day: small, and needed for trends). */
export const useWeights = () => useCloud(["weightEntries"], ["weightEntries"], () => selectAll<WeightEntry>("weightEntries", { order: [["date", "asc"]] }));
export const useMeasurements = () =>
  useCloud(["bodyMeasurements"], ["bodyMeasurements"], () => selectAll<BodyMeasurement>("bodyMeasurements", { order: [["date", "asc"]] }));

export const useWorkoutData = () =>
  useCloud(["workoutSessions", "all"], ["workoutSessions", "workoutExercises", "workoutSets"], async () => {
    const [sessions, exercises, sets] = await Promise.all([
      selectAll<WorkoutSession>("workoutSessions", { order: [["date", "asc"]] }),
      selectAll<WorkoutExercise>("workoutExercises"),
      selectAll<WorkoutSet>("workoutSets"),
    ]);
    return { sessions, exercises, sets };
  });

export const useExerciseLibrary = () =>
  useCloud(["exerciseLibrary"], ["exerciseLibrary"], () => selectAll<ExerciseDefinition>("exerciseLibrary", { order: [["name", "asc"]] }));

/** Import history without the raw report text (fetched on demand with getImportRawText). */
export const useImports = () =>
  useCloud(["dailyImports", "summaries"], ["dailyImports"], () =>
    selectAll<DailyImport>("dailyImports", { fields: IMPORT_SUMMARY_FIELDS, order: [["date", "desc"]] }).then((rows) => rows.map((r) => ({ ...r, rawText: "" }))),
  );

export const useImportsForDate = (date: ISODate) =>
  useCloud(["dailyImports", "date", date], ["dailyImports"], () =>
    selectAll<DailyImport>("dailyImports", { fields: IMPORT_SUMMARY_FIELDS, where: (q) => q.eq("date", date) }).then((rows) => rows.map((r) => ({ ...r, rawText: "" }))),
  );

export interface DayCounts {
  food: number;
  weight: number;
  activity: number;
  workouts: number;
}

/** Logging status for one day in a single request. */
export const useDayCounts = (date: ISODate) =>
  useCloud(["dayCounts", date], ["foodEntries", "weightEntries", "activityEntries", "workoutSessions"], () => callRpc<DayCounts>("evolv_day_counts", { d: date }));

export interface CloudUsage {
  counts: Record<string, number>;
  raw_report_bytes: number;
  database_bytes: number;
  server_time: string;
}

const ALL_TABLES: TableName[] = [
  "userProfiles", "goalVersions", "dailyImports", "dailyNutritionSummaries", "foodEntries", "activityEntries", "workoutSessions",
  "workoutExercises", "workoutSets", "weightEntries", "bodyMeasurements", "exerciseLibrary", "applicationSettings", "hydrationEntries",
  "sleepEntries", "wellnessEntries", "supplementEntries", "foodLibrary", "dailyNotes",
];

export const useUsage = () => useCloud(["usage"], ALL_TABLES, () => callRpc<CloudUsage>("evolv_usage"));
