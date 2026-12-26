/**
 * Synthetic record builders for unit tests. Values are arbitrary test
 * data, not anyone's real measurements.
 */
import type { ActivityEntry, FoodEntry, GoalVersion, SleepEntry, WorkoutExercise, WorkoutSession, WorkoutSet } from "@/lib/db/types";
import type { DailyWeight } from "@/lib/analytics/body";
import type { InsightContext } from "@/lib/analytics/insights";

export const T = "2026-01-01T00:00:00.000Z";
let n = 0;
const uid = (p: string) => `${p}${++n}`;

export const goal = (over: Partial<GoalVersion> = {}): GoalVersion => ({
  id: uid("g"), effectiveFrom: "1970-01-01", calories: 2000, protein: 150, carbs: 200, fat: 70, fiber: 30,
  steps: null, moveCalories: null, exerciseMinutes: null, standHours: null, targetWeightKg: null, targetWaistCm: null,
  note: null, source: "manual", createdAt: T, updatedAt: T, ...over,
});

export const food = (date: string, v: Partial<FoodEntry> = {}): FoodEntry => ({
  id: uid("f"), date, time: "08:00", order: n, entryNumber: null, mealCategory: "breakfast", mealLabel: null, mealName: "Oats",
  description: null, quantity: null, brand: null, calories: 500, protein: 30, carbs: 60, fat: 15, fiber: 8,
  foodScore: null, foodScoreScale: null, approximateFields: [], source: "manual", importId: null, corrected: false,
  correctedFields: [], original: null, notes: null, createdAt: T, updatedAt: T, ...v,
});

export const activity = (date: string, v: Partial<ActivityEntry> = {}): ActivityEntry => ({
  id: uid("a"), date, moveCalories: null, moveGoal: null, exerciseMinutes: null, exerciseGoal: null, standHours: null, standGoal: null,
  steps: null, distanceKm: null, source: "manual", importId: null, corrected: false, correctedFields: [], notes: null, createdAt: T, updatedAt: T, ...v,
});

export const session = (date: string, v: Partial<WorkoutSession> = {}): WorkoutSession => ({
  id: uid("s"), date, startTime: null, name: "Workout", type: "strength", durationMin: 60, distanceKm: null, calories: null,
  avgHeartRate: null, avgSpeedKmh: null, notes: null, source: "manual", importId: null, createdAt: T, updatedAt: T, ...v,
});

export const exercise = (sessionId: string, name: string, v: Partial<WorkoutExercise> = {}): WorkoutExercise => ({
  id: uid("e"), sessionId, exerciseId: null, name, muscleGroup: null, order: 1, notes: null, createdAt: T, updatedAt: T, ...v,
});

export const set = (sessionId: string, workoutExerciseId: string, reps: number | null, weightKg: number | null, setNumber = 1): WorkoutSet => ({
  id: uid("t"), sessionId, workoutExerciseId, setNumber, reps, weightKg, restSec: null, notes: null, createdAt: T, updatedAt: T,
});

export const sleep = (date: string, durationMin: number, v: Partial<SleepEntry> = {}): SleepEntry => ({
  id: uid("z"), date, startAt: null, endAt: null, durationMin, quality: null, source: "manual", note: null, createdAt: T, updatedAt: T, ...v,
});

export const weight = (date: string, weightKg: number): DailyWeight => ({ date, weightKg, readings: 1 });

export const context = (over: Partial<InsightContext>): InsightContext => ({
  today: "2026-03-14", nutrition: [], food: [], goals: [goal()], activity: [], weights: [], measurements: [],
  sessions: [], exercises: [], sets: [], calorieTolerancePct: 5, ...over,
});
