/**
 * EVOLV Core: the website's domain layer, packaged for the iOS app.
 *
 * The native app (SwiftUI) renders screens; everything that decides what is
 * stored or shown runs here, from the same modules the website uses:
 * validation and business rules (src/lib/db/repos.ts), the Gemini / text
 * report importer (src/lib/parser, src/lib/import), analytics and Apple
 * Health reconciliation (src/lib/analytics, src/lib/health). The app and the
 * website therefore cannot disagree about a total, a target or a merge rule.
 *
 * Bundled by scripts/build-ios-core.mjs into one script that JavaScriptCore
 * runs. Swift calls `EVOLVCore.call(name, argsJson)`, which resolves to a JSON
 * string `{ ok: true, value }` or `{ ok: false, error: { name, message } }`.
 */
import { installPolyfills } from "./host";
import type {
  ActivityEntry,
  AppSettings,
  BodyMeasurement,
  DailyImport,
  DailyNutritionSummary,
  ExerciseDefinition,
  FoodEntry,
  GoalTargets,
  GoalVersion,
  ISODate,
  NutrientKey,
  UserProfile,
  WeightEntry,
  WorkoutExercise,
  WorkoutSession,
  WorkoutSet,
} from "@/lib/db/types";
import { MEAL_CATEGORIES, NUTRIENT_KEYS } from "@/lib/db/types";
import * as repos from "@/lib/db/repos";
import { callRpc, selectAll, selectFirst } from "@/lib/cloud/read";
import { describeCloudError } from "@/lib/cloud/errors";
import { isAccountInitialized, startFresh } from "@/lib/account/bootstrap";
import { parseReport, validateReport, extrasSummary, type ParsedReport } from "@/lib/parser";
import { checkDuplicates, commitImport, deleteImport, getImport, IMPORT_SUMMARY_FIELDS, type DuplicateCheck, type ImportMode } from "@/lib/import/persist";
import { planFood, projectDay } from "@/lib/import/plan";
import { goalsForDate, macroConsistency, progressState, targetMet } from "@/lib/analytics/goals";
import {
  averageFoodScore,
  consecutiveBelowTarget,
  cumulativeIntake,
  dayNutrition,
  frequentFoods,
  macroEnergyShare,
  mealBreakdown,
  nutritionSeries,
  periodNutrition,
} from "@/lib/analytics/nutrition";
import {
  bmi,
  bmiCategory,
  dailyWeights,
  measurementChanges,
  monthlyAverages,
  movingAverage,
  weeklyAverageChange,
  weeklyAverages,
  weightTrendPerWeek,
} from "@/lib/analytics/body";
import { activitySeries, summarizeActivity } from "@/lib/analytics/activity";
import { exerciseRecords, muscleGroupDistribution, volumeOf, weeklyFrequency, E1RM_FORMULA } from "@/lib/analytics/workouts";
import { dailyObservations, generateInsights } from "@/lib/analytics/insights";
import { energyBalance, formulaMaintenance, trendMaintenance, CONFIDENCE_LABEL } from "@/lib/analytics/energy";
import { mean } from "@/lib/analytics/stats";
import {
  ACTIVITY_HEALTH_METRICS,
  NUTRITION_HEALTH_METRICS,
  dailySampleAverage,
  healthNutritionForDay,
  healthWorkoutAsSession,
  latestSample,
  reconcileActivity,
  reconcileMeasurements,
  reconcileWeights,
  reconcileWorkouts,
} from "@/lib/health/reconcile";
import { getHealthSummary, listDailyMetrics, listIntegrations, listSamples, listSyncRuns, listWorkouts, disconnectIntegration, deleteImportedHealthData } from "@/lib/health/read";
import { sleepConsistency, summarizeSleep } from "@/lib/health/sleep";
import type { HealthSample, HealthWorkout } from "@/lib/health/types";
import { createBackup, foodCsv, weightCsv, measurementsCsv, activityCsv, workoutCsv, markBackupTaken } from "@/lib/backup/backup";
import { dateRange, fromISODate, monthBounds, shiftDate, toISODate, weekBounds, WEEK_OPTIONS } from "@/lib/utils/dates";
import { addMonths, endOfMonth, endOfWeek, startOfMonth, startOfWeek } from "date-fns";

installPolyfills();

type Args = Record<string, unknown>;
type Handler = (a: Args) => Promise<unknown> | unknown;

const str = (a: Args, k: string): string => {
  const v = a[k];
  if (typeof v !== "string") throw new repos.ValidationError(`Missing ${k}.`);
  return v;
};
const optStr = (a: Args, k: string): string | undefined => (typeof a[k] === "string" ? (a[k] as string) : undefined);
const num = (a: Args, k: string, fallback: number): number => (typeof a[k] === "number" ? (a[k] as number) : fallback);

/* ------------------------------------------------------------ shared reads */

const byDate = (start: ISODate, end: ISODate) => (q: import("@/lib/cloud/read").Query) => q.gte("date", start).lte("date", end);

const readProfile = () => selectFirst<UserProfile>("userProfiles");
const readSettings = () => selectFirst<AppSettings>("applicationSettings");
const readGoals = () => selectAll<GoalVersion>("goalVersions", { order: [["effectiveFrom", "asc"]] });
const readFood = (start: ISODate, end: ISODate) =>
  selectAll<FoodEntry>("foodEntries", { where: byDate(start, end), order: [["date", "asc"], ["order", "asc"]] });
const readOverrides = (start: ISODate, end: ISODate) => selectAll<DailyNutritionSummary>("dailyNutritionSummaries", { where: byDate(start, end) });
const readActivity = (start: ISODate, end: ISODate) => selectAll<ActivityEntry>("activityEntries", { where: byDate(start, end), order: [["date", "asc"]] });
const readWeights = () => selectAll<WeightEntry>("weightEntries", { order: [["date", "asc"]] });
const readMeasurements = () => selectAll<BodyMeasurement>("bodyMeasurements", { order: [["date", "asc"]] });
const readLibrary = () => selectAll<ExerciseDefinition>("exerciseLibrary", { order: [["name", "asc"]] });
async function readWorkouts() {
  const [sessions, exercises, sets] = await Promise.all([
    selectAll<WorkoutSession>("workoutSessions", { order: [["date", "asc"]] }),
    selectAll<WorkoutExercise>("workoutExercises"),
    selectAll<WorkoutSet>("workoutSets"),
  ]);
  return { sessions, exercises, sets };
}
const readImports = (where?: (q: import("@/lib/cloud/read").Query) => import("@/lib/cloud/read").Query) =>
  selectAll<DailyImport>("dailyImports", { fields: IMPORT_SUMMARY_FIELDS, where, order: [["date", "desc"]] }).then((rows) => rows.map((r) => ({ ...r, rawText: "" })));

/** Apple Health tables may be absent on a database without the migration: treat as "no data". */
async function optionalHealth<T>(p: Promise<T>, empty: T): Promise<T> {
  try {
    return await p;
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === "PGRST205" || code === "42P01" || code === "PGRST202" || code === "42883") return empty;
    throw e;
  }
}

const tzOf = (p: UserProfile | null) => p?.timezone ?? "Asia/Kolkata";
const tolOf = (s: AppSettings | null) => s?.calorieTolerancePct ?? 5;

/** A session with its exercises and sets nested, as the app shows and edits it. */
function nestSessions(sessions: WorkoutSession[], exercises: WorkoutExercise[], sets: WorkoutSet[], matched?: Map<string, HealthWorkout>) {
  const exBySession = new Map<string, WorkoutExercise[]>();
  for (const e of exercises) {
    const l = exBySession.get(e.sessionId);
    if (l) l.push(e);
    else exBySession.set(e.sessionId, [e]);
  }
  const setsByExercise = new Map<string, WorkoutSet[]>();
  for (const s of sets) {
    const l = setsByExercise.get(s.workoutExerciseId);
    if (l) l.push(s);
    else setsByExercise.set(s.workoutExerciseId, [s]);
  }
  return sessions.map((s) => {
    const exs = (exBySession.get(s.id) ?? [])
      .sort((a, b) => a.order - b.order)
      .map((e) => ({ ...e, sets: (setsByExercise.get(e.id) ?? []).sort((a, b) => a.setNumber - b.setNumber) }));
    const allSets = exs.flatMap((e) => e.sets);
    const v = volumeOf(allSets);
    const hw = matched?.get(s.id);
    return {
      ...s,
      exercises: exs,
      volumeKg: v.countedSets ? Math.round(v.volume) : null,
      setCount: allSets.length,
      readOnly: s.source === "apple_health",
      appleHealth: hw ? { name: hw.name, sourceName: hw.sourceName, durationMin: hw.durationSec === null ? null : Math.round(hw.durationSec / 6) / 10, calories: hw.activeEnergyKcal === null ? null : Math.round(hw.activeEnergyKcal), avgHeartRate: hw.avgHeartRate === null ? null : Math.round(hw.avgHeartRate), distanceKm: hw.distanceKm } : null,
    };
  });
}

function nutrientProgress(totals: Record<NutrientKey, number | null>, g: GoalVersion | null, tol: number) {
  return NUTRIENT_KEYS.map((k) => {
    const consumed = totals[k];
    const target = g ? g[k] : null;
    return {
      key: k,
      consumed,
      target,
      remaining: consumed !== null && target !== null ? Math.round((target - consumed) * 10) / 10 : null,
      ratio: consumed !== null && target ? consumed / target : null,
      state: progressState(k, consumed, target, tol),
      met: targetMet(k, consumed, target, tol),
    };
  });
}

/* -------------------------------------------------------------- screens */

async function dayScreen(a: Args) {
  const date = str(a, "date");
  const histStart = shiftDate(date, -59);
  const [settings, profile, goals, histFood, histOverrides, histActivity, weights, workouts, imports] = await Promise.all([
    readSettings(),
    readProfile(),
    readGoals(),
    readFood(histStart, date),
    readOverrides(histStart, date),
    readActivity(shiftDate(date, -13), date),
    readWeights(),
    readWorkouts(),
    readImports((q) => q.eq("date", date)),
  ]);
  const tz = tzOf(profile);
  const [health, healthWorkouts, healthNutrition] = await Promise.all([
    optionalHealth(listDailyMetrics(shiftDate(date, -13), date, ACTIVITY_HEALTH_METRICS), []),
    optionalHealth(listWorkouts(date, date), []),
    optionalHealth(listDailyMetrics(date, date, NUTRITION_HEALTH_METRICS), []),
  ]);
  const food = histFood.filter((f) => f.date === date).sort((x, y) => x.order - y.order);
  const override = histOverrides.find((o) => o.date === date) ?? null;
  const tol = tolOf(settings);
  const g = goalsForDate(goals, date);
  const day = dayNutrition(date, food, override);
  const merged = reconcileActivity(histActivity, health);
  const dayActivity = merged.find((x) => x.date === date) ?? null;

  const daily = dailyWeights(weights);
  const upTo = daily.filter((d) => d.date <= date);
  const ma = movingAverage(upTo);
  const daySessions = workouts.sessions.filter((s) => s.date === date);
  const rec = reconcileWorkouts(daySessions, healthWorkouts, tz);
  const sessions = nestSessions([...daySessions, ...rec.healthOnly.map((w) => healthWorkoutAsSession(w, tz))], workouts.exercises, workouts.sets, rec.matched);

  const observations = dailyObservations(
    {
      today: date,
      nutrition: nutritionSeries(histStart, date, histFood, histOverrides),
      food: histFood,
      goals,
      activity: merged,
      weights: daily,
      measurements: [],
      sessions: [],
      exercises: [],
      sets: [],
      calorieTolerancePct: tol,
    },
    day,
  );

  const meals = MEAL_CATEGORIES.map((category) => ({ category, entries: food.filter((f) => f.mealCategory === category) })).filter((m) => m.entries.length);

  return {
    date,
    settings: { calorieTolerancePct: tol, dashboardWidgets: settings?.dashboardWidgets ?? [] },
    goals: g,
    nutrition: { ...day, progress: nutrientProgress(day.totals, g, tol), macroShare: macroEnergyShare(day.totals), foodScore: averageFoodScore(food) },
    override,
    food,
    meals,
    intake: cumulativeIntake(food),
    untimedEntries: food.filter((f) => !f.time).length,
    activity: dayActivity,
    activityGoals: dayActivity ? activitySeries(date, date, [dayActivity], goals)[0].goals : g ? { move: g.moveCalories, exercise: g.exerciseMinutes, stand: g.standHours, steps: g.steps } : null,
    weight: {
      latest: upTo.at(-1) ?? null,
      previous: upTo.at(-2) ?? null,
      movingAverage: ma.at(-1) ?? null,
      weekChange: weeklyAverageChange(upTo, date),
      trend: weightTrendPerWeek(upTo.filter((d) => d.date > shiftDate(date, -90))),
      onDay: weights.filter((w) => w.date === date),
      recent: upTo.slice(-30),
    },
    sessions,
    observations,
    imports,
    appleHealthNutrition: healthNutritionForDay(healthNutrition, date),
  };
}

async function nutritionScreen(a: Args) {
  const mode = (optStr(a, "mode") ?? "week") as "day" | "week" | "month";
  const anchor = str(a, "anchor");
  const { start, end } = mode === "day" ? { start: anchor, end: anchor } : mode === "week" ? weekBounds(anchor) : monthBounds(anchor);
  const histStart = shiftDate(start, -60);
  const [food, overrides, goals, settings] = await Promise.all([readFood(histStart, end), readOverrides(histStart, end), readGoals(), readSettings()]);
  const tol = tolOf(settings);
  const series = nutritionSeries(start, end, food, overrides);
  const fullSeries = nutritionSeries(histStart, end, food, overrides);
  const inPeriod = food.filter((f) => f.date >= start && f.date <= end);
  const period = periodNutrition(series, goals, tol);
  return {
    mode,
    start,
    end,
    period,
    days: series.map((d) => {
      const g = goalsForDate(goals, d.date);
      return { ...d, targets: g ? { calories: g.calories, protein: g.protein, carbs: g.carbs, fat: g.fat, fiber: g.fiber } : null, met: Object.fromEntries(NUTRIENT_KEYS.map((k) => [k, d.logged ? targetMet(k, d.totals[k], g ? g[k] : null, tol) : null])) };
    }),
    meals: mealBreakdown(inPeriod),
    macroShare: macroEnergyShare(period.averages),
    foodScore: averageFoodScore(inPeriod),
    frequent: frequentFoods(inPeriod, 10),
    streaks: Object.fromEntries((["protein", "fiber"] as const).map((k) => [k, consecutiveBelowTarget(fullSeries, k, goals, tol)])),
    targets: goalsForDate(goals, end),
  };
}

async function activityScreen(a: Args) {
  const date = str(a, "date");
  const days = num(a, "days", 30);
  const start = shiftDate(date, -(days - 1));
  const [entries, goals, workouts, profile] = await Promise.all([readActivity(start, date), readGoals(), readWorkouts(), readProfile()]);
  const tz = tzOf(profile);
  const [metrics, healthWorkouts, integrations] = await Promise.all([
    optionalHealth(listDailyMetrics(start, date, [...ACTIVITY_HEALTH_METRICS, "basal_energy_kcal", "flights_climbed"]), []),
    optionalHealth(listWorkouts(start, date), []),
    optionalHealth(listIntegrations(), []),
  ]);
  const merged = reconcileActivity(entries, metrics);
  const series = activitySeries(start, date, merged, goals);
  const rec = reconcileWorkouts(workouts.sessions, healthWorkouts, tz);
  const all = [...workouts.sessions, ...rec.healthOnly.map((w) => healthWorkoutAsSession(w, tz))];
  const inRange = all.filter((s) => s.date >= start && s.date <= date);
  const metric = (d: string, m: string) => metrics.find((x) => x.date === d && x.metric === m)?.value ?? null;
  const active = metric(date, "active_energy_kcal");
  const basal = metric(date, "basal_energy_kcal");
  return {
    date,
    start,
    days,
    series,
    summary: summarizeActivity(series),
    today: merged.find((x) => x.date === date) ?? null,
    stored: entries.find((x) => x.date === date) ?? null,
    energy: { active, basal, total: active !== null && basal !== null ? active + basal : null, flights: metric(date, "flights_climbed") },
    sessions: nestSessions(inRange.filter((s) => s.date === date), workouts.exercises, workouts.sets, rec.matched),
    weekly: weeklyFrequency(inRange),
    appleHealthConnected: integrations.some((i) => i.connectionStatus === "connected"),
  };
}

const BODY_SAMPLES = ["body_mass", "body_fat_percentage", "waist_circumference", "lean_body_mass", "bmi"];

async function bodyScreen(a: Args) {
  const date = optStr(a, "date") ?? toISODate(new Date());
  const [stored, storedMeasurements, profile, goals] = await Promise.all([readWeights(), readMeasurements(), readProfile(), readGoals()]);
  const tz = tzOf(profile);
  const samples = await optionalHealth(listSamples(BODY_SAMPLES), []);
  const weights = reconcileWeights(stored, samples, tz);
  const measurements = reconcileMeasurements(storedMeasurements, samples);
  const daily = dailyWeights(weights);
  const latest = daily.at(-1) ?? null;
  const v = latest ? bmi(latest.weightKg, profile?.heightCm ?? null) : null;
  const g = goalsForDate(goals, date);
  return {
    date,
    heightCm: profile?.heightCm ?? null,
    weights: [...weights].sort((x, y) => (y.date + (y.time ?? "")).localeCompare(x.date + (x.time ?? ""))),
    daily,
    movingAverage: movingAverage(daily),
    weekly: weeklyAverages(daily).slice(-12),
    monthly: monthlyAverages(daily).slice(-12),
    weekChange: weeklyAverageChange(daily, date),
    trend: weightTrendPerWeek(daily.filter((d) => d.date > shiftDate(date, -90))),
    latest,
    first: daily[0] ?? null,
    bmi: v,
    bmiCategory: v ? bmiCategory(v) : null,
    measurements: [...measurements].sort((x, y) => y.date.localeCompare(x.date)),
    measurementChanges: measurementChanges(measurements),
    targetWeightKg: g?.targetWeightKg ?? null,
    targetWaistCm: g?.targetWaistCm ?? null,
  };
}

const SLEEP_TYPES = ["sleep_analysis", "resting_heart_rate", "hrv_sdnn", "vo2_max", "respiratory_rate", "oxygen_saturation", "mindful_session", "walking_heart_rate_average"];

async function sleepScreen(a: Args) {
  const date = str(a, "date");
  const days = num(a, "days", 30);
  const start = shiftDate(date, -(days - 1));
  const profile = await readProfile();
  const tz = tzOf(profile);
  const [samples, prevSamples, integrations] = await Promise.all([
    optionalHealth(listSamples(SLEEP_TYPES, shiftDate(start, -1), date), [] as HealthSample[]),
    optionalHealth(listSamples(["sleep_analysis", "resting_heart_rate", "hrv_sdnn"], shiftDate(start, -days - 1), shiftDate(start, -1)), [] as HealthSample[]),
    optionalHealth(listIntegrations(), []),
  ]);
  const nights = summarizeSleep(samples, tz).filter((d) => d.date >= start && d.date <= date);
  const prevNights = summarizeSleep(prevSamples, tz).filter((d) => d.date < start);
  const avgOf = (m: Map<string, { value: number }>, from = start) => mean(Array.from(m.entries()).filter(([d]) => d >= from).map(([, v]) => v.value));
  const rhr = dailySampleAverage(samples, "resting_heart_rate");
  const hrv = dailySampleAverage(samples, "hrv_sdnn");
  const series = dateRange(start, date).map((d) => {
    const n = nights.find((x) => x.date === d) ?? null;
    return { date: d, asleepMin: n?.asleepMin ?? null, inBedMin: n?.inBedMin ?? null, deepMin: n?.main.deepMin ?? null, remMin: n?.main.remMin ?? null, coreMin: n?.main.coreMin ?? null, awakeMin: n?.main.awakeMin ?? null, restingHeartRate: rhr.get(d)?.value ?? null, hrv: hrv.get(d)?.value ?? null };
  });
  const vo2 = latestSample(samples, "vo2_max", date);
  return {
    date,
    start,
    days,
    nights: [...nights].reverse(),
    last: nights.find((n) => n.date === date) ?? nights.at(-1) ?? null,
    series,
    consistency: sleepConsistency(nights, tz),
    avgAsleepMin: mean(nights.map((n) => n.asleepMin)),
    prevAvgAsleepMin: mean(prevNights.map((n) => n.asleepMin)),
    avgRestingHeartRate: avgOf(rhr),
    prevRestingHeartRate: mean(Array.from(dailySampleAverage(prevSamples, "resting_heart_rate").values()).map((v) => v.value)),
    avgHrv: avgOf(hrv),
    prevHrv: mean(Array.from(dailySampleAverage(prevSamples, "hrv_sdnn").values()).map((v) => v.value)),
    vo2Max: vo2 ? { value: vo2.value, date: vo2.date } : null,
    respiratoryRate: avgOf(dailySampleAverage(samples, "respiratory_rate")),
    oxygenSaturation: avgOf(dailySampleAverage(samples, "oxygen_saturation")),
    mindfulMin: samples.filter((s) => s.sampleType === "mindful_session" && s.date >= start && s.date <= date).reduce((x, s) => x + (s.value ?? 0), 0),
    appleHealthConnected: integrations.some((i) => i.connectionStatus === "connected"),
    hasData: nights.length > 0 || rhr.size > 0 || hrv.size > 0,
  };
}

async function trainingScreen() {
  const [data, library, profile] = await Promise.all([readWorkouts(), readLibrary(), readProfile()]);
  const tz = tzOf(profile);
  const healthWorkouts = await optionalHealth(listWorkouts(), []);
  const rec = reconcileWorkouts(data.sessions, healthWorkouts, tz);
  const all = [...data.sessions, ...rec.healthOnly.map((w) => healthWorkoutAsSession(w, tz))];
  const sessions = nestSessions(all, data.exercises, data.sets, rec.matched).sort((x, y) => (y.date + (y.startTime ?? "")).localeCompare(x.date + (x.startTime ?? "")));
  return {
    sessions,
    records: exerciseRecords(data.sessions, data.exercises, data.sets),
    muscleGroups: muscleGroupDistribution(data.exercises, data.sets),
    weekly: weeklyFrequency(all).slice(-12),
    library,
    e1rmFormula: E1RM_FORMULA,
  };
}

async function insightsScreen(a: Args) {
  const date = str(a, "date");
  const start = shiftDate(date, -89);
  const [food, overrides, activity, goals, weights, measurements, workouts, settings, profile] = await Promise.all([
    readFood(start, date),
    readOverrides(start, date),
    readActivity(start, date),
    readGoals(),
    readWeights(),
    readMeasurements(),
    readWorkouts(),
    readSettings(),
    readProfile(),
  ]);
  const series = nutritionSeries(start, date, food, overrides);
  const daily = dailyWeights(weights);
  const insights = generateInsights({
    today: date,
    nutrition: series,
    food,
    goals,
    activity,
    weights: daily,
    measurements,
    sessions: workouts.sessions,
    exercises: workouts.exercises,
    sets: workouts.sets,
    calorieTolerancePct: tolOf(settings),
  });
  const latest = daily.filter((d) => d.date <= date).at(-1) ?? null;
  const formula = profile ? formulaMaintenance(profile, latest?.weightKg ?? null, date) : null;
  const trend = trendMaintenance(series.slice(-28), daily.filter((d) => d.date >= shiftDate(date, -27) && d.date <= date));
  const maintenance = profile?.maintenanceCaloriesOverride
    ? { kcal: profile.maintenanceCaloriesOverride, confidence: "user" as const, method: "Your own maintenance estimate (Profile)", assumptions: [], missingInputs: [] }
    : trend.kcal !== null
      ? trend
      : formula;
  const today = series.find((d) => d.date === date) ?? null;
  const last7 = series.slice(-7).filter((d) => d.logged);
  const avg7 = mean(last7.map((d) => d.totals.calories));
  return {
    date,
    insights,
    energy: {
      formula,
      trend,
      chosen: maintenance,
      confidenceLabel: maintenance ? CONFIDENCE_LABEL[maintenance.confidence] : null,
      today: maintenance ? energyBalance(today, maintenance) : null,
      avg7Intake: avg7,
      avg7Balance: avg7 !== null && maintenance?.kcal ? Math.round(avg7 - maintenance.kcal) : null,
    },
  };
}

async function calendarScreen(a: Args) {
  const month = str(a, "month"); // any date in the month
  const m0 = startOfMonth(fromISODate(month));
  const gridStart = toISODate(startOfWeek(m0, WEEK_OPTIONS));
  const gridEnd = toISODate(endOfWeek(endOfMonth(m0), WEEK_OPTIONS));
  const [food, overrides, activity, goals, settings, weights, workouts, imports] = await Promise.all([
    readFood(gridStart, gridEnd),
    readOverrides(gridStart, gridEnd),
    readActivity(gridStart, gridEnd),
    readGoals(),
    readSettings(),
    selectAll<WeightEntry>("weightEntries", { fields: ["date"], where: byDate(gridStart, gridEnd) }),
    selectAll<WorkoutSession>("workoutSessions", { fields: ["date"], where: byDate(gridStart, gridEnd) }),
    readImports(byDate(gridStart, gridEnd)),
  ]);
  const tol = tolOf(settings);
  const series = new Map(nutritionSeries(gridStart, gridEnd, food, overrides).map((d) => [d.date, d]));
  const has = (rows: { date: string }[]) => new Set(rows.map((r) => r.date));
  const act = has(activity);
  const w = has(weights);
  const s = has(workouts);
  const imp = has(imports.filter((i) => i.status === "active"));
  return {
    month: toISODate(m0).slice(0, 7),
    prevMonth: toISODate(addMonths(m0, -1)),
    nextMonth: toISODate(addMonths(m0, 1)),
    days: dateRange(gridStart, gridEnd).map((d) => {
      const n = series.get(d);
      const g = goalsForDate(goals, d);
      return {
        date: d,
        inMonth: d.slice(0, 7) === toISODate(m0).slice(0, 7),
        calories: n?.logged ? n.totals.calories : null,
        caloriesTarget: g?.calories ?? null,
        imported: imp.has(d),
        food: !!n?.logged,
        protein: n?.logged ? targetMet("protein", n.totals.protein, g?.protein ?? null, tol) : null,
        fiber: n?.logged ? targetMet("fiber", n.totals.fiber, g?.fiber ?? null, tol) : null,
        activity: act.has(d),
        workout: s.has(d),
        weight: w.has(d),
      };
    }),
  };
}

async function goalsScreen(a: Args) {
  const date = optStr(a, "date") ?? toISODate(new Date());
  const [goals, settings] = await Promise.all([readGoals(), readSettings()]);
  const current = goalsForDate(goals, date);
  return {
    versions: [...goals].reverse(),
    current,
    calorieTolerancePct: tolOf(settings),
    macroConsistency: current ? macroConsistency(current) : null,
  };
}

async function profileScreen() {
  const [profile, weights, settings] = await Promise.all([readProfile(), readWeights(), readSettings()]);
  const today = toISODate(new Date());
  const latest = dailyWeights(weights).at(-1) ?? null;
  return { profile, settings, latestWeight: latest, maintenance: profile ? formulaMaintenance(profile, latest?.weightKg ?? null, today) : null };
}

async function healthScreen() {
  const [integrations, summary, runs] = await Promise.all([
    optionalHealth(listIntegrations(), []),
    optionalHealth(getHealthSummary(), null),
    optionalHealth(listSyncRuns(20), []),
  ]);
  return { integrations, summary, runs };
}

/* ---------------------------------------------------------------- import */

interface ImportSession {
  text: string;
  report: ParsedReport;
  dup: DuplicateCheck | null;
}
const importSessions = new Map<string, ImportSession>();

function applyExclusions(report: ParsedReport, excluded: string[]): ParsedReport {
  const ex = new Set(excluded);
  return {
    ...report,
    entries: report.entries.map((e) => ({ ...e, include: e.include && !ex.has(e.key) })),
    workouts: report.workouts.map((w) => ({ ...w, include: w.include && !ex.has(w.key) })),
  };
}

function defaultMode(report: ParsedReport, dup: DuplicateCheck | null): ImportMode | null {
  if (!dup || !dup.sameDate.length) return "new";
  // Gemini sends one message at a time: adding to the day is the normal case.
  return report.format === "json" && !dup.identical ? "merge" : null;
}

async function importPreview(a: Args) {
  let id = optStr(a, "session");
  let s = id ? importSessions.get(id) : undefined;
  if (!s) {
    const text = str(a, "text");
    if (!text.trim()) throw new repos.ValidationError("Paste a report first.");
    const report = parseReport(text);
    s = { text, report, dup: report.metadata.date ? await checkDuplicates(report, text) : null };
    id = crypto.randomUUID();
    importSessions.clear(); // one import at a time
    importSessions.set(id, s);
  }
  const excluded = (a.excluded as string[] | undefined) ?? [];
  const report = applyExclusions(s.report, excluded);
  const dup = s.dup;
  const mode = ((optStr(a, "mode") as ImportMode | undefined) ?? defaultMode(report, dup)) || null;
  let dayEntries: ReturnType<typeof projectDay> | undefined;
  let planStatus: Record<string, string> = {};
  if (dup && mode) {
    const replaced = new Set(mode === "replace" ? dup.sameDate.map((d) => d.id) : []);
    const existing = dup.existingFood.filter((f) => !(f.importId && replaced.has(f.importId)));
    const plan = planFood({ entries: report.entries, existing, mode, byEntryNumber: report.format === "json" });
    dayEntries = report.totalsScope === "day" ? projectDay(existing, plan) : undefined;
    planStatus = Object.fromEntries(plan.map((p) => [p.entry.key, p.action.kind]));
  }
  const validation = validateReport(report, { dayEntries });
  // Default for "record weight": skip when it just repeats the previous weigh-in.
  let recordWeightDefault = true;
  let weightHint: string | null = null;
  if (report.metadata.weightKg !== null) {
    if (dup?.existingWeight) weightHint = `A weigh-in already exists for this date (${dup.existingWeight.weightKg} kg); it will be kept.`;
    const prior = (await readWeights()).filter((w) => report.metadata.date && w.date < report.metadata.date).at(-1);
    if (prior && prior.weightKg === report.metadata.weightKg) {
      recordWeightDefault = false;
      weightHint ??= `This matches your previous weigh-in (${prior.weightKg} kg on ${prior.date}). Only keep it if you weighed in.`;
    }
  }
  return {
    session: id,
    report,
    validation,
    duplicates: dup
      ? {
          identical: !!dup.identical,
          sameContent: !!dup.sameContent,
          sameDate: dup.sameDate.map((d) => ({ id: d.id, createdAt: d.createdAt, calories: d.calculatedTotals.calories, mode: d.mode })),
          existingFoodCount: dup.existingFoodCount,
          existingManualFoodCount: dup.existingManualFoodCount,
        }
      : null,
    mode,
    needsChoice: !!dup?.sameDate.length,
    planStatus,
    extras: extrasSummary(report),
    recordWeightDefault,
    weightHint,
    canImport: validation.canImport && !!mode,
  };
}

async function importCommit(a: Args) {
  const s = importSessions.get(str(a, "session"));
  if (!s) throw new repos.ValidationError("This preview has expired. Preview the report again.");
  const mode = str(a, "mode") as ImportMode;
  const report = applyExclusions(s.report, (a.excluded as string[] | undefined) ?? []);
  const result = await commitImport({
    report,
    rawText: s.text,
    mode,
    totalsChoice: (optStr(a, "totalsChoice") as "calculated" | "reported" | undefined) ?? "calculated",
    recordWeight: a.recordWeight !== false,
  });
  importSessions.clear();
  return result;
}

/* ---------------------------------------------------------------- handlers */

const handlers: Record<string, Handler> = {
  // Account
  "account.status": async () => ({ initialized: await isAccountInitialized() }),
  "account.startFresh": async () => {
    await startFresh();
    return { initialized: true };
  },
  usage: () => callRpc("evolv_usage"),

  // Screens
  "screen.day": dayScreen,
  "screen.nutrition": nutritionScreen,
  "screen.activity": activityScreen,
  "screen.body": bodyScreen,
  "screen.sleep": sleepScreen,
  "screen.training": trainingScreen,
  "screen.insights": insightsScreen,
  "screen.calendar": calendarScreen,
  "screen.goals": goalsScreen,
  "screen.profile": profileScreen,
  "screen.health": healthScreen,
  "screen.imports": async () => ({ imports: await readImports() }),

  // Food
  "food.add": (a) => repos.addFoodEntry(a.input as repos.FoodInput),
  "food.update": (a) => repos.updateFoodEntry(str(a, "id"), a.patch as Partial<repos.FoodInput>, optStr(a, "expectUpdatedAt")),
  "food.delete": (a) => repos.deleteFoodEntry(str(a, "id")),
  "food.recent": async (a) => {
    const end = optStr(a, "date") ?? toISODate(new Date());
    return frequentFoods(await readFood(shiftDate(end, -60), end), 30);
  },
  "food.template": async (a) => {
    // The most recent entry with this name, so "log again" copies its values.
    const key = str(a, "key");
    const end = optStr(a, "date") ?? toISODate(new Date());
    const rows = await readFood(shiftDate(end, -60), end);
    return rows.filter((f) => f.mealName.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim() === key).at(-1) ?? null;
  },
  "totals.useReported": (a) => repos.setReportedTotalsOverride(str(a, "date"), a.totals as never, (a.importId as string | null) ?? null),
  "totals.clear": (a) => repos.clearTotalsOverride(str(a, "date")),

  // Activity
  "activity.save": (a) => repos.saveActivityForDate(str(a, "date"), a.input as Partial<repos.ActivityInput>, optStr(a, "expectUpdatedAt")),
  "activity.delete": (a) => repos.deleteActivity(str(a, "id")),

  // Body
  "weight.add": (a) => repos.addWeight(str(a, "date"), Number(a.weightKg), (a.note as string | null) ?? null, (a.time as string | null) ?? null),
  "weight.update": (a) => repos.updateWeight(str(a, "id"), a.patch as never, optStr(a, "expectUpdatedAt")),
  "weight.delete": (a) => repos.deleteWeight(str(a, "id")),
  "measurement.add": (a) => repos.addMeasurement(a.input as repos.MeasurementInput),
  "measurement.update": (a) => repos.updateMeasurement(str(a, "id"), a.patch as Partial<repos.MeasurementInput>, optStr(a, "expectUpdatedAt")),
  "measurement.delete": (a) => repos.deleteMeasurement(str(a, "id")),

  // Training
  "workout.save": (a) => repos.saveWorkoutSession(a.draft as repos.SessionDraft, optStr(a, "id"), optStr(a, "expectUpdatedAt")),
  "workout.delete": (a) => repos.deleteWorkoutSession(str(a, "id")),
  "exercise.save": (a) => repos.saveExerciseDefinition(a.def as Pick<ExerciseDefinition, "name" | "muscleGroup" | "equipment" | "category">, optStr(a, "id")),
  "exercise.delete": (a) => repos.deleteExerciseDefinition(str(a, "id")),

  // Goals, profile, settings
  "goals.save": (a) => repos.saveGoalVersion(a.targets as GoalTargets, str(a, "effectiveFrom"), (a.note as string | null) ?? null),
  "goals.delete": (a) => repos.deleteGoalVersion(str(a, "id")),
  "goals.macroConsistency": (a) => macroConsistency(a.targets as { calories: number; protein: number; carbs: number; fat: number }),
  "profile.update": (a) => repos.updateProfile(a.patch as Partial<UserProfile>),
  "settings.update": (a) => repos.updateSettings(a.patch as Partial<AppSettings>),

  // Import
  "import.preview": importPreview,
  "import.commit": importCommit,
  "import.cancel": () => void importSessions.clear(),
  "import.detail": (a) => getImport(str(a, "id")),
  "import.delete": (a) => deleteImport(str(a, "id")),

  // Apple Health (records written by this app's sync engine)
  "health.disconnect": (a) => disconnectIntegration((a.integrationId as string | null) ?? null),
  "health.deleteData": (a) => deleteImportedHealthData(a.alsoDisconnect !== false),

  // Data
  "data.backup": async () => {
    const b = await createBackup();
    await markBackupTaken();
    return JSON.stringify(b, null, 2);
  },
  "data.csv": async (a) => {
    const kind = str(a, "kind");
    const fn = { food: foodCsv, weight: weightCsv, measurements: measurementsCsv, activity: activityCsv, workouts: workoutCsv }[kind];
    if (!fn) throw new repos.ValidationError(`Unknown export ${kind}.`);
    return fn();
  },
};

export const HANDLER_NAMES = Object.keys(handlers).sort();

function errorPayload(e: unknown) {
  const err = e as Error & { code?: string };
  return { name: err?.name ?? "Error", message: describeCloudError(e), code: err?.code ?? null };
}

/** Entry point for the native host. Never rejects: failures come back as `{ ok: false }`. */
export async function call(name: string, argsJson: string): Promise<string> {
  try {
    const fn = handlers[name];
    if (!fn) throw new Error(`Unknown EVOLV Core call ${name}`);
    const args = argsJson ? (JSON.parse(argsJson) as Args) : {};
    const value = await fn(args);
    return JSON.stringify({ ok: true, value: value === undefined ? null : value });
  } catch (e) {
    return JSON.stringify({ ok: false, error: errorPayload(e) });
  }
}

export const VERSION = "1";
