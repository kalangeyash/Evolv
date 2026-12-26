import { describe, expect, it } from "vitest";
import { nutritionSeries } from "@/lib/analytics/nutrition";
import { dateRange } from "@/lib/utils/dates";
import { activity, exercise, food, goal, session, set, weight } from "@/test/builders";
import { answerQuery, type AssistantData } from "./answer";
import { EXAMPLES, extractMetric, extractRange, parseQuery, type StructuredQuery } from "./query";

const TODAY = "2026-03-14"; // Saturday

describe("query parser", () => {
  it("extracts date ranges", () => {
    expect(extractRange("yesterday", TODAY)?.range).toMatchObject({ start: "2026-03-13", end: "2026-03-13" });
    expect(extractRange("this week", TODAY)?.range).toMatchObject({ start: "2026-03-09", end: TODAY });
    expect(extractRange("last week", TODAY)?.range).toMatchObject({ start: "2026-03-02", end: "2026-03-08" });
    expect(extractRange("last month", TODAY)?.range).toMatchObject({ start: "2026-02-01", end: "2026-02-28" });
    expect(extractRange("in 30 days", TODAY)?.range).toMatchObject({ start: "2026-02-13", end: TODAY });
    expect(extractRange("last 2 weeks", TODAY)?.range).toMatchObject({ start: "2026-03-01" });
    expect(extractRange("since january", TODAY)?.range).toMatchObject({ start: "2026-01-01", label: "since January 2026" });
    expect(extractRange("since november", TODAY)?.range.start).toBe("2025-11-01");
    expect(extractRange("on 2026-04-01", TODAY)).toBeNull(); // future dates are not answered
  });
  it("recognises metrics, synonyms and typos", () => {
    expect(extractMetric("how much protien")).toBe("protein");
    expect(extractMetric("which day did i walk the most")).toBe("steps");
    expect(extractMetric("how many kcal")).toBe("calories");
    expect(extractMetric("hello there")).toBeNull();
  });
  it("parses every documented example into an allowlisted query", () => {
    const expected = ["total", "average", "extreme", "count-workouts", "best-lift", "strength-trend", "weight-change", "top-foods", "compare", "last-trained", "target-met", "progress", "longest-workout", "missed-weekday"];
    EXAMPLES.forEach((e, i) => {
      const r = parseQuery(e, TODAY);
      expect(r.kind, e).toBe("query");
      if (r.kind === "query") expect(r.query.intent, e).toBe(expected[i]);
    });
    const r = parseQuery("How many calories have I logged today?", TODAY);
    expect(r.kind === "query" && r.query).toMatchObject({ intent: "total", metric: "calories", range: { start: TODAY, end: TODAY } });
  });
  it("asks for clarification and explains unsupported questions", () => {
    expect(parseQuery("what is my best", TODAY).kind).toBe("clarify");
    expect(parseQuery("have I met my target", TODAY).kind).toBe("clarify");
    const u = parseQuery("tell me a joke", TODAY);
    expect(u.kind).toBe("unsupported");
    if (u.kind === "unsupported") expect(u.examples.length).toBeGreaterThan(3);
    // Free text never reaches a database: the structured query carries none of it.
    const inj = parseQuery("'; drop table food_entries; --", TODAY);
    expect(JSON.stringify(inj)).not.toMatch(/drop|table|food_entries/);
  });
  it("handles follow-up questions with context", () => {
    const first = parseQuery("How much protein did I eat yesterday?", TODAY);
    const prev = (first as { query: StructuredQuery }).query;
    const f1 = parseQuery("and last week?", TODAY, prev);
    expect(f1.kind === "query" && f1.query).toMatchObject({ intent: "total", metric: "protein", range: { start: "2026-03-02" } });
    const f2 = parseQuery("what about carbs?", TODAY, prev);
    expect(f2.kind === "query" && f2.query).toMatchObject({ intent: "total", metric: "carbs", range: { start: "2026-03-13" } });
  });
});

function data(): AssistantData {
  const days = dateRange("2026-02-01", TODAY);
  const entries = days.flatMap((d, i) => [
    food(d, { mealName: "Chapati", calories: 600, protein: 18 }),
    food(d, { mealName: "Paneer bhurji", calories: 400 + (i % 3) * 50, protein: 25 }),
    ...(d === "2026-03-13" ? [food(d, { mealName: "Curd", calories: 100, protein: null })] : []),
  ]);
  const s1 = session("2026-03-02", { name: "Push", durationMin: 70 });
  const s2 = session("2026-03-09", { name: "Push", durationMin: 55 });
  const s3 = session("2026-03-11", { name: "Legs", durationMin: 80 });
  const e1 = exercise(s1.id, "Bench press");
  const e2 = exercise(s2.id, "Bench press");
  const e3 = exercise(s3.id, "Squat");
  return {
    today: TODAY,
    nutrition: nutritionSeries("2026-02-01", TODAY, entries, []),
    food: entries,
    goals: [goal({ calories: 2000, protein: 40 })],
    activity: days.map((d, i) => activity(d, { steps: d === "2026-03-05" ? 15000 : 6000 + (i % 5) * 100 })),
    weights: days.filter((_, i) => i % 3 === 0).map((d, i) => weight(d, 80 - i * 0.1)),
    sessions: [s1, s2, s3],
    exercises: [e1, e2, e3],
    sets: [set(s1.id, e1.id, 8, 60), set(s2.id, e2.id, 8, 65), set(s3.id, e3.id, 5, 100)],
    sleep: [],
    calorieTolerancePct: 5,
  };
}

const ask = (text: string, prev: StructuredQuery | null = null) => {
  const r = parseQuery(text, TODAY, prev);
  if (r.kind !== "query") throw new Error(`not a query: ${text}`);
  return answerQuery(r.query, data());
};

describe("answers come from the data", () => {
  it("totals, marking partial days as 'at least'", () => {
    expect(ask("How much protein did I eat yesterday?").text).toBe("Yesterday: at least 43 g of protein (some entries have no value).");
    expect(ask("How many calories have I logged today?").text).toBe("Today: 1,100 kcal.");
  });
  it("averages over complete days only", () => {
    const a = ask("What was my average calorie intake last month?");
    expect(a.text).toMatch(/from 28 of 28 days with complete data/);
  });
  it("finds the extreme day", () => {
    expect(ask("Which day did I walk the most this month?").text).toBe("Highest steps this month: 15,000 steps on 2026-03-05 (Thursday).");
  });
  it("answers workout questions", () => {
    expect(ask("How many workouts did I complete this month?").text).toMatch(/^3 workouts this month \(3 strength\), on 3 days, 205 minutes/);
    expect(ask("What is my best bench press?").text).toMatch(/heaviest 65 kg \(2026-03-09\); best estimated 1RM 82.3 kg/);
    expect(ask("When did I last train legs?").text).toMatch(/2026-03-11 \(3 days ago\), including Squat/);
    expect(ask("What was my longest workout?").text).toBe("Longest workout: Legs, 80 minutes on 2026-03-11.");
  });
  it("answers weight, foods and comparisons", () => {
    expect(ask("How has my weight changed in 30 days?").text).toMatch(/kg the last 30 days\. The trend is -0\.2\d kg\/week/);
    const top = ask("Which foods contribute the most calories?");
    expect(top.text).toMatch(/^Top source of calories the last 30 days: Chapati/);
    expect(top.table!.rows[0][0]).toBe("Chapati");
    const cmp = ask("Compare this week with last week");
    expect(cmp.table!.columns).toEqual(["Metric", "this week", "last week", "Difference"]);
  });
  it("checks targets against the goal in force", () => {
    expect(ask("Have I met my protein target this week?").text).toMatch(/met on 5 of 5 complete days this week/);
  });
  it("says so when there is no data", () => {
    const a = answerQuery({ intent: "average", metric: "sleep", range: { start: "2026-03-01", end: TODAY, label: "this month" }, compareTo: null, direction: null, subject: null }, data());
    expect(a.empty).toBe(true);
    expect(a.text).toMatch(/No complete sleep records/);
  });
});
