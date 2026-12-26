/**
 * Adaptive energy and body analytics (V3, Phase 4).
 *
 * - weightTrend: outlier-screened, time-aware EWMA plus a Theil–Sen slope
 *   with a 90% confidence interval.
 * - observedMaintenance: maintenance inferred from the user's own intake
 *   and weight trend, with an uncertainty range, minimum-evidence rules,
 *   and a suggestion that is NEVER applied without the user's confirmation.
 * - detectPlateau: separates "not enough data" from "stable" from "changing".
 * - forecastWeight: hypothetical ranges, never a single number.
 * - bmrEstimates: Mifflin–St Jeor, and Katch–McArdle when body fat is known.
 */
import type { ISODate } from "@/lib/db/types";
import type { DayNutrition } from "@/lib/analytics/nutrition";
import type { DailyWeight } from "@/lib/analytics/body";
import { KCAL_PER_KG, mifflinStJeor } from "@/lib/analytics/energy";
import { daysBetween, shiftDate } from "@/lib/utils/dates";
import { ewma, meanOf, modifiedZ, sampleSd, theilSen } from "@/lib/stats/robust";

const r0 = (v: number) => Math.round(v);
const r2 = (v: number) => Math.round(v * 100) / 100;

export type TrendConfidence = "high" | "medium" | "low" | "insufficient";

/* ----------------------------------------------------------------- trend */

export interface WeightTrend {
  start: ISODate;
  end: ISODate;
  points: { date: ISODate; weightKg: number; smoothed: number; outlier: boolean }[];
  /** kg per week (Theil–Sen), with its 90% CI. */
  kgPerWeek: number;
  low: number;
  high: number;
  samples: number;
  outliers: number;
  latestSmoothed: number;
}

/** Robust trend over daily weights in [start, end]. Needs ≥ 4 weigh-ins over ≥ 7 days. */
export function weightTrend(daily: DailyWeight[], start: ISODate, end: ISODate, halfLifeDays = 7): WeightTrend | null {
  const inRange = daily.filter((d) => d.date >= start && d.date <= end).sort((a, b) => a.date.localeCompare(b.date));
  if (inRange.length < 4 || daysBetween(inRange[0].date, inRange[inRange.length - 1].date) < 7) return null;
  const values = inRange.map((d) => d.weightKg);
  // A reading more than 3.5 modified-z from the window median is screened
  // out of the trend (a typo, or a weigh-in in clothes), but still shown.
  const flags = inRange.map((d) => {
    const z = modifiedZ(d.weightKg, values);
    return z !== null && Math.abs(z) > 3.5;
  });
  const kept = inRange.filter((_, i) => !flags[i]);
  const t0 = inRange[0].date;
  const sm = ewma(kept.map((d) => ({ t: daysBetween(t0, d.date), v: d.weightKg })), halfLifeDays);
  const ts = theilSen(kept.map((d) => ({ x: daysBetween(t0, d.date), y: d.weightKg })));
  if (!ts) return null;
  const smoothBy = new Map(sm.map((p) => [p.t, p.smooth]));
  let last = sm[0].smooth;
  const points = inRange.map((d, i) => {
    const s = smoothBy.get(daysBetween(t0, d.date));
    if (s !== undefined && !flags[i]) last = s;
    return { date: d.date, weightKg: d.weightKg, smoothed: r2(last), outlier: flags[i] };
  });
  return {
    start: inRange[0].date,
    end: inRange[inRange.length - 1].date,
    points,
    kgPerWeek: r2(ts.slope * 7),
    low: r2(ts.low * 7),
    high: r2(ts.high * 7),
    samples: kept.length,
    outliers: flags.filter(Boolean).length,
    latestSmoothed: r2(sm[sm.length - 1].smooth),
  };
}

/* ------------------------------------------------------- maintenance */

export interface MaintenanceObservation {
  kcal: number | null;
  low: number | null;
  high: number | null;
  confidence: TrendConfidence;
  window: { start: ISODate; end: ISODate; days: number };
  evidence: {
    completeIntakeDays: number;
    partialDays: number;
    unloggedDays: number;
    weighIns: number;
    outliersExcluded: number;
    avgIntake: number | null;
    kgPerWeek: number | null;
    kgPerWeekRange: [number, number] | null;
  };
  assumptions: string[];
  /** Why the estimate could not be made, or why it is weak. */
  limitations: string[];
  method: string;
}

export const MIN_EVIDENCE = { spanDays: 14, completeIntakeDays: 10, coverage: 0.5, weighIns: 6 } as const;

/**
 * Maintenance ≈ mean intake on complete days − (weight slope × 7,700 kcal/kg).
 *
 * Uncertainty combines (in quadrature) the slope's 90% CI converted to kcal
 * and 1.645 standard errors of mean intake. The range is widened by
 * 1/√coverage when some days are unlogged (they are assumed similar to
 * logged days, which is the largest unverifiable assumption).
 */
export function observedMaintenance(series: DayNutrition[], daily: DailyWeight[], end: ISODate, windowDays = 28): MaintenanceObservation {
  const start = shiftDate(end, -(windowDays - 1));
  const days = series.filter((d) => d.date >= start && d.date <= end);
  const complete = days.filter((d) => d.logged && d.complete.calories && d.totals.calories !== null);
  const partial = days.filter((d) => d.logged && !d.complete.calories).length;
  const unlogged = days.filter((d) => !d.logged).length;
  const trend = weightTrend(daily, start, end);
  const coverage = days.length ? complete.length / days.length : 0;
  const avgIntake = meanOf(complete.map((d) => d.totals.calories!));
  const limitations: string[] = [];
  if (days.length < MIN_EVIDENCE.spanDays) limitations.push(`Needs at least ${MIN_EVIDENCE.spanDays} days (have ${days.length}).`);
  if (complete.length < MIN_EVIDENCE.completeIntakeDays) limitations.push(`Needs complete calorie logs on at least ${MIN_EVIDENCE.completeIntakeDays} days (have ${complete.length}).`);
  else if (coverage < MIN_EVIDENCE.coverage) limitations.push(`Only ${r0(coverage * 100)}% of days have complete calorie logs; at least ${MIN_EVIDENCE.coverage * 100}% are needed.`);
  if (!trend || trend.samples < MIN_EVIDENCE.weighIns) limitations.push(`Needs at least ${MIN_EVIDENCE.weighIns} weigh-ins spread over the window (have ${trend?.samples ?? daily.filter((d) => d.date >= start && d.date <= end).length}).`);

  const base: MaintenanceObservation = {
    kcal: null, low: null, high: null, confidence: "insufficient",
    window: { start, end, days: days.length },
    evidence: {
      completeIntakeDays: complete.length, partialDays: partial, unloggedDays: unlogged, weighIns: trend?.samples ?? 0, outliersExcluded: trend?.outliers ?? 0,
      avgIntake: avgIntake === null ? null : r0(avgIntake), kgPerWeek: trend?.kgPerWeek ?? null, kgPerWeekRange: trend ? [trend.low, trend.high] : null,
    },
    assumptions: [],
    limitations,
    method: "Mean intake on complete days − Theil–Sen weight slope × 7,700 kcal/kg",
  };
  if (limitations.length || !trend || avgIntake === null) return base;

  const slopePerDay = trend.kgPerWeek / 7;
  const kcal = avgIntake - slopePerDay * KCAL_PER_KG;
  const slopeHalf = ((trend.high - trend.low) / 2 / 7) * KCAL_PER_KG;
  const sd = sampleSd(complete.map((d) => d.totals.calories!)) ?? 0;
  const intakeHalf = (1.645 * sd) / Math.sqrt(complete.length);
  const half = Math.sqrt(slopeHalf ** 2 + intakeHalf ** 2) / Math.sqrt(coverage);
  const width = half * 2;
  const confidence: TrendConfidence = width <= 400 && complete.length >= 21 ? "high" : width <= 800 ? "medium" : "low";

  // Routine change inside the window makes a single number less meaningful.
  const mid = shiftDate(start, Math.floor(windowDays / 2));
  const firstHalf = meanOf(complete.filter((d) => d.date < mid).map((d) => d.totals.calories!));
  const secondHalf = meanOf(complete.filter((d) => d.date >= mid).map((d) => d.totals.calories!));
  const lims: string[] = [];
  if (firstHalf !== null && secondHalf !== null && Math.abs(secondHalf - firstHalf) > 300) {
    lims.push(`Average intake changed by about ${r0(Math.abs(secondHalf - firstHalf))} kcal between the two halves of the window, so weight may not have caught up yet.`);
  }
  if (trend.outliers) lims.push(`${trend.outliers} unusual weigh-in${trend.outliers === 1 ? "" : "s"} excluded from the trend.`);
  if (unlogged + partial) lims.push(`${unlogged + partial} day${unlogged + partial === 1 ? " is" : "s are"} unlogged or partial; they are assumed similar to logged days.`);

  return {
    ...base,
    kcal: r0(kcal),
    low: r0(kcal - half),
    high: r0(kcal + half),
    confidence,
    limitations: lims,
    assumptions: [
      `About ${KCAL_PER_KG.toLocaleString("en-IN")} kcal per kg of body-weight change (a population approximation for mixed tissue).`,
      "Water, glycogen and gut content move scale weight day to day; the robust trend reduces, but cannot remove, their effect.",
      "Logged intake is assumed accurate; photo-based estimates are typically ±10–20%.",
    ],
  };
}

export interface MaintenanceSuggestion {
  /** True only when the evidence is at least medium and the change is material. */
  suggest: boolean;
  current: number | null;
  observed: MaintenanceObservation;
  change: number | null;
  reason: string;
}

/**
 * Compare the observed estimate with the maintenance figure in use. A change
 * is suggested only with medium or high confidence, when the current figure
 * lies outside the observed range and differs by at least 100 kcal. The app
 * shows the suggestion; the user decides (never applied automatically).
 */
export function maintenanceSuggestion(current: number | null, observed: MaintenanceObservation): MaintenanceSuggestion {
  if (observed.kcal === null) return { suggest: false, current, observed, change: null, reason: `Not enough evidence yet: ${observed.limitations.join(" ")}` };
  const change = current === null ? null : observed.kcal - current;
  if (observed.confidence === "low") return { suggest: false, current, observed, change, reason: `The estimate (${observed.low}–${observed.high} kcal) is too uncertain to act on. More complete logging and regular weigh-ins will narrow it.` };
  if (current === null) return { suggest: true, current, observed, change, reason: `No maintenance figure is set. Your data suggests about ${observed.kcal} kcal (${observed.low}–${observed.high}).` };
  const outside = current < observed.low! || current > observed.high!;
  if (!outside || Math.abs(change!) < 100) return { suggest: false, current, observed, change, reason: `Your current figure (${current} kcal) is consistent with your data (${observed.low}–${observed.high} kcal). No change needed.` };
  return { suggest: true, current, observed, change, reason: `Your data suggests about ${observed.kcal} kcal (${observed.low}–${observed.high}), ${Math.abs(change!)} kcal ${change! > 0 ? "above" : "below"} the ${current} kcal you use. Review before changing anything.` };
}

/* ----------------------------------------------------------------- plateau */

export type PlateauStatus = "insufficient-data" | "stable" | "changing" | "unclear";

export interface PlateauResult {
  status: PlateauStatus;
  trend: WeightTrend | null;
  days: number;
  explanation: string;
  context: string[];
}

/**
 * Classify the last `windowDays` of weight: "stable" when the slope's 90% CI
 * lies entirely within ±0.15 kg/week; "changing" when the CI excludes zero;
 * otherwise "unclear" (noisy). A goal-relevant plateau is "stable" while the
 * goal expects change. Logging consistency is reported alongside, because a
 * plateau with patchy logs is weak evidence. Not a medical judgement.
 */
export function detectPlateau(daily: DailyWeight[], end: ISODate, opts: { windowDays?: number; loggedShare?: number | null; expectsChange?: boolean } = {}): PlateauResult {
  const windowDays = opts.windowDays ?? 21;
  const start = shiftDate(end, -(windowDays - 1));
  const trend = weightTrend(daily, start, end);
  const context: string[] = [];
  if (opts.loggedShare !== undefined && opts.loggedShare !== null) context.push(`${r0(opts.loggedShare * 100)}% of days in this window have food logs.`);
  if (!trend || trend.samples < 8 || daysBetween(trend.start, trend.end) < 14) {
    return { status: "insufficient-data", trend, days: windowDays, explanation: `Needs at least 8 weigh-ins over 14+ days in the last ${windowDays} days to tell a plateau from noise.`, context };
  }
  const band = 0.15;
  if (trend.low >= -band && trend.high <= band) {
    return {
      status: "stable",
      trend,
      days: windowDays,
      explanation: `Weight has been stable for ${windowDays} days: ${trend.kgPerWeek >= 0 ? "+" : ""}${trend.kgPerWeek} kg/week (90% range ${trend.low} to ${trend.high}).${opts.expectsChange ? " Your current goal expects change, so this may be a plateau." : ""}`,
      context,
    };
  }
  if (trend.low > 0 || trend.high < 0) {
    return { status: "changing", trend, days: windowDays, explanation: `Weight is ${trend.kgPerWeek < 0 ? "falling" : "rising"} about ${Math.abs(trend.kgPerWeek)} kg/week (90% range ${trend.low} to ${trend.high}).`, context };
  }
  return { status: "unclear", trend, days: windowDays, explanation: `The trend is too noisy to call: ${trend.low} to ${trend.high} kg/week. More regular weigh-ins (same time, same conditions) will help.`, context };
}

/* ---------------------------------------------------------------- forecast */

export interface WeightForecast {
  horizonDays: number;
  points: { day: number; date: ISODate; low: number; mid: number; high: number }[];
  /** Days until the target is first inside [low, high] and at mid, or null if the trend does not head there. */
  goalWindow: { earliest: number | null; likely: number | null; latest: number | null } | null;
  assumptions: string[];
}

/**
 * Hypothetical projection from the robust trend: mid = smoothed weight +
 * slope × d; the band uses the slope's CI plus ±1.645 × residual noise.
 * `extraKcalPerDay` shifts the slope by Δ / 7,700 kg per day (for "what if
 * I ate 150 kcal less"). Horizon capped at 182 days: the further out, the
 * less the past trend says about the future.
 */
export function forecastWeight(trend: WeightTrend, from: ISODate, horizonDays: number, opts: { targetKg?: number | null; extraKcalPerDay?: number; noiseKg?: number } = {}): WeightForecast {
  const h = Math.min(182, Math.max(1, Math.round(horizonDays)));
  const shift = ((opts.extraKcalPerDay ?? 0) / KCAL_PER_KG) * 7;
  const mid = trend.kgPerWeek / 7 + shift / 7;
  const lo = trend.low / 7 + shift / 7;
  const hi = trend.high / 7 + shift / 7;
  const noise = opts.noiseKg ?? 0.5;
  const w0 = trend.latestSmoothed;
  const points = [];
  for (let d = 0; d <= h; d += Math.max(1, Math.round(h / 26))) {
    const a = w0 + lo * d;
    const b = w0 + hi * d;
    points.push({ day: d, date: shiftDate(from, d), low: r2(Math.min(a, b) - noise), mid: r2(w0 + mid * d), high: r2(Math.max(a, b) + noise) });
  }
  let goalWindow: WeightForecast["goalWindow"] = null;
  const t = opts.targetKg;
  if (t !== undefined && t !== null) {
    const gap = t - w0;
    const daysAt = (s: number) => (s !== 0 && Math.sign(s) === Math.sign(gap) ? Math.ceil(gap / s) : null);
    const faster = Math.abs(lo) > Math.abs(hi) ? lo : hi;
    const slower = faster === lo ? hi : lo;
    goalWindow = gap === 0 ? { earliest: 0, likely: 0, latest: 0 } : { earliest: daysAt(faster), likely: daysAt(mid), latest: daysAt(slower) };
  }
  return {
    horizonDays: h,
    points,
    goalWindow,
    assumptions: [
      "Assumes the recent trend continues; real progress usually slows over time.",
      `Range uses the trend's 90% interval plus ±${noise} kg day-to-day variation.`,
      ...(opts.extraKcalPerDay ? [`Includes a hypothetical ${opts.extraKcalPerDay > 0 ? "+" : ""}${opts.extraKcalPerDay} kcal/day change (÷ 7,700 kcal/kg).`] : []),
      "A projection, not a prediction or a promise.",
    ],
  };
}

/* --------------------------------------------------------------------- BMR */

export interface BmrEstimate {
  method: "Mifflin–St Jeor" | "Katch–McArdle";
  kcal: number;
  inputs: string;
}

/** Resting energy estimates from the inputs available. Katch–McArdle = 370 + 21.6 × lean mass (kg). */
export function bmrEstimates(i: { weightKg: number | null; heightCm: number | null; ageYears: number | null; sex: "male" | "female" | "other" | null; bodyFatPct: number | null }): BmrEstimate[] {
  const out: BmrEstimate[] = [];
  if (i.weightKg && i.heightCm && i.ageYears !== null && (i.sex === "male" || i.sex === "female")) {
    out.push({ method: "Mifflin–St Jeor", kcal: mifflinStJeor(i.weightKg, i.heightCm, i.ageYears, i.sex)!, inputs: `${i.weightKg} kg, ${i.heightCm} cm, ${i.ageYears} y, ${i.sex}` });
  }
  if (i.weightKg && i.bodyFatPct !== null && i.bodyFatPct > 2 && i.bodyFatPct < 70) {
    const lean = i.weightKg * (1 - i.bodyFatPct / 100);
    out.push({ method: "Katch–McArdle", kcal: r0(370 + 21.6 * lean), inputs: `${r2(lean)} kg lean mass (${i.bodyFatPct}% body fat)` });
  }
  return out;
}

/** Left/right difference for paired measurements, as absolute and % of the larger side. */
export function sideDifference(left: number | null, right: number | null): { diff: number; pct: number; larger: "left" | "right" | "equal" } | null {
  if (left === null || right === null || left <= 0 || right <= 0) return null;
  const diff = r2(Math.abs(left - right));
  return { diff, pct: r2((diff / Math.max(left, right)) * 100), larger: left === right ? "equal" : left > right ? "left" : "right" };
}
