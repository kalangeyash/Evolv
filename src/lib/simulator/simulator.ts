/**
 * What-if simulator (V3, Phase 9).
 *
 * A pure function of a baseline and a proposed scenario. It never reads or
 * writes records or goals; scenarios are stored separately (if at all).
 *
 * Energy model, per day:
 *   balance = intake − maintenance
 * where maintenance already contains the user's *current* activity (it is
 * observed from intake and weight, or user-set). So a scenario adds only the
 * *change* in activity:
 *   Δsteps × kcal/step  and  Δsessions/7 × kcal/session
 * Counting current steps or workouts again would double-count them.
 *
 * Weight change = balance ÷ 7,700 kcal/kg. Output is scale weight only; the
 * model cannot say how much is fat, muscle or water, and does not model
 * metabolic adaptation, so long horizons are flagged as less certain.
 */
import type { ISODate } from "@/lib/db/types";
import { KCAL_PER_KG } from "@/lib/analytics/energy";
import { shiftDate } from "@/lib/utils/dates";

export interface SimulationBaseline {
  weightKg: number;
  /** Maintenance with its uncertainty range (observed or user-set). */
  maintenance: { kcal: number; low: number; high: number; source: "observed" | "user" | "estimated" };
  avgIntake: number;
  /** Target intake and the share of days on target, if known (for adherence scenarios). */
  targetIntake: number | null;
  adherencePct: number | null;
  /** Mean intake on days that missed the target. */
  offTargetIntake: number | null;
  avgSteps: number | null;
  sessionsPerWeek: number | null;
  /** Energy per training session from logged workouts, if known. */
  kcalPerSession: number | null;
  sessionMinutes: number | null;
}

export interface Scenario {
  label: string;
  intake?: number;
  intakeDelta?: number;
  steps?: number;
  sessionsPerWeek?: number;
  sessionMinutes?: number;
  adherencePct?: number;
  maintenanceOverride?: number;
  weeks: number;
  targetWeightKg?: number | null;
}

export interface ScenarioResult {
  label: string;
  dailyIntake: number;
  activityDelta: { kcal: number; low: number; high: number; parts: string[] };
  balance: { kcal: number; low: number; high: number };
  kgPerWeek: { mid: number; low: number; high: number };
  trajectory: { week: number; date: ISODate; mid: number; low: number; high: number }[];
  goal: { earliestWeeks: number | null; likelyWeeks: number | null; latestWeeks: number | null } | null;
  assumptions: string[];
  warnings: string[];
}

/** kcal per step ≈ 0.00057 × body weight (≈0.04 at 70 kg); ±30% across people and pace. */
export const kcalPerStep = (weightKg: number) => 0.00057 * weightKg;
/** Net resistance-training energy when nothing is logged: ~3.5 net METs × kg × hours. */
export const netSessionKcal = (weightKg: number, minutes: number) => 3.5 * weightKg * (minutes / 60);

const r0 = Math.round;
const r2 = (v: number) => Math.round(v * 100) / 100;

export function simulate(base: SimulationBaseline, s: Scenario, from: ISODate): ScenarioResult {
  const assumptions: string[] = [];
  const warnings: string[] = [];
  const weeks = Math.max(1, Math.min(52, Math.round(s.weeks)));

  // Intake: explicit, delta, or via adherence.
  let intake = base.avgIntake;
  if (s.intake !== undefined) intake = s.intake;
  else if (s.adherencePct !== undefined) {
    if (base.targetIntake === null || base.offTargetIntake === null) warnings.push("Adherence scenarios need a calorie target and some off-target days; intake left unchanged.");
    else {
      const a = Math.min(100, Math.max(0, s.adherencePct)) / 100;
      intake = a * base.targetIntake + (1 - a) * base.offTargetIntake;
      assumptions.push(`At ${r0(a * 100)}% adherence: ${r0(a * 100)}% of days at the ${base.targetIntake} kcal target, the rest at your usual off-target ${r0(base.offTargetIntake)} kcal.`);
    }
  }
  if (s.intakeDelta !== undefined) intake += s.intakeDelta;

  // Activity: only the change from current.
  const parts: string[] = [];
  let act = 0;
  let actUnc = 0;
  if (s.steps !== undefined) {
    if (base.avgSteps === null) warnings.push("No step history, so a step change cannot be compared with your current routine.");
    else {
      const d = (s.steps - base.avgSteps) * kcalPerStep(base.weightKg);
      act += d;
      actUnc += Math.abs(d) * 0.3;
      parts.push(`${s.steps >= base.avgSteps ? "+" : ""}${r0(s.steps - base.avgSteps).toLocaleString("en-IN")} steps/day ≈ ${d >= 0 ? "+" : ""}${r0(d)} kcal`);
    }
  }
  if (s.sessionsPerWeek !== undefined || s.sessionMinutes !== undefined) {
    const curN = base.sessionsPerWeek ?? 0;
    const curMin = base.sessionMinutes ?? 60;
    const newN = s.sessionsPerWeek ?? curN;
    const newMin = s.sessionMinutes ?? curMin;
    const perMinLogged = base.kcalPerSession !== null && base.sessionMinutes ? base.kcalPerSession / base.sessionMinutes : null;
    const per = (min: number) => (perMinLogged !== null ? perMinLogged * min : netSessionKcal(base.weightKg, min));
    if (perMinLogged === null) assumptions.push("Session energy estimated (≈3.5 net METs), as no logged workout energy is available.");
    const d = (newN * per(newMin) - curN * per(curMin)) / 7;
    act += d;
    actUnc += Math.abs(d) * 0.4;
    parts.push(`${newN}×${newMin} min sessions vs ${curN}×${curMin} ≈ ${d >= 0 ? "+" : ""}${r0(d)} kcal/day`);
  }

  const maint = s.maintenanceOverride !== undefined ? { kcal: s.maintenanceOverride, low: s.maintenanceOverride, high: s.maintenanceOverride } : base.maintenance;
  const totalOut = maint.kcal + act;
  const bal = intake - totalOut;
  const half = Math.sqrt(((maint.high - maint.low) / 2) ** 2 + actUnc ** 2);
  const balance = { kcal: r0(bal), low: r0(bal - half), high: r0(bal + half) };
  const kg = (b: number) => (b * 7) / KCAL_PER_KG;
  const kgPerWeek = { mid: r2(kg(bal)), low: r2(kg(bal - half)), high: r2(kg(bal + half)) };

  const trajectory = [];
  for (let w = 0; w <= weeks; w++) {
    // Uncertainty grows with time; past 12 weeks add 10%/week of extra spread for unmodelled adaptation.
    const extra = w > 12 ? 1 + 0.1 * (w - 12) : 1;
    const mid = base.weightKg + kgPerWeek.mid * w;
    const spreadLo = (kgPerWeek.mid - kgPerWeek.low) * w * extra + 0.5;
    const spreadHi = (kgPerWeek.high - kgPerWeek.mid) * w * extra + 0.5;
    trajectory.push({ week: w, date: shiftDate(from, w * 7), mid: r2(mid), low: r2(mid - spreadLo), high: r2(mid + spreadHi) });
  }

  let goal: ScenarioResult["goal"] = null;
  if (s.targetWeightKg !== undefined && s.targetWeightKg !== null) {
    const gap = s.targetWeightKg - base.weightKg;
    const at = (rate: number) => (rate !== 0 && Math.sign(rate) === Math.sign(gap) ? Math.ceil(gap / rate) : null);
    const fast = Math.abs(kgPerWeek.low) > Math.abs(kgPerWeek.high) ? kgPerWeek.low : kgPerWeek.high;
    const slow = fast === kgPerWeek.low ? kgPerWeek.high : kgPerWeek.low;
    goal = gap === 0 ? { earliestWeeks: 0, likelyWeeks: 0, latestWeeks: 0 } : { earliestWeeks: at(fast), likelyWeeks: at(kgPerWeek.mid), latestWeeks: at(slow) };
  }

  if (Math.abs(kgPerWeek.mid) > base.weightKg * 0.01) warnings.push("This scenario implies more than 1% of body weight per week, faster than is usually advised. Consider a gentler change.");
  if (s.steps !== undefined && s.steps > 25_000) warnings.push("Very high step targets are hard to sustain; increase gradually.");
  if (intake < 1200) warnings.push("Very low intake. Do not go this low without medical supervision.");
  if (weeks > 12) warnings.push("Beyond 12 weeks the range widens: the body adapts and routines change.");
  assumptions.push(
    `Maintenance ${maint.kcal} kcal (${maint.low}–${maint.high}, ${s.maintenanceOverride !== undefined ? "as entered" : base.maintenance.source}); it already includes your current activity.`,
    `${KCAL_PER_KG.toLocaleString("en-IN")} kcal per kg of scale-weight change (an approximation).`,
    "Scale weight only: the split between fat, muscle and water is not predicted.",
    "A hypothetical scenario, not a prediction. Nothing in your records or goals is changed.",
  );

  return { label: s.label, dailyIntake: r0(intake), activityDelta: { kcal: r0(act), low: r0(act - actUnc), high: r0(act + actUnc), parts }, balance, kgPerWeek, trajectory, goal, assumptions, warnings };
}

/** Run current-routine and proposed scenarios side by side. */
export function compareScenarios(base: SimulationBaseline, proposed: Scenario, from: ISODate) {
  const current = simulate(base, { label: "Current routine", weeks: proposed.weeks, targetWeightKg: proposed.targetWeightKg }, from);
  const next = simulate(base, proposed, from);
  return {
    current,
    proposed: next,
    difference: { kcalPerDay: next.balance.kcal - current.balance.kcal, kgAtEnd: r2(next.trajectory[next.trajectory.length - 1].mid - current.trajectory[current.trajectory.length - 1].mid) },
  };
}
