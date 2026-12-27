/**
 * The simulator's "current routine", from the last 28 days of records.
 * Maintenance prefers the observed estimate, then the user's own figure;
 * with neither, the baseline is incomplete and the UI asks for a figure.
 */
import type { AssistantData } from "@/lib/assistant/answer";
import { goalsForDate, targetMet } from "@/lib/analytics/goals";
import { observedMaintenance } from "@/lib/body/adaptive";
import { meanOf } from "@/lib/stats/robust";
import { shiftDate } from "@/lib/utils/dates";
import type { SimulationBaseline } from "./simulator";

export interface BaselineResult {
  baseline: SimulationBaseline | null;
  missing: string[];
  notes: string[];
}

export function buildBaseline(d: AssistantData, userMaintenance: number | null): BaselineResult {
  const start = shiftDate(d.today, -27);
  const missing: string[] = [];
  const notes: string[] = [];
  const latest = [...d.weights].filter((w) => w.date <= d.today).pop() ?? null;
  if (!latest) missing.push("a weigh-in");
  const days = d.nutrition.filter((n) => n.date >= start && n.date <= d.today && n.complete.calories && n.totals.calories !== null);
  const avgIntake = meanOf(days.map((n) => n.totals.calories!));
  if (avgIntake === null) missing.push("complete food logs in the last 4 weeks");

  const obs = observedMaintenance(d.nutrition, d.weights, d.today, 28);
  let maintenance: SimulationBaseline["maintenance"] | null = null;
  if (obs.kcal !== null && obs.confidence !== "low") {
    maintenance = { kcal: obs.kcal, low: obs.low!, high: obs.high!, source: "observed" };
    notes.push(`Maintenance ${obs.kcal} kcal (${obs.low}–${obs.high}) observed from your intake and weight trend.`);
  } else if (userMaintenance !== null) {
    maintenance = { kcal: userMaintenance, low: userMaintenance - 150, high: userMaintenance + 150, source: "user" };
    notes.push(`Maintenance ${userMaintenance} kcal from your profile (±150 kcal assumed uncertainty).`);
  } else missing.push("a maintenance estimate (log intake and weight for 2+ weeks, or enter your own figure)");

  const g = goalsForDate(d.goals, d.today);
  const withTarget = days.map((n) => ({ n, g: goalsForDate(d.goals, n.date) })).filter((x) => x.g);
  const met = withTarget.filter((x) => targetMet("calories", x.n.totals.calories!, x.g!.calories, d.calorieTolerancePct));
  const off = withTarget.filter((x) => !targetMet("calories", x.n.totals.calories!, x.g!.calories, d.calorieTolerancePct));
  const steps = d.activity.filter((a) => a.date >= start && a.date <= d.today && a.steps !== null).map((a) => a.steps!);
  const sessions = d.sessions.filter((s) => s.date >= start && s.date <= d.today);
  const kcal = sessions.map((s) => s.calories).filter((v): v is number => v !== null);
  const mins = sessions.map((s) => s.durationMin).filter((v): v is number => v !== null);

  if (!latest || avgIntake === null || !maintenance) return { baseline: null, missing, notes };
  return {
    baseline: {
      weightKg: latest.weightKg,
      maintenance,
      avgIntake: Math.round(avgIntake),
      targetIntake: g?.calories ?? null,
      adherencePct: withTarget.length ? Math.round((met.length / withTarget.length) * 100) : null,
      offTargetIntake: off.length ? Math.round(meanOf(off.map((x) => x.n.totals.calories!))!) : null,
      avgSteps: steps.length >= 7 ? Math.round(meanOf(steps)!) : null,
      sessionsPerWeek: Math.round((sessions.length / 4) * 10) / 10,
      kcalPerSession: kcal.length >= 3 ? Math.round(meanOf(kcal)!) : null,
      sessionMinutes: mins.length ? Math.round(meanOf(mins)!) : null,
    },
    missing,
    notes,
  };
}
