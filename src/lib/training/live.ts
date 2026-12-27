/**
 * Live workout session: a pure reducer. The UI dispatches actions with the
 * current time, persists the state after every action (auto-save), and on
 * reload calls `restoreDraft` (crash recovery). Nothing here touches the
 * network, so it works offline; `toRecords` converts the finished session
 * into the existing session/exercise/set records for saving.
 */
import type { ISODate, WorkoutExercise, WorkoutSession, WorkoutSet } from "@/lib/db/types";
import type { SetKind } from "./overload";

export const DRAFT_VERSION = 1;

export interface LiveSet {
  uid: string;
  kind: SetKind;
  reps: number | null;
  weightKg: number | null;
  rpe: number | null;
  rir: number | null;
  durationSec: number | null;
  completed: boolean;
  completedAt: number | null;
}

export interface LiveExercise {
  uid: string;
  exerciseId: string | null;
  name: string;
  muscleGroup: string | null;
  notes: string;
  /** Exercises sharing a group are done as a superset. */
  supersetGroup: string | null;
  discomfort: boolean;
  substitutedFrom: string | null;
  sets: LiveSet[];
}

export interface LiveWorkout {
  version: typeof DRAFT_VERSION;
  id: string;
  userId: string;
  name: string;
  date: ISODate;
  status: "active" | "paused" | "finished";
  startedAt: number;
  finishedAt: number | null;
  pausedMs: number;
  pauseStartedAt: number | null;
  restEndsAt: number | null;
  defaultRestSec: number;
  exercises: LiveExercise[];
  updatedAt: number;
}

export type LiveAction =
  | { type: "pause" }
  | { type: "resume" }
  | { type: "finish" }
  | { type: "add-exercise"; uid: string; name: string; exerciseId?: string | null; muscleGroup?: string | null; supersetGroup?: string | null }
  | { type: "remove-exercise"; exercise: string }
  | { type: "substitute"; exercise: string; name: string; exerciseId: string | null; muscleGroup?: string | null }
  | { type: "add-set"; exercise: string; uid: string; kind?: SetKind; copyPrevious?: boolean }
  | { type: "update-set"; exercise: string; set: string; patch: Partial<Pick<LiveSet, "kind" | "reps" | "weightKg" | "rpe" | "rir" | "durationSec">> }
  | { type: "complete-set"; exercise: string; set: string; restSec?: number }
  | { type: "uncomplete-set"; exercise: string; set: string }
  | { type: "remove-set"; exercise: string; set: string }
  | { type: "notes"; exercise: string; notes: string }
  | { type: "discomfort"; exercise: string; value: boolean }
  | { type: "start-rest"; seconds: number }
  | { type: "clear-rest" };

export function startWorkout(p: { id: string; userId: string; name: string; date: ISODate; now: number; defaultRestSec?: number; exercises?: LiveExercise[] }): LiveWorkout {
  return {
    version: DRAFT_VERSION, id: p.id, userId: p.userId, name: p.name, date: p.date, status: "active", startedAt: p.now, finishedAt: null,
    pausedMs: 0, pauseStartedAt: null, restEndsAt: null, defaultRestSec: p.defaultRestSec ?? 90, exercises: p.exercises ?? [], updatedAt: p.now,
  };
}

const num = (v: number | null | undefined, min: number, max: number) => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.min(max, Math.max(min, v)));

function mapEx(w: LiveWorkout, uid: string, f: (e: LiveExercise) => LiveExercise): LiveExercise[] {
  if (!w.exercises.some((e) => e.uid === uid)) throw new Error("That exercise is no longer in this workout.");
  return w.exercises.map((e) => (e.uid === uid ? f(e) : e));
}
const mapSet = (e: LiveExercise, uid: string, f: (s: LiveSet) => LiveSet): LiveExercise => {
  if (!e.sets.some((s) => s.uid === uid)) throw new Error("That set is no longer in this exercise.");
  return { ...e, sets: e.sets.map((s) => (s.uid === uid ? f(s) : s)) };
};

export function reduce(w: LiveWorkout, a: LiveAction, now: number): LiveWorkout {
  if (w.status === "finished") throw new Error("This workout is finished.");
  const next = (patch: Partial<LiveWorkout>): LiveWorkout => ({ ...w, ...patch, updatedAt: now });
  switch (a.type) {
    case "pause":
      return w.status === "paused" ? w : next({ status: "paused", pauseStartedAt: now, restEndsAt: null });
    case "resume":
      return w.status !== "paused" ? w : next({ status: "active", pausedMs: w.pausedMs + Math.max(0, now - (w.pauseStartedAt ?? now)), pauseStartedAt: null });
    case "finish": {
      const pausedMs = w.pausedMs + (w.status === "paused" ? Math.max(0, now - (w.pauseStartedAt ?? now)) : 0);
      return next({ status: "finished", finishedAt: now, pausedMs, pauseStartedAt: null, restEndsAt: null });
    }
    case "add-exercise":
      return next({ exercises: [...w.exercises, { uid: a.uid, exerciseId: a.exerciseId ?? null, name: a.name.trim() || "Exercise", muscleGroup: a.muscleGroup ?? null, notes: "", supersetGroup: a.supersetGroup ?? null, discomfort: false, substitutedFrom: null, sets: [] }] });
    case "remove-exercise":
      return next({ exercises: w.exercises.filter((e) => e.uid !== a.exercise) });
    case "substitute":
      return next({ exercises: mapEx(w, a.exercise, (e) => ({ ...e, substitutedFrom: e.substitutedFrom ?? e.name, name: a.name, exerciseId: a.exerciseId, muscleGroup: a.muscleGroup ?? e.muscleGroup })) });
    case "add-set":
      return next({
        exercises: mapEx(w, a.exercise, (e) => {
          const prev = e.sets[e.sets.length - 1];
          const base: LiveSet = { uid: a.uid, kind: a.kind ?? "working", reps: null, weightKg: null, rpe: null, rir: null, durationSec: null, completed: false, completedAt: null };
          const set = a.copyPrevious && prev ? { ...base, reps: prev.reps, weightKg: prev.weightKg, kind: a.kind ?? prev.kind } : base;
          return { ...e, sets: [...e.sets, set] };
        }),
      });
    case "update-set":
      return next({
        exercises: mapEx(w, a.exercise, (e) => mapSet(e, a.set, (s) => ({
          ...s,
          ...a.patch,
          reps: "reps" in a.patch ? num(a.patch.reps, 0, 1000) : s.reps,
          weightKg: "weightKg" in a.patch ? num(a.patch.weightKg, 0, 1000) : s.weightKg,
          rpe: "rpe" in a.patch ? num(a.patch.rpe, 1, 10) : s.rpe,
          rir: "rir" in a.patch ? num(a.patch.rir, 0, 10) : s.rir,
          durationSec: "durationSec" in a.patch ? num(a.patch.durationSec, 0, 36000) : s.durationSec,
        }))),
      });
    case "complete-set": {
      const exercises = mapEx(w, a.exercise, (e) => mapSet(e, a.set, (s) => ({ ...s, completed: true, completedAt: now })));
      const ex = exercises.find((e) => e.uid === a.exercise)!;
      // In a superset, rest only after the last exercise of the group.
      const group = ex.supersetGroup ? w.exercises.filter((e) => e.supersetGroup === ex.supersetGroup) : [];
      const restNow = !group.length || group[group.length - 1].uid === ex.uid;
      const rest = a.restSec ?? w.defaultRestSec;
      return next({ exercises, restEndsAt: restNow && rest > 0 && w.status === "active" ? now + rest * 1000 : w.restEndsAt });
    }
    case "uncomplete-set":
      return next({ exercises: mapEx(w, a.exercise, (e) => mapSet(e, a.set, (s) => ({ ...s, completed: false, completedAt: null }))) });
    case "remove-set":
      return next({ exercises: mapEx(w, a.exercise, (e) => ({ ...e, sets: e.sets.filter((s) => s.uid !== a.set) })) });
    case "notes":
      return next({ exercises: mapEx(w, a.exercise, (e) => ({ ...e, notes: a.notes.slice(0, 1000) })) });
    case "discomfort":
      return next({ exercises: mapEx(w, a.exercise, (e) => ({ ...e, discomfort: a.value })) });
    case "start-rest":
      return next({ restEndsAt: now + Math.max(0, a.seconds) * 1000 });
    case "clear-rest":
      return next({ restEndsAt: null });
  }
}

/** Active (not paused) time in ms. */
export function elapsedMs(w: LiveWorkout, now: number): number {
  const end = w.finishedAt ?? now;
  const pausing = w.status === "paused" && w.pauseStartedAt !== null ? end - w.pauseStartedAt : 0;
  return Math.max(0, end - w.startedAt - w.pausedMs - pausing);
}

export const restRemainingSec = (w: LiveWorkout, now: number) => (w.restEndsAt === null ? 0 : Math.max(0, Math.ceil((w.restEndsAt - now) / 1000)));

/* ------------------------------------------------- draft persistence */

export const draftKey = (userId: string) => `evolv:live-workout:${userId}`;
export const serializeDraft = (w: LiveWorkout) => JSON.stringify(w);

/**
 * Restore a saved draft. Rejects drafts from another account, an unknown
 * version, or a malformed shape, so a corrupted draft can never crash the
 * app or leak between accounts.
 */
export function restoreDraft(raw: string | null, userId: string): LiveWorkout | null {
  if (!raw) return null;
  try {
    const w = JSON.parse(raw) as LiveWorkout;
    if (!w || w.version !== DRAFT_VERSION || w.userId !== userId || !Array.isArray(w.exercises) || typeof w.startedAt !== "number") return null;
    if (!w.exercises.every((e) => typeof e.uid === "string" && Array.isArray(e.sets))) return null;
    return w;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------ conversion */

export interface RecordsOut {
  session: Omit<WorkoutSession, "createdAt" | "updatedAt">;
  exercises: Omit<WorkoutExercise, "createdAt" | "updatedAt">[];
  /** Only completed sets are saved; set-level extras go to the V3 columns. */
  sets: (Omit<WorkoutSet, "createdAt" | "updatedAt"> & { kind: SetKind; rpe: number | null; rir: number | null; durationSec: number | null })[];
}

export function toRecords(w: LiveWorkout, ids: (kind: string) => string, startTime: string | null): RecordsOut {
  const minutes = Math.round(elapsedMs(w, w.finishedAt ?? w.updatedAt) / 60000);
  const session = {
    id: w.id, date: w.date, startTime, name: w.name, type: "strength" as const, durationMin: minutes || null, distanceKm: null, calories: null,
    avgHeartRate: null, avgSpeedKmh: null, notes: null, source: "manual" as const, importId: null,
  };
  const exercises: RecordsOut["exercises"] = [];
  const sets: RecordsOut["sets"] = [];
  w.exercises.forEach((e) => {
    const done = e.sets.filter((s) => s.completed);
    if (!done.length) return;
    const exId = ids("exercise");
    const notes = [e.notes.trim(), e.substitutedFrom ? `Substituted for ${e.substitutedFrom}.` : "", e.discomfort ? "Discomfort reported." : ""].filter(Boolean).join(" ");
    exercises.push({ id: exId, sessionId: w.id, exerciseId: e.exerciseId, name: e.name, muscleGroup: e.muscleGroup, order: exercises.length + 1, notes: notes || null });
    done.forEach((s, i) => sets.push({
      id: ids("set"), sessionId: w.id, workoutExerciseId: exId, setNumber: i + 1, reps: s.reps, weightKg: s.weightKg, restSec: null, notes: null,
      kind: s.kind, rpe: s.rpe, rir: s.rir, durationSec: s.durationSec,
    }));
  });
  return { session, exercises, sets };
}
