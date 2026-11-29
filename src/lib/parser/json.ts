/**
 * Structured Gemini reports (schema "evolv.v1").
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
import type { MealCategory, MeasurementKey, NutrientKey, NutrientValues, WorkoutType } from "@/lib/db/types";
import { MEAL_CATEGORIES, NUTRIENT_KEYS, WORKOUT_TYPES } from "@/lib/db/types";
import { isISODate } from "@/lib/utils/dates";
import { WEEKDAYS, parseDateText, parseNumber, parseTimeText, round1 } from "./text";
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

export const JSON_SCHEMA_ID = "evolv.v1";
export const JSON_PARSER_VERSION = "json-1.0.0";

export const REPORT_TYPES = ["meal_log", "meal_update", "weigh_in", "activity_update", "end_of_day_report", "advice_only"] as const;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

const KNOWN_KEYS = new Set([
  "schema", "report_type", "date", "time", "timezone", "goal", "height_cm", "entries", "day_totals", "weight",
  "body_measurements", "activity", "workouts", "energy_balance", "hydration_ml", "sleep", "wellness", "supplements",
  "notes", "next_steps", "uncertainties", "clarification_question",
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
  for (const [k, list] of Object.entries(lists)) {
    const seen = new Set<string>();
    out[k] = list.filter((x) => {
      const key = JSON.stringify(x).toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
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

function readStrings(v: unknown): string[] {
  if (typeof v === "string") return readText(v) ? [readText(v)!] : [];
  if (!Array.isArray(v)) return [];
  return v.map((x) => readText(x)).filter((x): x is string => !!x);
}

function readNutrients(src: unknown, label: string, ctx: Ctx): { values: NutrientValues; approximate: NutrientKey[] } {
  const values = emptyNutrients();
  const approximate: NutrientKey[] = [];
  if (!isObj(src)) return { values, approximate };
  for (const k of NUTRIENT_KEYS) {
    const raw = src[k] ?? src[k === "calories" ? "calories_kcal" : `${k}_g`];
    const r = readNum(raw, `${label} ${k}`, ctx, { int: k === "calories" });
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

function itemLine(it: Obj, ctx: Ctx): string | null {
  const name = readText(it.name);
  if (!name) return null;
  const meta = [readText(it.brand), readText(it.portion ?? it.portion_text)].filter(Boolean).join(", ");
  const { values } = readNutrients(it, `Item “${name}”`, ctx);
  const parts = [
    values.calories !== null ? `${values.calories} kcal` : null,
    values.protein !== null ? `P ${values.protein} g` : null,
    values.carbs !== null ? `C ${values.carbs} g` : null,
    values.fat !== null ? `F ${values.fat} g` : null,
    values.fiber !== null ? `Fiber ${values.fiber} g` : null,
  ].filter(Boolean);
  return `${name}${meta ? ` (${meta})` : ""}${parts.length ? `: ${parts.join(", ")}` : ""}`;
}

function readEntry(src: unknown, i: number, reportTime: string | null): ParsedEntry | null {
  if (!isObj(src)) return null;
  const ctx: Ctx = { issues: [] };
  const entryNumber = num(src.entry_number, "Entry number", ctx, { int: true, min: 1 });
  const time = readTime(src.time, `Entry ${entryNumber ?? i + 1}`, ctx) ?? reportTime;
  const mealLabel = readText(src.meal_label ?? src.meal_slot, 100);
  const mealCategory = readMealCategory(src.meal_category ?? src.meal_slot, mealLabel, time, ctx.issues);
  const items = (Array.isArray(src.items) ? src.items : []).filter(isObj);
  let mealName = readText(src.meal_name ?? src.meal_title ?? src.name, 300);
  let description = readText(src.description);
  const quantity = readText(src.quantity ?? src.portion, 200);
  const label = `Entry ${entryNumber ?? i + 1}${mealName ? ` (${mealName})` : ""}`;

  // Nutrients sit on the entry; older layouts nest them under "nutrition".
  const flat = readNutrients(src, label, ctx);
  const nested = readNutrients(src.nutrition, label, ctx);
  const values = emptyNutrients();
  for (const k of NUTRIENT_KEYS) values[k] = flat.values[k] ?? nested.values[k];
  const approxList = readStrings(src.approximate).map((s) => s.toLowerCase());
  const approximateFields = NUTRIENT_KEYS.filter(
    (k) => values[k] !== null && (approxList.includes(k) || flat.approximate.includes(k) || nested.approximate.includes(k)),
  );

  const itemNames = items.map((it) => readText(it.name)).filter((x): x is string => !!x);
  if (!mealName && itemNames.length) mealName = itemNames.join(" + ").slice(0, 300);
  if (!description && itemNames.length > 1) description = itemNames.join(", ");
  if (!mealName && mealLabel) {
    mealName = mealLabel;
    ctx.issues.push({ level: "warning", field: "mealName", message: "No meal name was given; the meal label is used." });
  }

  const noteParts: string[] = [];
  const lines = items.map((it) => itemLine(it, ctx)).filter((x): x is string => !!x);
  if (lines.length) noteParts.push(`Items: ${lines.join("; ")}`);
  const assumptions = readStrings(src.assumptions);
  if (assumptions.length) noteParts.push(`Assumptions: ${assumptions.join("; ")}`);

  const score = num(src.food_score ?? src.health_score, `${label} food score`, ctx, { min: 0, max: 100 });
  const brand = readText(src.brand, 100) ?? items.map((it) => readText(it.brand, 100)).find(Boolean) ?? detectBrand(mealName, description, quantity);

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
    notes: noteParts.length ? noteParts.join("\n") : null,
  };
}

/* ------------------------------------------------------- other sections */

function readActivity(src: unknown, ctx: Ctx): ParsedActivity | null {
  if (!isObj(src)) return null;
  // Accept both the flat layout and { actual, goal } pairs.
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
    const durationMin = num(w.duration_min, `${name} duration`, ctx, { max: 1440 });
    const distanceKm = num(w.distance_km, `${name} distance`, ctx, { max: 500 });
    return {
      key: `w${i}`,
      include: true,
      name,
      type: readWorkoutType(w.type, name, ctx),
      durationMin,
      distanceKm,
      calories: num(w.calories ?? w.calories_kcal, `${name} calories`, ctx, { int: true }),
      avgHeartRate: num(w.avg_heart_rate, `${name} heart rate`, ctx, { int: true, min: 20, max: 250 }),
      raw: JSON.stringify(w),
      startTime: readTime(w.start_time, `${name} start time`, ctx),
      exercises,
    };
  });
}

/** "2026-11-29" + "23:40" → ISO instant, for Asia/Kolkata only (the app's timezone). */
function istInstant(date: string, time: string): string {
  return new Date(`${date}T${time}:00+05:30`).toISOString();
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
  if (start && end && date && (!timezone || timezone === "Asia/Kolkata" || timezone === "IST")) {
    // The night before: the sleep ends on the report's date.
    endAt = istInstant(date, end);
    startAt = istInstant(start < end ? date : previousDay(date), start);
    if (durationMin === null) durationMin = Math.round((Date.parse(endAt) - Date.parse(startAt)) / 60000);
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
  if (blocks.length && schema && schema.toLowerCase() !== JSON_SCHEMA_ID) {
    issues.push({ level: "warning", message: `Schema “${schema}” is not ${JSON_SCHEMA_ID}; fields EVOLV does not know are ignored.` });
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
  if (isObj(src.weight)) {
    const w = num(src.weight.weight_kg, "Weight", ctx, { min: 20, max: 400 });
    if (w !== null && src.weight.measured_today === false) {
      issues.push({ level: "info", field: "weight", message: `Gemini marked ${w} kg as not measured today, so it is not offered as a weigh-in.` });
    } else {
      weightKg = w;
      weightTime = readTime(src.weight.time, "Weigh-in time", ctx);
    }
  } else if (typeof src.weight === "number" || typeof src.weight === "string") {
    weightKg = num(src.weight, "Weight", ctx, { min: 20, max: 400 });
  }

  // ---- entries
  const entries = (Array.isArray(src.entries) ? src.entries : [])
    .map((e, i) => readEntry(e, i, reportTime))
    .filter((e): e is ParsedEntry => !!e);
  const numbers = entries.map((e) => e.entryNumber).filter((n): n is number => n !== null);
  if (new Set(numbers).size !== numbers.length) {
    issues.push({ level: "warning", message: "Two entries share an entry_number; only one of them can be updated by later corrections." });
  }

  // ---- totals (Gemini's running total for the whole day)
  const totals = isObj(src.day_totals) ? src.day_totals : {};
  const reportedTotals = readNutrients(totals.consumed, "Day total", ctx).values;
  const reportedTargets = readNutrients(totals.targets, "Target", ctx).values;
  // "0 kcal from 0 entries" means nothing was logged, not that zero was eaten.
  const entriesCount = num(totals.entries_count, "Entry count", ctx, { int: true });
  if (entriesCount === 0 || (!entries.length && NUTRIENT_KEYS.every((k) => !reportedTotals[k]))) {
    for (const k of NUTRIENT_KEYS) if (reportedTotals[k] === 0) reportedTotals[k] = null;
  }

  // ---- energy balance
  const eb = isObj(src.energy_balance) ? src.energy_balance : {};
  const netKcal = num(eb.net_kcal, "Net energy balance", ctx, { int: true, allowNegative: true });
  const tdee = num(eb.estimated_tdee_kcal, "Estimated TDEE", ctx, { int: true, max: 10000 });
  const ebText =
    readText(eb.text) ??
    (netKcal !== null || tdee !== null
      ? [netKcal !== null ? `Net ${netKcal > 0 ? "+" : ""}${netKcal} kcal (${netKcal < 0 ? "deficit" : netKcal > 0 ? "surplus" : "maintenance"})` : null, tdee !== null ? `TDEE ~${tdee} kcal` : null]
          .filter(Boolean)
          .join(", ")
      : null);

  // ---- notes
  const notes = [...readStrings(src.notes), ...readStrings(src.next_steps).map((s) => `Next: ${s}`)];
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
    estimatedTdeeKcal: tdee,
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
    energyBalanceText: ebText,
    energyBalanceKcal: netKcal,
    notes,
    uncertainties,
    ignored,
    unrecognized: [],
    issues,
    format: "json",
    reportType,
    totalsScope: "day",
    extras,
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
