/**
 * V3 Phase 1 regression tests. Each block reproduces a defect found in the
 * V3 audit (docs/v3/REPOSITORY_AUDIT.md) with independently computed
 * expectations. They were written first and failed against the V2 code.
 */
import { describe, expect, it } from "vitest";
import type { DailyNutritionSummary, FoodEntry, GoalVersion, WorkoutExercise, WorkoutSession, WorkoutSet } from "@/lib/db/types";
import { progressState, targetMet } from "./goals";
import { consecutiveBelowTarget, dayNutrition, nutritionSeries, periodNutrition } from "./nutrition";
import { exerciseRecords } from "./workouts";
import { generateInsights, type InsightContext } from "./insights";
import { trendMaintenance } from "./energy";
import { dateRange, shiftDate } from "@/lib/utils/dates";

const T = "2026-01-01T00:00:00.000Z";
const goal = (over: Partial<GoalVersion> = {}): GoalVersion => ({
  id: "g1", effectiveFrom: "1970-01-01", calories: 2000, protein: 150, carbs: 200, fat: 70, fiber: 30,
  steps: null, moveCalories: null, exerciseMinutes: null, standHours: null, targetWeightKg: null, targetWaistCm: null,
  note: null, source: "manual", createdAt: T, updatedAt: T, ...over,
});
let n = 0;
const food = (date: string, v: Partial<FoodEntry> = {}): FoodEntry => ({
  id: `f${n++}`, date, time: "08:00", order: n, entryNumber: null, mealCategory: "breakfast", mealLabel: null, mealName: "Oats",
  description: null, quantity: null, brand: null, calories: 500, protein: 30, carbs: 60, fat: 15, fiber: 8,
  foodScore: null, foodScoreScale: null, approximateFields: [], source: "manual", importId: null, corrected: false,
  correctedFields: [], original: null, notes: null, createdAt: T, updatedAt: T, ...v,
});
const baseCtx = (over: Partial<InsightContext>): InsightContext => ({
  today: "2026-03-14", nutrition: [], food: [], goals: [goal()], activity: [], weights: [], measurements: [],
  sessions: [], exercises: [], sets: [], calorieTolerancePct: 5, ...over,
});

/* ------------------------------------------------------------- BUG-001 */
describe("BUG-001: inclusive goal boundaries agree between targetMet and progressState", () => {
  const cases: [Parameters<typeof targetMet>[0], number, number, number, boolean][] = [
    ["calories", 1900, 2000, 5, true], // exactly −5%
    ["calories", 2100, 2000, 5, true], // exactly +5%
    ["calories", 1899.9, 2000, 5, false],
    ["calories", 2100.1, 2000, 5, false],
    ["carbs", 220, 200, 5, true], // exactly +10%
    ["carbs", 180, 200, 5, true], // exactly −10%
    ["fat", 220.1, 200, 5, false],
    ["protein", 142.5, 150, 5, true], // exactly 95%
    ["protein", 142.49, 150, 5, false],
    ["fiber", 28.5, 30, 5, true],
    ["calories", 2310, 2200, 5, true], // decimal-unfriendly ratio 1.05
    ["carbs", 0.33, 0.3, 5, true], // 0.33 / 0.3 = 1.1000000000000003 in floating point
  ];
  it.each(cases)("%s: %s of %s, tolerance %s → met %s", (key, consumed, target, tol, met) => {
    expect(targetMet(key, consumed, target, tol)).toBe(met);
    const state = progressState(key, consumed, target, tol);
    // "within" (or "above" for protein/fiber, which have no upper limit) ⇔ met
    const stateMet = state === "within" || ((key === "protein" || key === "fiber") && state === "above");
    expect(stateMet).toBe(met);
  });

  it("handles zero, missing and invalid inputs as unknown", () => {
    expect(targetMet("calories", 1900, 0)).toBeNull();
    expect(progressState("calories", 1900, 0)).toBe("unknown");
    expect(targetMet("calories", null, 2000)).toBeNull();
    expect(targetMet("calories", Number.NaN, 2000)).toBeNull();
    expect(progressState("calories", Number.NaN, 2000)).toBe("unknown");
    expect(targetMet("calories", -5, 2000)).toBeNull();
    expect(targetMet("calories", 1900, Number.POSITIVE_INFINITY)).toBeNull();
    expect(targetMet("calories", 0, 2000)).toBe(false);
  });
});

/* ------------------------------------------------------------- BUG-002 */
describe("BUG-002: calorie insight uses the target in force on each day", () => {
  it("does not report a surplus when every historical target was met exactly", () => {
    const goals = [goal({ id: "a", effectiveFrom: "1970-01-01", calories: 2500 }), goal({ id: "b", effectiveFrom: "2026-03-08", calories: 2000 })];
    const days = dateRange("2026-03-01", "2026-03-14");
    const entries = days.map((d) => food(d, { calories: d < "2026-03-08" ? 2500 : 2000 }));
    const nutrition = nutritionSeries("2026-03-01", "2026-03-14", entries, []);
    const out = generateInsights(baseCtx({ today: "2026-03-14", nutrition, food: entries, goals }));
    expect(out.find((i) => i.id === "calories-vs-target")).toBeUndefined();
  });

  it("still reports a real surplus against historical targets", () => {
    const goals = [goal({ id: "a", effectiveFrom: "1970-01-01", calories: 2500 }), goal({ id: "b", effectiveFrom: "2026-03-08", calories: 2000 })];
    const days = dateRange("2026-03-01", "2026-03-14");
    const entries = days.map((d) => food(d, { calories: d < "2026-03-08" ? 2875 : 2300 })); // +15% every day
    const nutrition = nutritionSeries("2026-03-01", "2026-03-14", entries, []);
    const ins = generateInsights(baseCtx({ today: "2026-03-14", nutrition, food: entries, goals })).find((i) => i.id === "calories-vs-target");
    expect(ins).toBeDefined();
    expect(ins!.observation).toContain("15%");
  });
});

/* ------------------------------------------------------------- BUG-003 */
describe("BUG-003: partial nutrient days are not treated as complete", () => {
  // Day 1 complete (2 entries, 60 g protein). Day 2 has one entry with
  // protein unknown, so its 30 g protein total is a lower bound only.
  const entries = [
    food("2026-03-01"), food("2026-03-01"),
    food("2026-03-02"), food("2026-03-02", { protein: null }),
  ];
  const series = nutritionSeries("2026-03-01", "2026-03-02", entries, []);
  const p = periodNutrition(series, [goal({ protein: 60 })]);

  it("averages only days with complete data for that nutrient", () => {
    expect(p.averages.protein).toBe(60);
    expect(p.averages.calories).toBe(1000);
  });
  it("excludes partial days from lowest/highest records", () => {
    expect(p.lowest.protein?.date).toBe("2026-03-01");
  });
  it("does not count a partial day as a missed target", () => {
    expect(p.targetMetDays.protein).toEqual({ met: 1, of: 1 });
  });
  it("reports coverage per nutrient", () => {
    expect(p.coverage.protein).toEqual({ complete: 1, partial: 1, missing: 0 });
    expect(p.coverage.calories).toEqual({ complete: 2, partial: 0, missing: 0 });
  });
  it("does not let a partial day extend a below-target streak", () => {
    const s = nutritionSeries("2026-03-01", "2026-03-03", [
      food("2026-03-01", { fiber: 5 }),
      food("2026-03-02", { fiber: 5 }), food("2026-03-02", { fiber: null }),
      food("2026-03-03", { fiber: 5 }),
    ], []);
    // Only the last day is a known miss; the partial day breaks the run as "unknown".
    expect(consecutiveBelowTarget(s, "fiber", [goal()]).count).toBe(1);
  });
});

/* ------------------------------------------------------------- BUG-004 */
describe("BUG-004: reported daily totals have one completeness policy", () => {
  const override = (date: string, totals: Partial<DailyNutritionSummary["totals"]>): DailyNutritionSummary => ({
    id: `s${date}`, date, mode: "reported", importId: null, createdAt: T, updatedAt: T,
    totals: { calories: null, protein: null, carbs: null, fat: null, fiber: null, ...totals },
  });

  it("treats a reported value as complete for that nutrient, and its null as missing", () => {
    const d = dayNutrition("2026-03-01", [food("2026-03-01", { calories: null })], override("2026-03-01", { calories: 2100, protein: 140 }));
    expect(d.complete.calories).toBe(true);
    expect(d.complete.protein).toBe(true);
    expect(d.complete.fiber).toBe(false);
    // Entry-level gaps are still visible.
    expect(d.missing.calories).toBe(1);
  });

  it("maintenance from trend counts reported-total days the same way energy balance does", () => {
    const days = dateRange("2026-03-01", "2026-03-14");
    const entries = days.map((d) => food(d, { calories: null })); // entries lack calories...
    const overrides = days.map((d) => override(d, { calories: 2400 })); // ...but the reported total is chosen
    const series = nutritionSeries("2026-03-01", "2026-03-14", entries, overrides);
    const weights = days.map((d) => ({ date: d, weightKg: 80, readings: 1 }));
    const m = trendMaintenance(series, weights);
    expect(m.kcal).toBe(2400);
  });
});

/* ------------------------------------------------------------- BUG-005 / BUG-006 */
describe("BUG-005/006: workout session counting and same-day sessions", () => {
  const session = (id: string, date: string, startTime: string | null = null): WorkoutSession => ({
    id, date, startTime, name: "Push", type: "strength", durationMin: 60, distanceKm: null, calories: null, avgHeartRate: null,
    avgSpeedKmh: null, notes: null, source: "manual", importId: null, createdAt: T, updatedAt: T,
  });
  const ex = (id: string, sessionId: string, name = "Bench Press", order = 0): WorkoutExercise => ({
    id, sessionId, exerciseId: null, name, muscleGroup: "Chest", order, notes: null, createdAt: T, updatedAt: T,
  });
  const set = (id: string, sessionId: string, workoutExerciseId: string, weightKg: number, reps: number, setNumber = 1): WorkoutSet => ({
    id, sessionId, workoutExerciseId, setNumber, reps, weightKg, restSec: null, notes: null, createdAt: T, updatedAt: T,
  });

  it("counts distinct sessions when an exercise appears twice in one session", () => {
    const sessions = [session("s1", "2026-03-01")];
    const exercises = [ex("e1", "s1", "Bench Press", 0), ex("e2", "s1", "Bench Press", 2)];
    const sets = [set("a", "s1", "e1", 60, 8), set("b", "s1", "e2", 50, 10)];
    const rec = exerciseRecords(sessions, exercises, sets)[0];
    expect(rec.sessions).toBe(1);
    expect(rec.totalSets).toBe(2);
    expect(rec.blocks).toBe(2);
  });

  it("keeps morning and evening sessions separate in session progression", () => {
    const sessions = [session("am", "2026-03-01", "07:00"), session("pm", "2026-03-01", "19:00")];
    const exercises = [ex("e1", "am"), ex("e2", "pm")];
    const sets = [set("a", "am", "e1", 60, 8), set("b", "pm", "e2", 70, 5)];
    const rec = exerciseRecords(sessions, exercises, sets)[0];
    expect(rec.sessions).toBe(2);
    expect(rec.sessionProgression.map((p) => [p.sessionId, p.topWeight])).toEqual([["am", 60], ["pm", 70]]);
    // Daily aggregation is still available and combines them.
    expect(rec.progression).toHaveLength(1);
    expect(rec.progression[0].topWeight).toBe(70);
  });
});

/* ------------------------------------------------------------- BUG-007 */
describe("BUG-007: future-dated records are excluded from insights", () => {
  it("ignores a future fiber streak and future strength sessions", () => {
    const today = "2026-03-14";
    const days = dateRange("2026-03-01", "2026-03-20");
    // Fiber met every day up to today; below target on future days (planned/mistyped).
    const entries = days.map((d) => food(d, { fiber: d <= today ? 30 : 5 }));
    const nutrition = nutritionSeries("2026-03-01", "2026-03-20", entries, []);
    const out = generateInsights(baseCtx({ today, nutrition, food: entries }));
    expect(out.find((i) => i.id === "fiber-streak" || i.id === "fiber-low")).toBeUndefined();
  });

  it("does not use future sessions as strength progression evidence", () => {
    const today = "2026-03-14";
    const mk = (id: string, date: string, w: number) => ({
      s: { id, date, startTime: null, name: "Push", type: "strength" as const, durationMin: 60, distanceKm: null, calories: null, avgHeartRate: null, avgSpeedKmh: null, notes: null, source: "manual" as const, importId: null, createdAt: T, updatedAt: T },
      e: { id: `e${id}`, sessionId: id, exerciseId: null, name: "Squat", muscleGroup: "Legs", order: 0, notes: null, createdAt: T, updatedAt: T },
      set: { id: `x${id}`, sessionId: id, workoutExerciseId: `e${id}`, setNumber: 1, reps: 5, weightKg: w, restSec: null, notes: null, createdAt: T, updatedAt: T },
    });
    const rows = [mk("1", "2026-03-01", 100), mk("2", "2026-03-05", 100), mk("3", shiftDate(today, 3), 140), mk("4", shiftDate(today, 6), 150)];
    const out = generateInsights(baseCtx({ today, sessions: rows.map((r) => r.s), exercises: rows.map((r) => r.e), sets: rows.map((r) => r.set) }));
    expect(out.find((i) => i.id === "strength-up")).toBeUndefined();
  });
});
