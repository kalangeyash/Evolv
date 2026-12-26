/**
 * The bundled reference foods (USDA FoodData Central SR Legacy, public
 * domain) as EVOLV Food records. See scripts/build-food-reference.mjs.
 */
import { REFERENCE_DATASET, REFERENCE_FOODS } from "./reference-foods.generated";
import type { Food, FoodDietFlags, PortionDef, ReferenceFoodRecord } from "./types";
import { unitFromWord } from "./units";

export { REFERENCE_DATASET };

const SIZE_WORDS = new Set(["small", "medium", "large", "extra", "jumbo", "whole", "fruit", "egg", "nut", "kernel", "kernels", "clove", "leaf", "leaves", "sprig", "pepper", "date", "piece", "pieces", "breast", "thigh", "fillet"]);

/** "1 cup" → cup; "1 large" → piece; "1 NLEA serving" → serving; "1 oz" → oz. */
export function portionUnit(label: string): string | null {
  const words = label.toLowerCase().replace(/[(),]/g, " ").split(/\s+/).filter(Boolean);
  const after = words.slice(words[0] && /^[\d./]+$/.test(words[0]) ? 1 : 0);
  if (!after.length) return null;
  if (after.includes("serving") || after.join(" ").includes("nlea")) return "serving";
  const u = unitFromWord(after[0]);
  if (u) return u.key;
  if (SIZE_WORDS.has(after[0]) || after.some((w) => SIZE_WORDS.has(w))) return "piece";
  return null;
}

function dietFor(r: ReferenceFoodRecord): FoodDietFlags {
  const name = `${r.name} ${r.sourceDescription}`.toLowerCase();
  if (r.category === "eggs-meat-fish") {
    const egg = name.includes("egg");
    return { vegetarian: false, vegan: false, containsEgg: egg, allergens: egg ? ["egg"] : /shrimp|crustacean/.test(name) ? ["shellfish"] : /fish|tilapia/.test(name) ? ["fish"] : [] };
  }
  const dairy = r.category === "dairy" || /milk|whey|ghee|butter|cheese|yogurt/.test(name);
  const nuts = /peanut/.test(name) ? ["peanut"] : /almond|cashew/.test(name) ? ["tree nut"] : [];
  const soy = /soy|tofu/.test(name) ? ["soy"] : [];
  const wheat = /wheat|semolina|paratha|barley/.test(name) ? ["gluten"] : [];
  const sesame = /sesame/.test(name) ? ["sesame"] : [];
  return { vegetarian: true, vegan: !dairy, containsEgg: false, allergens: [...(dairy ? ["milk"] : []), ...nuts, ...soy, ...wheat, ...sesame] };
}

export function referenceFood(r: ReferenceFoodRecord): Food {
  const portions: PortionDef[] = r.portions.map((p) => ({ label: p.label, amount: p.amount, grams: p.grams, source: "usda", uncertaintyPct: null, unit: portionUnit(p.label) }));
  return {
    id: r.id,
    name: r.name,
    brand: null,
    category: r.category,
    aliases: r.aliases,
    per100g: r.per100g,
    portions,
    source: "usda",
    sourceRef: `FDC ${r.fdcId}: ${r.sourceDescription}`,
    diet: dietFor(r),
    densityGPerMl: null,
  };
}

let cache: Food[] | null = null;

/** All bundled reference foods (built once). */
export function referenceFoods(): Food[] {
  cache ??= REFERENCE_FOODS.map(referenceFood);
  return cache;
}

export function referenceFoodById(id: string): Food | null {
  return referenceFoods().find((f) => f.id === id) ?? null;
}
