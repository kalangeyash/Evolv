/**
 * Repositories for the V3 tables. Every write is validated here, then sent
 * as one atomic evolv_apply batch. Ids are generated on the client so a
 * retried or queued batch never creates duplicates.
 */
import { Tx } from "@/lib/cloud/tx";
import { ValidationError } from "@/lib/cloud/errors";
import { callRpc } from "@/lib/cloud/read";
import type {
  ChallengeRecord, FitnessGoalRecord, HabitLogRecord, HabitRecord, ISODate, MealTemplate, RecipeRecord, WorkoutPlanRecord,
} from "./types";
import { newId, nowIso } from "@/lib/utils/ids";
import { isISODate } from "@/lib/utils/dates";
import { currentRevision, newGoal, reviseGoal, validateFitnessProfile, validateGoalRevision, type FitnessGoal, type FitnessGoalType, type FitnessProfile, type GoalRevision } from "@/lib/profile/profile";
import { validateRecipe, type RecipeVersion } from "@/lib/nutrition/recipe";
import type { Scenario } from "@/lib/simulator/simulator";
import type { FeedbackKind } from "@/lib/intelligence/engine";
import type { LiveWorkout } from "@/lib/training/live";
import { toRecords } from "@/lib/training/live";
import type { Food } from "@/lib/nutrition/types";

const clean = (s: string, max: number, what: string) => {
  const t = s.trim();
  if (!t) throw new ValidationError(`${what} is required.`);
  if (t.length > max) throw new ValidationError(`${what} is too long (max ${max} characters).`);
  return t;
};

/* ----------------------------------------------------- fitness profile */

export async function saveFitnessProfile(profileId: string, p: Partial<FitnessProfile>) {
  const { value, errors } = validateFitnessProfile(p);
  if (errors.length) throw new ValidationError(errors.join(" "));
  await new Tx().update("userProfiles", profileId, { fitness: value }).commit();
}

/* -------------------------------------------------------- fitness goals */

export async function createFitnessGoal(type: FitnessGoalType, first: Omit<GoalRevision, "status" | "at">): Promise<string> {
  const id = newId();
  const g = newGoal(id, type, { ...first, at: nowIso() });
  const errs = validateGoalRevision(g.revisions[0]);
  if (errs.length) throw new ValidationError(errs.join(" "));
  await new Tx().insert("fitnessGoals", { id, type: g.type, startDate: g.startDate, revisions: g.revisions }).commit();
  return id;
}

/** Append a revision (pause, resume, complete, retarget). History is never rewritten (enforced by the database too). */
export async function reviseFitnessGoal(goal: FitnessGoalRecord, change: Partial<Omit<GoalRevision, "at" | "effectiveFrom">>, effectiveFrom: ISODate) {
  const next = reviseGoal(goal as FitnessGoal, change, effectiveFrom, nowIso());
  const errs = validateGoalRevision(currentRevision(next));
  if (errs.length) throw new ValidationError(errs.join(" "));
  await new Tx().update("fitnessGoals", goal.id, { revisions: next.revisions }, goal.updatedAt).commit();
}

export const deleteFitnessGoal = (id: string) => new Tx().delete("fitnessGoals", id).commit();

/* ------------------------------------------------------------- recipes */

/** Save a new recipe or a new version of one. Earlier versions are kept unchanged. */
export async function saveRecipeVersion(
  recipe: Pick<RecipeRecord, "id" | "name" | "currentVersion"> | null,
  name: string,
  v: Omit<RecipeVersion, "id" | "recipeId" | "version" | "createdAt">,
): Promise<{ recipeId: string; version: number; versionId: string }> {
  const title = clean(name, 200, "Recipe name");
  const recipeId = recipe?.id ?? newId();
  const versionId = newId();
  const version = recipe ? recipe.currentVersion + 1 : 1;
  const full: RecipeVersion = { ...v, id: versionId, recipeId, version, createdAt: nowIso() };
  const errs = validateRecipe(full);
  if (errs.length) throw new ValidationError(errs.join(" "));
  const tx = new Tx();
  if (recipe) tx.update("recipes", recipeId, { name: title, currentVersion: version });
  else tx.insert("recipes", { id: recipeId, name: title, currentVersion: 1, archived: false, timesPrepared: 0 });
  tx.insert("recipeVersions", { id: versionId, recipeId, version, data: full });
  await tx.commit();
  return { recipeId, version, versionId };
}

export const archiveRecipe = (id: string) => new Tx().update("recipes", id, { archived: true }).commit();

/* ----------------------------------------------------------- user foods */

/** Save a per-100 g user food (label, custom or history-learned) into the food library. */
export async function saveUserFood(f: Food, id?: string): Promise<string> {
  const name = clean(f.name, 300, "Food name");
  const known = Object.values(f.per100g).filter((v) => v !== null);
  if (!known.length || f.per100g.calories === null) throw new ValidationError("Enter at least calories per 100 g.");
  for (const [k, v] of Object.entries(f.per100g)) if (v !== null && (!Number.isFinite(v) || v < 0)) throw new ValidationError(`${k} must be zero or more.`);
  const rid = id ?? newId();
  const rec = {
    name, brand: f.brand, serving: null, calories: null, protein: null, carbs: null, fat: null, fiber: null, notes: null,
    category: f.category, aliases: f.aliases, per100g: f.per100g, portions: f.portions, densityGPerMl: f.densityGPerMl,
    foodSource: f.source === "usda" ? "user" : f.source, sourceRef: f.sourceRef, diet: f.diet,
  };
  await (id ? new Tx().update("foodLibrary", id, rec) : new Tx().insert("foodLibrary", { id: rid, ...rec })).commit();
  return rid;
}

/* -------------------------------------------------------- meal templates */

export async function saveMealTemplate(t: Omit<MealTemplate, "id" | "createdAt" | "updatedAt">): Promise<string> {
  const name = clean(t.name, 200, "Template name");
  if (!t.items.length) throw new ValidationError("A template needs at least one item.");
  const id = newId();
  await new Tx().insert("mealTemplates", { id, ...t, name }).commit();
  return id;
}
export const deleteMealTemplate = (id: string) => new Tx().delete("mealTemplates", id).commit();

/* --------------------------------------------------------------- habits */

export async function saveHabit(h: Omit<HabitRecord, "id" | "createdAt" | "updatedAt">, id?: string): Promise<string> {
  const name = clean(h.name, 120, "Habit name");
  if (!isISODate(h.startDate)) throw new ValidationError("Start date must be a valid date.");
  if (h.schedule.kind === "weekdays" && !h.schedule.days.length) throw new ValidationError("Choose at least one day.");
  if (h.schedule.kind === "weekly" && (!Number.isInteger(h.schedule.times) || h.schedule.times < 1 || h.schedule.times > 7)) throw new ValidationError("Times per week must be 1–7.");
  const rid = id ?? newId();
  const rec = { ...h, name };
  await (id ? new Tx().update("habits", id, rec) : new Tx().insert("habits", { id: rid, ...rec })).commit();
  return rid;
}
export const deleteHabit = (id: string) => new Tx().delete("habits", id).commit();

/** One check-in per habit per day; toggling again updates the same row. */
export async function setHabitLog(habitId: string, date: ISODate, patch: Pick<HabitLogRecord, "done" | "rest" | "value">, existing?: HabitLogRecord) {
  if (patch.value !== null && (!Number.isFinite(patch.value) || patch.value < 0)) throw new ValidationError("Value must be zero or more.");
  const tx = new Tx();
  if (existing) tx.update("habitLogs", existing.id, patch);
  else tx.insert("habitLogs", { id: newId(), habitId, date, ...patch });
  await tx.commit();
}

/* ----------------------------------------------------------- challenges */

export async function saveChallenge(c: Omit<ChallengeRecord, "id" | "createdAt" | "updatedAt">, id?: string): Promise<string> {
  const name = clean(c.name, 120, "Challenge name");
  if (!isISODate(c.startDate) || !isISODate(c.endDate) || c.endDate < c.startDate) throw new ValidationError("End date must be on or after the start date.");
  if (!(c.target > 0)) throw new ValidationError("Target must be more than zero.");
  for (const o of c.competitors) if (!o.name.trim() || !(o.total >= 0)) throw new ValidationError("Each competitor needs a name and a total of zero or more.");
  const rid = id ?? newId();
  const rec = { ...c, name };
  await (id ? new Tx().update("challenges", id, rec) : new Tx().insert("challenges", { id: rid, ...rec })).commit();
  return rid;
}
export const deleteChallenge = (id: string) => new Tx().delete("challenges", id).commit();

/* ----------------------------------------------------- insight feedback */

export async function giveInsightFeedback(insightKey: string, fingerprint: string | null, kind: FeedbackKind, until: ISODate | null = null) {
  if (kind === "snoozed" && !until) throw new ValidationError("Choose how long to snooze.");
  await new Tx().insert("insightFeedback", { id: newId(), insightKey, fingerprint, kind, until }).commit();
}

/* -------------------------------------------------------------- scenarios */

export async function saveScenario(name: string, inputs: Scenario): Promise<string> {
  const id = newId();
  await new Tx().insert("simulationScenarios", { id, name: clean(name, 120, "Scenario name"), inputs }).commit();
  return id;
}
export const deleteScenario = (id: string) => new Tx().delete("simulationScenarios", id).commit();

/* ---------------------------------------------------------- workout plans */

/** Save a plan; making it active deactivates the others in the same batch. */
export async function saveWorkoutPlan(p: Omit<WorkoutPlanRecord, "id" | "createdAt" | "updatedAt">, others: WorkoutPlanRecord[], id?: string): Promise<string> {
  const name = clean(p.name, 120, "Plan name");
  if (!p.days.length || p.days.length > 7) throw new ValidationError("A plan needs 1–7 days.");
  const rid = id ?? newId();
  const tx = new Tx();
  if (p.active) for (const o of others) if (o.active && o.id !== rid) tx.update("workoutPlans", o.id, { active: false });
  if (id) tx.update("workoutPlans", id, { ...p, name });
  else tx.insert("workoutPlans", { id: rid, ...p, name });
  await tx.commit();
  return rid;
}
export const deleteWorkoutPlan = (id: string) => new Tx().delete("workoutPlans", id).commit();

/* -------------------------------------------------------- live workouts */

/** Save a finished live workout as ordinary session/exercise/set records. Idempotent by session id. */
export async function saveLiveWorkout(w: LiveWorkout, startTime: string | null): Promise<string> {
  if (w.status !== "finished") throw new ValidationError("Finish the workout before saving it.");
  const r = toRecords(w, () => newId(), startTime);
  if (!r.sets.length) throw new ValidationError("No completed sets to save.");
  await new Tx().insert("workoutSessions", r.session).insert("workoutExercises", r.exercises).insert("workoutSets", r.sets).commit();
  return w.id;
}

/* ------------------------------------------------------- account deletion */

export const ACCOUNT_DELETE_PHRASE = "DELETE MY ACCOUNT";

/** Permanently deletes the account and every record it owns. */
export async function deleteAccount(confirm: string): Promise<void> {
  if (confirm !== ACCOUNT_DELETE_PHRASE) throw new ValidationError(`Type ${ACCOUNT_DELETE_PHRASE} to confirm.`);
  await callRpc("evolv_delete_account", { confirm });
}
