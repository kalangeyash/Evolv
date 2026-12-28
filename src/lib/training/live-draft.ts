/** Adds an exercise to the live workout saved on this device, from outside the Live workout tab (which reads the same draft when it opens). */
import { todayISO } from "@/lib/utils/dates";
import { newId } from "@/lib/utils/ids";
import { draftKey, reduce, restoreDraft, serializeDraft, startWorkout } from "./live";

export function addToLiveDraft(userId: string, exercise: { name: string; muscleGroup: string | null }, now = Date.now()): "added" | "started" {
  const current = restoreDraft(localStorage.getItem(draftKey(userId)), userId);
  const w = current && current.status !== "finished" ? current : startWorkout({ id: newId(), userId, name: "Workout", date: todayISO(), now });
  localStorage.setItem(draftKey(userId), serializeDraft(reduce(w, { type: "add-exercise", uid: newId(), name: exercise.name, muscleGroup: exercise.muscleGroup }, now)));
  return w === current ? "added" : "started";
}
