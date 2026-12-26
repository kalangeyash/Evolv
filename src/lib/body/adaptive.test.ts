import { describe, expect, it } from "vitest";
import type { FoodEntry } from "@/lib/db/types";
import { nutritionSeries } from "@/lib/analytics/nutrition";
import type { DailyWeight } from "@/lib/analytics/body";
import { dateRange, shiftDate } from "@/lib/utils/dates";
import { ewma, mad, median, modifiedZ, normalCdf, normalQuantile, quantile, sampleSd, theilSen } from "@/lib/stats/robust";
import { bmrEstimates, detectPlateau, forecastWeight, maintenanceSuggestion, observedMaintenance, sideDifference, weightTrend } from "./adaptive";

const T = "2026-01-01T00:00:00.000Z";
let n = 0;
const food = (date: string, calories: number | null): FoodEntry => ({
  id: `f${n++}`, date, time: null, order: n, entryNumber: null, mealCategory: "lunch", mealLabel: null, mealName: "Meal", description: null, quantity: null,
  brand: null, calories, protein: 100, carbs: 250, fat: 70, fiber: 30, foodScore: null, foodScoreScale: null, approximateFields: [], source: "manual",
  importId: null, corrected: false, correctedFields: [], original: null, notes: null, createdAt: T, updatedAt: T,
});
const END = "2026-03-28";
const START = shiftDate(END, -27);
const days = dateRange(START, END);
const linearWeights = (startKg: number, kgPerWeek: number, every = 1): DailyWeight[] =>
  days.filter((_, i) => i % every === 0).map((d) => ({ date: d, weightKg: startKg + (kgPerWeek / 7) * days.indexOf(d), readings: 1 }));

describe("robust statistics", () => {
  it("median, MAD, quantile and SD", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(mad([1, 1, 2, 2, 4, 6, 9])).toBe(1);
    expect(quantile([1, 2, 3, 4, 5], 0.25)).toBe(2);
    expect(sampleSd([2, 4, 4, 4, 5, 5, 7, 9])).toBeCloseTo(2.138, 3);
    expect(modifiedZ(100, [10, 11, 12, 13, 14])).toBeGreaterThan(3.5);
  });
  it("normal quantile and CDF match tables", () => {
    expect(normalQuantile(0.975)).toBeCloseTo(1.959964, 5);
    expect(normalQuantile(0.95)).toBeCloseTo(1.644854, 5);
    expect(normalQuantile(0.01)).toBeCloseTo(-2.326348, 5);
    expect(normalCdf(1.96)).toBeCloseTo(0.975, 4);
    expect(normalCdf(0)).toBeCloseTo(0.5, 6);
  });
  it("Theil–Sen recovers an exact line and ignores an outlier", () => {
    const pts = Array.from({ length: 10 }, (_, x) => ({ x, y: 2 * x + 1 }));
    expect(theilSen(pts)).toMatchObject({ slope: 2, intercept: 1, low: 2, high: 2 });
    pts[5].y = 500;
    expect(theilSen(pts)!.slope).toBe(2);
  });
  it("time-aware EWMA weights gaps by half-life", () => {
    const s = ewma([{ t: 0, v: 0 }, { t: 1, v: 10 }], 1);
    expect(s[1].smooth).toBe(5);
    const gap = ewma([{ t: 0, v: 0 }, { t: 3, v: 10 }], 1);
    expect(gap[1].smooth).toBeCloseTo(8.75, 10); // α = 1 − 0.5³
  });
});

describe("weight trend", () => {
  it("measures kg/week and screens a typo weigh-in", () => {
    const w = linearWeights(80, -0.5);
    w[10] = { ...w[10], weightKg: 88 };
    const t = weightTrend(w, START, END)!;
    expect(t.kgPerWeek).toBeCloseTo(-0.5, 2);
    expect(t.outliers).toBe(1);
    expect(t.points[10].outlier).toBe(true);
  });
  it("needs enough data", () => {
    expect(weightTrend(linearWeights(80, 0).slice(0, 3), START, END)).toBeNull();
  });
});

describe("observed maintenance", () => {
  const series = nutritionSeries(START, END, days.map((d) => food(d, 2500)), []);

  it("equals intake minus the energy of the weight trend", () => {
    // 2,500 kcal/day while losing 0.5 kg/week: 2500 + (0.5 / 7) × 7700 = 3050.
    const m = observedMaintenance(series, linearWeights(80, -0.5), END);
    expect(m.kcal).toBe(3050);
    expect(m.low).toBe(3050);
    expect(m.high).toBe(3050);
    expect(m.confidence).toBe("high");
    expect(m.evidence).toMatchObject({ completeIntakeDays: 28, avgIntake: 2500, kgPerWeek: -0.5 });
  });

  it("widens the range when days are unlogged and refuses with too little data", () => {
    const sparse = nutritionSeries(START, END, days.filter((_, i) => i % 2 === 0).map((d) => food(d, 2500)), []);
    const m = observedMaintenance(sparse, linearWeights(80, -0.5), END);
    expect(m.kcal).toBe(3050);
    expect(m.limitations.join(" ")).toMatch(/assumed similar/);
    const tiny = observedMaintenance(nutritionSeries(START, END, days.slice(0, 5).map((d) => food(d, 2500)), []), linearWeights(80, -0.5, 9), END);
    expect(tiny.kcal).toBeNull();
    expect(tiny.confidence).toBe("insufficient");
    expect(tiny.limitations.length).toBeGreaterThanOrEqual(2);
  });

  it("partial days are not used as intake", () => {
    const entries = days.flatMap((d, i) => (i < 20 ? [food(d, 2500)] : [food(d, 2500), food(d, null)]));
    const m = observedMaintenance(nutritionSeries(START, END, entries, []), linearWeights(80, 0), END);
    expect(m.evidence.completeIntakeDays).toBe(20);
    expect(m.evidence.partialDays).toBe(8);
  });

  it("suggests a change only with evidence, and never applies it", () => {
    const m = observedMaintenance(series, linearWeights(80, -0.5), END);
    expect(maintenanceSuggestion(2600, m)).toMatchObject({ suggest: true, change: 450 });
    expect(maintenanceSuggestion(3050, m).suggest).toBe(false);
    const weak = { ...m, confidence: "low" as const, low: 2500, high: 3600 };
    expect(maintenanceSuggestion(2600, weak).suggest).toBe(false);
  });
});

describe("plateau detection", () => {
  it("distinguishes insufficient, stable and changing", () => {
    expect(detectPlateau(linearWeights(80, 0, 7), END).status).toBe("insufficient-data");
    const flat = linearWeights(80, 0).map((w, i) => ({ ...w, weightKg: 80 + (i % 2 ? 0.1 : -0.1) }));
    const p = detectPlateau(flat, END, { expectsChange: true });
    expect(p.status).toBe("stable");
    expect(p.explanation).toMatch(/may be a plateau/);
    expect(detectPlateau(linearWeights(80, -0.7), END).status).toBe("changing");
  });
});

describe("forecast", () => {
  it("projects ranges and a goal window", () => {
    const t = weightTrend(linearWeights(80, -0.5), START, END)!;
    const f = forecastWeight(t, END, 84, { targetKg: t.latestSmoothed - 2 });
    expect(f.goalWindow?.likely).toBe(28); // 2 kg at 0.5 kg/week
    for (const p of f.points) expect(p.low).toBeLessThanOrEqual(p.mid);
    expect(f.assumptions.join(" ")).toMatch(/not a prediction/);
    // 385 kcal/day less ≈ 0.35 kg/week faster.
    const g = forecastWeight(t, END, 28, { extraKcalPerDay: -385 });
    expect(g.points[g.points.length - 1].mid).toBeCloseTo(t.latestSmoothed - 0.85 * 4, 1);
    expect(forecastWeight(t, END, 400).horizonDays).toBe(182);
  });
  it("gives no goal window when the trend heads away", () => {
    const t = weightTrend(linearWeights(80, 0.5), START, END)!;
    expect(forecastWeight(t, END, 30, { targetKg: 70 }).goalWindow?.likely).toBeNull();
  });
});

describe("BMR and measurements", () => {
  it("computes Mifflin–St Jeor and Katch–McArdle", () => {
    const b = bmrEstimates({ weightKg: 80, heightCm: 180, ageYears: 30, sex: "male", bodyFatPct: 20 });
    expect(b.find((x) => x.method === "Mifflin–St Jeor")?.kcal).toBe(1780); // 800 + 1125 − 150 + 5
    expect(b.find((x) => x.method === "Katch–McArdle")?.kcal).toBe(1752); // 370 + 21.6 × 64
    expect(bmrEstimates({ weightKg: 80, heightCm: null, ageYears: null, sex: null, bodyFatPct: null })).toEqual([]);
  });
  it("reports left/right differences", () => {
    expect(sideDifference(35, 36)).toEqual({ diff: 1, pct: 2.78, larger: "right" });
    expect(sideDifference(null, 36)).toBeNull();
  });
});
