/**
 * Answers a StructuredQuery from records already loaded for the signed-in
 * user. Every number comes from the domain layer; templates only phrase it.
 */
import type { ActivityEntry, FoodEntry, GoalVersion, ISODate, NutrientKey, WorkoutExercise, WorkoutSession, WorkoutSet } from "@/lib/db/types";
import type { DayNutrition } from "@/lib/analytics/nutrition";
import { periodNutrition } from "@/lib/analytics/nutrition";
import type { DailyWeight } from "@/lib/analytics/body";
import { estimateOneRepMax } from "@/lib/analytics/workouts";
import { weightTrend } from "@/lib/body/adaptive";
import { personalRecords } from "@/lib/training/analytics";
import { matchExercise, MUSCLE_GROUP_OF } from "@/lib/training/library";
import type { SleepNight } from "@/lib/recovery/sleep-insights";
import { normalizeText } from "@/lib/nutrition/search";
import { dateRange, daysBetween } from "@/lib/utils/dates";
import { dayOfWeek, METRIC_LABEL, weekdayName, type Metric, type StructuredQuery } from "./query";

export interface AssistantData {
  today: ISODate;
  nutrition: DayNutrition[];
  food: FoodEntry[];
  goals: GoalVersion[];
  activity: ActivityEntry[];
  weights: DailyWeight[];
  sessions: WorkoutSession[];
  exercises: WorkoutExercise[];
  sets: WorkoutSet[];
  sleep: SleepNight[];
  calorieTolerancePct: number;
}

export interface Answer {
  text: string;
  table: { columns: string[]; rows: (string | number)[][] } | null;
  chart: { kind: "bar" | "line"; unit: string; points: { label: string; value: number }[] } | null;
  links: { label: string; href: string }[];
  /** True when the answer could not be computed from the data (no records, etc.). */
  empty: boolean;
}

const NUTRIENTS: Metric[] = ["calories", "protein", "carbs", "fat", "fiber"];
const UNIT: Record<Metric, string> = { calories: "kcal", protein: "g", carbs: "g", fat: "g", fiber: "g", steps: "steps", weight: "kg", sleep: "h", activeEnergy: "kcal", exerciseMinutes: "min", workouts: "sessions" };
const HREF: Record<Metric, string> = { calories: "/nutrition/", protein: "/nutrition/", carbs: "/nutrition/", fat: "/nutrition/", fiber: "/nutrition/", steps: "/activity/", weight: "/body/", sleep: "/sleep/", activeEnergy: "/activity/", exerciseMinutes: "/activity/", workouts: "/workouts/" };

const fmt = (v: number, dp = 0) => v.toLocaleString("en-IN", { maximumFractionDigits: dp, minimumFractionDigits: 0 });
const withUnit = (v: number, m: Metric) => (m === "sleep" ? `${fmt(v / 60, 1)} h` : `${fmt(v, m === "weight" ? 1 : m === "protein" || m === "fiber" ? 1 : 0)} ${UNIT[m]}`);
const empty = (text: string, links: Answer["links"] = []): Answer => ({ text, table: null, chart: null, links, empty: true });
const answer = (text: string, more: Partial<Answer> = {}): Answer => ({ text, table: null, chart: null, links: [], empty: false, ...more });
const inRange = (d: ISODate, q: { start: ISODate; end: ISODate }) => d >= q.start && d <= q.end;

/** Daily values of a metric in a range; days without data are absent (never zero). */
export function dailyValues(data: AssistantData, metric: Metric, r: { start: ISODate; end: ISODate }): { date: ISODate; value: number; partial: boolean }[] {
  if (NUTRIENTS.includes(metric)) {
    const k = metric as NutrientKey;
    return data.nutrition.filter((d) => inRange(d.date, r) && d.logged && d.totals[k] !== null).map((d) => ({ date: d.date, value: d.totals[k]!, partial: !d.complete[k] }));
  }
  if (metric === "steps" || metric === "activeEnergy" || metric === "exerciseMinutes") {
    const f = metric === "steps" ? "steps" : metric === "activeEnergy" ? "moveCalories" : "exerciseMinutes";
    return data.activity.filter((a) => inRange(a.date, r) && a[f] !== null).map((a) => ({ date: a.date, value: a[f]!, partial: false }));
  }
  if (metric === "weight") return data.weights.filter((w) => inRange(w.date, r)).map((w) => ({ date: w.date, value: w.weightKg, partial: false }));
  if (metric === "sleep") return data.sleep.filter((s) => inRange(s.date, r)).map((s) => ({ date: s.date, value: s.asleepMin, partial: false }));
  if (metric === "workouts") {
    const by = new Map<ISODate, number>();
    for (const s of data.sessions) if (inRange(s.date, r)) by.set(s.date, (by.get(s.date) ?? 0) + 1);
    return [...by.entries()].map(([date, value]) => ({ date, value, partial: false }));
  }
  return [];
}

function averageOf(data: AssistantData, metric: Metric, r: { start: ISODate; end: ISODate }) {
  const vals = dailyValues(data, metric, r);
  const complete = vals.filter((v) => !v.partial);
  if (!complete.length) return null;
  return { mean: complete.reduce((a, v) => a + v.value, 0) / complete.length, n: complete.length, partial: vals.length - complete.length, days: daysBetween(r.start, r.end) + 1 };
}

export function answerQuery(q: StructuredQuery, data: AssistantData): Answer {
  const m = q.metric;
  const label = q.range.label;
  const rng = { start: q.range.start, end: q.range.end > data.today ? data.today : q.range.end };
  switch (q.intent) {
    case "total": {
      if (!m) return empty("Which metric?");
      const vals = dailyValues(data, m, rng);
      if (!vals.length) return empty(`No ${METRIC_LABEL[m]} logged ${label}.`, [{ label: "Open the journal", href: "/journal/" }]);
      if (m === "weight" || m === "sleep") return answerQuery({ ...q, intent: "average" }, data);
      const total = vals.reduce((a, v) => a + v.value, 0);
      const partial = vals.some((v) => v.partial);
      const single = rng.start === rng.end;
      const of = m === "calories" || m === "steps" ? "" : ` of ${METRIC_LABEL[m]}`;
      const text = single
        ? `${label[0].toUpperCase()}${label.slice(1)}: ${partial ? "at least " : ""}${withUnit(total, m)}${of}${partial ? " (some entries have no value)" : ""}.`
        : `${partial ? "At least " : ""}${withUnit(total, m)}${of} ${label}, across ${vals.length} logged day${vals.length === 1 ? "" : "s"} (average ${withUnit(total / vals.length, m)} per logged day).`;
      return answer(text, { chart: single ? null : { kind: "bar", unit: UNIT[m], points: vals.map((v) => ({ label: v.date, value: Math.round(v.value) })) }, links: [{ label: "See details", href: HREF[m] }] });
    }
    case "average": {
      if (!m) return empty("Average of what?");
      const a = averageOf(data, m, rng);
      if (!a) return empty(`No complete ${METRIC_LABEL[m]} records ${label}.`);
      const note = a.partial ? ` ${a.partial} partial day${a.partial === 1 ? " was" : "s were"} left out.` : "";
      return answer(`Average ${METRIC_LABEL[m]} ${label}: ${withUnit(a.mean, m)} per day, from ${a.n} of ${a.days} days with complete data.${note}`, {
        chart: { kind: m === "weight" ? "line" : "bar", unit: UNIT[m], points: dailyValues(data, m, rng).map((v) => ({ label: v.date, value: Math.round(v.value * 10) / 10 })) },
        links: [{ label: "See details", href: HREF[m] }],
      });
    }
    case "extreme": {
      if (!m) return empty("Which metric?");
      const vals = dailyValues(data, m, rng).filter((v) => !v.partial);
      if (!vals.length) return empty(`No complete ${METRIC_LABEL[m]} records ${label}.`);
      const pick = [...vals].sort((a, b) => (q.direction === "min" ? a.value - b.value : b.value - a.value))[0];
      const top = [...vals].sort((a, b) => (q.direction === "min" ? a.value - b.value : b.value - a.value)).slice(0, 5);
      return answer(`${q.direction === "min" ? "Lowest" : "Highest"} ${METRIC_LABEL[m]} ${label}: ${withUnit(pick.value, m)} on ${pick.date} (${weekdayName(dayOfWeek(pick.date))}).`, {
        table: { columns: ["Date", METRIC_LABEL[m]], rows: top.map((v) => [v.date, m === "sleep" ? fmt(v.value / 60, 1) : fmt(v.value, 1)]) },
        links: [{ label: `Open ${pick.date}`, href: `/journal/?date=${pick.date}` }],
      });
    }
    case "count-workouts": {
      const ss = data.sessions.filter((s) => inRange(s.date, rng));
      if (!ss.length) return empty(`No workouts logged ${label}.`, [{ label: "Workouts", href: "/workouts/" }]);
      const strength = ss.filter((s) => s.type === "strength").length;
      const mins = ss.map((s) => s.durationMin).filter((v): v is number => v !== null);
      return answer(`${ss.length} workout${ss.length === 1 ? "" : "s"} ${label} (${strength} strength), on ${new Set(ss.map((s) => s.date)).size} days${mins.length ? `, ${fmt(mins.reduce((a, b) => a + b, 0))} minutes in total` : ""}.`, {
        table: { columns: ["Date", "Workout", "Minutes"], rows: ss.slice(-10).map((s) => [s.date, s.name, s.durationMin ?? "—"]) },
        links: [{ label: "Workouts", href: "/workouts/" }],
      });
    }
    case "best-lift": {
      const subject = q.subject ?? "";
      const guide = matchExercise(subject);
      const name = guide?.name ?? subject;
      const prs = personalRecords(name, data.sessions.filter((s) => s.date <= data.today), data.exercises, data.sets);
      if (!prs.length) return empty(`No sets of ${name} with load and reps logged yet.`);
      const e = prs.filter((p) => p.kind === "e1rm").pop();
      const w = prs.filter((p) => p.kind === "weight").pop();
      return answer(`Best ${name}: heaviest ${w?.value ?? "—"} kg (${w?.date ?? "—"})${e ? `; best estimated 1RM ${e.value} kg (${e.date}, Epley formula)` : ""}.`, {
        table: { columns: ["Date", "Record"], rows: prs.slice(-8).map((p) => [p.date, p.detail]) },
        links: [{ label: "Workouts", href: "/workouts/" }],
      });
    }
    case "strength-trend": {
      const ss = data.sessions.filter((s) => inRange(s.date, rng));
      const ids = new Set(ss.map((s) => s.id));
      const mid = dateRange(rng.start, rng.end)[Math.floor((daysBetween(rng.start, rng.end) + 1) / 2)];
      const dateOf = new Map(ss.map((s) => [s.id, s.date]));
      const byEx = new Map<string, { early: number; late: number; name: string }>();
      for (const st of data.sets) {
        if (!ids.has(st.sessionId)) continue;
        const ex = data.exercises.find((e) => e.id === st.workoutExerciseId);
        const e1 = estimateOneRepMax(st.weightKg, st.reps);
        if (!ex || e1 === null) continue;
        const key = matchExercise(ex.name)?.id ?? normalizeText(ex.name);
        const cur = byEx.get(key) ?? { early: 0, late: 0, name: matchExercise(ex.name)?.name ?? ex.name };
        if (dateOf.get(st.sessionId)! < mid) cur.early = Math.max(cur.early, e1);
        else cur.late = Math.max(cur.late, e1);
        byEx.set(key, cur);
      }
      const rows = [...byEx.values()].filter((v) => v.early > 0 && v.late > 0).map((v) => ({ ...v, pct: ((v.late - v.early) / v.early) * 100 }));
      if (!rows.length) return empty(`Not enough repeated lifts ${label} to compare. Log the same exercises in both halves of the period.`);
      const up = rows.filter((r) => r.pct > 1).length;
      const down = rows.filter((r) => r.pct < -1).length;
      const verdict = up > down ? "Yes, mostly" : down > up ? "Not at the moment" : "Holding steady";
      return answer(`${verdict}: ${up} of ${rows.length} lifts improved their best estimated 1RM ${label} (first half vs second half), ${down} declined.`, {
        table: { columns: ["Exercise", "Earlier e1RM", "Recent e1RM", "Change"], rows: rows.map((r) => [r.name, fmt(r.early, 1), fmt(r.late, 1), `${r.pct >= 0 ? "+" : ""}${fmt(r.pct, 1)}%`]) },
        links: [{ label: "Workouts", href: "/workouts/" }],
      });
    }
    case "weight-change": {
      const t = weightTrend(data.weights, rng.start, rng.end);
      const vals = data.weights.filter((w) => inRange(w.date, rng));
      if (vals.length < 2) return empty(`Not enough weigh-ins ${label} (need at least 2).`, [{ label: "Body", href: "/body/" }]);
      const first = vals[0];
      const last = vals[vals.length - 1];
      const ch = last.weightKg - first.weightKg;
      const trend = t ? ` The trend is ${t.kgPerWeek >= 0 ? "+" : ""}${t.kgPerWeek} kg/week (90% range ${t.low} to ${t.high}).` : "";
      return answer(`From ${fmt(first.weightKg, 1)} kg on ${first.date} to ${fmt(last.weightKg, 1)} kg on ${last.date}: ${ch >= 0 ? "+" : ""}${fmt(ch, 1)} kg ${label}.${trend}`, {
        chart: { kind: "line", unit: "kg", points: vals.map((v) => ({ label: v.date, value: v.weightKg })) },
        links: [{ label: "Body", href: "/body/" }],
      });
    }
    case "top-foods": {
      const metric = (m && NUTRIENTS.includes(m) ? m : "calories") as NutrientKey;
      const by = new Map<string, { name: string; total: number; count: number }>();
      let sum = 0;
      for (const f of data.food) {
        if (!inRange(f.date, rng) || f[metric] === null) continue;
        const key = normalizeText(f.mealName);
        const cur = by.get(key) ?? { name: f.mealName, total: 0, count: 0 };
        cur.total += f[metric]!;
        cur.count++;
        sum += f[metric]!;
        by.set(key, cur);
      }
      if (!sum) return empty(`No foods with ${metric} values ${label}.`);
      const top = [...by.values()].sort((a, b) => b.total - a.total).slice(0, 8);
      return answer(`Top source of ${metric} ${label}: ${top[0].name}, ${fmt((top[0].total / sum) * 100)}% (${withUnit(top[0].total, metric as Metric)} over ${top[0].count} entries).`, {
        table: { columns: ["Food", `Total ${UNIT[metric as Metric]}`, "Share", "Entries"], rows: top.map((t) => [t.name, fmt(t.total), `${fmt((t.total / sum) * 100)}%`, t.count]) },
        chart: { kind: "bar", unit: UNIT[metric as Metric], points: top.map((t) => ({ label: t.name, value: Math.round(t.total) })) },
        links: [{ label: "Nutrition", href: "/nutrition/" }],
      });
    }
    case "compare": {
      const b = q.compareTo!;
      const metrics: Metric[] = m ? [m] : ["calories", "protein", "steps", "sleep", "workouts"];
      const rows: (string | number)[][] = [];
      for (const k of metrics) {
        if (k === "workouts") {
          const a1 = data.sessions.filter((s) => inRange(s.date, rng)).length;
          const b1 = data.sessions.filter((s) => inRange(s.date, b)).length;
          rows.push(["Workouts", a1, b1, a1 - b1]);
          continue;
        }
        const a1 = averageOf(data, k, rng);
        const b1 = averageOf(data, k, b);
        if (!a1 && !b1) continue;
        const show = (v: { mean: number } | null) => (v ? (k === "sleep" ? fmt(v.mean / 60, 1) : fmt(v.mean, 1)) : "—");
        rows.push([`${METRIC_LABEL[k]} (avg/day${k === "sleep" ? ", h" : ""})`, show(a1), show(b1), a1 && b1 ? (k === "sleep" ? fmt((a1.mean - b1.mean) / 60, 1) : fmt(a1.mean - b1.mean, 1)) : "—"]);
      }
      if (!rows.length) return empty(`No data to compare for ${q.range.label} and ${b.label}.`);
      return answer(`${q.range.label[0].toUpperCase()}${q.range.label.slice(1)} compared with ${b.label} (averages use complete days only).`, {
        table: { columns: ["Metric", q.range.label, b.label, "Difference"], rows },
      });
    }
    case "last-trained": {
      const subject = (q.subject ?? "").toLowerCase();
      if (!subject) return empty("Which exercise or muscle group?");
      const groupWord: Record<string, string> = { leg: "Legs", legs: "Legs", chest: "Chest", back: "Back", shoulder: "Shoulders", shoulders: "Shoulders", arm: "Arms", arms: "Arms", biceps: "Arms", triceps: "Arms", core: "Core", abs: "Core", glutes: "Legs", calves: "Legs", hamstrings: "Legs", quads: "Legs" };
      const group = groupWord[subject] ?? null;
      const guide = group ? null : matchExercise(subject);
      const dateOf = new Map(data.sessions.filter((s) => s.date <= data.today).map((s) => [s.id, s.date]));
      const hits = data.exercises.filter((e) => {
        if (!dateOf.has(e.sessionId)) return false;
        const g = matchExercise(e.name);
        if (group) return (g ? g.primary.some((mm) => MUSCLE_GROUP_OF[mm] === group) : false) || e.muscleGroup === group;
        return guide ? g?.id === guide.id : normalizeText(e.name).includes(normalizeText(subject));
      }).map((e) => ({ date: dateOf.get(e.sessionId)!, name: e.name }));
      if (!hits.length) return empty(`No ${group ?? guide?.name ?? subject} training found in your workouts.`);
      const latest = hits.sort((a, b) => b.date.localeCompare(a.date))[0];
      const ago = daysBetween(latest.date, data.today);
      return answer(`Last ${group ? `${group.toLowerCase()} session` : latest.name}: ${latest.date} (${ago === 0 ? "today" : ago === 1 ? "yesterday" : `${ago} days ago`})${group ? `, including ${latest.name}` : ""}.`, {
        links: [{ label: "Workouts", href: "/workouts/" }],
      });
    }
    case "target-met": {
      if (!m) return empty("Which target?");
      if (NUTRIENTS.includes(m)) {
        const days = data.nutrition.filter((d) => inRange(d.date, rng));
        const p = periodNutrition(days, data.goals, data.calorieTolerancePct);
        const t = p.targetMetDays[m as NutrientKey];
        if (!t.of) return empty(`No complete ${m} days ${label} to check.`);
        return answer(`${m[0].toUpperCase()}${m.slice(1)} target met on ${t.met} of ${t.of} complete days ${label}, judged against the target in force each day.`, { links: [{ label: "Nutrition", href: "/nutrition/" }] });
      }
      if (m === "steps") {
        const vals = data.activity.filter((a) => inRange(a.date, rng) && a.steps !== null);
        const withGoal = vals.map((a) => ({ a, goal: data.goals.filter((g) => g.effectiveFrom <= a.date).sort((x, y) => y.effectiveFrom.localeCompare(x.effectiveFrom))[0]?.steps ?? null })).filter((x) => x.goal !== null);
        if (!withGoal.length) return empty("No step target set for this period.");
        const met = withGoal.filter((x) => x.a.steps! >= x.goal!).length;
        return answer(`Step target met on ${met} of ${withGoal.length} days ${label}.`, { links: [{ label: "Activity", href: "/activity/" }] });
      }
      return empty(`There is no ${METRIC_LABEL[m]} target to check.`);
    }
    case "longest-workout": {
      const ss = data.sessions.filter((s) => s.date <= data.today && s.durationMin !== null);
      if (!ss.length) return empty("No workouts with a duration logged.");
      const top = [...ss].sort((a, b) => b.durationMin! - a.durationMin!).slice(0, 5);
      return answer(`Longest workout: ${top[0].name}, ${top[0].durationMin} minutes on ${top[0].date}.`, {
        table: { columns: ["Date", "Workout", "Minutes"], rows: top.map((s) => [s.date, s.name, s.durationMin!]) },
        links: [{ label: "Workouts", href: "/workouts/" }],
      });
    }
    case "missed-weekday": {
      const ss = data.sessions.filter((s) => inRange(s.date, rng));
      if (ss.length < 6) return empty(`Too few workouts ${label} to see a weekly pattern (need 6, have ${ss.length}).`);
      const counts = Array.from({ length: 7 }, () => 0);
      for (const d of new Set(ss.map((s) => s.date))) counts[dayOfWeek(d)]++;
      const order = [1, 2, 3, 4, 5, 6, 0];
      const trained = order.filter((d) => counts[d] > 0);
      const least = [...trained].sort((a, b) => counts[a] - counts[b])[0];
      const never = order.filter((d) => counts[d] === 0).map(weekdayName);
      return answer(`${label[0].toUpperCase()}${label.slice(1)}: of the days you train, ${weekdayName(least)} is the least frequent (${counts[least]} times).${never.length ? ` No workouts on ${never.join(", ")}.` : ""} This counts days with a logged workout; without a plan, EVOLV cannot tell a missed day from a rest day.`, {
        chart: { kind: "bar", unit: "days", points: order.map((d) => ({ label: weekdayName(d).slice(0, 3), value: counts[d] })) },
      });
    }
    case "progress": {
      const parts: string[] = [];
      const w = data.weights.filter((x) => inRange(x.date, rng));
      if (w.length >= 2) parts.push(`weight ${fmt(w[0].weightKg, 1)} → ${fmt(w[w.length - 1].weightKg, 1)} kg`);
      const cal = averageOf(data, "calories", rng);
      if (cal) parts.push(`average intake ${fmt(cal.mean)} kcal on ${cal.n} complete days`);
      const pro = averageOf(data, "protein", rng);
      if (pro) parts.push(`average protein ${fmt(pro.mean, 1)} g`);
      const ws = data.sessions.filter((s) => inRange(s.date, rng)).length;
      if (ws) parts.push(`${ws} workouts`);
      const st = averageOf(data, "steps", rng);
      if (st) parts.push(`average ${fmt(st.mean)} steps`);
      if (!parts.length) return empty(`No records ${label}.`);
      return answer(`Progress ${label}: ${parts.join("; ")}.`, { links: [{ label: "Progress", href: "/progress/" }, { label: "Reports", href: "/reports/" }] });
    }
  }
}
