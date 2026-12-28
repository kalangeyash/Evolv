/**
 * The 3D exercise catalog and the mapping from EVOLV exercises to
 * demonstrations. The data is generated (scripts/3d/generate.mjs) and the
 * same file ships in the iPhone app (Exercise3D.swift mirrors this module).
 *
 * Nothing here guesses: a name opens a demonstration only if it is in the
 * reviewed table, exactly, after normalisation. EVOLV's typo-tolerant
 * `matchExercise` is deliberately not used to choose a movement.
 */
import { normalizeText } from "@/lib/nutrition/search";
import type { Equipment } from "@/lib/profile/profile";
import { exerciseById, EXERCISE_LIBRARY, MUSCLE_GROUP_OF, type ExerciseGuide, type Muscle } from "@/lib/training/library";
import type { Sex } from "./player/asset";

export type Body = Sex;
export type Gear3D = Equipment | "suspension" | "other";

export interface Mistake3D { id: string; region: string; label: string }
export interface Muscle3D { name: string; share: number }
interface BodyFiles { rig: string; gear: string[]; bytes: number }

export interface Exercise3D {
  id: string;
  name: string;
  frames: number;
  fps: number;
  movement: string;
  equipment: Gear3D[];
  /** In the order of the clip; `share` is illustrative (the hardest working is about 1), not a measurement. */
  muscles: Muscle3D[];
  mistakes: Mistake3D[];
  hasEquipment: boolean;
  male: BodyFiles;
  female: BodyFiles;
}

export interface Catalog3D {
  version: string;
  commit: string;
  manifestSha256: string;
  skins: Record<Body, number>;
  rigs: Record<string, number>;
  equipment: Record<string, number>;
  guides: Record<string, { animation: string; variants?: Partial<Record<Equipment, string>> }>;
  guideOf: Record<string, string>;
  /** Normalised name → animation id; "" means reviewed and deliberately without a demonstration. */
  names: Record<string, string>;
  exercises: Exercise3D[];
}

const indexes = new WeakMap<Catalog3D, Map<string, Exercise3D>>();
export function exercise3d(c: Catalog3D, id: string | null | undefined): Exercise3D | null {
  if (!id) return null;
  let index = indexes.get(c);
  if (!index) indexes.set(c, (index = new Map(c.exercises.map((e) => [e.id, e]))));
  return index.get(id) ?? null;
}

let loading: Promise<Catalog3D> | null = null;
/** Loaded on demand as its own chunk, never with the first page. A failed load can be retried. */
export function loadCatalog(): Promise<Catalog3D> {
  loading ??= import("./data/catalog.json").then((m) => m.default as unknown as Catalog3D).catch((e) => {
    loading = null;
    throw e;
  });
  return loading;
}

/* ---------------------------------------------------------- resolution */

const GEAR_WORDS: [RegExp, Gear3D][] = [
  [/\b(barbell|ez|bb)\b/, "barbell"], [/\b(dumbbells?|db)\b/, "dumbbells"], [/\bkettlebells?\b/, "kettlebell"], [/\bcables?\b/, "cables"],
  [/\bbands?\b/, "resistance-bands"], [/\b(machines?|smith)\b/, "machines"], [/\b(body ?weight)\b/, "bodyweight"],
];
/** The equipment a free-text field names, if it names exactly one kind. */
export function gearFromText(text: string | null | undefined): Gear3D | null {
  if (!text) return null;
  const t = normalizeText(text);
  const hits = GEAR_WORDS.filter(([re]) => re.test(t)).map(([, g]) => g);
  return hits.length === 1 ? hits[0] : null;
}
const GEAR_NAME: Partial<Record<Gear3D, string>> = { barbell: "barbell", dumbbells: "dumbbell", kettlebell: "kettlebell", cables: "cable", "resistance-bands": "band", machines: "machine", bodyweight: "bodyweight" };

/** "Bodyweight" also describes a pull-up on a bar or a dip on parallel bars: anything without a load to lift. */
const LOADS: Gear3D[] = ["barbell", "dumbbells", "kettlebell", "cables", "machines", "resistance-bands"];
const uses = (e: Exercise3D, gear: Gear3D) => e.equipment.includes(gear) || (gear === "bodyweight" && !e.equipment.some((g) => LOADS.includes(g)));

export interface Resolved3D {
  exercise: Exercise3D;
  guide: ExerciseGuide | null;
}

/** The demonstration of an EVOLV library exercise. */
export function resolveGuide(c: Catalog3D, guideId: string, gear?: Gear3D | null): Resolved3D | null {
  const m = c.guides[guideId];
  const exercise = m && exercise3d(c, (gear && m.variants?.[gear as Equipment]) || m.animation);
  return exercise ? { exercise, guide: exerciseById(guideId) } : null;
}

/**
 * The demonstration for a name from a workout, plan or personal library.
 * `equipment` is what the user recorded for it: if that contradicts the
 * demonstration, one with the right equipment is used or none at all.
 */
export function resolveName(c: Catalog3D, name: string, equipment?: string | null): Resolved3D | null {
  const key = normalizeText(name);
  if (!key || !Object.hasOwn(c.names, key)) return null;
  const e = exercise3d(c, c.names[key]);
  if (!e) return null;
  const guideId = c.guideOf[e.id];
  const guide = guideId ? exerciseById(guideId) : null;
  const gear = gearFromText(equipment);
  if (!gear || uses(e, gear)) return { exercise: e, guide };
  const word = GEAR_NAME[gear];
  const other = exercise3d(c, (guideId && c.guides[guideId].variants?.[gear as Equipment]) || (word ? c.names[`${word} ${key}`] : null));
  return other && uses(other, gear) ? { exercise: other, guide: c.guideOf[other.id] ? exerciseById(c.guideOf[other.id]) : null } : null;
}

/** The written guide whose name or alias is exactly this. Unlike `matchExercise`, no near misses: instructions for another movement would be wrong. */
export function guideNamed(name: string): ExerciseGuide | null {
  const key = normalizeText(name);
  return (key && EXERCISE_LIBRARY.find((g) => [g.name, ...g.aliases].some((n) => normalizeText(n) === key))) || null;
}

/** Other equipment versions of the same EVOLV exercise. */
export function variantsOf(c: Catalog3D, guideId: string): { gear: string; exercise: Exercise3D }[] {
  const m = c.guides[guideId];
  if (!m?.variants) return [];
  const main = exercise3d(c, m.animation)!;
  return [{ gear: main.equipment[0], exercise: main }, ...Object.entries(m.variants).map(([gear, id]) => ({ gear, exercise: exercise3d(c, id)! }))];
}

/* ------------------------------------------------------------- muscles */

/** Upstream muscle → EVOLV muscle, where EVOLV has one. */
export const EVOLV_MUSCLE: Record<string, Muscle | null> = {
  Chest: "chest", Lats: "lats", "Upper Back": "upper-back", Traps: "upper-back", "Lower Back": "lower-back", "Front Delts": "front-delts", "Side Delts": "side-delts",
  "Rear Delts": "rear-delts", Biceps: "biceps", Triceps: "triceps", Forearms: "forearms", Quads: "quads", Hamstrings: "hamstrings", Glutes: "glutes", Calves: "calves",
  Adductors: "adductors", Core: "core", Obliques: "core", Abductors: null, "Hip Flexors": null, Tibialis: null, Neck: null,
};
export const muscleGroupOf = (name: string): string => {
  const m = EVOLV_MUSCLE[name];
  return m ? MUSCLE_GROUP_OF[m] : ["Abductors", "Hip Flexors", "Tibialis"].includes(name) ? "Legs" : "Other";
};
/** The muscle group a new exercise is logged under. */
export const groupFor = (e: Exercise3D) => (e.movement === "Cardio" ? "Cardio" : muscleGroupOf(e.muscles[0].name));

export type MuscleRole = "primary" | "secondary";
/** EVOLV's own classification where there is a guide; otherwise the hardest-working muscles are primary. */
export function muscleRoles(e: Exercise3D, guide: ExerciseGuide | null): MuscleRole[] {
  const most = Math.max(...e.muscles.map((m) => m.share));
  const byShare = e.muscles.map((m): MuscleRole => (m.share >= 0.8 * most ? "primary" : "secondary"));
  if (!guide) return byShare;
  const roles = e.muscles.map((m): MuscleRole => (guide.primary.includes(EVOLV_MUSCLE[m.name]!) ? "primary" : "secondary"));
  return roles.includes("primary") ? roles : byShare;
}

/* --------------------------------------------------------------- files */

/** Every file one demonstration needs, with its size. Bodies, skins and equipment are shared between exercises. */
export function filesFor(c: Catalog3D, e: Exercise3D, body: Body): string[] {
  const b = e[body];
  return [`clips/${e.id}-${body}.bin`, `skins/${body}.jpg`, ...[`rigs/${b.rig}`, ...b.gear.map((g) => `equipment/${g}`)].flatMap((p) => [`${p}.json`, `${p}.bin`])];
}

export function bytesFor(c: Catalog3D, exercises: Exercise3D[], bodies: Body[]): number {
  const shared = new Set<string>();
  let total = 0;
  for (const e of exercises) for (const body of bodies) {
    total += e[body].bytes;
    shared.add(`s:${body}`).add(`r:${e[body].rig}`);
    for (const g of e[body].gear) shared.add(`e:${g}`);
  }
  for (const k of shared) total += k[0] === "s" ? c.skins[k.slice(2) as Body] : k[0] === "r" ? c.rigs[k.slice(2)] : c.equipment[k.slice(2)];
  return total;
}

/* -------------------------------------------------------------- search */

export function matchesQuery(e: Exercise3D, guide: ExerciseGuide | null, query: string): boolean {
  const q = normalizeText(query);
  if (!q) return true;
  const text = [e.name, ...(guide ? [guide.name, ...guide.aliases, ...guide.primary] : []), ...e.muscles.map((m) => m.name), ...e.equipment].map(normalizeText).join(" | ");
  return q.split(" ").every((w) => text.includes(w));
}
