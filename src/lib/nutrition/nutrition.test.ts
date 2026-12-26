import { describe, expect, it } from "vitest";
import type { FoodEntry } from "@/lib/db/types";
import { referenceFoods, referenceFoodById, portionUnit } from "./reference";
import { REFERENCE_FOODS } from "./reference-foods.generated";
import { editDistance, normalizeText, searchFoods } from "./search";
import { resolveGrams } from "./units";
import { nutrientsFor, sumProfiles } from "./math";
import { parseMealText, readQuantity } from "./parse-meal";
import { computeRecipe, ingredientFrom, nextRecipeVersion, recipeAsFood, validateRecipe, type RecipeVersion } from "./recipe";
import { allowedByDiet, suggestMeals, type CandidateFood } from "./optimizer";
import { foodsFromHistory, recentMeals } from "./history";
import { emptyProfile, type Food } from "./types";

const ref = referenceFoods();
const byId = (id: string) => referenceFoodById(id)!;

const custom = (name: string, per100: Partial<Food["per100g"]>, extra: Partial<Food> = {}): Food => ({
  id: `user-${name}`, name, brand: null, category: "my foods", aliases: [], per100g: { ...emptyProfile(), ...per100 },
  portions: [], source: "label", sourceRef: null, diet: { vegetarian: true, vegan: false, containsEgg: false, allergens: ["milk"] }, densityGPerMl: null, ...extra,
});
// A user's own label-based foods (not invented by EVOLV): used to exercise the parser.
const paneer = custom("Paneer", { calories: 265, protein: 18.3, carbs: 1.2, fat: 20.8, fiber: 0 }, { aliases: ["cottage cheese indian"] });
const chapati = custom("Chapati", { calories: 297, protein: 9.8, carbs: 46, fat: 7.5, fiber: 4.9 }, {
  aliases: ["roti", "poli", "phulka", "chapathi"], source: "recipe",
  portions: [{ label: "1 chapati", amount: 1, grams: 40, source: "user", uncertaintyPct: null, unit: "piece" }],
});
const foods = [paneer, chapati, ...ref];

describe("reference dataset", () => {
  it("is copied from USDA with sources and no invented values", () => {
    expect(REFERENCE_FOODS.length).toBeGreaterThan(90);
    const rice = byId("usda-168878");
    expect(rice.per100g).toMatchObject({ calories: 130, protein: 2.69, carbs: 28.17, fat: 0.28 });
    expect(rice.sourceRef).toContain("FDC 168878");
    expect(rice.portions[0]).toMatchObject({ label: "1 cup", grams: 158, source: "usda", unit: "cup" });
    // Every record has energy and macros from the dataset.
    for (const f of ref) expect(typeof f.per100g.calories).toBe("number");
  });

  it("maps USDA household measures to units", () => {
    expect(portionUnit("1 cup")).toBe("cup");
    expect(portionUnit("1 tbsp")).toBe("tbsp");
    expect(portionUnit("1 large")).toBe("piece");
    expect(portionUnit("1 NLEA serving")).toBe("serving");
    expect(portionUnit("1 oz")).toBe("oz");
  });
});

describe("search", () => {
  it("normalises text", () => {
    expect(normalizeText("  Dal-Tadka (Home made)! ")).toBe("dal tadka home made");
  });
  it("computes Damerau–Levenshtein distance with transpositions", () => {
    expect(editDistance("chapati", "chapathi")).toBe(1);
    expect(editDistance("dahi", "dhai")).toBe(1);
    expect(editDistance("kitten", "sitting")).toBe(3);
    expect(editDistance("abc", "abcdef", 1)).toBe(2); // early exit beyond the bound
  });
  it.each([
    ["dahi", "usda-171284"],
    ["curd", "usda-171284"],
    ["toor dal", "usda-172437"],
    ["tur dal", "usda-172437"],
    ["matki", "usda-172426"],
    ["shengdana", "usda-173806"],
    ["mhashiche dudh", "usda-171280"],
    ["bhindi", "usda-169260"],
    ["palk", "usda-168462"], // typo for palak
    ["chiken breast", "usda-171477"], // typo
  ])("finds %s", (q, id) => {
    expect(searchFoods(foods, q)[0]?.food.id).toBe(id);
  });
  it("finds user foods by alias, including typos", () => {
    expect(searchFoods(foods, "roti")[0].food.name).toBe("Chapati");
    expect(searchFoods(foods, "chapathi")[0].food.name).toBe("Chapati");
  });
  it("returns nothing for gibberish", () => {
    expect(searchFoods(foods, "qzxwv")).toEqual([]);
  });
});

describe("grams and nutrients", () => {
  it("converts mass exactly and uses USDA portions for volumes", () => {
    const curd = byId("usda-171284");
    expect(resolveGrams(curd, 100, "g")).toMatchObject({ grams: 100, method: "mass", needsConfirmation: false });
    expect(resolveGrams(curd, 1, "kg").grams).toBe(1000);
    const cup = curd.portions.find((p) => p.unit === "cup")!;
    expect(resolveGrams(curd, 1, "cup")).toMatchObject({ grams: cup.grams, method: "portion" });
  });
  it("flags a katori as an estimate that needs confirmation", () => {
    const dal = byId("usda-172437");
    const r = resolveGrams(dal, 1, "katori");
    expect(r.method).toBe("estimate");
    expect(r.needsConfirmation).toBe(true);
    expect(r.uncertaintyPct).toBe(35);
    // 150 ml scaled from USDA's 1 cup (236.6 ml) of cooked toor dal.
    const cup = dal.portions.find((p) => p.unit === "cup")!;
    expect(r.grams).toBeCloseTo((150 / 236.6) * cup.grams, 5);
  });
  it("refuses to guess a piece size the food does not define", () => {
    expect(resolveGrams(paneer, 2, "piece")).toMatchObject({ grams: null, method: "unresolved" });
    expect(resolveGrams(paneer, 0, "g").grams).toBeNull();
  });
  it("keeps unknown nutrients unknown and reports coverage", () => {
    const n = nutrientsFor(paneer, 150);
    expect(n.calories).toBeCloseTo(397.5);
    expect(n.sodium).toBeNull();
    const s = sumProfiles([n, nutrientsFor(byId("usda-168878"), 100)]);
    expect(s.coverage.sodium).toEqual({ known: 1, of: 2 });
    expect(s.coverage.calories).toEqual({ known: 2, of: 2 });
  });
});

describe("natural-language meal parser", () => {
  it("reads quantities in many forms", () => {
    expect(readQuantity("2 chapati").quantity).toMatchObject({ amount: 2, unit: null });
    expect(readQuantity("150g paneer bhurji").quantity).toMatchObject({ amount: 150, unit: "g" });
    expect(readQuantity("1 katori dal")).toMatchObject({ quantity: { amount: 1, unit: "katori" }, rest: "dal" });
    expect(readQuantity("1/2 cup of rice")).toMatchObject({ quantity: { amount: 0.5, unit: "cup" }, rest: "rice" });
    expect(readQuantity("1 1/2 cup rice").quantity.amount).toBe(1.5);
    expect(readQuantity("½ cup curd").quantity.amount).toBe(0.5);
    expect(readQuantity("do roti").quantity.amount).toBe(2);
    expect(readQuantity("dedh katori bhaat").quantity).toMatchObject({ amount: 1.5, unit: "katori" });
    expect(readQuantity("paneer 150g")).toMatchObject({ quantity: { amount: 150, unit: "g" }, rest: "paneer" });
    expect(readQuantity("3x eggs").quantity.amount).toBe(3);
    expect(readQuantity("curd").quantity.amount).toBeNull();
  });

  it("parses the example meal into reviewable items", () => {
    const m = parseMealText("2 chapati, 150g paneer bhurji, 1 katori dal, 100g curd and tea with little sugar", foods);
    const names = m.items.map((i) => i.chosen?.name ?? null);
    expect(names).toEqual(["Chapati", "Paneer", "Pigeon peas (toor), cooked", "Yogurt (curd), plain, whole milk", "Tea, black, brewed (no milk, no sugar)", "Sugar, white"]);
    const [chap, pan, dal, curd, tea, sugar] = m.items;
    expect(chap.grams).toMatchObject({ grams: 80, method: "portion" });
    expect(pan.preparation).toContain("bhurji");
    expect(pan.grams?.grams).toBe(150);
    expect(dal.issues.map((i) => i.kind)).toContain("estimate"); // katori
    expect(curd.grams?.method).toBe("mass");
    expect(tea.quantity.amount).toBeNull();
    expect(tea.issues.map((i) => i.kind)).toContain("missing-quantity");
    expect(sugar.componentOf).toBe(4);
    expect(sugar.quantity).toMatchObject({ amount: 1, unit: "tsp", implied: true });
    expect(sugar.issues.some((i) => i.kind === "estimate")).toBe(true);
    expect(m.unresolved).toBe(1); // tea needs a quantity
    expect(m.needsConfirmation).toBeGreaterThanOrEqual(2);
    // Confidence ranks exact grams above estimates.
    expect(curd.confidence).toBeGreaterThan(dal.confidence);
  });

  it("never invents a food it cannot match", () => {
    const m = parseMealText("200g quxberry pie", foods);
    expect(m.items[0].chosen).toBeNull();
    expect(m.items[0].nutrients).toBeNull();
    expect(m.items[0].issues[0].kind).toBe("no-match");
  });

  it("ignores 'without' modifiers as components", () => {
    const m = parseMealText("1 cup milk without sugar", foods);
    expect(m.items).toHaveLength(1);
    expect(m.items[0].modifiers).toEqual(["without sugar"]);
  });
});

describe("recipes", () => {
  const atta = byId("usda-168893");
  const ghee = byId("usda-171314");
  const v1: RecipeVersion = {
    id: "v1", recipeId: "r1", version: 1, name: "Chapati (my recipe)", servings: 5, cookedWeightG: 200, method: "roasted", instructions: null, createdAt: "2026-12-01T00:00:00Z",
    ingredients: [ingredientFrom(atta, 150), ingredientFrom(ghee, 5)],
  };

  it("computes totals, per serving and per 100 g cooked from independently checked numbers", () => {
    const n = computeRecipe(v1);
    const expectKcal = (atta.per100g.calories! * 150) / 100 + (ghee.per100g.calories! * 5) / 100;
    expect(n.total.totals.calories).toBeCloseTo(expectKcal, 6);
    expect(n.perServing.calories).toBe(Math.round(expectKcal / 5));
    expect(n.per100g.calories).toBe(Math.round((expectKcal * 100) / 200));
    expect(n.yieldFactor).toBe(1.29);
    expect(n.servingGrams).toBe(40);
    expect(n.basis).toBe("cooked");
  });

  it("falls back to raw weight with a warning when the cooked weight is unknown", () => {
    const n = computeRecipe({ ...v1, cookedWeightG: null });
    expect(n.basis).toBe("raw");
    expect(n.basisWeightG).toBe(155);
    expect(n.warnings[0]).toMatch(/Cooked weight not measured/);
  });

  it("editing creates a new version and leaves the old one untouched", () => {
    const v2 = nextRecipeVersion(v1, { ingredients: [ingredientFrom(atta, 150), ingredientFrom(ghee, 15)] }, "v2", "2026-12-10T00:00:00Z");
    expect(v2.version).toBe(2);
    expect(v1.ingredients[1].grams).toBe(5);
    expect(computeRecipe(v2).per100g.calories).toBeGreaterThan(computeRecipe(v1).per100g.calories!);
    expect(recipeAsFood(v1).id).not.toBe(recipeAsFood(v2).id);
  });

  it("snapshots ingredient values so later food changes do not alter a version", () => {
    const mutable = { ...atta, per100g: { ...atta.per100g } };
    const ing = ingredientFrom(mutable, 100);
    mutable.per100g.calories = 999;
    expect(ing.per100g.calories).toBe(atta.per100g.calories);
  });

  it("validates input", () => {
    expect(validateRecipe({ name: "", ingredients: [], servings: 0, cookedWeightG: -1 })).toHaveLength(4);
  });
});

describe("meal optimizer", () => {
  const cands = (fs: Food[], eaten: Record<string, number> = {}): CandidateFood[] => fs.map((food) => ({ food, timesEaten: eaten[food.id] ?? 0 }));

  it("suggests feasible combinations within the budget", () => {
    const pool = cands([paneer, chapati, byId("usda-171284"), byId("usda-173177"), byId("usda-172437"), byId("usda-173424")]);
    const r = suggestMeals(pool, { caloriesMax: 450, proteinMin: 30 });
    expect(r.feasible).toBe(true);
    expect(r.suggestions.length).toBeGreaterThan(0);
    for (const s of r.suggestions) {
      expect(s.calories).toBeLessThanOrEqual(450);
      expect(s.protein).toBeGreaterThanOrEqual(30);
      // Each item's numbers are recomputed from the food: nothing fabricated.
      for (const it of s.items) expect(it.calories).toBeCloseTo((it.food.per100g.calories! * it.portion.grams) / 100, 6);
    }
  });

  it("proves infeasibility with the LP bound and explains it", () => {
    const r = suggestMeals(cands([chapati, byId("usda-168878")]), { caloriesMax: 200, proteinMin: 40 });
    expect(r.feasible).toBe(false);
    expect(r.explanation).toMatch(/Not possible/);
    expect(r.proteinUpperBound!).toBeLessThan(40);
  });

  it("respects diet and exclusions", () => {
    const egg = byId("usda-173424");
    expect(allowedByDiet(egg, "vegetarian")).toBe(false);
    expect(allowedByDiet(egg, "eggetarian")).toBe(true);
    expect(allowedByDiet(byId("usda-171477"), "eggetarian")).toBe(false);
    expect(allowedByDiet(byId("usda-171284"), "vegan")).toBe(false);
    expect(allowedByDiet(byId("usda-173806"), "any", ["peanut"])).toBe(false);
  });

  it("prefers foods the user eats regularly", () => {
    const curd = byId("usda-171284");
    const whey = byId("usda-173177");
    const r = suggestMeals(cands([curd, whey, paneer], { [paneer.id]: 20 }), { caloriesMax: 500, proteinMin: 25, maxItems: 1 });
    expect(r.suggestions[0].items[0].food.id).toBe(paneer.id);
  });
});

describe("foods from history", () => {
  const T = "2026-01-01T00:00:00.000Z";
  const entry = (date: string, items: { name: string; weightG: number | null; calories: number; protein: number }[]): FoodEntry => ({
    id: date, date, time: null, order: 0, entryNumber: null, mealCategory: "lunch", mealLabel: null, mealName: "Lunch", description: null, quantity: null, brand: null,
    calories: null, protein: null, carbs: null, fat: null, fiber: null, foodScore: null, foodScoreScale: null, approximateFields: [], source: "import", importId: null,
    corrected: false, correctedFields: [], original: null, notes: null, createdAt: T, updatedAt: T,
    details: { items: items.map((i) => ({ ...i, brand: null, portion: null, carbs: null, fat: null, fiber: null })), proteinRich: null, fiberLevel: null, assumptions: [] },
  });

  it("learns per-100 g values from weighed items, using the median", () => {
    const fs = foodsFromHistory([
      entry("2026-03-01", [{ name: "Paneer bhurji", weightG: 150, calories: 300, protein: 18 }]),
      entry("2026-03-02", [{ name: "paneer  bhurji", weightG: 100, calories: 210, protein: 12 }]),
      entry("2026-03-03", [{ name: "Paneer Bhurji", weightG: 200, calories: 380, protein: 26 }, { name: "Mystery", weightG: null, calories: 100, protein: 1 }]),
    ]);
    expect(fs).toHaveLength(1);
    // per-100 g calories: 200, 210, 190 → median 200; protein 12, 12, 13 → 12.
    expect(fs[0].per100g).toMatchObject({ calories: 200, protein: 12, carbs: null });
    expect(fs[0].portions[0].grams).toBe(150);
    expect(fs[0].observations).toBe(3);
  });

  it("lists recent distinct meals", () => {
    const a = { ...entry("2026-03-01", []), mealName: "Poha" };
    const b = { ...entry("2026-03-02", []), id: "b", mealName: "poha" };
    const c = { ...entry("2026-03-02", []), id: "c", mealName: "Dal rice" };
    expect(recentMeals([a, b, c]).map((e) => e.id)).toEqual(["b", "c"]);
  });
});
