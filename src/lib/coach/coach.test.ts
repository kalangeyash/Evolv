import { describe, expect, it } from "vitest";
import { nutritionSeries } from "@/lib/analytics/nutrition";
import { dateRange } from "@/lib/utils/dates";
import { activity, exercise, food, goal, session, set, weight } from "@/test/builders";
import { eveningSummary, morningSummary, periodReview, todaySummary, type CoachData } from "./coach";

const TODAY = "2026-03-14"; // Saturday

function data(over: Partial<CoachData> = {}): CoachData {
  const days = dateRange("2026-02-01", TODAY);
  const entries = days.flatMap((d) => (d === TODAY ? [food(d, { calories: 800, protein: 60 })] : [food(d, { calories: 2000, protein: 150 })]));
  const s1 = session("2026-03-07", { name: "Legs" });
  const s2 = session("2026-03-12", { name: "Push" });
  const e1 = exercise(s1.id, "Squat");
  const e0s = session("2026-02-20", { name: "Legs" });
  const e0 = exercise(e0s.id, "Squat");
  return {
    today: TODAY, nutrition: nutritionSeries("2026-02-01", TODAY, entries, []), food: entries, goals: [goal({ calories: 2000, protein: 150, steps: 8000 })],
    activity: days.map((d) => activity(d, { steps: 9000 })), weights: days.filter((_, i) => i % 2 === 0).map((d, i) => weight(d, 80 - i * 0.05)),
    sessions: [e0s, s1, s2], exercises: [e0, e1, exercise(s2.id, "Bench press")], sets: [set(e0s.id, e0.id, 5, 100), set(s1.id, e1.id, 5, 110)],
    sleep: [], calorieTolerancePct: 5, plan: [{ weekday: 6, label: "Legs", exercises: ["Squat"] }], ...over,
  };
}

describe("today", () => {
  it("shows consumed, remaining, plan and previous performance", () => {
    const t = todaySummary(data());
    expect(t.calories).toEqual({ consumed: 800, target: 2000, remaining: 1200, complete: true });
    expect(t.macros.find((m) => m.key === "protein")).toMatchObject({ consumed: 60, target: 150, met: false });
    expect(t.plannedWorkout?.label).toBe("Legs");
    expect(t.lastSameWorkout?.date).toBe("2026-03-07");
    expect(t.steps.value).toBe(9000);
    expect(t.weightTrend!.kgPerWeek).toBeLessThan(0);
  });
  it("lists missing data honestly", () => {
    const t = todaySummary(data({ food: [], nutrition: nutritionSeries("2026-02-01", TODAY, [], []), weights: [], goals: [] }));
    expect(t.missing).toEqual(["No food logged today.", "No weigh-ins yet.", "No targets set."]);
    expect(t.calories.consumed).toBeNull();
  });
  it("morning and evening summaries use only real numbers", () => {
    expect(morningSummary(data())).toContain("Yesterday: 2,000 kcal against 2,000 (+0).");
    const ev = eveningSummary(data());
    expect(ev).toContain("800 of 2,000 kcal logged (1,200 remaining).");
    expect(ev).toContain("Protein 60 of 150 g.");
    expect(ev).toContain("Legs was planned and is not logged.");
  });
});

describe("period review", () => {
  it("summarises the week with comparisons and records", () => {
    const r = periodReview(data(), "2026-03-09", "2026-03-15", "week");
    expect(r.end).toBe(TODAY); // never past today
    expect(r.nutrition.days).toBe(6);
    expect(r.nutrition.caloriesMet).toEqual({ met: 5, of: 6 });
    expect(r.training.sessions).toBe(1);
    expect(r.training.planned).toBe(1);
    expect(r.comparison.sessions).toBe(1);
    expect(r.comparison.avgCalories).toBe(2000);
    expect(r.activity.avgSteps).toBe(9000);
    expect(r.achievements.join(" ")).toMatch(/Calories within target on 5 of 6/);
  });
  it("includes strength records set in the period", () => {
    const r = periodReview(data(), "2026-03-02", "2026-03-08", "week");
    expect(r.training.records).toEqual(["Squat: e1RM 128.3 kg (from 116.7)"]);
  });
});
