/**
 * Training analytics over existing records: weekly sets per muscle,
 * push/pull balance, personal-record history, planned versus completed,
 * and a deload signal. Each function documents what it counts.
 */
import type { ISODate, WorkoutExercise, WorkoutSession, WorkoutSet } from "@/lib/db/types";
import { estimateOneRepMax, compareSessions } from "@/lib/analytics/workouts";
import { daysBetween, weekKey } from "@/lib/utils/dates";
import { matchExercise, type Muscle } from "./library";

const PUSH = new Set(["horizontal-push", "vertical-push", "elbow-extension", "chest-isolation"]);
const PULL = new Set(["horizontal-pull", "vertical-pull", "elbow-flexion"]);

const r1 = (v: number) => Math.round(v * 10) / 10;

/**
 * Sets per muscle per week (Monday weeks). A set counts when it has reps.
 * Primary muscles get 1 set, secondary ½. Exercises not in the library fall
 * back to their recorded muscle group and are counted under `unmapped`.
 */
export function weeklySetsByMuscle(sessions: WorkoutSession[], exercises: WorkoutExercise[], sets: WorkoutSet[]): { week: ISODate; sets: Partial<Record<Muscle, number>>; unmapped: Record<string, number> }[] {
  const sessionDate = new Map(sessions.map((s) => [s.id, s.date]));
  const exById = new Map(exercises.map((e) => [e.id, e]));
  const weeks = new Map<ISODate, { sets: Partial<Record<Muscle, number>>; unmapped: Record<string, number> }>();
  for (const s of sets) {
    if (s.reps === null || s.reps <= 0) continue;
    const date = sessionDate.get(s.sessionId);
    const ex = exById.get(s.workoutExerciseId);
    if (!date || !ex) continue;
    const week = weekKey(date);
    const w = weeks.get(week) ?? { sets: {}, unmapped: {} };
    const guide = matchExercise(ex.name);
    if (guide) {
      for (const m of guide.primary) w.sets[m] = (w.sets[m] ?? 0) + 1;
      for (const m of guide.secondary) w.sets[m] = (w.sets[m] ?? 0) + 0.5;
    } else {
      const k = ex.muscleGroup ?? "Unknown";
      w.unmapped[k] = (w.unmapped[k] ?? 0) + 1;
    }
    weeks.set(week, w);
  }
  return [...weeks.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([week, v]) => ({ week, ...v }));
}

/** Working sets of pushing versus pulling patterns; ratio = push ÷ pull. */
export function pushPullBalance(exercises: WorkoutExercise[], sets: WorkoutSet[]): { push: number; pull: number; ratio: number | null; note: string } {
  const exById = new Map(exercises.map((e) => [e.id, e]));
  let push = 0;
  let pull = 0;
  for (const s of sets) {
    const ex = exById.get(s.workoutExerciseId);
    const g = ex ? matchExercise(ex.name) : null;
    if (!g || s.reps === null) continue;
    if (PUSH.has(g.pattern)) push++;
    else if (PULL.has(g.pattern)) pull++;
  }
  const ratio = pull ? r1(push / pull) : null;
  const note = ratio === null ? (push ? "No pulling sets recorded in this period." : "Not enough recognised exercises.") : ratio > 1.5 ? "Noticeably more pushing than pulling." : ratio < 0.67 ? "Noticeably more pulling than pushing." : "Pushing and pulling are roughly balanced.";
  return { push, pull, ratio, note };
}

export interface PersonalRecord {
  date: ISODate;
  sessionId: string;
  kind: "e1rm" | "weight" | "reps-at-weight";
  value: number;
  previous: number | null;
  detail: string;
}

/**
 * Chronological PR history for one exercise name. A record is set when a
 * set beats every earlier set: by estimated 1RM (Epley, 1–10 reps), by top
 * weight, or by reps at an equal-or-heavier weight already lifted.
 */
export function personalRecords(name: string, sessions: WorkoutSession[], exercises: WorkoutExercise[], sets: WorkoutSet[]): PersonalRecord[] {
  const target = matchExercise(name)?.id ?? name.trim().toLowerCase();
  const key = (n: string) => matchExercise(n)?.id ?? n.trim().toLowerCase();
  const ids = new Set(exercises.filter((e) => key(e.name) === target).map((e) => e.id));
  const ordered = [...sessions].sort(compareSessions);
  const bySession = new Map<string, WorkoutSet[]>();
  for (const s of sets) {
    if (!ids.has(s.workoutExerciseId) || s.reps === null || s.reps <= 0) continue;
    const xs = bySession.get(s.sessionId);
    if (xs) xs.push(s);
    else bySession.set(s.sessionId, [s]);
  }
  let bestE: number | null = null;
  let bestW: number | null = null;
  const bestRepsAt = new Map<number, number>();
  const out: PersonalRecord[] = [];
  for (const sess of ordered) {
    const ss = bySession.get(sess.id) ?? [];
    let sE: number | null = null;
    let sW: number | null = null;
    for (const s of ss) {
      const e = estimateOneRepMax(s.weightKg, s.reps);
      if (e !== null && (sE === null || e > sE)) sE = e;
      if (s.weightKg !== null && (sW === null || s.weightKg > sW)) sW = s.weightKg;
    }
    if (sE !== null && (bestE === null || sE > bestE + 1e-9)) {
      out.push({ date: sess.date, sessionId: sess.id, kind: "e1rm", value: r1(sE), previous: bestE === null ? null : r1(bestE), detail: `Estimated 1RM ${r1(sE)} kg` });
      bestE = sE;
    }
    if (sW !== null && (bestW === null || sW > bestW)) {
      out.push({ date: sess.date, sessionId: sess.id, kind: "weight", value: sW, previous: bestW, detail: `Heaviest set ${sW} kg` });
      bestW = sW;
    }
    for (const s of ss) {
      if (s.weightKg === null) continue;
      let prev: number | null = null;
      for (const [w, r] of bestRepsAt) if (w >= s.weightKg && (prev === null || r > prev)) prev = r;
      if (prev !== null && s.reps! > prev) {
        out.push({ date: sess.date, sessionId: sess.id, kind: "reps-at-weight", value: s.reps!, previous: prev, detail: `${s.reps} reps at ${s.weightKg} kg` });
      }
    }
    for (const s of ss) if (s.weightKg !== null) bestRepsAt.set(s.weightKg, Math.max(bestRepsAt.get(s.weightKg) ?? 0, s.reps!));
  }
  return out;
}

/** Planned sessions (one per planned weekday) versus sessions logged, per week in range. */
export function plannedVersusCompleted(plannedWeekdays: number[], sessions: WorkoutSession[], start: ISODate, end: ISODate): { planned: number; completed: number; rate: number | null } {
  let planned = 0;
  for (let t = Date.parse(`${start}T00:00:00Z`); t <= Date.parse(`${end}T00:00:00Z`); t += 86_400_000) {
    if (plannedWeekdays.includes(new Date(t).getUTCDay())) planned++;
  }
  const completed = new Set(sessions.filter((s) => s.date >= start && s.date <= end && s.type === "strength").map((s) => s.id)).size;
  return { planned, completed, rate: planned ? Math.round((Math.min(completed, planned) / planned) * 100) : null };
}

/**
 * Deload signal: suggested when (a) at least 6 consecutive weeks have
 * training, and (b) the best estimated 1RM across main lifts has not
 * improved in the last 3 of those weeks. Advisory only.
 */
export function deloadSignal(sessions: WorkoutSession[], exercises: WorkoutExercise[], sets: WorkoutSet[], asOf: ISODate): { suggest: boolean; weeksTrained: number; reason: string } {
  const weeks = [...new Set(sessions.filter((s) => s.date <= asOf).map((s) => weekKey(s.date)))].sort();
  // Consecutive weeks ending this week or last week (an old streak does not count).
  let streak = 0;
  const last = weeks[weeks.length - 1];
  if (last && daysBetween(last, weekKey(asOf)) <= 7) {
    streak = 1;
    for (let i = weeks.length - 2; i >= 0 && daysBetween(weeks[i], weeks[i + 1]) === 7; i--) streak++;
  }
  if (streak < 6) return { suggest: false, weeksTrained: streak, reason: `${streak} consecutive training week${streak === 1 ? "" : "s"}; a planned lighter week is usually considered after 6–8.` };
  const exById = new Map(exercises.map((e) => [e.id, e]));
  const sessWeek = new Map(sessions.map((s) => [s.id, weekKey(s.date)]));
  const recentWeeks = weeks.slice(-3);
  const before = new Map<string, number>();
  const recent = new Map<string, number>();
  for (const s of sets) {
    const ex = exById.get(s.workoutExerciseId);
    const g = ex ? matchExercise(ex.name) : null;
    const wk = sessWeek.get(s.sessionId);
    const e = estimateOneRepMax(s.weightKg, s.reps);
    if (!g || g.kind !== "compound" || !wk || e === null || wk > asOf) continue;
    const m = recentWeeks.includes(wk) ? recent : before;
    m.set(g.id, Math.max(m.get(g.id) ?? 0, e));
  }
  const compared = [...recent.keys()].filter((k) => before.has(k));
  if (!compared.length) return { suggest: false, weeksTrained: streak, reason: "Not enough repeated main lifts to judge progress." };
  const improved = compared.filter((k) => recent.get(k)! > before.get(k)! + 1e-9).length;
  if (improved === 0) return { suggest: true, weeksTrained: streak, reason: `${streak} straight weeks of training and no main lift (${compared.length} compared) has improved its estimated 1RM in the last 3 weeks. Consider a lighter week.` };
  return { suggest: false, weeksTrained: streak, reason: `${improved} of ${compared.length} main lifts improved in the last 3 weeks.` };
}
