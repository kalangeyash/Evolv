/** Logged sets of one exercise, oldest first by record order, for overload suggestions and the exercise page. */
import type { WorkoutExercise, WorkoutSession, WorkoutSet } from "@/lib/db/types";
import { normalizeText } from "@/lib/nutrition/search";
import { matchExercise } from "./library";
import type { ExerciseSessionLog } from "./overload";

export function historyFor(name: string, w: { sessions: WorkoutSession[]; exercises: WorkoutExercise[]; sets: WorkoutSet[] }): ExerciseSessionLog[] {
  const id = matchExercise(name)?.id;
  const same = (n: string) => (id ? matchExercise(n)?.id === id : normalizeText(n) === normalizeText(name));
  const dateOf = new Map(w.sessions.map((s) => [s.id, s.date]));
  return w.exercises.filter((e) => same(e.name) && dateOf.has(e.sessionId)).map((e) => ({
    date: dateOf.get(e.sessionId)!,
    discomfort: !!e.discomfort,
    sets: w.sets.filter((s) => s.workoutExerciseId === e.id).map((s) => ({ kind: s.kind ?? "working", reps: s.reps, weightKg: s.weightKg, rpe: s.rpe ?? null, rir: s.rir ?? null, completed: true })),
  }));
}
