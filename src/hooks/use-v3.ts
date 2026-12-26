"use client";
/**
 * V3 data hooks. `usePersonalData` assembles, once per render, the inputs
 * the assistant, coach, intelligence engine and recovery indicator share,
 * from the same cached queries the V2 pages use (no extra requests for
 * data another page already loaded).
 */
import * as React from "react";
import type {
  ChallengeRecord, FitnessGoalRecord, FoodLibraryItem, HabitLogRecord, HabitRecord, InsightFeedbackRecord, ISODate, MealTemplate, RecipeRecord, RecipeVersionRecord,
  SimulationScenarioRecord, SleepEntry, WellnessEntry, WorkoutPlanRecord,
} from "@/lib/db/types";
import { selectAll } from "@/lib/cloud/read";
import type { TableName } from "@/lib/cloud/tables";
import { useActivityRange, useCloud, useFoodRange, useGoals, useOverridesRange, useProfile, useSettings, useWeights, useWorkoutData } from "./use-data";
import { useHealthSamples, useTimeZone } from "./use-health";
import { nutritionSeries } from "@/lib/analytics/nutrition";
import { dailyWeights } from "@/lib/analytics/body";
import { summarizeSleep } from "@/lib/health/sleep";
import { dailySampleAverage } from "@/lib/health/reconcile";
import { sleepNights, type SleepNight } from "@/lib/recovery/sleep-insights";
import type { RecoveryDay } from "@/lib/recovery/recovery";
import type { AssistantData } from "@/lib/assistant/answer";
import type { EngineInput } from "@/lib/intelligence/engine";
import { dateRange, shiftDate, todayISO } from "@/lib/utils/dates";
import { nowIso } from "@/lib/utils/ids";
import type { PlannedSession } from "@/lib/coach/coach";

const all = <T,>(t: TableName) => () => selectAll<T>(t);

export const useFitnessGoals = () => useCloud(["fitnessGoals"], ["fitnessGoals"], all<FitnessGoalRecord>("fitnessGoals"));
export const useRecipes = () => useCloud(["recipes"], ["recipes"], all<RecipeRecord>("recipes"));
export const useRecipeVersions = () => useCloud(["recipeVersions"], ["recipeVersions"], all<RecipeVersionRecord>("recipeVersions"));
export const useMealTemplates = () => useCloud(["mealTemplates"], ["mealTemplates"], all<MealTemplate>("mealTemplates"));
export const useHabits = () => useCloud(["habits"], ["habits"], () => selectAll<HabitRecord>("habits", { order: [["order", "asc"]] }));
export const useHabitLogs = () => useCloud(["habitLogs"], ["habitLogs"], all<HabitLogRecord>("habitLogs"));
export const useChallenges = () => useCloud(["challenges"], ["challenges"], all<ChallengeRecord>("challenges"));
export const useInsightFeedback = () => useCloud(["insightFeedback"], ["insightFeedback"], all<InsightFeedbackRecord>("insightFeedback"));
export const useScenarios = () => useCloud(["simulationScenarios"], ["simulationScenarios"], all<SimulationScenarioRecord>("simulationScenarios"));
export const useWorkoutPlans = () => useCloud(["workoutPlans"], ["workoutPlans"], all<WorkoutPlanRecord>("workoutPlans"));
export const useFoodLibrary = () => useCloud(["foodLibrary"], ["foodLibrary"], all<FoodLibraryItem>("foodLibrary"));

const byDate = (start: ISODate, end: ISODate) => (q: import("@/lib/cloud/read").Query) => q.gte("date", start).lte("date", end);
const useSleepEntries = (start: ISODate, end: ISODate) =>
  useCloud(["sleepEntries", start, end], ["sleepEntries"], () => selectAll<SleepEntry>("sleepEntries", { where: byDate(start, end) }));
const useWellness = (start: ISODate, end: ISODate) =>
  useCloud(["wellnessEntries", start, end], ["wellnessEntries"], () => selectAll<WellnessEntry>("wellnessEntries", { where: byDate(start, end) }));

const HEALTH_TYPES = ["sleep_analysis", "resting_heart_rate", "hrv_sdnn"] as const;

export interface PersonalData {
  today: ISODate;
  assistant: AssistantData;
  engine: EngineInput;
  recovery: RecoveryDay[];
  nights: SleepNight[];
  plan: PlannedSession[];
  activePlan: WorkoutPlanRecord | null;
  maintenanceInUse: number | null;
}

/** Everything the V3 intelligence needs for the last `days` days. Undefined while loading. */
export function usePersonalData(days = 120): PersonalData | undefined {
  const today = todayISO();
  const start = shiftDate(today, -(days - 1));
  const food = useFoodRange(start, today);
  const overrides = useOverridesRange(start, today);
  const goals = useGoals();
  const activity = useActivityRange(start, today);
  const weights = useWeights();
  const workouts = useWorkoutData();
  const settings = useSettings();
  const profile = useProfile();
  const tz = useTimeZone();
  const samples = useHealthSamples(HEALTH_TYPES, shiftDate(start, -1), today);
  const sleep = useSleepEntries(start, today);
  const wellness = useWellness(start, today);
  const plans = useWorkoutPlans();
  const feedback = useInsightFeedback();

  return React.useMemo(() => {
    if ([food, overrides, goals, activity, weights, workouts, settings, profile, tz, samples, sleep, wellness, plans, feedback].some((v) => v === undefined)) return undefined;
    const nutrition = nutritionSeries(start, today, food!, overrides!);
    const dw = dailyWeights(weights!);
    const nights = sleepNights(sleep!, summarizeSleep(samples!.filter((s) => s.sampleType === "sleep_analysis"), tz!), tz!);
    const rhr = dailySampleAverage(samples!, "resting_heart_rate");
    const hrv = dailySampleAverage(samples!, "hrv_sdnn");
    const nightBy = new Map(nights.map((n) => [n.date, n]));
    const well = new Map(wellness!.map((w) => [w.date, w]));
    const minutes = new Map<ISODate, number>();
    for (const s of workouts!.sessions) minutes.set(s.date, (minutes.get(s.date) ?? 0) + (s.durationMin ?? 45));
    const firstWorkout = workouts!.sessions[0]?.date ?? null;
    const recovery: RecoveryDay[] = dateRange(start, today).map((date) => ({
      date,
      sleepMin: nightBy.get(date)?.asleepMin ?? null,
      restingHr: rhr.get(date)?.value ?? null,
      hrvMs: hrv.get(date)?.value ?? null,
      // Training load is only known from the first logged workout on; before that it is unknown, not zero.
      load: firstWorkout && date >= firstWorkout ? (minutes.get(date) ?? 0) : null,
      energy: well.get(date)?.energy ?? null,
      soreness: well.get(date)?.soreness ?? null,
    }));
    const activePlan = plans!.find((p) => p.active) ?? null;
    const plan: PlannedSession[] = activePlan ? activePlan.days.filter((d) => d.weekday !== null).map((d) => ({ weekday: d.weekday!, label: d.label, exercises: d.exercises.map((e) => e.name) })) : [];
    const assistant: AssistantData = {
      today, nutrition, food: food!, goals: goals!, activity: activity!, weights: dw, sessions: workouts!.sessions, exercises: workouts!.exercises, sets: workouts!.sets,
      sleep: nights, calorieTolerancePct: settings?.calorieTolerancePct ?? 5,
    };
    const maintenanceInUse = profile?.maintenanceCaloriesOverride ?? null;
    const engine: EngineInput = {
      today, nutrition, food: food!, goals: goals!, activity: activity!, weights: dw, measurements: [], sessions: workouts!.sessions, exercises: workouts!.exercises, sets: workouts!.sets,
      calorieTolerancePct: settings?.calorieTolerancePct ?? 5, now: nowIso(), sleep: nights, recovery, maintenanceInUse,
      plannedWeekdays: plan.map((p) => p.weekday), expectsWeightChange: /loss|gain|cut|bulk|recomp/i.test(profile?.primaryGoal ?? ""),
      feedback: feedback!.map((f) => ({ insightKey: f.insightKey, fingerprint: f.fingerprint, kind: f.kind, until: f.until, at: f.createdAt })),
    };
    return { today, assistant, engine, recovery, nights, plan, activePlan, maintenanceInUse };
  }, [food, overrides, goals, activity, weights, workouts, settings, profile, tz, samples, sleep, wellness, plans, feedback, start, today]);
}
