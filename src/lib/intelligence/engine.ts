/**
 * Personal intelligence engine (V3, Phase 7).
 *
 * Pipeline: prepare (clip to today) → features (series, trends, baselines)
 * → rules (each returns zero or one insight, only from real data) →
 * confidence → de-duplication → feedback filtering → prioritisation.
 *
 * Rules are deterministic. Every numeric statement comes from the user's
 * records; a rule that lacks evidence returns nothing rather than a guess.
 * The V2 rules (src/lib/analytics/insights.ts) are reused, not duplicated.
 */
import type { ISODate } from "@/lib/db/types";
import { clipToToday, generateInsights, type Insight, type InsightContext } from "@/lib/analytics/insights";
import { goalsForDate } from "@/lib/analytics/goals";
import { nutrientCoverage } from "@/lib/analytics/nutrition";
import { detectPlateau, maintenanceSuggestion, observedMaintenance, weightTrend } from "@/lib/body/adaptive";
import { compareGroups, discoverPatterns, type Hypothesis } from "@/lib/patterns/patterns";
import { recoveryIndicator, type RecoveryDay } from "@/lib/recovery/recovery";
import { summarizeNights, type SleepNight } from "@/lib/recovery/sleep-insights";
import { personalRecords, plannedVersusCompleted, deloadSignal } from "@/lib/training/analytics";
import { fromISODate, shiftDate } from "@/lib/utils/dates";

export type InsightCategory = "nutrition" | "activity" | "body" | "training" | "sleep" | "recovery" | "logging" | "patterns" | "goals";
export type Confidence = "high" | "medium" | "low";

export interface EngineInsight {
  id: string;
  /** Equivalent insights share a key; only the highest-priority one is kept. */
  key: string;
  /** Changes when the underlying numbers change, so a dismissed insight can return with new evidence. */
  fingerprint: string;
  category: InsightCategory;
  title: string;
  observation: string;
  evidence: string[];
  method: string;
  sampleSize: number | null;
  dateRange: { start: ISODate; end: ISODate } | null;
  confidence: Confidence;
  dataQuality: string;
  interpretation: string;
  action: string | null;
  limitations: string[];
  tone: "positive" | "neutral" | "attention";
  priority: number;
  links: { label: string; href: string }[];
  createdAt: string;
}

export type FeedbackKind = "dismissed" | "snoozed" | "helpful" | "irrelevant";
export interface InsightFeedback {
  insightKey: string;
  fingerprint: string | null;
  kind: FeedbackKind;
  until: ISODate | null;
  at: string;
}

export interface EngineInput extends InsightContext {
  now: string;
  sleep?: SleepNight[];
  recovery?: RecoveryDay[];
  /** Maintenance figure in use (from goals or profile), for the maintenance check. */
  maintenanceInUse?: number | null;
  plannedWeekdays?: number[];
  expectsWeightChange?: boolean;
  feedback?: InsightFeedback[];
}

const AREA: Record<Insight["area"], InsightCategory> = { nutrition: "nutrition", activity: "activity", body: "body", strength: "training", logging: "logging" };
const HREF: Record<InsightCategory, string> = {
  nutrition: "/nutrition/", activity: "/activity/", body: "/body/", training: "/workouts/", sleep: "/sleep/", recovery: "/sleep/", logging: "/journal/", patterns: "/progress/", goals: "/goals/",
};
const TONE_WEIGHT = { attention: 3, neutral: 1, positive: 2 } as const;
const CONF_WEIGHT: Record<Confidence, number> = { high: 3, medium: 2, low: 1 };

const daysIn = (r: { start: ISODate; end: ISODate }) => Math.round((Date.parse(r.end) - Date.parse(r.start)) / 86_400_000) + 1;

function make(p: Omit<EngineInsight, "priority" | "links" | "fingerprint" | "createdAt"> & { links?: EngineInsight["links"]; createdAt: string }): EngineInsight {
  return {
    ...p,
    fingerprint: `${p.key}|${p.evidence.join("|")}`,
    priority: TONE_WEIGHT[p.tone] * CONF_WEIGHT[p.confidence],
    links: p.links ?? [{ label: "See the records", href: HREF[p.category] }],
  };
}

function fromV2(i: Insight, ctx: InsightContext, now: string): EngineInsight {
  const logged = ctx.nutrition.filter((d) => d.date >= i.range.start && d.date <= i.range.end && d.logged).length;
  const n = i.area === "nutrition" || i.area === "logging" ? logged : null;
  return make({
    id: `v2-${i.id}`, key: i.id, category: AREA[i.area], title: i.title, observation: i.observation, evidence: [i.evidence],
    method: "Rule over the date range shown, using the goal version in force on each day.", sampleSize: n, dateRange: i.range,
    confidence: n === null ? "medium" : n >= 10 ? "high" : n >= 5 ? "medium" : "low",
    dataQuality: n === null ? "From logged records in the range." : `${n} of ${daysIn(i.range)} days logged.`,
    interpretation: i.why, action: i.action, limitations: [], tone: i.tone, createdAt: now,
  });
}

/* ------------------------------------------------------------- rules */

type Rule = (ctx: EngineInput) => EngineInsight | EngineInsight[] | null;

const loggingQuality: Rule = (ctx) => {
  const last = ctx.nutrition.filter((d) => d.date > shiftDate(ctx.today, -14) && d.date <= ctx.today);
  if (last.length < 7) return null;
  const logged = last.filter((d) => d.logged).length;
  const complete = last.filter((d) => nutrientCoverage(d, "calories") === "complete").length;
  if (logged === 0) return null;
  const share = complete / last.length;
  return make({
    id: "logging-quality", key: "logging-quality", category: "logging", title: share >= 0.8 ? "Food logging is thorough" : "Food logs have gaps",
    observation: `${complete} of the last ${last.length} days have complete calorie logs; ${logged - complete} are partial and ${last.length - logged} unlogged.`,
    evidence: [`complete ${complete}`, `partial ${logged - complete}`, `unlogged ${last.length - logged}`],
    method: "Counts days whose entries all carry a calorie value (or a reported total).", sampleSize: last.length,
    dateRange: { start: last[0].date, end: last[last.length - 1].date }, confidence: "high", dataQuality: "Direct count of your entries.",
    interpretation: "Averages, targets and maintenance estimates only use complete days, so gaps reduce how much the app can tell you.",
    action: share >= 0.8 ? null : "Log the days you skip, even roughly; mark estimates as estimates.", limitations: [], tone: share >= 0.8 ? "positive" : "attention", createdAt: ctx.now,
  });
};

const weekendIntake: Rule = (ctx) => {
  const days = ctx.nutrition.filter((d) => d.date > shiftDate(ctx.today, -56) && d.date <= ctx.today && d.complete.calories && d.totals.calories !== null);
  const series = new Map(days.map((d) => [d.date, d.totals.calories!]));
  const isWeekend = (d: ISODate) => [0, 6].includes(fromISODate(d).getDay());
  const r = compareGroups({ id: "weekend-intake", title: "Weekend intake", metricLabel: "Calorie intake", unit: "kcal", series, inA: isWeekend, aLabel: "Weekends", bLabel: "Weekdays" });
  if (r.tier === "insufficient" || r.difference === null || Math.abs(r.difference) < 150) return null;
  return make({
    id: "weekend-intake", key: "weekend-intake", category: "nutrition", title: r.difference > 0 ? "Weekends run higher" : "Weekends run lower", observation: r.summary,
    evidence: [`weekend median ${Math.round(r.medianA!)} kcal (${r.nA} days)`, `weekday median ${Math.round(r.medianB!)} kcal (${r.nB} days)`],
    method: "Median of complete days; Mann–Whitney test (p and rank-biserial effect).", sampleSize: r.nA + r.nB,
    dateRange: days.length ? { start: days[0].date, end: days[days.length - 1].date } : null, confidence: r.tier === "reliable" ? "high" : "low",
    dataQuality: "Complete calorie days only.", interpretation: "A consistent weekend difference can offset weekday progress.",
    action: r.difference > 0 ? "Plan one weekend meal in advance, or keep the weekday target and budget a planned surplus." : null,
    limitations: r.limitations, tone: r.difference > 0 ? "attention" : "neutral", createdAt: ctx.now,
  });
};

const weightTrendRule: Rule = (ctx) => {
  const t = weightTrend(ctx.weights, shiftDate(ctx.today, -27), ctx.today);
  if (!t) return null;
  const p = detectPlateau(ctx.weights, ctx.today, { expectsChange: ctx.expectsWeightChange, loggedShare: ctx.nutrition.filter((d) => d.date > shiftDate(ctx.today, -21)).filter((d) => d.logged).length / 21 });
  const title = p.status === "stable" ? (ctx.expectsWeightChange ? "Weight has plateaued" : "Weight is stable") : p.status === "changing" ? `Weight is ${t.kgPerWeek < 0 ? "falling" : "rising"}` : "Weight trend is unclear";
  return make({
    id: "weight-trend", key: "weight-trend", category: "body", title, observation: p.status === "insufficient-data" ? `Trend over 28 days: ${t.kgPerWeek} kg/week.` : p.explanation,
    evidence: [`${t.kgPerWeek} kg/week (90% range ${t.low} to ${t.high})`, `${t.samples} weigh-ins`, ...(t.outliers ? [`${t.outliers} unusual weigh-in(s) excluded`] : [])],
    method: "Theil–Sen slope over the last 28 days with a time-aware 7-day-half-life EWMA; readings beyond 3.5 robust z excluded.",
    sampleSize: t.samples, dateRange: { start: t.start, end: t.end }, confidence: t.samples >= 12 ? "high" : t.samples >= 6 ? "medium" : "low",
    dataQuality: `${t.samples} weigh-ins in 28 days.`, interpretation: "Daily weight moves with water and food; the trend is what matters.",
    action: p.status === "stable" && ctx.expectsWeightChange ? "Check logging completeness first; if logs are complete, review the maintenance estimate before changing targets." : null,
    limitations: p.context, tone: p.status === "stable" && ctx.expectsWeightChange ? "attention" : "neutral", createdAt: ctx.now,
  });
};

const maintenanceRule: Rule = (ctx) => {
  const obs = observedMaintenance(ctx.nutrition, ctx.weights, ctx.today, 28);
  const s = maintenanceSuggestion(ctx.maintenanceInUse ?? null, obs);
  if (!s.suggest || obs.kcal === null) return null;
  return make({
    id: "maintenance-estimate", key: "maintenance-estimate", category: "goals", title: "Your data suggests a different maintenance", observation: s.reason,
    evidence: [`average intake ${obs.evidence.avgIntake} kcal on ${obs.evidence.completeIntakeDays} complete days`, `trend ${obs.evidence.kgPerWeek} kg/week`, `estimate ${obs.low}–${obs.high} kcal`],
    method: obs.method, sampleSize: obs.evidence.completeIntakeDays, dateRange: { start: obs.window.start, end: obs.window.end },
    confidence: obs.confidence === "high" ? "high" : "medium", dataQuality: `${obs.evidence.completeIntakeDays} complete days, ${obs.evidence.weighIns} weigh-ins.`,
    interpretation: "An estimate from your own intake and weight trend.", action: "Review it in Goals. Targets change only if you confirm.",
    limitations: [...obs.assumptions, ...obs.limitations], tone: "attention", links: [{ label: "Review in Goals", href: "/goals/" }], createdAt: ctx.now,
  });
};

const trainingConsistency: Rule = (ctx) => {
  if (!ctx.plannedWeekdays?.length) return null;
  const start = shiftDate(ctx.today, -27);
  const r = plannedVersusCompleted(ctx.plannedWeekdays, ctx.sessions, start, ctx.today);
  if (r.rate === null || r.planned < 4) return null;
  return make({
    id: "training-consistency", key: "training-consistency", category: "training", title: r.rate >= 80 ? "Training is on schedule" : "Fewer workouts than planned",
    observation: `${r.completed} strength sessions logged against ${r.planned} planned in the last 4 weeks (${r.rate}%).`, evidence: [`${r.completed}/${r.planned}`],
    method: "Planned weekdays in the range versus strength sessions logged.", sampleSize: r.planned, dateRange: { start, end: ctx.today },
    confidence: "high", dataQuality: "Counts logged sessions; unlogged workouts are not seen.", interpretation: "Consistency drives long-term progress more than any single session.",
    action: r.rate >= 80 ? null : "If the plan is too ambitious, plan fewer days you can keep.", limitations: [], tone: r.rate >= 80 ? "positive" : "attention", createdAt: ctx.now,
  });
};

const strengthRules: Rule = (ctx) => {
  const out: EngineInsight[] = [];
  const names = [...new Set(ctx.exercises.map((e) => e.name))];
  const since = shiftDate(ctx.today, -27);
  const prs = names.flatMap((n) => personalRecords(n, ctx.sessions, ctx.exercises, ctx.sets).filter((p) => p.kind === "e1rm" && p.previous !== null && p.date >= since).map((p) => ({ ...p, name: n })));
  if (prs.length) {
    const best = [...prs].sort((a, b) => (b.value - (b.previous ?? 0)) / b.value - (a.value - (a.previous ?? 0)) / a.value)[0];
    out.push(make({
      id: "strength-prs", key: "strength-prs", category: "training", title: `${prs.length} strength record${prs.length === 1 ? "" : "s"} this month`,
      observation: `Best: ${best.name} estimated 1RM ${best.value} kg (was ${best.previous} kg) on ${best.date}.`, evidence: prs.slice(0, 5).map((p) => `${p.name} ${p.value} kg on ${p.date}`),
      method: "Epley e1RM (1–10 reps) beating every earlier set of the same exercise.", sampleSize: prs.length, dateRange: { start: since, end: ctx.today },
      confidence: "high", dataQuality: "From logged sets with load and reps.", interpretation: "Estimated, not tested, maxima.", action: null, limitations: [], tone: "positive", createdAt: ctx.now,
    }));
  }
  const d = deloadSignal(ctx.sessions, ctx.exercises, ctx.sets, ctx.today);
  if (d.suggest) {
    out.push(make({
      id: "deload", key: "deload", category: "training", title: "Progress has stalled", observation: d.reason, evidence: [`${d.weeksTrained} consecutive weeks`],
      method: "Consecutive training weeks and best e1RM of main lifts in the last 3 weeks versus before.", sampleSize: d.weeksTrained, dateRange: { start: shiftDate(ctx.today, -d.weeksTrained * 7), end: ctx.today },
      confidence: "medium", dataQuality: "Only lifts logged with load and reps.", interpretation: "Fatigue can mask progress; a lighter week often helps.",
      action: "Consider a lighter week: same exercises, about 2/3 of the sets, lighter loads.", limitations: ["Sleep, stress and nutrition also affect progress."], tone: "attention", createdAt: ctx.now,
    }));
  }
  return out;
};

const sleepRule: Rule = (ctx) => {
  const nights = (ctx.sleep ?? []).filter((n) => n.date > shiftDate(ctx.today, -14) && n.date <= ctx.today);
  if (nights.length < 5) return null;
  const s = summarizeNights(nights);
  const irregular = (s.bedtimeSdMin ?? 0) > 60;
  return make({
    id: "sleep-consistency", key: "sleep-consistency", category: "sleep", title: irregular ? "Bedtime varies a lot" : "Sleep timing is consistent",
    observation: `Average ${Math.round((s.avgAsleepMin ?? 0) / 6) / 10} h asleep over ${s.nights} nights; bedtime varies by about ±${s.bedtimeSdMin ?? "?"} min.`,
    evidence: [`${s.nights} nights`, `${s.shortNights} under 6 h`, ...(s.napDays ? [`${s.napDays} days with naps`] : [])],
    method: "Main sleep per night (manual entries override Apple Health); SD of bedtime measured from noon.", sampleSize: s.nights,
    dateRange: { start: nights[0].date, end: nights[nights.length - 1].date }, confidence: s.nights >= 10 ? "high" : "medium",
    dataQuality: `${s.nights} of 14 nights recorded.`, interpretation: "Regular sleep timing is one of the simpler habits to keep.",
    action: irregular ? "Try keeping bedtime within the same hour on most nights." : null, limitations: [], tone: irregular ? "attention" : "positive", createdAt: ctx.now,
  });
};

const recoveryRule: Rule = (ctx) => {
  if (!ctx.recovery?.length) return null;
  const r = recoveryIndicator(ctx.recovery, ctx.today);
  if (r.score === null || r.band === "typical") return null;
  const worst = [...r.components].sort((a, b) => a.z - b.z)[0];
  return make({
    id: "recovery", key: "recovery", category: "recovery", title: r.band === "below-usual" ? "Recovery signals are below your usual" : "Recovery signals are above your usual",
    observation: r.components.filter((c) => c.status !== "typical").map((c) => c.explanation).join(" ") || worst.explanation,
    evidence: r.components.map((c) => `${c.key} z ${c.z}`), method: r.method, sampleSize: r.components.length, dateRange: { start: shiftDate(ctx.today, -28), end: ctx.today },
    confidence: r.confidence === "insufficient" ? "low" : r.confidence, dataQuality: r.missing.length ? `Missing: ${r.missing.map((m) => m.key).join(", ")}.` : "All inputs present.",
    interpretation: r.disclaimer, action: r.band === "below-usual" ? "Consider an easier session today if you also feel run down." : null,
    limitations: [r.disclaimer], tone: r.band === "below-usual" ? "attention" : "positive", createdAt: ctx.now,
  });
};

export function patternInsights(hypotheses: Hypothesis[], now: string): EngineInsight[] {
  return discoverPatterns(hypotheses).filter((f) => f.tier !== "insufficient").map((f) => make({
    id: `pattern-${f.id}`, key: `pattern-${f.id}`, category: "patterns", title: f.title, observation: f.summary,
    evidence: [`ρ ${f.spearman}`, `95% CI ${f.ci95?.low} to ${f.ci95?.high}`, `q ${f.q?.toFixed(3)}`, `${f.n} days`],
    method: "Spearman correlation (Pearson as a check), Fisher-z CI, Benjamini–Hochberg across all tested relationships.", sampleSize: f.n, dateRange: f.dateRange,
    confidence: f.tier === "reliable" ? "medium" : "low", dataQuality: `${f.unpaired} unpaired days, ${f.outliersRemoved} outliers excluded.`,
    interpretation: f.tier === "reliable" ? "A consistent association in your data." : "Exploratory: not strong enough to act on.",
    action: null, limitations: [...f.limitations, ...f.alternatives.map((a) => `Alternative explanation: ${a}`)], tone: "neutral", createdAt: now,
  }));
}

/* ---------------------------------------------------------------- run */

const RULES: Rule[] = [loggingQuality, weekendIntake, weightTrendRule, maintenanceRule, trainingConsistency, strengthRules, sleepRule, recoveryRule];

export function runEngine(input: EngineInput, extra: EngineInsight[] = []): EngineInsight[] {
  const clipped = clipToToday(input);
  const ctx: EngineInput = { ...input, ...clipped, sleep: input.sleep?.filter((n) => n.date <= input.today), recovery: input.recovery?.filter((d) => d.date <= input.today) };
  const all: EngineInsight[] = [...generateInsights(ctx).map((i) => fromV2(i, ctx, ctx.now)), ...extra];
  for (const rule of RULES) {
    const r = rule(ctx);
    if (r) all.push(...(Array.isArray(r) ? r : [r]));
  }
  // Equivalent V2 and V3 insights share a key; the higher-priority (then richer) one is kept.
  const equivalent: Record<string, string> = { "v2-weight-trend": "weight-trend", "v2-logging-gaps": "logging-quality", "v2-strength-up": "strength-prs" };
  const byKey = new Map<string, EngineInsight>();
  for (const i of all) {
    const k = equivalent[i.id] ?? i.key;
    const prev = byKey.get(k);
    if (!prev || i.priority > prev.priority || (i.priority === prev.priority && i.evidence.length > prev.evidence.length)) byKey.set(k, i);
  }
  return applyFeedback([...byKey.values()], input.feedback ?? [], input.today).sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id));
}

/**
 * Dismissed: hidden while the evidence is unchanged (same fingerprint).
 * Snoozed: hidden until the date. Irrelevant: hidden for 30 days.
 * Helpful: kept and ranked a little higher.
 */
export function applyFeedback(insights: EngineInsight[], feedback: InsightFeedback[], today: ISODate): EngineInsight[] {
  const latest = new Map<string, InsightFeedback>();
  for (const f of [...feedback].sort((a, b) => a.at.localeCompare(b.at))) latest.set(f.insightKey, f);
  return insights.flatMap((i) => {
    const f = latest.get(i.key);
    if (!f) return [i];
    if (f.kind === "dismissed" && f.fingerprint === i.fingerprint) return [];
    if (f.kind === "snoozed" && f.until && today < f.until) return [];
    if (f.kind === "irrelevant" && today < shiftDate(f.at.slice(0, 10), 30)) return [];
    if (f.kind === "helpful") return [{ ...i, priority: i.priority + 1 }];
    return [i];
  });
}

export const hasGoals = (ctx: InsightContext) => goalsForDate(ctx.goals, ctx.today) !== null;
