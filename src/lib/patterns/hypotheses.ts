/**
 * The pre-declared relationships EVOLV tests (see patterns.ts). Each is
 * built from records only; a day without a value is absent from its series.
 */
import type { ISODate } from "@/lib/db/types";
import type { AssistantData } from "@/lib/assistant/answer";
import type { RecoveryDay } from "@/lib/recovery/recovery";
import { estimateOneRepMax } from "@/lib/analytics/workouts";
import { shiftDate, weekKey } from "@/lib/utils/dates";
import type { Hypothesis, Series } from "./patterns";

/** Total volume (reps × kg) per day across strength sessions. */
export function dailyVolume(d: AssistantData): Series {
  const date = new Map(d.sessions.filter((s) => s.type === "strength").map((s) => [s.id, s.date]));
  const out: Series = new Map();
  for (const s of d.sets) {
    const day = date.get(s.sessionId);
    if (!day || s.reps === null || s.weightKg === null) continue;
    out.set(day, (out.get(day) ?? 0) + s.reps * s.weightKg);
  }
  return out;
}

export function buildHypotheses(d: AssistantData, recovery: RecoveryDay[]): Hypothesis[] {
  const sleep: Series = new Map(d.sleep.map((n) => [n.date, n.asleepMin]));
  const volume = dailyVolume(d);
  const protein: Series = new Map(d.nutrition.filter((n) => n.complete.protein && n.totals.protein !== null).map((n) => [n.date, n.totals.protein!]));
  const steps: Series = new Map(d.activity.filter((a) => a.steps !== null).map((a) => [a.date, a.steps!]));
  const soreness: Series = new Map(recovery.filter((r) => r.soreness !== null).map((r) => [r.date, r.soreness!]));
  const weightBy = new Map(d.weights.map((w) => [w.date, w.weightKg]));
  const weightChange7: Series = new Map();
  for (const [date, w] of weightBy) {
    const later = weightBy.get(shiftDate(date, 7));
    if (later !== undefined) weightChange7.set(date, later - w);
  }

  // Weekly: sessions per week vs change in best e1RM (sum across lifts) from the previous week.
  const weekSessions: Series = new Map();
  for (const s of d.sessions.filter((x) => x.type === "strength")) weekSessions.set(weekKey(s.date), (weekSessions.get(weekKey(s.date)) ?? 0) + 1);
  const exName = new Map(d.exercises.map((e) => [e.id, e.name.toLowerCase()]));
  const sessionWeek = new Map(d.sessions.map((s) => [s.id, weekKey(s.date)]));
  const best = new Map<ISODate, Map<string, number>>();
  for (const s of d.sets) {
    const wk = sessionWeek.get(s.sessionId);
    const e = estimateOneRepMax(s.weightKg, s.reps);
    const n = exName.get(s.workoutExerciseId);
    if (!wk || e === null || !n) continue;
    const m = best.get(wk) ?? new Map<string, number>();
    m.set(n, Math.max(m.get(n) ?? 0, e));
    best.set(wk, m);
  }
  const strengthChange: Series = new Map();
  for (const [wk, m] of best) {
    const prev = best.get(shiftDate(wk, -7));
    if (!prev) continue;
    let sum = 0, n = 0;
    for (const [k, v] of m) if (prev.has(k)) { sum += v - prev.get(k)!; n++; }
    if (n) strengthChange.set(wk, sum);
  }

  return [
    { id: "sleep-volume", title: "Sleep and training volume", xLabel: "Sleep the night before", yLabel: "Training volume", x: sleep, y: volume, lagDays: 0,
      alternatives: ["You may plan harder sessions after rest days, when you also sleep longer.", "Busy days can shorten both sleep and workouts."] },
    { id: "protein-volume", title: "Protein and next-day training", xLabel: "Protein", yLabel: "Next-day training volume", x: protein, y: volume, lagDays: 1,
      alternatives: ["Training days may simply be days you eat more overall.", "Single-day protein has little direct effect on next-day performance; long-term intake matters more."] },
    { id: "steps-weight", title: "Steps and weight change", xLabel: "Steps", yLabel: "Weight change over the next 7 days", x: steps, y: weightChange7, lagDays: 0,
      alternatives: ["Active weeks may also be weeks with different eating.", "Water and food weight dominate 7-day changes."] },
    { id: "volume-soreness", title: "Training volume and next-day soreness", xLabel: "Training volume", yLabel: "Soreness next day", x: volume, y: soreness, lagDays: 1,
      alternatives: ["New exercises cause more soreness than familiar ones at the same volume.", "Soreness ratings are subjective and may drift."] },
    { id: "sleep-steps", title: "Sleep and next-day activity", xLabel: "Sleep", yLabel: "Steps that day", x: sleep, y: steps, lagDays: 0,
      alternatives: ["Weekends change both sleep and activity.", "Illness lowers both."] },
    { id: "frequency-strength", title: "Workout frequency and strength", xLabel: "Workouts per week", yLabel: "Change in estimated strength from the previous week", x: weekSessions, y: strengthChange, lagDays: 0,
      alternatives: ["Weeks you feel strong may be weeks you train more.", "Estimated 1RM varies with rep ranges chosen."] },
  ];
}
