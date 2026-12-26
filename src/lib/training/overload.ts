/**
 * Progressive overload: explainable next-session suggestions (double progression).
 *
 * Double progression: keep the load while adding reps until every working
 * set reaches the top of the rep range at an acceptable effort; then add
 * the smallest available increment and start again from the bottom of the
 * range. Completing a workout is never on its own a reason to add load.
 */
import type { ISODate } from "@/lib/db/types";
import { daysBetween } from "@/lib/utils/dates";
import { estimateOneRepMax } from "@/lib/analytics/workouts";

export type SetKind = "warm-up" | "working" | "drop";

export interface LoggedSet {
  kind: SetKind;
  reps: number | null;
  weightKg: number | null;
  rpe: number | null;
  rir: number | null;
  completed: boolean;
}

export interface ExerciseSessionLog {
  date: ISODate;
  sets: LoggedSet[];
  /** User reported pain or discomfort during this exercise. */
  discomfort: boolean;
}

export interface Prescription {
  sets: number;
  repMin: number;
  repMax: number;
  /** Smallest load jump available (2.5 kg barbell plates, 2 kg dumbbells…). */
  incrementKg: number;
  /** Highest acceptable effort for a top set to count toward progression. */
  maxRpe?: number;
}

export type OverloadAction = "start" | "increase-load" | "add-reps" | "hold" | "reduce" | "deload";

export interface OverloadSuggestion {
  action: OverloadAction;
  weightKg: number | null;
  targetReps: number[];
  reasons: string[];
  confidence: "high" | "medium" | "low";
  basedOn: ISODate[];
}

/** Round to the nearest available increment, avoiding binary-float noise (2.5 × 3 = 7.500000001). */
export function roundToIncrement(kg: number, increment: number): number {
  if (increment <= 0) return Math.round(kg * 100) / 100;
  return Math.round(Math.round(kg / increment) * increment * 100) / 100;
}

/** RPE from RIR where only RIR is logged (RPE ≈ 10 − RIR). */
const effort = (s: LoggedSet): number | null => s.rpe ?? (s.rir !== null ? 10 - s.rir : null);

const working = (log: ExerciseSessionLog) => log.sets.filter((s) => s.kind === "working");

function topWeight(log: ExerciseSessionLog): number | null {
  const ws = working(log).map((s) => s.weightKg).filter((w): w is number => w !== null);
  return ws.length ? Math.max(...ws) : null;
}

function bestE1rm(log: ExerciseSessionLog): number | null {
  let best: number | null = null;
  for (const s of working(log)) {
    if (!s.completed) continue;
    const e = estimateOneRepMax(s.weightKg, s.reps);
    if (e !== null && (best === null || e > best)) best = e;
  }
  return best;
}

export function suggestNext(history: ExerciseSessionLog[], rx: Prescription, today: ISODate): OverloadSuggestion {
  const maxRpe = rx.maxRpe ?? 9;
  const logs = [...history].filter((h) => h.date <= today).sort((a, b) => a.date.localeCompare(b.date));
  const last = logs[logs.length - 1];
  const fill = (n: number) => Array.from({ length: rx.sets }, () => n);

  if (!last || !working(last).length) {
    return { action: "start", weightKg: null, targetReps: fill(rx.repMax), confidence: "low", basedOn: [],
      reasons: [`No previous working sets. Choose a load you could lift for ${rx.repMax} reps with 2–3 reps to spare, and log it; suggestions start from there.`] };
  }
  const w = topWeight(last);
  const sets = working(last).filter((s) => s.weightKg === w);
  const reps = sets.map((s) => s.reps);
  const basedOn = [last.date];

  if (w === null || reps.some((r) => r === null)) {
    return { action: "hold", weightKg: w, targetReps: fill(rx.repMin), confidence: "low", basedOn, reasons: ["Last session has sets without load or reps, so progress cannot be judged. Log load and reps for every working set."] };
  }
  if (last.discomfort) {
    return { action: "hold", weightKg: w, targetReps: reps.map((r) => Math.min(r!, rx.repMax)), confidence: "medium", basedOn,
      reasons: ["You reported discomfort last time, so the load is not increased. Use a pain-free range or a substitute exercise, and get it checked if it persists."] };
  }
  const gap = daysBetween(last.date, today);
  if (gap > 21) {
    const back = roundToIncrement(w * 0.9, rx.incrementKg);
    return { action: "reduce", weightKg: back, targetReps: fill(rx.repMin), confidence: "medium", basedOn,
      reasons: [`${gap} days since you last did this exercise. Start about 10% lighter (${back} kg) and build back up.`] };
  }

  const missed = sets.filter((s) => !s.completed || (s.reps ?? 0) < rx.repMin).length + Math.max(0, rx.sets - sets.length);
  const prev = logs[logs.length - 2];
  const prevW = prev ? topWeight(prev) : null;
  const prevMissed = prev && prevW === w ? working(prev).filter((s) => s.weightKg === w && (!s.completed || (s.reps ?? 0) < rx.repMin)).length : 0;

  if (missed > 0) {
    if (prevMissed > 0) {
      const back = roundToIncrement(w * 0.9, rx.incrementKg);
      return { action: "reduce", weightKg: back, targetReps: fill(rx.repMin), confidence: "medium", basedOn: [prev!.date, last.date],
        reasons: [`Below ${rx.repMin} reps (or sets missed) at ${w} kg in two sessions running. Drop about 10% to ${back} kg and work back up.`] };
    }
    return { action: "hold", weightKg: w, targetReps: fill(rx.repMin), confidence: "medium", basedOn,
      reasons: [`${missed} working set${missed === 1 ? "" : "s"} missed or under ${rx.repMin} reps at ${w} kg. Repeat the load and aim for ${rx.repMin}+ reps on every set.`] };
  }

  // Fatigue: falling estimated strength with near-maximal effort across the last three sessions.
  const recent = logs.slice(-3);
  if (recent.length === 3) {
    const e = recent.map(bestE1rm);
    const hard = recent.every((l) => working(l).some((s) => (effort(s) ?? 0) >= 9.5));
    if (e.every((x) => x !== null) && e[2]! < e[1]! && e[1]! < e[0]! && hard) {
      const back = roundToIncrement(w * 0.85, rx.incrementKg);
      return { action: "deload", weightKg: back, targetReps: fill(rx.repMin), confidence: "medium", basedOn: recent.map((l) => l.date),
        reasons: [`Estimated strength fell in each of the last 3 sessions (${e.map((x) => x!.toFixed(1)).join(" → ")} kg) at near-maximal effort. A lighter week (${back} kg, fewer hard sets) usually helps more than pushing on.`] };
    }
  }

  const allTop = sets.length >= rx.sets && reps.every((r) => r! >= rx.repMax);
  const efforts = sets.map(effort);
  const known = efforts.every((x) => x !== null);
  const tooHard = known && efforts.some((x) => x! > maxRpe);

  if (allTop && !tooHard) {
    const next = roundToIncrement(w + rx.incrementKg, rx.incrementKg);
    return {
      action: "increase-load", weightKg: next, targetReps: fill(rx.repMin), confidence: known ? "high" : "medium", basedOn,
      reasons: [
        `All ${rx.sets} working sets reached ${rx.repMax} reps at ${w} kg${known ? ` with effort at or under RPE ${maxRpe}` : ""}.`,
        `Add the smallest step (${rx.incrementKg} kg) to ${next} kg and aim for ${rx.repMin}+ reps per set.`,
        ...(known ? [] : ["Effort (RPE or RIR) was not logged, so this assumes the sets were not all-out."]),
      ],
    };
  }
  if (allTop && tooHard) {
    return { action: "hold", weightKg: w, targetReps: fill(rx.repMax), confidence: "medium", basedOn,
      reasons: [`You reached ${rx.repMax} reps, but at effort above RPE ${maxRpe}. Repeat ${w} kg until the same reps feel a little easier before adding load.`] };
  }
  const target = reps.map((r) => Math.min(rx.repMax, r! + 1));
  return { action: "add-reps", weightKg: w, targetReps: target, confidence: known ? "high" : "medium", basedOn,
    reasons: [`Within the ${rx.repMin}–${rx.repMax} range at ${w} kg. Keep the load and add a rep where you can (${target.join(", ")}). Load goes up once every set reaches ${rx.repMax}.`] };
}
