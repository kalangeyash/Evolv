/**
 * Tests for the V3 glue modules the screens rely on: the food catalog,
 * the simulator's baseline, the pattern hypotheses and account-scoped
 * local storage keys. All data is synthetic.
 */
import { describe, expect, it } from "vitest";
import { nutritionSeries } from "@/lib/analytics/nutrition";
import type { AssistantData } from "@/lib/assistant/answer";
import type { FoodLibraryItem, RecipeRecord, RecipeVersionRecord } from "@/lib/db/types";
import { buildCatalog, candidates, libraryFood } from "@/lib/nutrition/catalog";
import { emptyProfile } from "@/lib/nutrition/types";
import { ingredientFrom } from "@/lib/nutrition/recipe";
import { referenceFoods } from "@/lib/nutrition/reference";
import { accountKeys } from "@/lib/offline/local-data";
import { buildHypotheses, dailyVolume } from "@/lib/patterns/hypotheses";
import { buildBaseline } from "@/lib/simulator/baseline";
import { draftKey } from "@/lib/training/live";
import { dateRange, shiftDate } from "@/lib/utils/dates";
import { T, activity, exercise, food, goal, session, set, weight } from "@/test/builders";

const TODAY = "2026-03-28";

function lib(over: Partial<FoodLibraryItem> = {}): FoodLibraryItem {
  return {
    id: "l1", name: "Homemade chakli", brand: null, serving: null, notes: null, calories: null, protein: null, carbs: null, fat: null, fiber: null,
    per100g: { ...emptyProfile(), calories: 480, protein: 9 }, portions: [], foodSource: "label", createdAt: T, updatedAt: T, ...over,
  };
}

describe("food catalog", () => {
  it("converts V3 library rows and skips V2 per-serving rows", () => {
    expect(libraryFood(lib())?.per100g.calories).toBe(480);
    expect(libraryFood(lib({ per100g: null, calories: 200 }))).toBeNull();
    expect(libraryFood(lib({ per100g: emptyProfile() }))).toBeNull();
  });

  it("puts user foods first, includes current recipe versions only, keeps the reference set", () => {
    const rice = referenceFoods().find((f) => /rice/i.test(f.name))!;
    const recipe: RecipeRecord = { id: "r1", name: "Dal rice", currentVersion: 2, archived: false, timesPrepared: 0, createdAt: T, updatedAt: T };
    const v = (version: number, grams: number): RecipeVersionRecord => ({
      id: `v${version}`, recipeId: "r1", version, createdAt: T, updatedAt: T,
      data: { id: `v${version}`, recipeId: "r1", version, name: "Dal rice", ingredients: [ingredientFrom(rice, grams)], servings: 2, cookedWeightG: null, method: "boiled", instructions: null, createdAt: T },
    });
    const foods = buildCatalog({ library: [lib()], recipes: [recipe], versions: [v(1, 100), v(2, 300)], entries: [] });
    expect(foods[0].source).toBe("recipe");
    expect(foods.filter((f) => f.source === "recipe")).toHaveLength(1);
    expect(foods[0].id).toBe("recipe-r1-v2");
    expect(foods.find((f) => f.name === "Homemade chakli")).toBeTruthy();
    expect(foods.length).toBe(referenceFoods().length + 2);
  });

  it("archived recipes are not offered", () => {
    const recipe: RecipeRecord = { id: "r1", name: "Old", currentVersion: 1, archived: true, timesPrepared: 0, createdAt: T, updatedAt: T };
    expect(buildCatalog({ library: [], recipes: [recipe], versions: [], entries: [] }).some((f) => f.source === "recipe")).toBe(false);
  });

  it("counts how often a food was eaten, by name", () => {
    const foods = buildCatalog({ library: [lib()], recipes: [], versions: [], entries: [] });
    const c = candidates(foods, [food("2026-03-01", { mealName: "Homemade chakli" }), food("2026-03-02", { mealName: "homemade  chakli" })]);
    expect(c.find((x) => x.food.name === "Homemade chakli")!.timesEaten).toBe(2);
  });
});

function data(over: Partial<AssistantData> = {}): AssistantData {
  const days = dateRange(shiftDate(TODAY, -34), TODAY);
  const entries = days.map((d) => food(d, { calories: 2200, protein: 120 }));
  return {
    today: TODAY,
    nutrition: nutritionSeries(days[0], TODAY, entries, []),
    food: entries,
    goals: [goal({ calories: 2200 })],
    activity: days.map((d, i) => activity(d, { steps: 8000 + (i % 2) * 1000 })),
    weights: days.filter((_, i) => i % 2 === 0).map((d) => weight(d, 75)),
    sessions: [], exercises: [], sets: [], sleep: [], calorieTolerancePct: 5,
    ...over,
  };
}

describe("simulator baseline", () => {
  it("uses the observed maintenance when the evidence is good (stable weight → maintenance ≈ intake)", () => {
    const r = buildBaseline(data(), null);
    expect(r.missing).toEqual([]);
    expect(r.baseline!.maintenance.source).toBe("observed");
    expect(r.baseline!.maintenance.kcal).toBe(2200);
    expect(r.baseline!.avgIntake).toBe(2200);
    expect(r.baseline!.adherencePct).toBe(100);
    expect(r.baseline!.avgSteps).toBe(8500);
  });

  it("falls back to the user's figure, and reports what is missing rather than guessing", () => {
    const sparse = data({ weights: [weight(TODAY, 75)] });
    expect(buildBaseline(sparse, 2400).baseline!.maintenance).toEqual({ kcal: 2400, low: 2250, high: 2550, source: "user" });
    const none = buildBaseline(sparse, null);
    expect(none.baseline).toBeNull();
    expect(none.missing.join(" ")).toMatch(/maintenance/);
    const empty = buildBaseline(data({ weights: [], nutrition: [], food: [] }), 2400);
    expect(empty.baseline).toBeNull();
    expect(empty.missing).toEqual(expect.arrayContaining(["a weigh-in", "complete food logs in the last 4 weeks"]));
  });

  it("averages sessions per week over the 4-week window", () => {
    const s = [0, 3, 7, 10, 14, 17, 21, 24].map((k) => session(shiftDate(TODAY, -k), { durationMin: 50 }));
    expect(buildBaseline(data({ sessions: s }), 2200).baseline!.sessionsPerWeek).toBe(2);
  });
});

describe("pattern hypotheses", () => {
  it("computes daily volume from sets (load × reps) and pre-declares a fixed set of hypotheses", () => {
    const s = session("2026-03-20");
    const e = exercise(s.id, "Squat");
    const d = data({ sessions: [s], exercises: [e], sets: [set(s.id, e.id, 5, 100), set(s.id, e.id, 5, 100, 2)] });
    expect(dailyVolume(d).get("2026-03-20")).toBe(1000);
    const hs = buildHypotheses(d, []);
    expect(new Set(hs.map((h) => h.id)).size).toBe(hs.length);
    expect(hs.length).toBe(6);
    for (const h of hs) expect(h.alternatives.length).toBeGreaterThan(0);
  });

  it("excludes partial protein days from the protein series", () => {
    const days = dateRange(shiftDate(TODAY, -2), TODAY);
    const entries = [food(days[0], { protein: 100 }), food(days[1], { protein: null })];
    const d = data({ nutrition: nutritionSeries(days[0], TODAY, entries, []), food: entries });
    const protein = buildHypotheses(d, []).find((h) => h.id === "protein-volume")!.x;
    expect([...protein.keys()]).toEqual([days[0]]);
  });
});

describe("account-scoped local storage", () => {
  it("finds only the signed-in account's EVOLV keys", () => {
    const store = new Map<string, string>([[draftKey("u1"), "{}"], [draftKey("u2"), "{}"], ["evolv:other:u1", "x"], ["theme", "dark"], ["evolv:other:u10", "x"]]);
    const keys = [...store.keys()];
    const storage = { length: keys.length, key: (i: number) => keys[i] ?? null };
    expect(accountKeys("u1", storage).sort()).toEqual([draftKey("u1"), "evolv:other:u1"].sort());
  });
});

describe("internal links", () => {
  it("every in-app href in views, nav and domain links points to an existing route", async () => {
    const { readdirSync, readFileSync, statSync } = await import("node:fs");
    const { join } = await import("node:path");
    const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : [join(dir, f)]));
    const files = [...walk("src/components"), ...walk("src/lib")].filter((f) => /\.tsx?$/.test(f) && !f.includes(".test."));
    const routes = new Set(readdirSync("src/app").filter((f) => statSync(join("src/app", f)).isDirectory()));
    const missing: string[] = [];
    for (const f of files) {
      for (const m of readFileSync(f, "utf8").matchAll(/href[=:]\s*\{?\s*["'`]\/([a-z-]+)\//g)) if (!routes.has(m[1])) missing.push(`${f}: /${m[1]}/`);
    }
    expect(missing).toEqual([]);
  });
});
