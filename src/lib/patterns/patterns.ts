/**
 * Personal pattern discovery (V3, Phase 8).
 *
 * Tests a fixed, pre-declared list of relationships in the user's own data.
 * Declaring hypotheses up front (rather than mining every pair) and
 * adjusting for the number tested (Benjamini–Hochberg) keeps chance
 * findings out. A finding is graded:
 *
 * - insufficient: too few paired days; nothing is reported as a finding.
 * - exploratory: suggestive, but not strong or certain enough to rely on.
 * - reliable: n ≥ 30, |ρ| ≥ 0.3, Pearson and Spearman agree in sign, and
 *   the FDR-adjusted q-value < 0.1.
 *
 * Every result says it is an association in one person's data, not cause
 * and effect, and lists plausible alternative explanations.
 */
import type { ISODate } from "@/lib/db/types";
import { median, normalCdf, normalQuantile } from "@/lib/stats/robust";
import { shiftDate } from "@/lib/utils/dates";

export type Series = Map<ISODate, number>;

/* ------------------------------------------------------------ statistics */

export function pearson(x: number[], y: number[]): number | null {
  const n = x.length;
  if (n < 3 || n !== y.length) return null;
  const mx = x.reduce((a, b) => a + b, 0) / n;
  const my = y.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (x[i] - mx) * (y[i] - my);
    sxx += (x[i] - mx) ** 2;
    syy += (y[i] - my) ** 2;
  }
  if (sxx === 0 || syy === 0) return null;
  return sxy / Math.sqrt(sxx * syy);
}

/** Average ranks (ties share the mean rank), 1-based. */
export function ranks(xs: number[]): number[] {
  const idx = xs.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]);
  const out = new Array<number>(xs.length);
  for (let i = 0; i < idx.length; ) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
    const r = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) out[idx[k][1]] = r;
    i = j + 1;
  }
  return out;
}

export const spearman = (x: number[], y: number[]) => pearson(ranks(x), ranks(y));

/**
 * Two-sided p-value and 95% CI for a correlation via Fisher's z:
 * z = atanh(r), SE = 1/√(n−3) (Pearson) or 1.06/√(n−3) (Spearman, Fieller et al.).
 */
export function correlationInference(r: number, n: number, kind: "pearson" | "spearman"): { p: number; low: number; high: number } {
  const rr = Math.max(-0.999999, Math.min(0.999999, r));
  const z = Math.atanh(rr);
  const se = (kind === "spearman" ? 1.06 : 1) / Math.sqrt(Math.max(1, n - 3));
  const p = 2 * (1 - normalCdf(Math.abs(z) / se));
  const k = normalQuantile(0.975) * se;
  return { p: Math.min(1, Math.max(0, p)), low: Math.tanh(z - k), high: Math.tanh(z + k) };
}

/** Benjamini–Hochberg adjusted q-values (same order as input). */
export function benjaminiHochberg(ps: number[]): number[] {
  const m = ps.length;
  const order = ps.map((p, i) => [p, i] as const).sort((a, b) => a[0] - b[0]);
  const q = new Array<number>(m);
  let min = 1;
  for (let k = m - 1; k >= 0; k--) {
    const [p, i] = order[k];
    min = Math.min(min, (p * m) / (k + 1));
    q[i] = min;
  }
  return q;
}

/** Mann–Whitney U (normal approximation with tie correction) and rank-biserial effect size. */
export function mannWhitney(a: number[], b: number[]): { u: number; p: number; effect: number } | null {
  const n1 = a.length, n2 = b.length;
  if (n1 < 3 || n2 < 3) return null;
  const all = [...a, ...b];
  const r = ranks(all);
  const r1 = r.slice(0, n1).reduce((s, v) => s + v, 0);
  const u1 = r1 - (n1 * (n1 + 1)) / 2;
  const n = n1 + n2;
  const counts = new Map<number, number>();
  for (const v of all) counts.set(v, (counts.get(v) ?? 0) + 1);
  const tie = [...counts.values()].reduce((s, t) => s + (t ** 3 - t), 0);
  const variance = ((n1 * n2) / 12) * (n + 1 - tie / (n * (n - 1)));
  if (variance <= 0) return { u: u1, p: 1, effect: 0 };
  const z = (u1 - (n1 * n2) / 2) / Math.sqrt(variance);
  return { u: u1, p: Math.min(1, 2 * (1 - normalCdf(Math.abs(z)))), effect: (2 * u1) / (n1 * n2) - 1 };
}

/* ------------------------------------------------------------- pairing */

/** Pair x on day d with y on day d + lag. Returns paired values and the dates of x. */
export function pairSeries(x: Series, y: Series, lagDays = 0): { dates: ISODate[]; xs: number[]; ys: number[]; unpaired: number } {
  const dates: ISODate[] = [];
  const xs: number[] = [];
  const ys: number[] = [];
  let unpaired = 0;
  for (const [d, v] of [...x.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const w = y.get(shiftDate(d, lagDays));
    if (w === undefined || !Number.isFinite(v) || !Number.isFinite(w)) { unpaired++; continue; }
    dates.push(d);
    xs.push(v);
    ys.push(w);
  }
  return { dates, xs, ys, unpaired };
}

/** Values beyond 3.5 robust z (modified z) in either variable are excluded from the correlation. */
function screenOutliers(xs: number[], ys: number[]): { xs: number[]; ys: number[]; removed: number } {
  const flag = (v: number[]) => {
    const m = median(v)!;
    const d = median(v.map((x) => Math.abs(x - m)))!;
    return v.map((x) => d > 0 && Math.abs((0.6745 * (x - m)) / d) > 3.5);
  };
  const fx = flag(xs);
  const fy = flag(ys);
  const keep = xs.map((_, i) => !fx[i] && !fy[i]);
  return { xs: xs.filter((_, i) => keep[i]), ys: ys.filter((_, i) => keep[i]), removed: keep.filter((k) => !k).length };
}

/* ------------------------------------------------------------- findings */

export interface Hypothesis {
  id: string;
  title: string;
  xLabel: string;
  yLabel: string;
  x: Series;
  y: Series;
  /** y is read lagDays after x. */
  lagDays: number;
  alternatives: string[];
}

export type FindingTier = "insufficient" | "exploratory" | "reliable";

export interface PatternFinding {
  id: string;
  title: string;
  tier: FindingTier;
  n: number;
  dateRange: { start: ISODate; end: ISODate } | null;
  unpaired: number;
  outliersRemoved: number;
  pearson: number | null;
  spearman: number | null;
  ci95: { low: number; high: number } | null;
  p: number | null;
  q: number | null;
  strength: "none" | "weak" | "moderate" | "strong" | null;
  direction: "positive" | "negative" | null;
  summary: string;
  limitations: string[];
  alternatives: string[];
  points: { date: ISODate; x: number; y: number }[];
}

export const MIN_PAIRS = 14;
export const RELIABLE_PAIRS = 30;

const strengthOf = (r: number): PatternFinding["strength"] => (Math.abs(r) < 0.1 ? "none" : Math.abs(r) < 0.3 ? "weak" : Math.abs(r) < 0.5 ? "moderate" : "strong");
const f2 = (v: number) => v.toFixed(2);

export function discoverPatterns(hypotheses: Hypothesis[]): PatternFinding[] {
  const prelim = hypotheses.map((h) => {
    const paired = pairSeries(h.x, h.y, h.lagDays);
    const screened = paired.xs.length >= MIN_PAIRS ? screenOutliers(paired.xs, paired.ys) : { xs: paired.xs, ys: paired.ys, removed: 0 };
    const n = screened.xs.length;
    const rP = n >= MIN_PAIRS ? pearson(screened.xs, screened.ys) : null;
    const rS = n >= MIN_PAIRS ? spearman(screened.xs, screened.ys) : null;
    const inf = rS !== null ? correlationInference(rS, n, "spearman") : null;
    return { h, paired, screened, n, rP, rS, inf };
  });
  const tested = prelim.filter((p) => p.inf);
  const qs = benjaminiHochberg(tested.map((p) => p.inf!.p));
  const qOf = new Map(tested.map((p, i) => [p.h.id, qs[i]]));

  return prelim.map(({ h, paired, screened, n, rP, rS, inf }) => {
    const q = qOf.get(h.id) ?? null;
    const lag = h.lagDays === 0 ? "the same day" : h.lagDays === 1 ? "the next day" : `${h.lagDays} days later`;
    const limitations = [
      "An association in your own data, not evidence that one causes the other.",
      ...(paired.unpaired ? [`${paired.unpaired} day${paired.unpaired === 1 ? "" : "s"} could not be paired (one of the two values missing).`] : []),
      ...(screened.removed ? [`${screened.removed} unusual value${screened.removed === 1 ? "" : "s"} excluded.`] : []),
      `${hypotheses.length} relationships were tested together; q is adjusted for that.`,
    ];
    const dateRange = paired.dates.length ? { start: paired.dates[0], end: paired.dates[paired.dates.length - 1] } : null;
    const points = paired.dates.map((date, i) => ({ date, x: paired.xs[i], y: paired.ys[i] }));
    const base = { id: h.id, title: h.title, n, dateRange, unpaired: paired.unpaired, outliersRemoved: screened.removed, alternatives: h.alternatives, points };
    if (rS === null || !inf) {
      const why = n < MIN_PAIRS ? `Needs at least ${MIN_PAIRS} days with both ${h.xLabel.toLowerCase()} and ${h.yLabel.toLowerCase()} (have ${n}).` : "One of the values never varies, so no relationship can be measured.";
      return { ...base, tier: "insufficient", pearson: null, spearman: null, ci95: null, p: null, q: null, strength: null, direction: null, summary: why, limitations };
    }
    const agree = rP !== null && Math.sign(rP) === Math.sign(rS);
    const reliable = n >= RELIABLE_PAIRS && Math.abs(rS) >= 0.3 && agree && q !== null && q < 0.1;
    const exploratory = !reliable && (inf.p < 0.05 || Math.abs(rS) >= 0.3);
    const tier: FindingTier = reliable ? "reliable" : exploratory ? "exploratory" : "insufficient";
    const strength = strengthOf(rS);
    const direction = rS >= 0 ? "positive" : "negative";
    const summary = tier === "insufficient"
      ? `No clear relationship between ${h.xLabel.toLowerCase()} and ${h.yLabel.toLowerCase()} ${lag} (ρ = ${f2(rS)}, ${n} days).`
      : `${tier === "reliable" ? "A consistent" : "A possible"} ${strength} ${direction} association: on days with higher ${h.xLabel.toLowerCase()}, ${h.yLabel.toLowerCase()} ${lag} tended to be ${direction === "positive" ? "higher" : "lower"} (ρ = ${f2(rS)}, 95% CI ${f2(inf.low)} to ${f2(inf.high)}, ${n} days).`;
    if (!agree) limitations.push("Pearson and Spearman disagree in direction, which suggests the pattern is driven by a few days.");
    if (tier === "exploratory") limitations.push("Exploratory: worth watching, not strong enough to act on.");
    return { ...base, tier, pearson: rP === null ? null : Number(f2(rP)), spearman: Number(f2(rS)), ci95: { low: Number(f2(inf.low)), high: Number(f2(inf.high)) }, p: inf.p, q, strength, direction, summary, limitations };
  });
}

/* ------------------------------------------------------- group compare */

export interface GroupComparison {
  id: string;
  title: string;
  aLabel: string;
  bLabel: string;
  nA: number;
  nB: number;
  medianA: number | null;
  medianB: number | null;
  difference: number | null;
  p: number | null;
  effect: number | null;
  tier: FindingTier;
  summary: string;
  limitations: string[];
}

export function compareGroups(p: { id: string; title: string; metricLabel: string; unit: string; series: Series; inA: (d: ISODate) => boolean; aLabel: string; bLabel: string }): GroupComparison {
  const a: number[] = [];
  const b: number[] = [];
  for (const [d, v] of p.series) (p.inA(d) ? a : b).push(v);
  const mw = mannWhitney(a, b);
  const mA = median(a);
  const mB = median(b);
  const base = { id: p.id, title: p.title, aLabel: p.aLabel, bLabel: p.bLabel, nA: a.length, nB: b.length, medianA: mA, medianB: mB, limitations: ["Compares typical days; it does not explain why they differ."] };
  if (!mw || a.length < 4 || b.length < 4) {
    return { ...base, difference: null, p: null, effect: null, tier: "insufficient", summary: `Needs at least 4 ${p.aLabel.toLowerCase()} and 4 ${p.bLabel.toLowerCase()} with ${p.metricLabel.toLowerCase()} (have ${a.length} and ${b.length}).` };
  }
  const diff = Math.round((mA! - mB!) * 10) / 10;
  const tier: FindingTier = mw.p < 0.05 && a.length >= 8 && b.length >= 8 && Math.abs(mw.effect) >= 0.3 ? "reliable" : mw.p < 0.1 || Math.abs(mw.effect) >= 0.3 ? "exploratory" : "insufficient";
  const fmt = (v: number) => `${Math.round(v).toLocaleString("en-IN")}${p.unit ? ` ${p.unit}` : ""}`;
  const summary = tier === "insufficient"
    ? `${p.metricLabel} is similar on ${p.aLabel.toLowerCase()} (${fmt(mA!)}) and ${p.bLabel.toLowerCase()} (${fmt(mB!)}).`
    : `${p.metricLabel} is typically ${fmt(Math.abs(diff))} ${diff > 0 ? "higher" : "lower"} on ${p.aLabel.toLowerCase()} (${fmt(mA!)}) than on ${p.bLabel.toLowerCase()} (${fmt(mB!)}), across ${a.length} and ${b.length} days.`;
  return { ...base, difference: diff, p: mw.p, effect: Math.round(mw.effect * 100) / 100, tier, summary };
}
