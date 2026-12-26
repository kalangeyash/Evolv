/**
 * Daily coach and period reviews (V3, Phase 11).
 *
 * Deterministic templates over computed numbers. Lines are only emitted
 * when there is evidence for them; there is no generic encouragement.
 */
import type { ISODate } from "@/lib/db/types";
import { goalsForDate, targetMet } from "@/lib/analytics/goals";
import { periodNutrition } from "@/lib/analytics/nutrition";
import { weightTrend } from "@/lib/body/adaptive";
import type { EngineInsight } from "@/lib/intelligence/engine";
import { BASELINE_DAYS, recoveryIndicator, type RecoveryDay } from "@/lib/recovery/recovery";
import { summarizeNights } from "@/lib/recovery/sleep-insights";
import { personalRecords } from "@/lib/training/analytics";
import { daysBetween, fromISODate, shiftDate } from "@/lib/utils/dates";
import type { AssistantData } from "@/lib/assistant/answer";

export interface PlannedSession {
  weekday: number;
  label: string;
  exercises: string[];
}

export interface CoachData extends AssistantData {
  plan?: PlannedSession[];
  recovery?: RecoveryDay[];
  insights?: EngineInsight[];
  waterMl?: Map<ISODate, number>;
}

const fmt = (v: number, dp = 0) => v.toLocaleString("en-IN", { maximumFractionDigits: dp });
const sumBy = <T,>(xs: T[], f: (x: T) => number) => xs.reduce((a, x) => a + f(x), 0);

export interface TodaySummary {
  date: ISODate;
  calories: { consumed: number | null; target: number | null; remaining: number | null; complete: boolean };
  macros: { key: "protein" | "carbs" | "fat" | "fiber"; consumed: number | null; target: number | null; met: boolean | null }[];
  waterMl: number | null;
  steps: { value: number | null; goal: number | null };
  plannedWorkout: PlannedSession | null;
  lastSameWorkout: { date: ISODate; name: string; durationMin: number | null } | null;
  trainedToday: boolean;
  recovery: { band: string; score: number | null; confidence: string } | null;
  weightTrend: { kgPerWeek: number; low: number; high: number; samples: number } | null;
  priorities: EngineInsight[];
  missing: string[];
}

export function todaySummary(d: CoachData): TodaySummary {
  const t = d.today;
  const day = d.nutrition.find((n) => n.date === t) ?? null;
  const g = goalsForDate(d.goals, t);
  const consumed = day?.logged ? day.totals.calories : null;
  const act = d.activity.find((a) => a.date === t) ?? null;
  const weekday = fromISODate(t).getDay();
  const planned = d.plan?.find((p) => p.weekday === weekday) ?? null;
  const last = planned ? [...d.sessions].filter((s) => s.date < t && s.name.toLowerCase() === planned.label.toLowerCase()).sort((a, b) => b.date.localeCompare(a.date))[0] ?? null : null;
  const rec = d.recovery?.length ? recoveryIndicator(d.recovery, t) : null;
  const tr = weightTrend(d.weights, shiftDate(t, -27), t);
  const missing: string[] = [];
  if (!day?.logged) missing.push("No food logged today.");
  else if (!day.complete.calories) missing.push("Some of today's food entries have no calorie value.");
  const lastWeigh = [...d.weights].filter((w) => w.date <= t).pop();
  if (!lastWeigh || daysBetween(lastWeigh.date, t) > 7) missing.push(lastWeigh ? `Last weigh-in was ${daysBetween(lastWeigh.date, t)} days ago.` : "No weigh-ins yet.");
  if (d.sleep.length && !d.sleep.some((s) => s.date === t)) missing.push("No sleep recorded for last night.");
  if (!g) missing.push("No targets set.");
  return {
    date: t,
    calories: { consumed, target: g?.calories ?? null, remaining: consumed !== null && g ? Math.round(g.calories - consumed) : g ? g.calories : null, complete: !!day?.complete.calories },
    macros: (["protein", "carbs", "fat", "fiber"] as const).map((k) => {
      const v = day?.logged ? day.totals[k] : null;
      return { key: k, consumed: v, target: g?.[k] ?? null, met: v !== null && g && day?.complete[k] ? targetMet(k, v, g[k], d.calorieTolerancePct) : null };
    }),
    waterMl: d.waterMl?.get(t) ?? null,
    steps: { value: act?.steps ?? null, goal: g?.steps ?? null },
    plannedWorkout: planned,
    lastSameWorkout: last ? { date: last.date, name: last.name, durationMin: last.durationMin } : null,
    trainedToday: d.sessions.some((s) => s.date === t),
    recovery: rec && rec.score !== null ? { band: rec.band, score: rec.score, confidence: rec.confidence } : null,
    weightTrend: tr ? { kgPerWeek: tr.kgPerWeek, low: tr.low, high: tr.high, samples: tr.samples } : null,
    priorities: (d.insights ?? []).filter((i) => i.tone === "attention").slice(0, 3),
    missing,
  };
}

/** Morning: what yesterday looked like and what today holds. */
export function morningSummary(d: CoachData): string[] {
  const t = todaySummary(d);
  const y = shiftDate(d.today, -1);
  const yd = d.nutrition.find((n) => n.date === y);
  const gy = goalsForDate(d.goals, y);
  const lines: string[] = [];
  const night = d.sleep.find((s) => s.date === d.today);
  if (night) lines.push(`Slept ${fmt(night.asleepMin / 60, 1)} h last night${night.source === "manual" ? " (your entry)" : ""}.`);
  if (yd?.logged && yd.complete.calories && yd.totals.calories !== null && gy) {
    const diff = Math.round(yd.totals.calories - gy.calories);
    lines.push(`Yesterday: ${fmt(yd.totals.calories)} kcal against ${fmt(gy.calories)} (${diff >= 0 ? "+" : ""}${fmt(diff)}).`);
  } else if (yd?.logged) lines.push("Yesterday's log is partial, so it is not compared with the target.");
  if (t.recovery) lines.push(`Recovery signals: ${t.recovery.band.replace("-", " ")} (${t.recovery.confidence} confidence).`);
  if (t.plannedWorkout) lines.push(`Planned: ${t.plannedWorkout.label}${t.lastSameWorkout ? `; last done ${t.lastSameWorkout.date}` : ""}.`);
  if (t.calories.target !== null) lines.push(`Today's target: ${fmt(t.calories.target)} kcal, ${t.macros.find((m) => m.key === "protein")!.target ?? "—"} g protein.`);
  for (const p of t.priorities.slice(0, 2)) lines.push(`${p.title}: ${p.action ?? p.observation}`);
  return lines;
}

/** Evening: how today went, from today's records only. */
export function eveningSummary(d: CoachData): string[] {
  const t = todaySummary(d);
  const lines: string[] = [];
  if (t.calories.consumed !== null && t.calories.target !== null) {
    lines.push(t.calories.complete
      ? `${fmt(t.calories.consumed)} of ${fmt(t.calories.target)} kcal logged (${t.calories.remaining! >= 0 ? `${fmt(t.calories.remaining!)} remaining` : `${fmt(-t.calories.remaining!)} over`}).`
      : `At least ${fmt(t.calories.consumed)} kcal logged; some entries have no calorie value.`);
  }
  const p = t.macros.find((m) => m.key === "protein")!;
  if (p.consumed !== null && p.target !== null) lines.push(`Protein ${fmt(p.consumed, 1)} of ${p.target} g${p.met ? " — target met" : ""}.`);
  if (t.steps.value !== null) lines.push(`${fmt(t.steps.value)} steps${t.steps.goal ? ` of ${fmt(t.steps.goal)}` : ""}.`);
  if (t.trainedToday) lines.push(`Workout logged: ${d.sessions.filter((s) => s.date === d.today).map((s) => s.name).join(", ")}.`);
  else if (t.plannedWorkout) lines.push(`${t.plannedWorkout.label} was planned and is not logged.`);
  lines.push(...t.missing);
  return lines;
}

export interface PeriodReview {
  kind: "week" | "month" | "year" | "custom";
  start: ISODate;
  end: ISODate;
  achievements: string[];
  nutrition: { loggedDays: number; completeDays: number; days: number; avgCalories: number | null; avgProtein: number | null; caloriesMet: { met: number; of: number }; proteinMet: { met: number; of: number } };
  activity: { avgSteps: number | null; stepDays: number; exerciseMinutes: number };
  training: { sessions: number; planned: number | null; minutes: number; records: string[] };
  weight: { kgPerWeek: number; low: number; high: number; samples: number } | null;
  sleep: { nights: number; avgHours: number | null; bedtimeSdMin: number | null } | null;
  recovery: { belowUsualDays: number; assessedDays: number } | null;
  comparison: { avgCalories: number | null; avgProtein: number | null; avgSteps: number | null; sessions: number };
  attention: string[];
  priorities: string[];
}

export function periodReview(d: CoachData, start: ISODate, end: ISODate, kind: PeriodReview["kind"]): PeriodReview {
  const endC = end > d.today ? d.today : end;
  const inR = (x: ISODate, s = start, e = endC) => x >= s && x <= e;
  const days = daysBetween(start, endC) + 1;
  const nut = d.nutrition.filter((n) => inR(n.date));
  const p = periodNutrition(nut, d.goals, d.calorieTolerancePct);
  const steps = d.activity.filter((a) => inR(a.date) && a.steps !== null);
  const sessions = d.sessions.filter((s) => inR(s.date));
  const planned = d.plan?.length ? Array.from({ length: days }, (_, i) => fromISODate(shiftDate(start, i)).getDay()).filter((w) => d.plan!.some((pl) => pl.weekday === w)).length : null;
  const sessionIds = new Set(sessions.map((s) => s.id));
  const names = [...new Set(d.exercises.filter((e) => sessionIds.has(e.sessionId)).map((e) => e.name))];
  const prs = names.flatMap((n) => personalRecords(n, d.sessions.filter((s) => s.date <= endC), d.exercises, d.sets).filter((r) => r.kind === "e1rm" && r.previous !== null && inR(r.date)).map((r) => `${n}: e1RM ${r.value} kg (from ${r.previous})`));
  const tr = weightTrend(d.weights, start, endC);
  const nights = d.sleep.filter((s) => inR(s.date));
  const ss = nights.length ? summarizeNights(nights) : null;
  const recWindow = d.recovery?.filter((r) => r.date >= shiftDate(start, -BASELINE_DAYS) && r.date <= endC) ?? [];
  const recDays = recWindow.length ? Array.from({ length: days }, (_, i) => recoveryIndicator(recWindow, shiftDate(start, i))).filter((r) => r.score !== null) : [];

  // Previous period of the same length, for comparison.
  const ps = shiftDate(start, -days);
  const pe = shiftDate(start, -1);
  const prevP = periodNutrition(d.nutrition.filter((n) => inR(n.date, ps, pe)), d.goals, d.calorieTolerancePct);
  const prevSteps = d.activity.filter((a) => inR(a.date, ps, pe) && a.steps !== null);

  const avgSteps = steps.length ? Math.round(sumBy(steps, (a) => a.steps!) / steps.length) : null;
  const achievements: string[] = [];
  if (prs.length) achievements.push(`${prs.length} strength record${prs.length === 1 ? "" : "s"}: ${prs.slice(0, 3).join("; ")}.`);
  const pm = p.targetMetDays.protein;
  if (pm.of >= 3 && pm.met / pm.of >= 0.8) achievements.push(`Protein target met on ${pm.met} of ${pm.of} complete days.`);
  const cm = p.targetMetDays.calories;
  if (cm.of >= 3 && cm.met / cm.of >= 0.7) achievements.push(`Calories within target on ${cm.met} of ${cm.of} complete days.`);
  if (planned && sessions.filter((s) => s.type === "strength").length >= planned) achievements.push(`All ${planned} planned workouts done.`);
  const best = [...steps].sort((a, b) => b.steps! - a.steps!)[0];
  if (best && steps.length >= 3) achievements.push(`Most active day: ${fmt(best.steps!)} steps on ${best.date}.`);

  const attention = (d.insights ?? []).filter((i) => i.tone === "attention" && (!i.dateRange || i.dateRange.end >= start)).map((i) => `${i.title}: ${i.observation}`).slice(0, 4);
  const completeDays = nut.filter((n) => n.complete.calories).length;
  if (completeDays < days * 0.6) attention.unshift(`Complete food logs on ${completeDays} of ${days} days; averages here are less reliable.`);

  const priorities: string[] = [];
  for (const i of (d.insights ?? []).filter((x) => x.tone === "attention" && x.action)) {
    if (priorities.length >= 3) break;
    priorities.push(i.action!);
  }
  if (completeDays < days * 0.6 && priorities.length < 3) priorities.push("Log every day, even roughly, so next week's review has complete numbers.");

  return {
    kind, start, end: endC, achievements,
    nutrition: { loggedDays: nut.filter((n) => n.logged).length, completeDays, days, avgCalories: p.averages.calories === null ? null : Math.round(p.averages.calories), avgProtein: p.averages.protein === null ? null : Math.round(p.averages.protein * 10) / 10, caloriesMet: cm, proteinMet: pm },
    activity: { avgSteps, stepDays: steps.length, exerciseMinutes: sumBy(d.activity.filter((a) => inR(a.date) && a.exerciseMinutes !== null), (a) => a.exerciseMinutes!) },
    training: { sessions: sessions.length, planned, minutes: sumBy(sessions.filter((s) => s.durationMin !== null), (s) => s.durationMin!), records: prs },
    weight: tr ? { kgPerWeek: tr.kgPerWeek, low: tr.low, high: tr.high, samples: tr.samples } : null,
    sleep: ss ? { nights: ss.nights, avgHours: ss.avgAsleepMin === null ? null : Math.round(ss.avgAsleepMin / 6) / 10, bedtimeSdMin: ss.bedtimeSdMin } : null,
    recovery: recDays.length ? { belowUsualDays: recDays.filter((r) => r.band === "below-usual").length, assessedDays: recDays.length } : null,
    comparison: {
      avgCalories: prevP.averages.calories === null ? null : Math.round(prevP.averages.calories),
      avgProtein: prevP.averages.protein === null ? null : Math.round(prevP.averages.protein * 10) / 10,
      avgSteps: prevSteps.length ? Math.round(sumBy(prevSteps, (a) => a.steps!) / prevSteps.length) : null,
      sessions: d.sessions.filter((s) => inR(s.date, ps, pe)).length,
    },
    attention,
    priorities,
  };
}
