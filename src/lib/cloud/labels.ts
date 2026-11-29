import type { TableName } from "./tables";

export const TABLE_LABEL: Record<TableName, string> = {
  userProfiles: "Profile",
  goalVersions: "Target versions",
  dailyImports: "Imported reports",
  dailyNutritionSummaries: "Day total overrides",
  foodEntries: "Food entries",
  activityEntries: "Activity days",
  workoutSessions: "Workouts",
  workoutExercises: "Workout exercises",
  workoutSets: "Sets",
  weightEntries: "Weigh-ins",
  bodyMeasurements: "Measurements",
  exerciseLibrary: "Exercise library",
  applicationSettings: "Settings",
  hydrationEntries: "Hydration",
  sleepEntries: "Sleep",
  wellnessEntries: "Wellness check-ins",
  supplementEntries: "Supplements",
  foodLibrary: "Food library",
  dailyNotes: "Daily notes",
};
