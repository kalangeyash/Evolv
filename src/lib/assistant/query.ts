/**
 * Deterministic natural-language query parser (V3, Phase 10).
 *
 * text → normalise → date range → metric → intent → validated StructuredQuery.
 * The output is a closed, allowlisted shape; free text never reaches a
 * database. Unknown questions return "unsupported" with examples.
 */
import type { ISODate } from "@/lib/db/types";
import { fromISODate, monthBounds, shiftDate, weekBounds } from "@/lib/utils/dates";
import { editDistance } from "@/lib/nutrition/search";

export const METRICS = ["calories", "protein", "carbs", "fat", "fiber", "steps", "weight", "sleep", "activeEnergy", "exerciseMinutes", "workouts"] as const;
export type Metric = (typeof METRICS)[number];

export const METRIC_LABEL: Record<Metric, string> = {
  calories: "calories", protein: "protein", carbs: "carbs", fat: "fat", fiber: "fiber", steps: "steps", weight: "weight", sleep: "sleep",
  activeEnergy: "active energy", exerciseMinutes: "exercise minutes", workouts: "workouts",
};

const SYNONYMS: [Metric, string[]][] = [
  ["protein", ["protein", "proteins", "prot"]],
  ["carbs", ["carbs", "carb", "carbohydrates", "carbohydrate"]],
  ["fat", ["fat", "fats"]],
  ["fiber", ["fiber", "fibre"]],
  ["calories", ["calories", "calorie", "kcal", "cals", "energy intake"]],
  ["steps", ["steps", "step", "walk", "walked", "walking"]],
  ["weight", ["weight", "weigh", "weighed", "bodyweight", "scale"]],
  ["sleep", ["sleep", "slept", "sleeping"]],
  ["activeEnergy", ["active energy", "active calories", "burned", "burnt", "move calories"]],
  ["exerciseMinutes", ["exercise minutes", "exercise time"]],
  ["workouts", ["workouts", "workout", "sessions", "session", "trained", "train", "training", "gym"]],
  // Generic eating words mean calories only when no specific metric is named.
  ["calories", ["intake", "eat", "ate", "eaten", "food"]],
];

export type Intent =
  | "total" | "average" | "extreme" | "count-workouts" | "best-lift" | "strength-trend" | "weight-change" | "top-foods"
  | "compare" | "last-trained" | "target-met" | "longest-workout" | "missed-weekday" | "progress";

export interface DateRange {
  start: ISODate;
  end: ISODate;
  label: string;
}

export interface StructuredQuery {
  intent: Intent;
  metric: Metric | null;
  range: DateRange;
  compareTo: DateRange | null;
  /** For extreme: highest or lowest. */
  direction: "max" | "min" | null;
  /** Exercise or muscle name for lift / last-trained questions. */
  subject: string | null;
}

export type ParseResult =
  | { kind: "query"; query: StructuredQuery; explicitRange: boolean }
  | { kind: "clarify"; message: string; options: string[]; partial: Partial<StructuredQuery> }
  | { kind: "unsupported"; message: string; examples: string[] };

export const EXAMPLES = [
  "How much protein did I eat yesterday?",
  "What was my average calorie intake last month?",
  "Which day did I walk the most this month?",
  "How many workouts did I complete this month?",
  "What is my best bench press?",
  "Am I getting stronger?",
  "How has my weight changed in 30 days?",
  "Which foods contribute the most calories?",
  "Compare this week with last week",
  "When did I last train legs?",
  "Have I met my protein target this week?",
  "Show my progress since January",
  "What was my longest workout?",
  "Which day of the week do I usually miss workouts?",
];

export function normalizeQuery(s: string): string {
  return s.toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9\s-]/g, " ").replace(/\s+/g, " ").trim();
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const MONTH_SHORT = MONTHS.map((m) => m.slice(0, 3));

const range = (start: ISODate, end: ISODate, label: string): DateRange => ({ start, end, label });

/** Extract a date range. Returns null when the text names none. */
export function extractRange(text: string, today: ISODate): { range: DateRange; matched: string } | null {
  const t = text;
  const tries: [RegExp, (m: RegExpMatchArray) => DateRange | null][] = [
    [/\b(\d{4}-\d{2}-\d{2})\b/, (m) => (m[1] <= today ? range(m[1], m[1], m[1]) : null)],
    [/\btoday\b/, () => range(today, today, "today")],
    [/\byesterday\b/, () => range(shiftDate(today, -1), shiftDate(today, -1), "yesterday")],
    [/\b(last|past|previous|in the last|in the past|over the last)\s+(\d{1,3})\s+(day|days|week|weeks|month|months)\b/, (m) => {
      const n = Number(m[2]);
      const days = m[3].startsWith("day") ? n : m[3].startsWith("week") ? n * 7 : n * 30;
      return range(shiftDate(today, -(days - 1)), today, `the last ${n} ${m[3]}`);
    }],
    [/\bin\s+(\d{1,3})\s+(days|weeks|months)\b/, (m) => {
      const n = Number(m[1]);
      const days = m[2] === "days" ? n : m[2] === "weeks" ? n * 7 : n * 30;
      return range(shiftDate(today, -(days - 1)), today, `the last ${n} ${m[2]}`);
    }],
    [/\bthis week\b/, () => range(weekBounds(today).start, today, "this week")],
    [/\blast week\b/, () => { const w = weekBounds(shiftDate(weekBounds(today).start, -1)); return range(w.start, w.end, "last week"); }],
    [/\bthis month\b/, () => range(monthBounds(today).start, today, "this month")],
    [/\blast month\b/, () => { const m = monthBounds(shiftDate(monthBounds(today).start, -1)); return range(m.start, m.end, "last month"); }],
    [/\bthis year\b/, () => range(`${today.slice(0, 4)}-01-01`, today, "this year")],
    [/\blast year\b/, () => { const y = Number(today.slice(0, 4)) - 1; return range(`${y}-01-01`, `${y}-12-31`, "last year"); }],
    [/\bsince\s+([a-z]+)\b/, (m) => {
      const i = MONTHS.indexOf(m[1]) >= 0 ? MONTHS.indexOf(m[1]) : MONTH_SHORT.indexOf(m[1].slice(0, 3));
      if (i < 0 || (m[1].length > 3 && !MONTHS[i].startsWith(m[1]))) return null;
      let y = Number(today.slice(0, 4));
      if (i + 1 > Number(today.slice(5, 7))) y -= 1;
      const start = `${y}-${String(i + 1).padStart(2, "0")}-01`;
      return range(start, today, `since ${MONTHS[i][0].toUpperCase()}${MONTHS[i].slice(1)} ${y}`);
    }],
  ];
  for (const [re, f] of tries) {
    const m = t.match(re);
    if (m) {
      const r = f(m);
      if (r) return { range: r, matched: m[0] };
    }
  }
  return null;
}

export function extractMetric(text: string): Metric | null {
  for (const [metric, words] of SYNONYMS) {
    for (const w of words) if (new RegExp(`\\b${w}\\b`).test(text)) return metric;
  }
  // Typos: "protien", "calroies".
  for (const token of text.split(" ")) {
    if (token.length < 5) continue;
    for (const [metric, words] of SYNONYMS) for (const w of words) if (!w.includes(" ") && w.length >= 5 && editDistance(token, w, 2) <= 2) return metric;
  }
  return null;
}

const MUSCLE_WORDS = ["legs", "leg", "chest", "back", "shoulders", "shoulder", "arms", "arm", "biceps", "triceps", "core", "abs", "glutes", "calves", "hamstrings", "quads"];

function extractSubject(text: string, after: RegExp): string | null {
  const m = text.match(after);
  if (!m) return null;
  const rest = text.slice((m.index ?? 0) + m[0].length).replace(/\b(this|last|in|since|on|ever|so far|today|yesterday|week|month|year|the|my|\d+ days?)\b.*$/, "").trim();
  return rest || null;
}

export function parseQuery(raw: string, today: ISODate, previous: StructuredQuery | null = null): ParseResult {
  const text = normalizeQuery(raw);
  if (!text) return { kind: "unsupported", message: "Ask a question about your logged data.", examples: EXAMPLES.slice(0, 6) };
  const found = extractRange(text, today);
  const metric = extractMetric(text);
  const q = (intent: Intent, defaults: { range: DateRange; metric?: Metric | null; direction?: "max" | "min" | null; subject?: string | null; compareTo?: DateRange | null }): ParseResult => ({
    kind: "query",
    explicitRange: !!found,
    query: { intent, metric: defaults.metric ?? metric, range: found?.range ?? defaults.range, compareTo: defaults.compareTo ?? null, direction: defaults.direction ?? null, subject: defaults.subject ?? null },
  });
  const last7 = range(shiftDate(today, -6), today, "the last 7 days");
  const last30 = range(shiftDate(today, -29), today, "the last 30 days");
  const allTime = range("1970-01-01", today, "all time");
  const has = (re: RegExp) => re.test(text);

  // Follow-ups reuse the previous question: "and last week?", "what about carbs?"
  if (previous && (has(/^(and|what about|how about|same for|and for)\b/) || (text.split(" ").length <= 3 && (found || metric)))) {
    return { kind: "query", explicitRange: !!found, query: { ...previous, range: found?.range ?? previous.range, metric: metric ?? previous.metric } };
  }

  if (has(/\b(compare|versus|vs)\b/)) {
    const thisW = range(weekBounds(today).start, today, "this week");
    const lw = weekBounds(shiftDate(weekBounds(today).start, -1));
    const lastW = range(lw.start, lw.end, "last week");
    if (has(/month/)) {
      const lm = monthBounds(shiftDate(monthBounds(today).start, -1));
      return q("compare", { range: range(monthBounds(today).start, today, "this month"), compareTo: range(lm.start, lm.end, "last month"), metric: metric ?? null });
    }
    return { kind: "query", explicitRange: true, query: { intent: "compare", metric, range: thisW, compareTo: lastW, direction: null, subject: null } };
  }
  if (has(/\b(best|heaviest|max|maximum|pr|personal record|record)\b/) && !has(/\bday\b/) && !metric) {
    const subject = extractSubject(text, /\b(best|heaviest|max|maximum|pr|personal record|record)\b( on| for| in)?/);
    if (!subject) return { kind: "clarify", message: "Which exercise?", options: ["Bench press", "Squat", "Deadlift"], partial: { intent: "best-lift" } };
    return q("best-lift", { range: allTime, subject });
  }
  if (has(/\b(getting stronger|stronger|strength (trend|progress)|progressing)\b/)) return q("strength-trend", { range: range(shiftDate(today, -55), today, "the last 8 weeks") });
  if (has(/\bwhen did i last\b|\blast time i\b/)) {
    const subject = extractSubject(text, /\b(when did i last|last time i)\s+(train|trained|do|did|work|worked|hit)( out)?\b/) ?? MUSCLE_WORDS.find((w) => text.includes(w)) ?? null;
    return q("last-trained", { range: allTime, subject, metric: "workouts" });
  }
  if (has(/\blongest (workout|session|training)\b/)) return q("longest-workout", { range: allTime, metric: "workouts" });
  if (has(/\b(which|what) day\b.*\b(miss|skip|missed|skipped)\b|\busually miss\b/)) return q("missed-weekday", { range: range(shiftDate(today, -83), today, "the last 12 weeks"), metric: "workouts" });
  if (has(/\bhow many (workouts|sessions|times did i (train|work out|go to the gym))\b|\bworkouts did i\b/)) return q("count-workouts", { range: last30, metric: "workouts" });
  if (has(/\b(which|what|top) foods?\b|\bfoods? (contribute|give)\b|\bmost .* from\b/)) return q("top-foods", { range: last30, metric: metric === "workouts" || metric === "steps" ? "calories" : metric ?? "calories" });
  if (has(/\b(met|meet|hit|reach|reached|achieve|achieved)\b.*\b(target|goal)s?\b/)) {
    if (!metric) return { kind: "clarify", message: "Which target?", options: ["Calories", "Protein", "Fiber", "Steps"], partial: { intent: "target-met" } };
    return q("target-met", { range: range(weekBounds(today).start, today, "this week") });
  }
  if (has(/\bprogress\b/) && !metric) return q("progress", { range: last30 });
  if (metric === "weight" && has(/\b(chang|trend|progress|lost|gained|going|moved)/)) return q("weight-change", { range: last30 });
  if (has(/\b(which|what) day\b|\b(most|least|highest|lowest|biggest|best)\b.*\bday\b|\bday\b.*\b(most|least|highest|lowest)\b|\bwalk the most\b|\bwalked the most\b/)) {
    if (!metric) return { kind: "clarify", message: "Highest or lowest of what?", options: ["Steps", "Calories", "Protein", "Sleep"], partial: { intent: "extreme" } };
    return q("extreme", { range: last30, direction: has(/\b(least|lowest|fewest)\b/) ? "min" : "max" });
  }
  if (has(/\b(average|avg|mean|typical|usually|per day|daily)\b/)) {
    if (!metric) return { kind: "clarify", message: "Average of what?", options: ["Calories", "Protein", "Steps", "Sleep"], partial: { intent: "average" } };
    return q("average", { range: last7 });
  }
  if (metric === "weight") return q("weight-change", { range: last30 });
  if (metric && has(/\b(how much|how many|total|logged|did i|have i|my)\b/)) return q("total", { range: range(today, today, "today") });
  if (metric === "workouts") return q("count-workouts", { range: last30 });
  if (metric) return q(found ? "total" : "average", { range: found ? found.range : last7 });
  return { kind: "unsupported", message: "I can answer questions about your logged food, activity, weight, sleep and workouts. Try one of these:", examples: EXAMPLES.slice(0, 8) };
}

export const weekdayName = (d: number) => ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][d];
export const dayOfWeek = (d: ISODate) => fromISODate(d).getDay();
