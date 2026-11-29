import { describe, expect, it } from "vitest";
import type { FoodEntry } from "@/lib/db/types";
import type { ParsedEntry } from "@/lib/parser";
import { planFood, projectDay } from "./plan";

const parsed = (n: number | null, over: Partial<ParsedEntry> = {}): ParsedEntry => ({
  key: `e${n}`,
  include: true,
  entryNumber: n,
  time: "08:00",
  mealCategory: "breakfast",
  mealLabel: "Breakfast",
  mealName: "Poha",
  description: null,
  quantity: null,
  brand: null,
  calories: 300,
  protein: 8,
  carbs: 50,
  fat: 8,
  fiber: 3,
  foodScore: null,
  foodScoreScale: null,
  approximateFields: [],
  missingFields: [],
  reportedUnavailable: [],
  issues: [],
  notes: null,
  ...over,
});

const stored = (n: number | null, over: Partial<FoodEntry> = {}): FoodEntry => ({
  id: `f${n}`,
  date: "2026-11-29",
  order: 0,
  entryNumber: n,
  time: "08:00",
  mealCategory: "breakfast",
  mealLabel: "Breakfast",
  mealName: "Poha",
  description: null,
  quantity: null,
  brand: null,
  calories: 300,
  protein: 8,
  carbs: 50,
  fat: 8,
  fiber: 3,
  foodScore: null,
  foodScoreScale: null,
  approximateFields: [],
  source: "import",
  importId: "imp1",
  corrected: false,
  correctedFields: [],
  original: null,
  notes: null,
  createdAt: "",
  updatedAt: "t0",
  ...over,
});

describe("planFood for JSON reports", () => {
  it("updates an imported entry Gemini re-sent with changes", () => {
    const plan = planFood({ entries: [parsed(1, { calories: 360, mealName: "Poha with peanuts" })], existing: [stored(1)], mode: "merge", byEntryNumber: true });
    expect(plan[0].action).toMatchObject({ kind: "update", changed: ["mealName", "calories"] });
  });

  it("skips an unchanged re-send", () => {
    expect(planFood({ entries: [parsed(1)], existing: [stored(1)], mode: "merge", byEntryNumber: true })[0].action.kind).toBe("same");
  });

  it("never overwrites an entry the user corrected", () => {
    const plan = planFood({ entries: [parsed(1, { calories: 360 })], existing: [stored(1, { corrected: true, calories: 320 })], mode: "merge", byEntryNumber: true });
    expect(plan[0].action.kind).toBe("keep-corrected");
  });

  it("does not match manual entries by number", () => {
    const plan = planFood({ entries: [parsed(1, { mealName: "Eggs" })], existing: [stored(1, { source: "manual" })], mode: "merge", byEntryNumber: true });
    expect(plan[0].action.kind).toBe("insert");
  });

  it("inserts new numbers and leaves excluded entries out", () => {
    const plan = planFood({ entries: [parsed(2, { mealName: "Dal rice" }), parsed(3, { include: false })], existing: [stored(1)], mode: "merge", byEntryNumber: true });
    expect(plan.map((p) => p.action.kind)).toEqual(["insert"]);
  });

  it("updates when only the food breakdown changed", () => {
    const details = { items: [], proteinRich: true, fiberLevel: "high" as const, assumptions: [] };
    const plan = planFood({ entries: [parsed(1, { details })], existing: [stored(1)], mode: "merge", byEntryNumber: true });
    expect(plan[0].action).toMatchObject({ kind: "update", changed: ["details"] });
    const same = planFood({ entries: [parsed(1, { details })], existing: [stored(1, { details: { fiberLevel: "high", assumptions: [], proteinRich: true, items: [] } })], mode: "merge", byEntryNumber: true });
    expect(same[0].action.kind).toBe("same");
  });

  it("projects the day's food after the plan", () => {
    const existing = [stored(1), stored(2, { id: "f2", calories: 500 })];
    const plan = planFood({ entries: [parsed(1, { calories: 360 }), parsed(3, { mealName: "Banana", calories: 105 })], existing, mode: "merge", byEntryNumber: true });
    expect(projectDay(existing, plan).map((e) => e.calories)).toEqual([360, 500, 105]);
  });
});

describe("day-table rows", () => {
  const row = (n: number, over: Partial<ParsedEntry> = {}) => parsed(n, { fromSummary: true, mealName: "Lunch", time: "13:00", ...over });

  it("fill a meal the day does not hold", () => {
    expect(planFood({ entries: [row(2)], existing: [stored(1)], mode: "merge", byEntryNumber: true })[0].action.kind).toBe("insert");
  });

  it("never add or update a meal the day already holds, by number, time or name", () => {
    const existing = [stored(2, { id: "a", mealName: "Dal rice", time: "13:30" }), stored(null, { id: "b", source: "manual", mealName: "Banana", time: "17:00" })];
    const kinds = planFood({
      entries: [row(2, { calories: 999 }), row(5, { time: "17:00", mealName: "Fruit" }), row(6, { time: "20:00", mealName: "banana" })],
      existing,
      mode: "merge",
      byEntryNumber: true,
    }).map((p) => p.action.kind);
    expect(kinds).toEqual(["in-day", "in-day", "in-day"]);
  });
});

describe("planFood for text reports", () => {
  it("merge skips entries matching time + name", () => {
    expect(planFood({ entries: [parsed(1, { calories: 310 })], existing: [stored(1)], mode: "merge", byEntryNumber: false })[0].action.kind).toBe("duplicate");
  });

  it("new and replace insert everything", () => {
    expect(planFood({ entries: [parsed(1)], existing: [stored(1)], mode: "new", byEntryNumber: false })[0].action.kind).toBe("insert");
  });
});
