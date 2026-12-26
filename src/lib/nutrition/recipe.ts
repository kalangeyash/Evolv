/**
 * Recipe builder.
 *
 * A recipe is a series of immutable versions. Each version snapshots its
 * ingredients' nutrient values, so neither editing the recipe nor a later
 * change to a food's numbers alters any version, or any meal already logged
 * (journal entries store their own numbers). Editing a recipe creates
 * version n + 1.
 *
 * Nutrition:
 *   total        = Σ ingredient nutrients (raw weights)
 *   per serving  = total ÷ servings
 *   per 100 g    = total × 100 ÷ cooked weight (falls back to raw weight,
 *                  labelled, when the cooked weight was not measured)
 *   yield factor = cooked weight ÷ raw weight (water loss < 1 < absorption)
 * Cooking changes water, not energy, so nutrients are conserved; the cooked
 * weight only redistributes them per gram. Frying oil is an ingredient: only
 * the oil actually absorbed should be entered (see NUTRITION_ENGINE.md).
 */
import { nutrientsFor, per100From, roundProfile, sumProfiles, type ProfileSum } from "./math";
import type { Food, NutrientProfile, PortionDef } from "./types";

export interface RecipeIngredient {
  foodId: string;
  name: string;
  grams: number;
  /** Snapshot of the food's per-100 g values when the version was saved. */
  per100g: NutrientProfile;
  source: Food["source"];
  note: string | null;
}

export type CookingMethod = "none" | "boiled" | "steamed" | "pressure-cooked" | "roasted" | "baked" | "shallow-fried" | "deep-fried" | "sauteed" | "other";

export interface RecipeVersion {
  id: string;
  recipeId: string;
  version: number;
  name: string;
  ingredients: RecipeIngredient[];
  servings: number;
  /** Weighed weight of the finished dish, if measured. */
  cookedWeightG: number | null;
  method: CookingMethod;
  instructions: string | null;
  createdAt: string;
}

export interface RecipeNutrition {
  total: ProfileSum;
  rawWeightG: number;
  /** The weight per-100 g values are based on: cooked if measured, else raw. */
  basisWeightG: number;
  basis: "cooked" | "raw";
  yieldFactor: number | null;
  servingGrams: number;
  perServing: NutrientProfile;
  per100g: NutrientProfile;
  warnings: string[];
}

export function validateRecipe(v: Pick<RecipeVersion, "name" | "ingredients" | "servings" | "cookedWeightG">): string[] {
  const errors: string[] = [];
  if (!v.name.trim()) errors.push("Give the recipe a name.");
  if (!v.ingredients.length) errors.push("Add at least one ingredient.");
  v.ingredients.forEach((i, n) => {
    if (!(i.grams > 0) || !Number.isFinite(i.grams)) errors.push(`Ingredient ${n + 1} (${i.name}) needs a weight above 0 g.`);
  });
  if (!(v.servings > 0) || !Number.isFinite(v.servings)) errors.push("Servings must be above 0.");
  if (v.cookedWeightG !== null && (!(v.cookedWeightG > 0) || !Number.isFinite(v.cookedWeightG))) errors.push("Cooked weight must be above 0 g, or left empty.");
  return errors;
}

export function computeRecipe(v: Pick<RecipeVersion, "ingredients" | "servings" | "cookedWeightG">): RecipeNutrition {
  const parts = v.ingredients.map((i) => nutrientsFor({ per100g: i.per100g }, i.grams));
  const total = sumProfiles(parts);
  const rawWeightG = v.ingredients.reduce((a, i) => a + i.grams, 0);
  const basis = v.cookedWeightG ? "cooked" : "raw";
  const basisWeightG = v.cookedWeightG ?? rawWeightG;
  const servings = v.servings > 0 ? v.servings : 1;
  const warnings: string[] = [];
  const yieldFactor = v.cookedWeightG && rawWeightG > 0 ? v.cookedWeightG / rawWeightG : null;
  if (!v.cookedWeightG) warnings.push("Cooked weight not measured: per-100 g values use the raw ingredient weight. Weigh the finished dish for accurate per-gram logging.");
  if (yieldFactor !== null && (yieldFactor < 0.3 || yieldFactor > 4)) warnings.push(`The cooked weight is ${yieldFactor.toFixed(2)}× the raw weight, which is unusual. Check both weights.`);
  for (const k of ["calories", "protein", "carbs", "fat"] as const) {
    if (total.coverage[k].known < total.parts) warnings.push(`${total.parts - total.coverage[k].known} ingredient(s) have no ${k} value, so the ${k} total is a lower bound.`);
  }
  const perServing = roundProfile(Object.fromEntries(Object.entries(total.totals).map(([k, x]) => [k, x === null ? null : x / servings])) as NutrientProfile);
  return {
    total,
    rawWeightG,
    basisWeightG,
    basis,
    yieldFactor: yieldFactor === null ? null : Math.round(yieldFactor * 100) / 100,
    servingGrams: Math.round((basisWeightG / servings) * 10) / 10,
    perServing,
    per100g: roundProfile(per100From(total.totals, basisWeightG) ?? total.totals),
    warnings,
  };
}

/** A recipe version as a loggable food (per 100 g of the finished dish, and a "1 serving" portion). */
export function recipeAsFood(v: RecipeVersion, n: RecipeNutrition = computeRecipe(v)): Food {
  const serving: PortionDef = { label: "1 serving", amount: 1, grams: n.servingGrams, source: "recipe", uncertaintyPct: n.basis === "raw" ? 15 : null, unit: "serving" };
  return {
    id: `recipe-${v.recipeId}-v${v.version}`,
    name: v.name,
    brand: null,
    category: "recipes",
    aliases: [],
    per100g: n.per100g,
    portions: [serving, { ...serving, unit: "piece", label: "1 piece (= 1 serving)" }],
    source: "recipe",
    sourceRef: `Recipe ${v.name} v${v.version}`,
    diet: null,
    densityGPerMl: null,
  };
}

/** The next version after an edit. Earlier versions are never modified. */
export function nextRecipeVersion(prev: RecipeVersion, changes: Partial<Pick<RecipeVersion, "name" | "ingredients" | "servings" | "cookedWeightG" | "method" | "instructions">>, id: string, now: string): RecipeVersion {
  return { ...prev, ...changes, id, version: prev.version + 1, createdAt: now };
}

export function ingredientFrom(food: Food, grams: number, note: string | null = null): RecipeIngredient {
  return { foodId: food.id, name: food.name, grams, per100g: { ...food.per100g }, source: food.source, note };
}
