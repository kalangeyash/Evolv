/**
 * V3 fitness profile and fitness goals (pure domain).
 *
 * The V2 profile columns (date of birth, height, sex, activity level…) stay
 * where they are. Everything new lives in one validated `fitnessProfile`
 * object (a jsonb column), so adding a field never needs a migration.
 *
 * Fitness goals are separate from nutrition targets (goal_versions). A goal
 * is a series of immutable revisions: pausing, resuming, revising the
 * target and completing all append a revision, so the goal's history (what
 * it was, and when) is never lost.
 */
import type { ISODate } from "@/lib/db/types";
import { isISODate } from "@/lib/utils/dates";

export type ExperienceLevel = "beginner" | "intermediate" | "advanced";
export type DietType = "vegetarian" | "vegan" | "eggetarian" | "non-vegetarian";
export type OccupationActivity = "desk" | "mixed" | "on-feet" | "physical";
export type UnitSystem = "metric" | "imperial";
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6; // 0 = Sunday

export const EQUIPMENT = [
  "bodyweight", "dumbbells", "barbell", "bench", "rack", "machines", "cables", "kettlebell", "resistance-bands", "pull-up-bar", "cardio-machine",
] as const;
export type Equipment = (typeof EQUIPMENT)[number];

export interface FitnessProfile {
  experience: ExperienceLevel | null;
  /** Years of regular resistance training. */
  trainingYears: number | null;
  occupationActivity: OccupationActivity | null;
  wakeTime: string | null; // HH:mm
  bedTime: string | null; // HH:mm
  workoutDays: Weekday[];
  sessionMinutes: number | null;
  equipment: Equipment[];
  dietType: DietType | null;
  /** Allergies and foods the user does not eat (free terms, matched against food names and allergens). */
  exclusions: string[];
  cuisines: string[];
  /** Typical daily food budget in the profile currency; null = not stated. */
  dailyFoodBudget: number | null;
  mealsPerDay: number | null;
  /** Injuries or limitations the user wants respected ("no overhead pressing"). */
  limitations: string[];
  units: UnitSystem;
}

export const emptyFitnessProfile = (): FitnessProfile => ({
  experience: null, trainingYears: null, occupationActivity: null, wakeTime: null, bedTime: null, workoutDays: [], sessionMinutes: null,
  equipment: [], dietType: null, exclusions: [], cuisines: [], dailyFoodBudget: null, mealsPerDay: null, limitations: [], units: "metric",
});

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Validate and normalise. Returns errors in the app's wording; the value is cleaned (trimmed, deduplicated). */
export function validateFitnessProfile(p: Partial<FitnessProfile>): { value: FitnessProfile; errors: string[] } {
  const v = { ...emptyFitnessProfile(), ...p };
  const errors: string[] = [];
  const clean = (xs: string[] | undefined, max = 30) => [...new Set((xs ?? []).map((x) => x.trim()).filter(Boolean))].slice(0, max).map((x) => x.slice(0, 80));
  if (v.trainingYears !== null && (!Number.isFinite(v.trainingYears) || v.trainingYears < 0 || v.trainingYears > 80)) errors.push("Training years must be between 0 and 80.");
  for (const [k, label] of [["wakeTime", "Wake time"], ["bedTime", "Bed time"]] as const) {
    if (v[k] !== null && !TIME.test(v[k]!)) errors.push(`${label} must be HH:mm.`);
  }
  if (v.sessionMinutes !== null && (!Number.isFinite(v.sessionMinutes) || v.sessionMinutes < 10 || v.sessionMinutes > 300)) errors.push("Session length must be between 10 and 300 minutes.");
  if (v.mealsPerDay !== null && (!Number.isInteger(v.mealsPerDay) || v.mealsPerDay < 1 || v.mealsPerDay > 10)) errors.push("Meals per day must be a whole number from 1 to 10.");
  if (v.dailyFoodBudget !== null && (!Number.isFinite(v.dailyFoodBudget) || v.dailyFoodBudget < 0)) errors.push("Food budget must be a positive number.");
  v.workoutDays = [...new Set(v.workoutDays)].filter((d): d is Weekday => Number.isInteger(d) && d >= 0 && d <= 6).sort();
  v.equipment = [...new Set(v.equipment)].filter((e): e is Equipment => (EQUIPMENT as readonly string[]).includes(e));
  v.exclusions = clean(v.exclusions);
  v.cuisines = clean(v.cuisines, 10);
  v.limitations = clean(v.limitations, 10);
  if (v.units !== "metric" && v.units !== "imperial") v.units = "metric";
  return { value: v, errors };
}

/* ------------------------------------------------------------- units */

export const KG_PER_LB = 0.45359237;
export const CM_PER_IN = 2.54;
export const kgToLb = (kg: number) => kg / KG_PER_LB;
export const lbToKg = (lb: number) => lb * KG_PER_LB;
export const cmToIn = (cm: number) => cm / CM_PER_IN;
export const inToCm = (inch: number) => inch * CM_PER_IN;

export function formatWeight(kg: number | null, units: UnitSystem, dp = 1): string {
  if (kg === null) return "—";
  const v = units === "imperial" ? kgToLb(kg) : kg;
  return `${v.toFixed(dp)} ${units === "imperial" ? "lb" : "kg"}`;
}

export function formatLength(cm: number | null, units: UnitSystem, dp = 1): string {
  if (cm === null) return "—";
  const v = units === "imperial" ? cmToIn(cm) : cm;
  return `${v.toFixed(dp)} ${units === "imperial" ? "in" : "cm"}`;
}

/* ------------------------------------------------------------- fitness goals */

export const GOAL_TYPES = [
  "fat-loss", "maintenance", "muscle-gain", "recomposition", "strength", "endurance", "general-fitness", "consistency", "sleep", "custom",
] as const;
export type FitnessGoalType = (typeof GOAL_TYPES)[number];

export const GOAL_TYPE_LABEL: Record<FitnessGoalType, string> = {
  "fat-loss": "Fat loss",
  maintenance: "Weight maintenance",
  "muscle-gain": "Muscle gain",
  recomposition: "Body recomposition",
  strength: "Strength improvement",
  endurance: "Endurance",
  "general-fitness": "General fitness",
  consistency: "Improved consistency",
  sleep: "Better sleep habits",
  custom: "Custom goal",
};

export type GoalStatus = "active" | "paused" | "completed" | "abandoned";

/** What a goal measures, so progress can be computed from records. */
export type GoalMetric =
  | { kind: "weight"; unit: "kg" }
  | { kind: "waist"; unit: "cm" }
  | { kind: "exercise-e1rm"; exercise: string; unit: "kg" }
  | { kind: "weekly-workouts"; unit: "sessions" }
  | { kind: "daily-steps"; unit: "steps" }
  | { kind: "sleep-duration"; unit: "min" }
  | { kind: "none" };

export interface GoalRevision {
  at: string; // ISO instant
  effectiveFrom: ISODate;
  status: GoalStatus;
  title: string;
  priority: "primary" | "secondary";
  metric: GoalMetric;
  /** Target range in the metric's unit; a single value has min = max. */
  target: { min: number | null; max: number | null } | null;
  targetDate: ISODate | null;
  note: string | null;
}

export interface FitnessGoal {
  id: string;
  type: FitnessGoalType;
  startDate: ISODate;
  /** Oldest first; the last revision is the goal's current state. */
  revisions: GoalRevision[];
}

export const currentRevision = (g: FitnessGoal): GoalRevision => g.revisions[g.revisions.length - 1];

/** The revision in force on a date (for historical comparison), or null before the goal started. */
export function revisionOn(g: FitnessGoal, date: ISODate): GoalRevision | null {
  if (date < g.startDate) return null;
  let cur: GoalRevision | null = null;
  for (const r of g.revisions) if (r.effectiveFrom <= date) cur = r;
  return cur ?? g.revisions[0];
}

export function validateGoalRevision(r: GoalRevision): string[] {
  const e: string[] = [];
  if (!r.title.trim()) e.push("Give the goal a title.");
  if (r.title.length > 120) e.push("Goal title is too long (max 120 characters).");
  if (!isISODate(r.effectiveFrom)) e.push("Effective date must be a valid date.");
  if (r.targetDate !== null && (!isISODate(r.targetDate) || r.targetDate < r.effectiveFrom)) e.push("Target date must be on or after the start.");
  if (r.target) {
    const { min, max } = r.target;
    for (const v of [min, max]) if (v !== null && !Number.isFinite(v)) e.push("Targets must be numbers.");
    if (min !== null && max !== null && min > max) e.push("The lower target must not exceed the upper target.");
    if (min === null && max === null) e.push("Enter a target value or remove the target.");
  }
  return e;
}

export function newGoal(id: string, type: FitnessGoalType, first: Omit<GoalRevision, "status">): FitnessGoal {
  return { id, type, startDate: first.effectiveFrom, revisions: [{ ...first, status: "active" }] };
}

/** Append a revision. Earlier revisions are never modified. */
export function reviseGoal(g: FitnessGoal, change: Partial<Omit<GoalRevision, "at" | "effectiveFrom">>, effectiveFrom: ISODate, at: string): FitnessGoal {
  const cur = currentRevision(g);
  if (cur.status === "completed" || cur.status === "abandoned") {
    if (!change.status || change.status === cur.status) throw new Error("A finished goal can only be reopened (set it active) before other changes.");
  }
  if (effectiveFrom < cur.effectiveFrom) throw new Error("A revision cannot take effect before the current one.");
  return { ...g, revisions: [...g.revisions, { ...cur, ...change, at, effectiveFrom }] };
}

export const pauseGoal = (g: FitnessGoal, on: ISODate, at: string, note: string | null = null) => reviseGoal(g, { status: "paused", note }, on, at);
export const resumeGoal = (g: FitnessGoal, on: ISODate, at: string) => reviseGoal(g, { status: "active", note: null }, on, at);
export const completeGoal = (g: FitnessGoal, on: ISODate, at: string, note: string | null = null) => reviseGoal(g, { status: "completed", note }, on, at);

/** Days a goal has been active (paused spans excluded) up to `asOf`. */
export function activeDays(g: FitnessGoal, asOf: ISODate): number {
  const rs = g.revisions;
  let days = 0;
  for (let i = 0; i < rs.length; i++) {
    const from = rs[i].effectiveFrom;
    const to = i + 1 < rs.length ? rs[i + 1].effectiveFrom : asOf;
    if (rs[i].status !== "active" || to <= from || from > asOf) continue;
    const end = to > asOf ? asOf : to;
    days += Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
  }
  return days;
}

/** Only one primary goal may be active at a time; a new primary demotes the others. */
export function assignPrimary(goals: FitnessGoal[], primaryId: string, on: ISODate, at: string): FitnessGoal[] {
  return goals.map((g) => {
    const cur = currentRevision(g);
    if (g.id === primaryId) return cur.priority === "primary" ? g : reviseGoal(g, { priority: "primary" }, on, at);
    return cur.priority === "primary" && cur.status === "active" ? reviseGoal(g, { priority: "secondary" }, on, at) : g;
  });
}
