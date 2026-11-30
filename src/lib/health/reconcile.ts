/**
 * Reconciliation between Apple Health and EVOLV's own records.
 *
 * EVOLV's records (manual entries, Gemini imports) and Apple Health records
 * are stored separately and never overwrite each other. These pure functions
 * decide what a screen shows when both describe the same thing, so nothing
 * is counted twice. The rules (also in APPLE_HEALTH.md):
 *
 * Activity (per day, per field)
 *   1. A value you entered or corrected in EVOLV.
 *   2. Apple Health (measured, whole day, deduplicated across iPhone and Watch).
 *   3. A value imported from a Gemini report (a transcription of an Apple
 *      Watch screenshot, often taken before the day ended).
 *
 * Weight and body measurements (per day, per field)
 *   EVOLV weigh-ins and measurements (manual or report) take precedence; Apple
 *   Health readings fill only the days, or fields, EVOLV has nothing for. The
 *   same scale reading is often both typed in and synced, so the two are never
 *   averaged together.
 *
 * Workouts
 *   An Apple Health workout that matches an EVOLV session (same day,
 *   compatible type, start within 20 minutes, or similar duration when EVOLV
 *   has no start time) is the same workout: EVOLV's session is shown (it may
 *   carry sets and reps that HealthKit does not record), annotated with the
 *   Apple Health data, and counted once. Unmatched Apple Health workouts are
 *   shown and counted on their own.
 *
 * Nutrition
 *   Food intake comes only from EVOLV's food entries (or a report's printed
 *   totals). Dietary values recorded in Apple Health by other apps are shown
 *   separately for reference and never added to EVOLV's totals.
 */
import type { ActivityEntry, BodyMeasurement, ISODate, MeasurementKey, WeightEntry, WorkoutSession, WorkoutType } from "@/lib/db/types";
import type { DailyMetricKey } from "./catalog";
import type { HealthDailyMetric, HealthSample, HealthWorkout } from "./types";
import { localMinutes, localTime } from "./time";

/* ---------------------------------------------------------------- activity */

export const ACTIVITY_FIELDS = ["moveCalories", "moveGoal", "exerciseMinutes", "exerciseGoal", "standHours", "standGoal", "steps", "distanceKm"] as const;
export type ActivityField = (typeof ACTIVITY_FIELDS)[number];

export const ACTIVITY_METRIC: Record<ActivityField, DailyMetricKey> = {
  moveCalories: "active_energy_kcal",
  moveGoal: "move_goal_kcal",
  exerciseMinutes: "exercise_min",
  exerciseGoal: "exercise_goal_min",
  standHours: "stand_hours",
  standGoal: "stand_goal_hours",
  steps: "steps",
  distanceKm: "walking_running_distance_km",
};
export const ACTIVITY_HEALTH_METRICS: DailyMetricKey[] = Object.values(ACTIVITY_METRIC);

export type FieldOrigin = "manual" | "corrected" | "apple_health" | "import";

export interface ReconciledActivity extends ActivityEntry {
  /** Where each shown value came from (only fields that have a value). */
  origin: Partial<Record<ActivityField, FieldOrigin>>;
  /** The EVOLV record for the day, if any (what the edit dialog changes). */
  stored: ActivityEntry | null;
  /** Fields whose value comes from Apple Health. */
  healthFields: ActivityField[];
  /** Apps that contributed the Apple Health values. */
  healthSources: string[];
}

function storedOrigin(e: ActivityEntry, f: ActivityField): FieldOrigin {
  if (e.source === "import") return e.correctedFields.includes(f) ? "corrected" : "import";
  return "manual";
}

/** One reconciled activity record per day that has EVOLV or Apple Health data. */
export function reconcileActivity(entries: ActivityEntry[], metrics: HealthDailyMetric[]): ReconciledActivity[] {
  const byDate = new Map(entries.map((e) => [e.date, e]));
  const health = new Map<ISODate, Map<string, HealthDailyMetric>>();
  const wanted = new Set<string>(ACTIVITY_HEALTH_METRICS);
  for (const m of metrics) {
    if (!wanted.has(m.metric)) continue;
    if (!health.has(m.date)) health.set(m.date, new Map());
    health.get(m.date)!.set(m.metric, m);
  }
  const dates = Array.from(new Set([...byDate.keys(), ...health.keys()])).sort();
  return dates.map((date) => {
    const stored = byDate.get(date) ?? null;
    const h = health.get(date);
    const origin: Partial<Record<ActivityField, FieldOrigin>> = {};
    const values = {} as Record<ActivityField, number | null>;
    const sources = new Set<string>();
    for (const f of ACTIVITY_FIELDS) {
      const sv = stored ? (stored[f] as number | null) : null;
      const so = stored ? storedOrigin(stored, f) : null;
      const hm = h?.get(ACTIVITY_METRIC[f]) ?? null;
      let v: number | null = null;
      let o: FieldOrigin | undefined;
      if (sv !== null && (so === "manual" || so === "corrected")) [v, o] = [sv, so];
      else if (hm) [v, o] = [hm.value, "apple_health"];
      else if (sv !== null) [v, o] = [sv, so!];
      values[f] = v;
      if (o) origin[f] = o;
      if (o === "apple_health") hm!.sources.forEach((s) => sources.add(s));
    }
    const healthFields = ACTIVITY_FIELDS.filter((f) => origin[f] === "apple_health");
    const onlyHealth = healthFields.length > 0 && healthFields.length === Object.keys(origin).length;
    const latest = h ? Array.from(h.values()).reduce((a, m) => (m.updatedAt > a ? m.updatedAt : a), "") : "";
    return {
      id: stored?.id ?? `apple-health-${date}`,
      date,
      ...values,
      source: stored && !onlyHealth ? stored.source : "apple_health",
      importId: stored?.importId ?? null,
      corrected: stored?.corrected ?? false,
      correctedFields: stored?.correctedFields ?? [],
      notes: stored?.notes ?? null,
      createdAt: stored?.createdAt ?? latest,
      updatedAt: stored && stored.updatedAt > latest ? stored.updatedAt : latest || (stored?.updatedAt ?? ""),
      origin,
      stored,
      healthFields,
      healthSources: Array.from(sources),
    };
  });
}

/* ------------------------------------------------------------------ weight */

export interface ShownWeight extends WeightEntry {
  /** True for Apple Health readings, which are read-only in EVOLV. */
  readOnly?: boolean;
  sourceName?: string | null;
}

/** EVOLV weigh-ins plus Apple Health weigh-ins on days EVOLV has none. */
export function reconcileWeights(weights: WeightEntry[], samples: HealthSample[], tz: string): ShownWeight[] {
  const evolvDays = new Set(weights.map((w) => w.date));
  const fromHealth: ShownWeight[] = samples
    .filter((s) => s.sampleType === "body_mass" && s.value !== null && s.value > 0 && !s.deletedAt && !evolvDays.has(s.date))
    .map((s) => ({
      id: s.id,
      date: s.date,
      time: localTime(s.startAt, tz),
      weightKg: Math.round(s.value! * 100) / 100,
      source: "apple_health" as const,
      importId: null,
      note: s.sourceName ? `Apple Health · ${s.sourceName}` : "Apple Health",
      createdAt: s.importedAt,
      updatedAt: s.updatedAt,
      readOnly: true,
      sourceName: s.sourceName,
    }));
  return [...weights, ...fromHealth].sort((a, b) => (a.date === b.date ? (a.time ?? "").localeCompare(b.time ?? "") : a.date.localeCompare(b.date)));
}

const MEASUREMENT_SAMPLE: Partial<Record<MeasurementKey, string>> = {
  waistCm: "waist_circumference",
  bodyFatPct: "body_fat_pct",
};

export interface ShownMeasurement extends BodyMeasurement {
  readOnly?: boolean;
}

/** EVOLV measurements plus Apple Health waist and body-fat readings for fields EVOLV lacks that day. */
export function reconcileMeasurements(rows: BodyMeasurement[], samples: HealthSample[]): ShownMeasurement[] {
  const have = new Map<ISODate, Set<MeasurementKey>>();
  for (const r of rows) {
    const s = have.get(r.date) ?? new Set();
    for (const k of Object.keys(MEASUREMENT_SAMPLE) as MeasurementKey[]) if (r[k] !== null) s.add(k);
    have.set(r.date, s);
  }
  const extra = new Map<ISODate, ShownMeasurement>();
  for (const s of samples) {
    if (s.deletedAt || s.value === null) continue;
    const key = (Object.entries(MEASUREMENT_SAMPLE).find(([, t]) => t === s.sampleType)?.[0] ?? null) as MeasurementKey | null;
    if (!key || have.get(s.date)?.has(key)) continue;
    const row =
      extra.get(s.date) ??
      ({ id: `apple-health-m-${s.date}`, date: s.date, waistCm: null, chestCm: null, armCm: null, thighCm: null, hipCm: null, bodyFatPct: null, source: "apple_health", note: "Apple Health", createdAt: s.importedAt, updatedAt: s.updatedAt, readOnly: true } as ShownMeasurement);
    // Several readings in a day: keep the latest (samples arrive in start order).
    row[key] = Math.round(s.value * 10) / 10;
    extra.set(s.date, row);
  }
  return [...rows, ...extra.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/* ---------------------------------------------------------------- workouts */

const START_TOLERANCE_MIN = 20;

function compatible(a: WorkoutType, b: WorkoutType) {
  return a === b || a === "other" || b === "other";
}

function closeness(s: WorkoutSession, w: HealthWorkout, tz: string): number | null {
  if (s.date !== w.date || !compatible(s.type, w.workoutType)) return null;
  if (s.startTime) {
    const [h, m] = s.startTime.split(":").map(Number);
    const diff = Math.abs(h * 60 + m - localMinutes(w.startAt, tz));
    return diff <= START_TOLERANCE_MIN ? diff : null;
  }
  if (s.durationMin !== null && w.durationSec !== null) {
    const wm = w.durationSec / 60;
    const diff = Math.abs(s.durationMin - wm);
    return diff <= Math.max(10, 0.25 * Math.max(s.durationMin, wm)) ? 100 + diff : null;
  }
  return 1000; // same day and type, nothing else to compare: weakest match
}

export interface WorkoutReconciliation {
  /** EVOLV session id → the Apple Health workout that is the same session. */
  matched: Map<string, HealthWorkout>;
  /** Apple Health workouts with no EVOLV counterpart (shown and counted on their own). */
  healthOnly: HealthWorkout[];
}

/** Pair each Apple Health workout with at most one EVOLV session, closest first. */
export function reconcileWorkouts(sessions: WorkoutSession[], workouts: HealthWorkout[], tz: string): WorkoutReconciliation {
  const pairs: { s: WorkoutSession; w: HealthWorkout; d: number }[] = [];
  for (const w of workouts) {
    if (w.deletedAt) continue;
    for (const s of sessions) {
      const d = closeness(s, w, tz);
      if (d !== null) pairs.push({ s, w, d });
    }
  }
  pairs.sort((a, b) => a.d - b.d);
  const matched = new Map<string, HealthWorkout>();
  const used = new Set<string>();
  for (const p of pairs) {
    if (matched.has(p.s.id) || used.has(p.w.id)) continue;
    // A weak (no time, no duration) match is only safe when it is the only candidate.
    if (p.d >= 1000 && pairs.filter((q) => q.d >= 1000 && (q.s.id === p.s.id || q.w.id === p.w.id)).length > 1) continue;
    matched.set(p.s.id, p.w);
    used.add(p.w.id);
  }
  return { matched, healthOnly: workouts.filter((w) => !w.deletedAt && !used.has(w.id)) };
}

/** An Apple Health workout in the shape EVOLV's workout analytics use (no exercises or sets). */
export function healthWorkoutAsSession(w: HealthWorkout, tz: string): WorkoutSession {
  return {
    id: w.id,
    date: w.date,
    startTime: localTime(w.startAt, tz),
    name: w.name,
    type: w.workoutType,
    durationMin: w.durationSec === null ? null : Math.round(w.durationSec / 6) / 10,
    distanceKm: w.distanceKm === null ? null : Math.round(w.distanceKm * 100) / 100,
    calories: w.activeEnergyKcal === null ? null : Math.round(w.activeEnergyKcal),
    avgHeartRate: w.avgHeartRate === null ? null : Math.round(w.avgHeartRate),
    avgSpeedKmh: w.distanceKm !== null && w.durationSec ? Math.round((w.distanceKm / (w.durationSec / 3600)) * 10) / 10 : null,
    notes: w.sourceName ? `Recorded by ${w.sourceName} (Apple Health)` : "Apple Health",
    source: "apple_health",
    importId: null,
    createdAt: w.importedAt,
    updatedAt: w.updatedAt,
  };
}

/* --------------------------------------------------------------- nutrition */

export interface HealthNutritionDay {
  calories: number | null;
  protein: number | null;
  carbs: number | null;
  fat: number | null;
  fiber: number | null;
  sugar: number | null;
  sodiumMg: number | null;
  waterMl: number | null;
  sources: string[];
}

export const NUTRITION_HEALTH_METRICS: DailyMetricKey[] = [
  "dietary_energy_kcal", "dietary_protein_g", "dietary_carbs_g", "dietary_fat_g", "dietary_fiber_g", "dietary_sugar_g", "dietary_sodium_mg", "water_ml",
];

/** Apple Health dietary values for one day (reference only, never added to EVOLV intake). */
export function healthNutritionForDay(metrics: HealthDailyMetric[], date: ISODate): HealthNutritionDay | null {
  const day = metrics.filter((m) => m.date === date);
  if (!day.length) return null;
  const get = (k: DailyMetricKey) => day.find((m) => m.metric === k)?.value ?? null;
  const out: HealthNutritionDay = {
    calories: get("dietary_energy_kcal"),
    protein: get("dietary_protein_g"),
    carbs: get("dietary_carbs_g"),
    fat: get("dietary_fat_g"),
    fiber: get("dietary_fiber_g"),
    sugar: get("dietary_sugar_g"),
    sodiumMg: get("dietary_sodium_mg"),
    waterMl: get("water_ml"),
    sources: Array.from(new Set(day.flatMap((m) => m.sources))),
  };
  return Object.entries(out).some(([k, v]) => k !== "sources" && v !== null) ? out : null;
}

/* ------------------------------------------------------------------ vitals */

/** Average of a sample type per local day (e.g. resting heart rate, HRV). Days without samples are absent. */
export function dailySampleAverage(samples: HealthSample[], type: string): Map<ISODate, { value: number; count: number }> {
  const acc = new Map<ISODate, { sum: number; count: number }>();
  for (const s of samples) {
    if (s.sampleType !== type || s.value === null || s.deletedAt) continue;
    const a = acc.get(s.date) ?? { sum: 0, count: 0 };
    a.sum += s.value;
    a.count++;
    acc.set(s.date, a);
  }
  return new Map(Array.from(acc, ([d, a]) => [d, { value: a.sum / a.count, count: a.count }]));
}

/** Latest sample of a type on or before a day. */
export function latestSample(samples: HealthSample[], type: string, onOrBefore?: ISODate): HealthSample | null {
  let best: HealthSample | null = null;
  for (const s of samples) {
    if (s.sampleType !== type || s.value === null || s.deletedAt) continue;
    if (onOrBefore && s.date > onOrBefore) continue;
    if (!best || s.startAt > best.startAt) best = s;
  }
  return best;
}
