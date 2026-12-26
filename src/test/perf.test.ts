/**
 * Opt-in performance measurements on synthetic datasets (30 days to 10
 * years). Run with `pnpm perf`; skipped in the normal suite. Prints a
 * markdown table of median wall-clock times (ms) for the client-side
 * calculations a screen performs. Synthetic data only.
 */
import { describe, expect, it } from "vitest";
import { nutritionSeries } from "@/lib/analytics/nutrition";
import { dailyWeights } from "@/lib/analytics/body";
import { answerQuery, type AssistantData } from "@/lib/assistant/answer";
import { parseQuery } from "@/lib/assistant/query";
import { observedMaintenance, weightTrend } from "@/lib/body/adaptive";
import { periodReview, todaySummary, type CoachData } from "@/lib/coach/coach";
import { runEngine } from "@/lib/intelligence/engine";
import { parseMealText } from "@/lib/nutrition/parse-meal";
import { referenceFoods } from "@/lib/nutrition/reference";
import { searchFoods } from "@/lib/nutrition/search";
import { suggestMeals } from "@/lib/nutrition/optimizer";
import { buildHypotheses } from "@/lib/patterns/hypotheses";
import { discoverPatterns } from "@/lib/patterns/patterns";
import { recoveryIndicator, type RecoveryDay } from "@/lib/recovery/recovery";
import { personalRecords, weeklySetsByMuscle } from "@/lib/training/analytics";
import { dateRange, shiftDate } from "@/lib/utils/dates";
import type { FoodEntry, WeightEntry, WorkoutExercise, WorkoutSession, WorkoutSet } from "@/lib/db/types";
import { T, activity, exercise, food, goal, session, set } from "@/test/builders";

const RUN = !!process.env.EVOLV_PERF;
const TODAY = "2026-12-26";
const SIZES = [["30 days", 30], ["1 year", 365], ["3 years", 1095], ["5 years", 1826], ["10 years", 3652]] as const;
const LIFTS = ["Bench press", "Squat", "Deadlift", "Overhead press", "Barbell row"];

/** Deterministic pseudo-random numbers (mulberry32), so every run measures the same data. */
function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function dataset(days: number) {
  const r = rng(days);
  const ds = dateRange(shiftDate(TODAY, -(days - 1)), TODAY);
  const entries: FoodEntry[] = [];
  const sessions: WorkoutSession[] = [];
  const exercises: WorkoutExercise[] = [];
  const sets: WorkoutSet[] = [];
  const weights: WeightEntry[] = [];
  ds.forEach((d, i) => {
    for (let m = 0; m < 4; m++) entries.push(food(d, { mealName: ["Poha", "Dal rice", "Paneer roti", "Curd"][m], calories: 400 + Math.round(r() * 300), protein: 15 + Math.round(r() * 20) }));
    if (i % 2 === 0) weights.push({ id: `w${i}`, date: d, time: null, weightKg: 80 - i * 0.002 + r() * 0.8, source: "manual", importId: null, note: null, createdAt: T, updatedAt: T });
    if ([1, 2, 4, 5].includes(i % 7)) {
      const s = session(d, { name: "Strength" });
      sessions.push(s);
      for (const name of LIFTS) {
        const e = exercise(s.id, name);
        exercises.push(e);
        for (let k = 1; k <= 4; k++) sets.push(set(s.id, e.id, 6 + Math.round(r() * 6), 40 + Math.round(i / 30) + Math.round(r() * 10), k));
      }
    }
  });
  const nutrition = nutritionSeries(ds[0], TODAY, entries, []);
  const recovery: RecoveryDay[] = ds.map((d) => ({ date: d, sleepMin: 360 + Math.round(r() * 120), restingHr: 55 + Math.round(r() * 8), hrvMs: 40 + Math.round(r() * 30), load: r() * 100, energy: null, soreness: null }));
  const assistant: AssistantData = {
    today: TODAY, nutrition, food: entries, goals: [goal({ calories: 2000 })],
    activity: ds.map((d) => activity(d, { steps: 5000 + Math.round(r() * 8000) })),
    weights: dailyWeights(weights), sessions, exercises, sets,
    sleep: recovery.map((x) => ({ date: x.date, asleepMin: x.sleepMin!, source: "manual" as const, bedtimeMin: 1380, wakeMin: 420, napMin: 0, stages: null })),
    calorieTolerancePct: 5,
  };
  return { days: ds, entries, sets, recovery, assistant };
}

function time(fn: () => unknown, reps = 5): number {
  const xs: number[] = [];
  fn(); // warm-up
  for (let i = 0; i < reps; i++) {
    const t = performance.now();
    fn();
    xs.push(performance.now() - t);
  }
  xs.sort((a, b) => a - b);
  return xs[xs.length >> 1];
}

describe.skipIf(!RUN)("performance on synthetic datasets", () => {
  it("measures the main client-side calculations", () => {
    const foods = referenceFoods();
    const rows: string[] = [];
    const header = ["Operation", ...SIZES.map(([l]) => l)];
    const results: Record<string, string[]> = {};
    const sizes: string[] = [];
    for (const [, n] of SIZES) {
      const d = dataset(n);
      sizes.push(`${d.entries.length.toLocaleString()} food · ${d.sets.length.toLocaleString()} sets`);
      const engine = { ...d.assistant, measurements: [], now: `${TODAY}T08:00:00Z`, sleep: d.assistant.sleep, recovery: d.recovery };
      const coach: CoachData = { ...d.assistant, plan: [], recovery: d.recovery, insights: [] };
      const ops: Record<string, () => unknown> = {
        "Daily nutrition series (all days)": () => nutritionSeries(d.days[0], TODAY, d.entries, []),
        "Intelligence engine (all rules)": () => runEngine(engine),
        "Observed maintenance (28 d)": () => observedMaintenance(d.assistant.nutrition, d.assistant.weights, TODAY, 28),
        "Weight trend (Theil–Sen, 90 d)": () => weightTrend(d.assistant.weights, shiftDate(TODAY, -89), TODAY),
        "Pattern discovery (6 hypotheses)": () => discoverPatterns(buildHypotheses(d.assistant, d.recovery)),
        "Personal records (one lift, all sets)": () => personalRecords("Bench press", d.assistant.sessions, d.assistant.exercises, d.assistant.sets),
        "Weekly sets by muscle (all weeks)": () => weeklySetsByMuscle(d.assistant.sessions, d.assistant.exercises, d.assistant.sets),
        "Recovery indicator (today)": () => recoveryIndicator(d.recovery, TODAY),
        "Assistant: query + answer": () => { const q = parseQuery("average calories last month", TODAY, null); if (q.kind === "query") answerQuery(q.query, d.assistant); },
        "Today summary": () => todaySummary(coach),
        "Yearly review": () => periodReview(coach, shiftDate(TODAY, -364), TODAY, "year"),
      };
      for (const [k, f] of Object.entries(ops)) (results[k] ??= []).push(time(f).toFixed(2));
    }
    // Dataset-independent: the bundled food database.
    const fixed: Record<string, () => unknown> = {
      "Food search (typo, 98 foods)": () => searchFoods(foods, "panir bhurji"),
      "Meal parser (5 items)": () => parseMealText("2 chapati, 150g paneer bhurji, 1 katori dal, 100g curd and tea with little sugar", foods),
      "Meal optimizer (450 kcal, 30 g protein)": () => suggestMeals(foods.map((food) => ({ food, timesEaten: 0 })), { caloriesMax: 450, proteinMin: 30, maxItems: 3 }),
    };
    rows.push(`| ${header.join(" | ")} |`, `|${header.map(() => "---").join("|")}|`, `| *Records* | ${sizes.join(" | ")} |`);
    for (const [k, v] of Object.entries(results)) rows.push(`| ${k} | ${v.join(" | ")} |`);
    for (const [k, f] of Object.entries(fixed)) rows.push(`| ${k} | ${time(f).toFixed(2)} (any size) |`);
    console.log(`\nMedian of 5 runs, ms (Node ${process.version}, jsdom):\n\n${rows.join("\n")}\n`);
    expect(rows.length).toBeGreaterThan(3);
  }, 600_000);
});
