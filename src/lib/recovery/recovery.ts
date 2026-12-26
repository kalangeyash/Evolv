/**
 * Recovery indicator (V3, Phase 6). Optional and explainable.
 *
 * Each signal is compared with the person's own recent baseline, never with
 * population norms: today's value as a robust z-score against the previous
 * 28 days (median and 1.4826 × MAD, which estimates the SD for normal data
 * while ignoring outliers). Signs are oriented so positive = "more
 * recovered than usual". The overall indicator is the weighted mean of the
 * available components. It is a summary of the user's own data, not a
 * medical or physiological measurement, and it says what is missing.
 */
import type { ISODate } from "@/lib/db/types";
import { shiftDate } from "@/lib/utils/dates";
import { mad, median, meanOf } from "@/lib/stats/robust";

export interface RecoveryDay {
  date: ISODate;
  /** Main sleep, minutes asleep. */
  sleepMin: number | null;
  restingHr: number | null;
  /** HRV SDNN (ms). */
  hrvMs: number | null;
  /** Training load for the day (e.g. workout minutes); 0 = rest day, null = unknown. */
  load: number | null;
  /** Self-reported, 1 (low) – 5 (high). */
  energy: number | null;
  /** Self-reported, 1 (none) – 5 (very sore). */
  soreness: number | null;
}

export type ComponentKey = "sleep" | "restingHr" | "hrv" | "load" | "energy" | "soreness";

export const COMPONENT_LABEL: Record<ComponentKey, string> = {
  sleep: "Sleep", restingHr: "Resting heart rate", hrv: "Heart rate variability", load: "Recent training load", energy: "Energy (self-rated)", soreness: "Soreness (self-rated)",
};

const WEIGHT: Record<ComponentKey, number> = { sleep: 1, restingHr: 1, hrv: 1, load: 0.75, energy: 0.75, soreness: 0.75 };

export interface Baseline {
  median: number;
  scale: number;
  n: number;
}

export interface RecoveryComponent {
  key: ComponentKey;
  value: number;
  baseline: Baseline | null;
  /** Oriented z: positive = more recovered than usual. Clipped to ±3. */
  z: number;
  status: "better" | "typical" | "worse";
  explanation: string;
}

export interface RecoveryIndicator {
  date: ISODate;
  /** 0–100 where 50 = your typical day; null when too few inputs. */
  score: number | null;
  band: "above-usual" | "typical" | "below-usual" | "insufficient";
  components: RecoveryComponent[];
  missing: { key: ComponentKey; reason: string }[];
  confidence: "high" | "medium" | "low" | "insufficient";
  method: string;
  disclaimer: string;
}

export const BASELINE_DAYS = 28;
export const MIN_BASELINE = 7;

/** Robust personal baseline; scale falls back to a floor so a perfectly flat history does not explode z. */
export function personalBaseline(values: number[], floor: number): Baseline | null {
  if (values.length < MIN_BASELINE) return null;
  const m = median(values)!;
  const s = Math.max(floor, 1.4826 * (mad(values) ?? 0));
  return { median: m, scale: s, n: values.length };
}

const clip = (z: number) => Math.max(-3, Math.min(3, z));
const r1 = (v: number) => Math.round(v * 10) / 10;
const statusOf = (z: number): RecoveryComponent["status"] => (z >= 1 ? "better" : z <= -1 ? "worse" : "typical");

export function recoveryIndicator(fullHistory: RecoveryDay[], date: ISODate): RecoveryIndicator {
  // Everything below looks at most BASELINE_DAYS back: narrow once (O(n)), so
  // per-day calls over long histories stay cheap.
  const from = shiftDate(date, -BASELINE_DAYS);
  const history = fullHistory.filter((d) => d.date >= from && d.date <= date);
  const byDate = new Map(history.map((d) => [d.date, d]));
  const today = byDate.get(date) ?? null;
  const prior = history.filter((d) => d.date < date && d.date >= shiftDate(date, -BASELINE_DAYS));
  const components: RecoveryComponent[] = [];
  const missing: RecoveryIndicator["missing"] = [];

  const vs = (key: "sleepMin" | "restingHr" | "hrvMs") => prior.map((d) => d[key]).filter((v): v is number => v !== null && Number.isFinite(v));
  const physiological: [ComponentKey, "sleepMin" | "restingHr" | "hrvMs", number, 1 | -1, (v: number, b: Baseline) => string][] = [
    ["sleep", "sleepMin", 20, 1, (v, b) => `${Math.round(v / 6) / 10} h asleep vs your usual ${Math.round(b.median / 6) / 10} h.`],
    ["restingHr", "restingHr", 1.5, -1, (v, b) => `${Math.round(v)} bpm vs your usual ${Math.round(b.median)} bpm (higher than usual often accompanies poor sleep, illness or hard training).`],
    ["hrv", "hrvMs", 0.05, 1, (v, b) => `${Math.round(v)} ms vs your usual ${Math.round(Math.exp(b.median))} ms.`],
  ];
  for (const [key, field, floor, sign, explain] of physiological) {
    const v = today?.[field] ?? null;
    // HRV is right-skewed: compare on the log scale.
    const tx = (x: number) => (key === "hrv" ? Math.log(x) : x);
    const base = personalBaseline(vs(field).filter((x) => x > 0).map(tx), floor);
    if (v === null || v <= 0) { missing.push({ key, reason: "No reading for this day." }); continue; }
    if (!base) { missing.push({ key, reason: `Needs ${MIN_BASELINE}+ days of readings in the previous ${BASELINE_DAYS} (have ${vs(field).length}).` }); continue; }
    const z = clip((sign * (tx(v) - base.median)) / base.scale);
    components.push({ key, value: v, baseline: base, z: r1(z), status: statusOf(z), explanation: explain(v, base) });
  }

  // Training load: acute (7-day) vs chronic (28-day) mean load. A ratio well
  // above 1 means this week is much harder than you are used to.
  const loads = (from: number) => history.filter((d) => d.date <= date && d.date > shiftDate(date, -from) && d.load !== null).map((d) => d.load!);
  const acute = loads(7);
  const chronic = loads(BASELINE_DAYS);
  if (acute.length >= 5 && chronic.length >= 21) {
    const a = meanOf(acute)!;
    const c = meanOf(chronic)!;
    if (c > 0) {
      const ratio = a / c;
      const z = clip(-(ratio - 1) / 0.25);
      components.push({ key: "load", value: r1(ratio), baseline: { median: 1, scale: 0.25, n: chronic.length }, z: r1(z), status: statusOf(z),
        explanation: `This week's training load is ${r1(ratio)}× your 4-week average.` });
    } else missing.push({ key: "load", reason: "No training load recorded in the last 4 weeks." });
  } else missing.push({ key: "load", reason: "Needs workout logs covering most of the last 4 weeks." });

  // Self-ratings are already relative to the person (scale midpoint 3).
  if (today?.energy != null) {
    const z = clip(today.energy - 3);
    components.push({ key: "energy", value: today.energy, baseline: null, z, status: statusOf(z), explanation: `You rated energy ${today.energy}/5.` });
  } else missing.push({ key: "energy", reason: "Not rated today." });
  if (today?.soreness != null) {
    const z = clip(3 - today.soreness);
    components.push({ key: "soreness", value: today.soreness, baseline: null, z, status: statusOf(z), explanation: `You rated soreness ${today.soreness}/5.` });
  } else missing.push({ key: "soreness", reason: "Not rated today." });

  const physio = components.filter((c) => c.key === "sleep" || c.key === "restingHr" || c.key === "hrv").length;
  const base = {
    date, components, missing,
    method: "Weighted mean of robust z-scores against your previous 28 days (median, 1.4826 × MAD); 50 = typical for you, ±25 per standard deviation.",
    disclaimer: "A summary of your own data, not a medical or physiological measurement. It cannot detect illness or injury.",
  };
  if (components.length < 2) return { ...base, score: null, band: "insufficient", confidence: "insufficient" };
  const wsum = components.reduce((a, c) => a + WEIGHT[c.key], 0);
  const z = components.reduce((a, c) => a + WEIGHT[c.key] * c.z, 0) / wsum;
  const score = Math.round(Math.max(0, Math.min(100, 50 + 25 * z)));
  const confidence = physio >= 2 && components.length >= 4 ? "high" : physio >= 1 && components.length >= 3 ? "medium" : "low";
  return { ...base, score, band: z >= 0.5 ? "above-usual" : z <= -0.5 ? "below-usual" : "typical", confidence };
}
