import type {
  AppSettings,
  ExerciseDefinition,
  GoalVersion,
  UserProfile,
} from "./types";
import { newId } from "@/lib/utils/ids";
import { isValidTimeZone } from "@/lib/utils/dates";

/**
 * Initial records for a "Start fresh" account.
 *
 * V3 (BUG-011): no account inherits anyone's personal measurements or goals.
 * Height, sex, age and goals stay empty until the user enters them. The
 * schema requires a first set of positive nutrition targets, so new
 * accounts get a clearly labelled placeholder version (see
 * isPlaceholderGoal) that the app asks the user to replace. Existing
 * accounts are never modified by these defaults.
 */

/** Note that marks the placeholder targets of a new account. */
export const PLACEHOLDER_GOAL_NOTE = "Placeholder targets: set your own in Goals (not a recommendation).";

export function isPlaceholderGoal(g: { note: string | null; source: string } | null | undefined): boolean {
  return !!g && g.source === "profile" && g.note === PLACEHOLDER_GOAL_NOTE;
}

/** Goal versions starting here apply to any backdated day before the first change. */
export const EPOCH_DATE = "1970-01-01";

/** The device's IANA zone when the account is created; Asia/Kolkata if unavailable. */
export function deviceTimeZone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return tz && isValidTimeZone(tz) ? tz : "Asia/Kolkata";
  } catch {
    return "Asia/Kolkata";
  }
}

export function initialProfile(now: string): UserProfile {
  return {
    id: newId(),
    displayName: null,
    dateOfBirth: null,
    ageYears: null,
    sex: null,
    heightCm: null,
    primaryGoal: "",
    secondaryGoals: [],
    activityDevice: null,
    country: null,
    timezone: deviceTimeZone(),
    currency: "INR",
    fitnessExperience: null,
    activityLevel: null,
    dietaryPreferences: null,
    foodAllergies: null,
    foodRestrictions: null,
    workoutPreferences: null,
    targetTimeline: null,
    maintenanceCaloriesOverride: null,
    createdAt: now,
    updatedAt: now,
  };
}

export function initialGoals(now: string): GoalVersion {
  return {
    id: newId("goal"),
    effectiveFrom: EPOCH_DATE,
    // Round reference figures whose macros are consistent with the calories
    // (100×4 + 250×4 + 67×9 = 2,003 kcal). Shown as placeholders, never used
    // to judge anything as "your target" without the placeholder label.
    calories: 2000,
    protein: 100,
    carbs: 250,
    fat: 67,
    fiber: 28,
    // Activity targets were not specified in the brief; they come from the
    // Apple Watch goals inside each imported report, or can be set manually.
    steps: null,
    moveCalories: null,
    exerciseMinutes: null,
    standHours: null,
    targetWeightKg: null,
    targetWaistCm: null,
    note: PLACEHOLDER_GOAL_NOTE,
    source: "profile",
    createdAt: now,
    updatedAt: now,
  };
}

export function initialSettings(now: string): AppSettings {
  return {
    id: newId(),
    theme: "dark",
    dashboardWidgets: [
      { id: "intakeLine", visible: true },
      { id: "nutrition", visible: true },
      { id: "activity", visible: true },
      { id: "weight", visible: true },
      { id: "meals", visible: true },
      { id: "insights", visible: true },
      { id: "health", visible: true },
    ],
    dashboardRangeDays: 7,
    lastBackupAt: null,
    backupReminderDays: 7,
    calorieTolerancePct: 5,
    createdAt: now,
    updatedAt: now,
  };
}

type LibrarySeed = Pick<
  ExerciseDefinition,
  "name" | "muscleGroup" | "equipment" | "category"
>;

export const DEFAULT_EXERCISES: LibrarySeed[] = [
  { name: "Bench press", muscleGroup: "Chest", equipment: "Barbell", category: "compound" },
  { name: "Squat", muscleGroup: "Legs", equipment: "Barbell", category: "compound" },
  { name: "Deadlift", muscleGroup: "Back", equipment: "Barbell", category: "compound" },
  { name: "Shoulder press", muscleGroup: "Shoulders", equipment: "Dumbbell", category: "compound" },
  { name: "Lat pulldown", muscleGroup: "Back", equipment: "Cable", category: "compound" },
  { name: "Barbell row", muscleGroup: "Back", equipment: "Barbell", category: "compound" },
  { name: "Bicep curl", muscleGroup: "Arms", equipment: "Dumbbell", category: "isolation" },
  { name: "Tricep pushdown", muscleGroup: "Arms", equipment: "Cable", category: "isolation" },
  { name: "Leg press", muscleGroup: "Legs", equipment: "Machine", category: "compound" },
  { name: "Lunges", muscleGroup: "Legs", equipment: "Dumbbell", category: "compound" },
  { name: "Pull-ups", muscleGroup: "Back", equipment: "Bodyweight", category: "bodyweight" },
  { name: "Push-ups", muscleGroup: "Chest", equipment: "Bodyweight", category: "bodyweight" },
];

export function initialExercises(now: string): ExerciseDefinition[] {
  return DEFAULT_EXERCISES.map((e) => ({
    ...e,
    id: newId("ex"),
    builtIn: true,
    createdAt: now,
    updatedAt: now,
  }));
}

export const MUSCLE_GROUPS = [
  "Chest",
  "Back",
  "Shoulders",
  "Arms",
  "Legs",
  "Glutes",
  "Core",
  "Full body",
  "Cardio",
  "Other",
];
