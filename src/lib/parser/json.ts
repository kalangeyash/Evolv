/**
 * Structured Gemini reports (schema "evolv.v2"; "evolv.v1" is still read).
 *
 * Gemini ends each reply with one JSON block describing what that message
 * logged. This module finds the block(s) in the pasted text, reads them
 * leniently (strings such as "~620" or "160–205" are still understood) and
 * maps them onto the same ParsedReport the text parser produces, so preview,
 * validation and persistence are shared.
 *
 * Several blocks for the same day can be pasted at once; later blocks win
 * (entries by entry_number, sections by latest non-empty value).
 */
import type {
  FiberLevel,
  FoodDetails,
  FoodItem,
  ImportDetails,
  MealCategory,
  MealRow,
  MeasurementKey,
  NutrientKey,
  NutrientValues,
  Range,
  WorkoutType,
} from "@/lib/db/types";
import { MEAL_CATEGORIES, NUTRIENT_KEYS, WORKOUT_TYPES } from "@/lib/db/types";
import { isISODate, isValidTimeZone, zonedInstant } from "@/lib/utils/dates";
import { WEEKDAYS, parseDateText, parseNumber, parseTimeText, round1, toNumber } from "./text";
import { detectBrand, inferMealCategory, inferWorkoutType } from "./labels";
import {
  emptyNutrients,
  macroConsistencyIssue,
  type Issue,
  type NormalizeOptions,
  type ParsedActivity,
  type ParsedEntry,
  type ParsedExercise,
  type ParsedReport,
  type ParsedWorkout,
  type ReportExtras,
} from "./normalize";

export const JSON_SCHEMA_ID = "evolv.v2";
export const SUPPORTED_SCHEMAS = ["evolv.v1", "evolv.v2"];
export const JSON_PARSER_VERSION = "json-2.0.0";

export const REPORT_TYPES = ["meal_log", "meal_update", "weigh_in", "activity_update", "end_of_day_report", "advice_only"] as const;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

const KNOWN_KEYS = new Set([
  "schema", "report_type", "date", "time", "day_label", "timezone", "goal", "height_cm", "entries", "day_totals", "weight",
  "body_measurements", "activity", "workouts", "energy_balance", "hydration_ml", "sleep", "wellness", "supplements",
  "insights", "notes", "next_steps", "uncertainties", "clarification_question",
]);

/* -------------------------------------------------------------- detection */

/** True when the pasted text carries an EVOLV JSON report rather than a text report. */
export function looksLikeJsonReport(text: string): boolean {
  if (/"schema"\s*:\s*"evolv\./i.test(text)) return true;
  const t = text.trim().replace(/^```(?:json)?\s*/i, "");
  return t.startsWith("{") && /"report_type"\s*:/.test(t) && /"entries"\s*:/.test(t);
}

function tryParse(src: string): unknown {
  try {
    return JSON.parse(src);
  } catch {
    // Common slips: smart quotes and trailing commas.
    const fixed = src
      .replace(/[“”]/g, '"')
      .replace(/,\s*([}\]])/g, "$1");
    return JSON.parse(fixed);
  }
}

const isReportObject = (v: unknown): v is Obj =>
  isObj(v) && ((typeof v.schema === "string" && /^evolv\./i.test(v.schema)) || ("report_type" in v && ("entries" in v || "day_totals" in v)));

/** Find every EVOLV JSON object in the text (fenced blocks, a bare object, or an array). */
export function extractJsonReports(text: string): { blocks: Obj[]; errors: string[] } {
  const candidates: string[] = [];
  const fence = /```[ \t]*(?:json|JSON)?[ \t]*\r?\n([\s\S]*?)```/g;
  let m: RegExpExecArray | null;
  while ((m = fence.exec(text))) {
    const body = m[1].trim();
    if (body.startsWith("{") || body.startsWith("[")) candidates.push(body);
  }
  if (!candidates.length) {
    const t = text.trim();
    if (t.startsWith("{") || t.startsWith("[")) candidates.push(t);
    else {
      const a = text.indexOf("{");
      const b = text.lastIndexOf("}");
      if (a >= 0 && b > a) candidates.push(text.slice(a, b + 1));
    }
  }
  const blocks: Obj[] = [];
  const errors: string[] = [];
  candidates.forEach((c, i) => {
    let v: unknown;
    try {
      v = tryParse(c);
    } catch (err) {
      const where = candidates.length > 1 ? ` (block ${i + 1})` : "";
      errors.push(`The JSON${where} could not be read: ${(err as Error).message}. Copy the whole \`\`\`json block from Gemini again.`);
      return;
    }
    for (const item of Array.isArray(v) ? v : [v]) {
      if (isReportObject(item)) blocks.push(item);
    }
  });
  if (!blocks.length && !errors.length) errors.push("No EVOLV JSON report was found in the pasted text.");
  return { blocks, errors };
}

/* ---------------------------------------------------------------- merging */

const entryKey = (e: unknown, i: number) => (isObj(e) && e.entry_number != null ? `n${String(e.entry_number)}` : `i${i}`);
const hasContent = (v: unknown): boolean =>
  v !== null && v !== undefined && (!isObj(v) || Object.values(v).some(hasContent)) && (!Array.isArray(v) || v.length > 0);

function dedupe<T>(list: T[]): T[] {
  const seen = new Set<string>();
  return list.filter((x) => {
    const key = JSON.stringify(x).toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Fold several blocks for one day into one, later blocks winning. */
function foldBlocks(blocks: Obj[]): Obj {
  if (blocks.length === 1) return blocks[0];
  const out: Obj = { ...blocks[0] };
  const entries = new Map<string, unknown>();
  const lists: Record<string, unknown[]> = { workouts: [], supplements: [], notes: [], next_steps: [], uncertainties: [] };
  let n = 0;
  for (const b of blocks) {
    for (const e of Array.isArray(b.entries) ? b.entries : []) entries.set(entryKey(e, n++), e);
    for (const k of Object.keys(lists)) if (Array.isArray(b[k])) lists[k].push(...(b[k] as unknown[]));
    for (const [k, v] of Object.entries(b)) {
      if (k === "entries" || k in lists) continue;
      if (hasContent(v)) out[k] = v;
    }
  }
  out.entries = [...entries.values()];
  for (const [k, list] of Object.entries(lists)) out[k] = dedupe(list);
  // A meal_log among the blocks means new food is being added, whatever the last block was.
  if (blocks.some((b) => b.report_type === "meal_log") && out.report_type === "meal_update") out.report_type = "meal_log";
  return out;
}

/* ---------------------------------------------------------------- readers */

interface Ctx {
  issues: Issue[];
}

function readNum(
  v: unknown,
  label: string,
  ctx: Ctx,
  opts: { min?: number; max?: number; int?: boolean; allowNegative?: boolean } = {},
): { value: number | null; approximate: boolean } {
  if (v === null || v === undefined || v === "") return { value: null, approximate: false };
  let value: number;
  let approximate = false;
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return { value: null, approximate: false };
    value = v;
  } else if (typeof v === "string") {
    const neg = opts.allowNegative && /^\s*[-−]/.test(v);
    const n = parseNumber(v.replace(/^\s*[-−+]/, ""));
    if (!n) {
      ctx.issues.push({ level: "warning", message: `${label}: could not read “${v}”.` });
      return { value: null, approximate: false };
    }
    value = neg ? -n.value : n.value;
    approximate = n.approximate;
    if (n.range) ctx.issues.push({ level: "info", message: `${label} was a range (${n.range[0]}–${n.range[1]}); the midpoint ${round1(n.value)} is used.` });
  } else {
    ctx.issues.push({ level: "warning", message: `${label}: expected a number, got ${JSON.stringify(v)}.` });
    return { value: null, approximate: false };
  }
  if (!opts.allowNegative && value < 0) {
    ctx.issues.push({ level: "warning", message: `${label} is negative (${value}); left blank.` });
    return { value: null, approximate };
  }
  if ((opts.min !== undefined && value < opts.min) || (opts.max !== undefined && value > opts.max)) {
    ctx.issues.push({ level: "warning", message: `${label} (${value}) is outside ${opts.min ?? "…"}–${opts.max ?? "…"}; left blank.` });
    return { value: null, approximate };
  }
  return { value: opts.int ? Math.round(value) : round1(value), approximate };
}

const num = (v: unknown, label: string, ctx: Ctx, opts?: Parameters<typeof readNum>[3]) => readNum(v, label, ctx, opts).value;

function readText(v: unknown, max = 2000): string | null {
  if (typeof v === "number") return String(v);
  if (typeof v !== "string") return null;
  const t = v.replace(/\s+/g, " ").trim();
  return t ? t.slice(0, max) : null;
}

function readTime(v: unknown, label: string, ctx: Ctx): string | null {
  const s = readText(v);
  if (!s) return null;
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(s);
  if (m && +m[1] < 24 && +m[2] < 60) return `${m[1].padStart(2, "0")}:${m[2]}`;
  const t = parseTimeText(s);
  if (t) return t;
  ctx.issues.push({ level: "warning", field: "time", message: `${label}: could not read time “${s}”.` });
  return null;
}

function readDate(v: unknown): string | null {
  const s = readText(v);
  if (!s) return null;
  if (isISODate(s)) return s;
  return parseDateText(s, new Date().getFullYear())?.iso ?? null;
}

function readStrings(v: unknown): string[] {
  if (typeof v === "string") return readText(v) ? [readText(v)!] : [];
  if (!Array.isArray(v)) return [];
  return v.map((x) => readText(x)).filter((x): x is string => !!x);
}

function readBool(v: unknown): boolean | null {
  if (typeof v === "boolean") return v;
  const s = readText(v)?.toLowerCase();
  if (!s) return null;
  if (/^(yes|true|y|high)$/.test(s)) return true;
  if (/^(no|false|n|low)$/.test(s)) return false;
  return null;
}

/** "High" | "Yes" → high; "Moderate" | "Moderately" → moderate; "Low" | "No" → low. */
function readFiberLevel(v: unknown): FiberLevel | null {
  const s = readText(v)?.toLowerCase();
  if (!s) return null;
  if (/^(high|yes|rich|good)/.test(s)) return "high";
  if (/^(moderate|medium|some)/.test(s)) return "moderate";
  if (/^(low|no|none|poor)/.test(s)) return "low";
  return null;
}

/** Signed version of the lenient reader for variances and deltas ("-0.8", "+120"). */
const signed = (v: unknown, label: string, ctx: Ctx) => num(v, label, ctx, { allowNegative: true });

/** { min, max } | number | "~2,600–2,700 kcal" → Range. */
function readRange(v: unknown, label: string, ctx: Ctx, allowNegative = false): Range | null {
  if (v === null || v === undefined || v === "") return null;
  if (isObj(v)) {
    const r = { min: num(v.min, `${label} min`, ctx, { allowNegative, int: true }), max: num(v.max, `${label} max`, ctx, { allowNegative, int: true }) };
    if (r.min === null && r.max === null) return null;
    return { min: r.min ?? r.max, max: r.max ?? r.min };
  }
  if (typeof v === "number") return Number.isFinite(v) ? { min: Math.round(v), max: Math.round(v) } : null;
  if (typeof v === "string") {
    const neg = /^\s*[-−]/.test(v);
    const m = /(\d[\d,]*(?:\.\d+)?)\s*(?:-|–|to)\s*[-−]?\s*(\d[\d,]*(?:\.\d+)?)/.exec(v);
    if (m) {
      const a = toNumber(m[1]) * (neg ? -1 : 1);
      const b = toNumber(m[2]) * (neg ? -1 : 1);
      return { min: Math.round(Math.min(a, b)), max: Math.round(Math.max(a, b)) };
    }
    const one = num(v, label, ctx, { allowNegative, int: true });
    return one === null ? null : { min: one, max: one };
  }
  return null;
}

const mid = (r: Range | null) => (r && r.min !== null && r.max !== null ? Math.round((r.min + r.max) / 2) : null);

function readNutrients(src: unknown, label: string, ctx: Ctx, allowNegative = false): { values: NutrientValues; approximate: NutrientKey[] } {
  const values = emptyNutrients();
  const approximate: NutrientKey[] = [];
  if (!isObj(src)) return { values, approximate };
  for (const k of NUTRIENT_KEYS) {
    const raw = src[k] ?? src[k === "calories" ? "calories_kcal" : `${k}_g`];
    const r = readNum(raw, `${label} ${k}`, ctx, { int: k === "calories", allowNegative });
    values[k] = r.value;
    if (r.approximate) approximate.push(k);
  }
  return { values, approximate };
}

/* ---------------------------------------------------------------- entries */

function readMealCategory(v: unknown, label: string | null, time: string | null, issues: Issue[]): MealCategory {
  const s = readText(v)?.toLowerCase().replace(/[\s-]+/g, "_") ?? null;
  if (s && (MEAL_CATEGORIES as string[]).includes(s)) return s as MealCategory;
  const inferred = inferMealCategory(readText(v) ?? label, time);
  if (s) issues.push({ level: "info", field: "mealCategory", message: `Meal category “${readText(v)}” is not one of EVOLV's; filed under ${inferred.replace("_", " ")}.` });
  return inferred;
}

function readItem(it: Obj, ctx: Ctx): FoodItem | null {
  const name = readText(it.name, 300);
  if (!name) return null;
  const { values } = readNutrients(it, `Item “${name}”`, ctx);
  return {
    name,
    brand: readText(it.brand, 100),
    portion: readText(it.portion ?? it.portion_text, 200),
    weightG: num(it.weight_g ?? it.estimated_weight_g_or_ml, `Item “${name}” weight`, ctx, { max: 20000 }),
    ...values,
  };
}

function readEntry(src: unknown, i: number, reportTime: string | null): ParsedEntry | null {
  if (!isObj(src)) return null;
  const ctx: Ctx = { issues: [] };
  const entryNumber = num(src.entry_number, "Entry number", ctx, { int: true, min: 1 });
  const time = readTime(src.time, `Entry ${entryNumber ?? i + 1}`, ctx) ?? reportTime;
  const mealLabel = readText(src.meal_label ?? src.meal_slot, 100);
  const mealCategory = readMealCategory(src.meal_category ?? src.meal_slot, mealLabel, time, ctx.issues);
  const items = (Array.isArray(src.items) ? src.items : []).filter(isObj).map((it) => readItem(it, ctx)).filter((x): x is FoodItem => !!x);
  let mealName = readText(src.meal_name ?? src.meal_title ?? src.name, 300);
  let description = readText(src.description);
  const quantity = readText(src.quantity ?? src.portion, 200);
  const label = `Entry ${entryNumber ?? i + 1}${mealName ? ` (${mealName})` : ""}`;

  // Nutrients sit on the entry; Gemini's original layout nests them under "nutrition".
  const flat = readNutrients(src, label, ctx);
  const nested = readNutrients(src.nutrition, label, ctx);
  const values = emptyNutrients();
  for (const k of NUTRIENT_KEYS) values[k] = flat.values[k] ?? nested.values[k];
  const approxList = readStrings(src.approximate).map((s) => s.toLowerCase());
  const approximateFields = NUTRIENT_KEYS.filter(
    (k) => values[k] !== null && (approxList.includes(k) || flat.approximate.includes(k) || nested.approximate.includes(k)),
  );

  if (!mealName && items.length) mealName = items.map((it) => it.name).join(" + ").slice(0, 300);
  if (!description && items.length > 1) description = items.map((it) => it.name).join(", ");
  if (!mealName && mealLabel) {
    mealName = mealLabel;
    ctx.issues.push({ level: "warning", field: "mealName", message: "No meal name was given; the meal label is used." });
  }

  const details: FoodDetails = {
    items,
    proteinRich: readBool(src.is_protein_rich),
    fiberLevel: readFiberLevel(src.fiber_level),
    assumptions: readStrings(src.assumptions),
  };
  const hasDetails = items.length > 0 || details.proteinRich !== null || details.fiberLevel !== null || details.assumptions.length > 0;

  // Items should add up to the entry; a large gap usually means a missing or double-counted item.
  if (items.length && values.calories !== null && items.every((it) => it.calories !== null)) {
    const sum = items.reduce((s, it) => s + (it.calories ?? 0), 0);
    if (Math.abs(sum - values.calories) > Math.max(30, values.calories * 0.1)) {
      ctx.issues.push({ level: "warning", message: `Items add up to ${Math.round(sum)} kcal, but the entry lists ${values.calories} kcal.` });
    }
  }

  const score = num(src.food_score ?? src.health_score, `${label} food score`, ctx, { min: 0, max: 100 });
  const brand = readText(src.brand, 100) ?? items.map((it) => it.brand).find(Boolean) ?? detectBrand(mealName, description, quantity);

  const missing = NUTRIENT_KEYS.filter((k) => values[k] === null);
  if (!mealName) ctx.issues.push({ level: "error", field: "mealName", message: "This entry has no meal name. Add one or exclude the entry." });
  if (missing.length === NUTRIENT_KEYS.length) {
    ctx.issues.push({ level: "error", field: "calories", message: "This entry has no nutrition values. Enter them or exclude the entry." });
  } else if (values.calories === null) {
    ctx.issues.push({ level: "warning", field: "calories", message: "Calories are missing; daily calorie totals will be incomplete until you add them." });
  }
  const macroIssue = macroConsistencyIssue(values);
  if (macroIssue) ctx.issues.push(macroIssue);
  if (entryNumber === null) {
    ctx.issues.push({ level: "info", message: "No entry_number, so a later correction from Gemini cannot update this entry automatically." });
  }

  return {
    key: `e${i}`,
    include: true,
    entryNumber,
    time,
    mealCategory,
    mealLabel,
    mealName: mealName ?? "",
    description,
    quantity,
    brand,
    ...values,
    foodScore: score,
    foodScoreScale: score === null ? null : score <= 10 ? 10 : 100,
    approximateFields,
    missingFields: missing,
    reportedUnavailable: [],
    issues: ctx.issues,
    notes: null,
    details: hasDetails ? details : null,
  };
}

function readMealRows(src: unknown, ctx: Ctx): MealRow[] {
  if (!Array.isArray(src)) return [];
  return src.filter(isObj).flatMap((r) => {
    const meal = readText(r.meal_name ?? r.meal, 300);
    if (!meal) return [];
    const time = readTime(r.time ?? r.time_ist, `Meal row “${meal}”`, ctx);
    return [{
      entryNumber: num(r.entry_number, "Meal row entry number", ctx, { int: true, min: 1 }),
      mealCategory: r.meal_category ? readMealCategory(r.meal_category, meal, time, []) : null,
      meal,
      time,
      ...readNutrients(r, `Meal row “${meal}”`, ctx).values,
    }];
  });
}

/**
 * Rows of the day table for meals this reply does not detail. They let an
 * end-of-day report fill meals whose own reply was never imported.
 */
function summaryEntries(rows: MealRow[], entries: ParsedEntry[]): ParsedEntry[] {
  const detailed = new Set(entries.map((e) => e.entryNumber).filter((n) => n !== null));
  return rows
    .filter((r) => r.entryNumber !== null && !detailed.has(r.entryNumber))
    .map((r, i) => {
      const hasValues = NUTRIENT_KEYS.some((k) => r[k] !== null);
      const mealCategory = r.mealCategory ?? inferMealCategory(r.meal, r.time);
      return {
        key: `s${i}`,
        include: hasValues,
        entryNumber: r.entryNumber,
        time: r.time,
        mealCategory,
        mealLabel: null,
        mealName: r.meal,
        description: null,
        quantity: null,
        brand: detectBrand(r.meal),
        calories: r.calories,
        protein: r.protein,
        carbs: r.carbs,
        fat: r.fat,
        fiber: r.fiber,
        foodScore: null,
        foodScoreScale: null,
        approximateFields: [],
        missingFields: NUTRIENT_KEYS.filter((k) => r[k] === null),
        reportedUnavailable: [],
        issues: hasValues ? [] : [{ level: "info" as const, message: "This day-table row has no values, so it is left out." }],
        notes: null,
        details: null,
        fromSummary: true,
      };
    });
}

/* ------------------------------------------------------- other sections */

function readActivity(src: unknown, ctx: Ctx): ParsedActivity | null {
  if (!isObj(src)) return null;
  // Accept both the flat layout and Gemini's original { actual, goal } pairs.
  const pair = (flat: string, goal: string, nested: string): [unknown, unknown] => {
    const n = src[nested];
    if (isObj(n)) return [n.actual, n.goal];
    return [src[flat], src[goal]];
  };
  const [move, moveGoal] = pair("move_kcal", "move_goal", "move_kcal");
  const [ex, exGoal] = pair("exercise_min", "exercise_goal", "exercise_min");
  const [stand, standGoal] = pair("stand_hours", "stand_goal", "stand_hrs");
  const a: ParsedActivity = {
    moveCalories: num(move, "Move", ctx, { int: true }),
    moveGoal: num(moveGoal, "Move goal", ctx, { int: true }),
    exerciseMinutes: num(ex, "Exercise minutes", ctx, { max: 1440 }),
    exerciseGoal: num(exGoal, "Exercise goal", ctx, { max: 1440 }),
    standHours: num(stand ?? src.stand_hrs, "Stand hours", ctx, { max: 24 }),
    standGoal: num(standGoal, "Stand goal", ctx, { max: 24 }),
    steps: num(src.steps, "Steps", ctx, { int: true }),
    distanceKm: num(src.distance_km, "Distance", ctx, { max: 500 }),
  };
  return Object.values(a).some((v) => v !== null) ? a : null;
}

function readWorkoutType(v: unknown, name: string, ctx: Ctx): WorkoutType {
  const s = readText(v)?.toLowerCase() ?? null;
  if (s && (WORKOUT_TYPES as string[]).includes(s)) return s as WorkoutType;
  const inferred = inferWorkoutType(`${s ?? ""} ${name}`);
  if (s) ctx.issues.push({ level: "info", message: `Workout type “${s}” is not one of EVOLV's; filed as ${inferred}.` });
  return inferred;
}

function readWorkouts(src: unknown, ctx: Ctx): ParsedWorkout[] {
  if (!Array.isArray(src)) return [];
  return src.filter(isObj).map((w, i) => {
    const name = readText(w.name ?? w.type, 200) ?? "Workout";
    const exercises: ParsedExercise[] = (Array.isArray(w.exercises) ? w.exercises : [])
      .filter(isObj)
      .map((ex) => ({
        name: readText(ex.name, 200) ?? "",
        muscleGroup: readText(ex.muscle_group, 100),
        sets: (Array.isArray(ex.sets) ? ex.sets : []).filter(isObj).map((s) => ({
          reps: num(s.reps, `${name} reps`, ctx, { int: true, max: 1000 }),
          weightKg: num(s.weight_kg, `${name} weight`, ctx, { max: 1000 }),
        })),
      }))
      .filter((ex) => ex.name);
    return {
      key: `w${i}`,
      include: true,
      name,
      type: readWorkoutType(w.type, name, ctx),
      durationMin: num(w.duration_min, `${name} duration`, ctx, { max: 1440 }),
      distanceKm: num(w.distance_km, `${name} distance`, ctx, { max: 500 }),
      calories: num(w.calories ?? w.calories_kcal, `${name} calories`, ctx, { int: true }),
      avgHeartRate: num(w.avg_heart_rate, `${name} heart rate`, ctx, { int: true, min: 20, max: 250 }),
      raw: JSON.stringify(w),
      startTime: readTime(w.start_time, `${name} start time`, ctx),
      exercises,
    };
  });
}

/** Report timezone → IANA zone. "IST" is common in reports but is not an IANA name. */
function reportZone(timezone: string | null): string | null {
  if (!timezone || timezone === "IST") return "Asia/Kolkata";
  return isValidTimeZone(timezone) ? timezone : null;
}

function previousDay(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

function readSleep(src: unknown, date: string | null, timezone: string | null, ctx: Ctx): ReportExtras["sleep"] {
  if (!isObj(src)) return null;
  const start = readTime(src.start, "Sleep start", ctx);
  const end = readTime(src.end, "Sleep end", ctx);
  let durationMin = num(src.duration_min, "Sleep duration", ctx, { max: 1440 });
  const quality = num(src.quality_1_to_5 ?? src.quality, "Sleep quality", ctx, { int: true, min: 1, max: 5 });
  let startAt: string | null = null;
  let endAt: string | null = null;
  const zone = reportZone(timezone);
  if (start && end && date && zone) {
    // The night before: the sleep ends on the report's date.
    endAt = zonedInstant(date, end, zone);
    startAt = zonedInstant(start < end ? date : previousDay(date), start, zone);
    if (durationMin === null) durationMin = Math.round((Date.parse(endAt) - Date.parse(startAt)) / 60000);
  } else if (start && end && date && !zone) {
    ctx.issues.push({ level: "info", message: `Timezone “${timezone}” is not recognised, so sleep start and end times were not converted; the duration is kept.` });
  }
  if (durationMin === null && quality === null && !startAt) return null;
  return { startAt, endAt, durationMin, quality };
}

function readWellness(src: unknown, ctx: Ctx): ReportExtras["wellness"] {
  if (!isObj(src)) return null;
  const s = (k: string) => num(src[k], `Wellness ${k}`, ctx, { int: true, min: 1, max: 5 });
  const w = { energy: s("energy"), mood: s("mood"), stress: s("stress"), soreness: s("soreness") };
  return Object.values(w).some((v) => v !== null) ? w : null;
}

const MEASUREMENTS: [MeasurementKey, string, number][] = [
  ["waistCm", "waist_cm", 500],
  ["chestCm", "chest_cm", 500],
  ["armCm", "arm_cm", 500],
  ["thighCm", "thigh_cm", 500],
  ["hipCm", "hip_cm", 500],
  ["bodyFatPct", "body_fat_pct", 100],
];

function readMeasurements(src: unknown, ctx: Ctx): ReportExtras["bodyMeasurements"] {
  if (!isObj(src)) return null;
  const out = {} as Record<MeasurementKey, number | null>;
  for (const [key, json, max] of MEASUREMENTS) out[key] = num(src[json], json.replace(/_/g, " "), ctx, { max });
  return Object.values(out).some((v) => v !== null) ? out : null;
}

function readSupplements(src: unknown, ctx: Ctx): ReportExtras["supplements"] {
  if (!Array.isArray(src)) return [];
  return src
    .map((s) =>
      typeof s === "string"
        ? { name: readText(s, 200), dose: null, time: null }
        : isObj(s)
          ? { name: readText(s.name, 200), dose: readText(s.dose, 100), time: readTime(s.time, "Supplement time", ctx) }
          : null,
    )
    .filter((s): s is { name: string; dose: string | null; time: string | null } => !!s?.name);
}

function readEnergy(src: unknown, ctx: Ctx): { details: ImportDetails["energy"]; text: string | null; netKcal: number | null } {
  if (!isObj(src)) return { details: null, text: null, netKcal: null };
  const bmrKcal = readRange(src.bmr_kcal ?? src.estimated_bmr_kcal_range, "BMR", ctx);
  const tdeeKcal = readRange(src.tdee_kcal ?? src.estimated_tdee_kcal_range ?? src.estimated_tdee_kcal, "TDEE", ctx);
  let netKcal = readRange(src.net_kcal ?? src.estimated_net_balance_kcal_range, "Net balance", ctx, true);
  const typeRaw = readText(src.balance_type ?? (isObj(src.estimated_net_balance_kcal_range) ? src.estimated_net_balance_kcal_range.balance_type : null))?.toLowerCase() ?? null;
  let balanceType: "deficit" | "surplus" | "maintenance" | null =
    typeRaw === "deficit" || typeRaw === "surplus" || typeRaw === "maintenance" ? typeRaw : null;
  // A deficit is negative. Gemini sometimes gives the size of the deficit as positive numbers.
  if (netKcal && balanceType === "deficit" && (netKcal.min ?? 0) >= 0 && (netKcal.max ?? 0) > 0) {
    netKcal = { min: -(netKcal.max ?? 0), max: -(netKcal.min ?? 0) };
  }
  const net = mid(netKcal);
  if (!balanceType && net !== null) balanceType = net < -50 ? "deficit" : net > 50 ? "surplus" : "maintenance";
  const fmtRange = (r: Range | null) => (r ? (r.min === r.max ? `${r.min}` : `${r.min} to ${r.max}`) : null);
  const text =
    readText(src.text) ??
    ([
      netKcal ? `Net ${fmtRange(netKcal)} kcal${balanceType ? ` (${balanceType})` : ""}` : null,
      tdeeKcal ? `TDEE ${fmtRange(tdeeKcal)} kcal` : null,
      bmrKcal ? `BMR ${fmtRange(bmrKcal)} kcal` : null,
    ]
      .filter(Boolean)
      .join(", ") || null);
  const details = bmrKcal || tdeeKcal || netKcal || balanceType ? { bmrKcal, tdeeKcal, netKcal, balanceType } : null;
  return { details, text, netKcal: net };
}

/* ------------------------------------------------------------------- main */

export function parseJsonReport(text: string, opts: NormalizeOptions = {}): ParsedReport {
  const { blocks, errors } = extractJsonReports(text);
  const issues: Issue[] = errors.map((message) => ({ level: "error", message }));

  const dates = new Set(blocks.map((b) => readText(b.date)).filter(Boolean));
  if (dates.size > 1) {
    issues.push({ level: "error", message: `The pasted JSON covers several dates (${[...dates].join(", ")}). Paste one day at a time.` });
  }
  if (blocks.length > 1 && dates.size <= 1) {
    issues.push({ level: "info", message: `${blocks.length} Gemini replies were combined; later replies win where they overlap.` });
  }
  const src: Obj = blocks.length ? foldBlocks(blocks) : {};
  const ctx: Ctx = { issues };

  const schema = readText(src.schema);
  if (blocks.length && schema && !SUPPORTED_SCHEMAS.includes(schema.toLowerCase())) {
    issues.push({ level: "warning", message: `Schema “${schema}” is not ${SUPPORTED_SCHEMAS.join(" or ")}; fields EVOLV does not know are ignored.` });
  }
  const reportTypeRaw = readText(src.report_type);
  const reportType = reportTypeRaw && (REPORT_TYPES as readonly string[]).includes(reportTypeRaw) ? reportTypeRaw : reportTypeRaw ? "other" : null;
  if (reportTypeRaw && reportType === "other") issues.push({ level: "info", message: `Unknown report_type “${reportTypeRaw}”.` });

  // ---- date
  let date: string | null = null;
  const rawDate = readText(src.date);
  if (rawDate && isISODate(rawDate)) date = rawDate;
  else if (rawDate) {
    const pd = parseDateText(rawDate, opts.referenceYear ?? new Date().getFullYear());
    date = pd?.iso ?? null;
    if (date) issues.push({ level: "info", field: "date", message: `Date “${rawDate}” read as ${date}.` });
  }
  if (blocks.length && !date) issues.push({ level: "error", field: "date", message: "The report has no valid date. Set the date before importing." });
  let dayOfWeek: string | null = null;
  if (date) {
    const [y, m, d] = date.split("-").map(Number);
    dayOfWeek = WEEKDAYS[new Date(y, m - 1, d).getDay()];
  }
  const reportTime = readTime(src.time, "Report time", ctx);
  const timezone = readText(src.timezone, 64) ?? "Asia/Kolkata";

  // ---- weight: only a real weigh-in counts
  let weightKg: number | null = null;
  let weightTime: string | null = null;
  let weighIn: ImportDetails["weighIn"] = null;
  if (isObj(src.weight)) {
    const w = src.weight;
    const kg = num(w.weight_kg ?? w.current_weight_kg, "Weight", ctx, { min: 20, max: 400 });
    if (kg !== null && w.measured_today === false) {
      issues.push({ level: "info", field: "weight", message: `Gemini marked ${kg} kg as not measured today, so it is not offered as a weigh-in.` });
    } else {
      weightKg = kg;
      weightTime = readTime(w.time, "Weigh-in time", ctx);
    }
    weighIn = {
      previousKg: num(w.previous_weight_kg, "Previous weight", ctx, { min: 20, max: 400 }),
      previousDate: readDate(w.previous_date),
      baselineKg: num(w.baseline_weight_kg, "Baseline weight", ctx, { min: 20, max: 400 }),
      deltaFromPreviousKg: signed(w.delta_from_previous_kg, "Change from previous weight", ctx),
      deltaFromBaselineKg: signed(w.delta_from_baseline_kg, "Change from baseline weight", ctx),
    };
    if (Object.values(weighIn).every((v) => v === null)) weighIn = null;
  } else if (typeof src.weight === "number" || typeof src.weight === "string") {
    weightKg = num(src.weight, "Weight", ctx, { min: 20, max: 400 });
  }

  // ---- entries, plus day-table meals this reply does not detail
  const detailed = (Array.isArray(src.entries) ? src.entries : [])
    .map((e, i) => readEntry(e, i, reportTime))
    .filter((e): e is ParsedEntry => !!e);
  const numbers = detailed.map((e) => e.entryNumber).filter((n): n is number => n !== null);
  if (new Set(numbers).size !== numbers.length) {
    issues.push({ level: "warning", message: "Two entries share an entry_number; only one of them can be updated by later corrections." });
  }
  const totals = isObj(src.day_totals) ? src.day_totals : {};
  const mealRows = readMealRows(totals.meal_rows, ctx);
  const entries = [...detailed, ...summaryEntries(mealRows, detailed)];

  // ---- totals (Gemini's running total for the whole day)
  const reportedTotals = readNutrients(totals.consumed, "Day total", ctx).values;
  const reportedTargets = readNutrients(totals.targets, "Target", ctx).values;
  const variance = readNutrients(totals.variance ?? totals.remaining_or_variance, "Variance", ctx, true).values;
  // "0 kcal from 0 entries" means nothing was logged, not that zero was eaten.
  const entriesCount = num(totals.entries_count, "Entry count", ctx, { int: true });
  if (entriesCount === 0 || (!entries.length && NUTRIENT_KEYS.every((k) => !reportedTotals[k]))) {
    for (const k of NUTRIENT_KEYS) if (reportedTotals[k] === 0) reportedTotals[k] = null;
  }

  // ---- energy balance
  const energy = readEnergy(src.energy_balance, ctx);

  // ---- Apple Watch awards
  const activitySrc = isObj(src.activity) ? src.activity : null;
  const awards = readStrings(activitySrc?.awards);

  // ---- insights and notes
  const insightsSrc = isObj(src.insights) ? src.insights : {};
  const insights = {
    strengths: readStrings(insightsSrc.strengths),
    watchouts: readStrings(insightsSrc.watchouts ?? insightsSrc.watchouts_and_adjustments),
    nextSteps: dedupe([...readStrings(insightsSrc.next_steps ?? insightsSrc.next_meal_or_day_recommendations), ...readStrings(src.next_steps)]),
  };
  const notes = readStrings(src.notes);
  const uncertainties = readStrings(src.uncertainties);
  const clarificationQuestion = readText(src.clarification_question);
  if (clarificationQuestion) {
    uncertainties.push(`Gemini asked: ${clarificationQuestion}`);
    issues.push({ level: "warning", message: `Gemini is waiting for an answer (“${clarificationQuestion}”). Values may change after you reply; a corrected entry can be imported later and will update this one.` });
  }

  const extras: ReportExtras = {
    weightTime,
    bodyMeasurements: readMeasurements(src.body_measurements, ctx),
    hydrationMl: num(src.hydration_ml, "Water", ctx, { min: 1, max: 10000 }),
    sleep: readSleep(src.sleep, date, timezone, ctx),
    wellness: readWellness(src.wellness, ctx),
    supplements: readSupplements(src.supplements, ctx),
  };

  const details: ImportDetails = {
    dayLabel: readText(src.day_label, 100),
    reportTime,
    variance: NUTRIENT_KEYS.some((k) => variance[k] !== null) ? variance : null,
    mealRows,
    weighIn,
    energy: energy.details,
    awards,
    insights,
    clarificationQuestion,
  };

  const ignored = blocks.length ? Object.keys(src).filter((k) => !KNOWN_KEYS.has(k)).map((k) => `Unknown field "${k}": ${JSON.stringify(src[k]).slice(0, 200)}`) : [];

  return {
    parserVersion: JSON_PARSER_VERSION,
    metadata: {
      date,
      dayOfWeek,
      timezone,
      goal: readText(src.goal, 300),
      weightKg,
      heightCm: num(src.height_cm, "Height", ctx, { min: 50, max: 300 }),
      format: "json",
      reportType,
    },
    entries,
    reportedTotals,
    reportedTargets,
    activity: readActivity(src.activity, ctx),
    workouts: readWorkouts(src.workouts, ctx),
    energyBalanceText: energy.text,
    energyBalanceKcal: energy.netKcal,
    notes,
    uncertainties,
    ignored,
    unrecognized: [],
    issues,
    format: "json",
    reportType,
    totalsScope: "day",
    extras,
    details,
  };
}

/** Does the report carry anything beyond food, activity and workouts? */
export function extrasSummary(report: ParsedReport): string[] {
  const x = report.extras;
  if (!x) return [];
  return [
    x.bodyMeasurements ? "body measurements" : null,
    x.hydrationMl !== null ? "water" : null,
    x.sleep ? "sleep" : null,
    x.wellness ? "wellness" : null,
    x.supplements.length ? `${x.supplements.length} supplement${x.supplements.length > 1 ? "s" : ""}` : null,
  ].filter((s): s is string => !!s);
}
