/**
 * The foods a user can pick from: the bundled USDA reference, their own
 * library (per-100 g V3 foods), the current version of each recipe, and
 * foods learned from weighed journal items. Pure; shared by search, the
 * meal parser and the optimizer so all three see the same catalog.
 */
import type { FoodEntry, FoodLibraryItem, RecipeRecord, RecipeVersionRecord } from "@/lib/db/types";
import type { CandidateFood } from "./optimizer";
import { foodsFromHistory } from "./history";
import { recipeAsFood } from "./recipe";
import { referenceFoods } from "./reference";
import { normalizeText } from "./search";
import type { Food } from "./types";

/** A library row as a Food, or null for V2 per-serving rows with no per-100 g data. */
export function libraryFood(item: FoodLibraryItem): Food | null {
  if (!item.per100g || item.per100g.calories === null) return null;
  return {
    id: `library-${item.id}`,
    name: item.name,
    brand: item.brand,
    category: item.category ?? "my foods",
    aliases: item.aliases ?? [],
    per100g: item.per100g,
    portions: item.portions ?? [],
    source: item.foodSource ?? "user",
    sourceRef: item.sourceRef ?? null,
    diet: item.diet ?? null,
    densityGPerMl: item.densityGPerMl ?? null,
  };
}

export function currentRecipeFoods(recipes: RecipeRecord[], versions: RecipeVersionRecord[]): Food[] {
  const out: Food[] = [];
  for (const r of recipes) {
    if (r.archived) continue;
    const v = versions.find((x) => x.recipeId === r.id && x.version === r.currentVersion);
    if (v) out.push(recipeAsFood(v.data));
  }
  return out;
}

export interface CatalogInput {
  library: FoodLibraryItem[];
  recipes: RecipeRecord[];
  versions: RecipeVersionRecord[];
  entries: FoodEntry[];
}

/** User foods first (they are more specific), then reference. Names are de-duplicated by preference. */
export function buildCatalog(c: CatalogInput): Food[] {
  const own = [
    ...currentRecipeFoods(c.recipes, c.versions),
    ...c.library.map(libraryFood).filter((f): f is Food => f !== null),
    ...foodsFromHistory(c.entries, 2),
  ];
  const seen = new Set<string>();
  const out: Food[] = [];
  for (const f of [...own, ...referenceFoods()]) {
    const k = normalizeText(f.name);
    if (f.source === "history" && seen.has(k)) continue;
    seen.add(k);
    out.push(f);
  }
  return out;
}

/** How often each catalog food appears in the journal, by name; feeds the optimizer's preference. */
export function candidates(foods: Food[], entries: FoodEntry[]): CandidateFood[] {
  const counts = new Map<string, number>();
  for (const e of entries) {
    for (const item of e.details?.items ?? []) counts.set(normalizeText(item.name), (counts.get(normalizeText(item.name)) ?? 0) + 1);
    counts.set(normalizeText(e.mealName), (counts.get(normalizeText(e.mealName)) ?? 0) + 1);
  }
  return foods.map((food) => ({ food, timesEaten: counts.get(normalizeText(food.name)) ?? 0 }));
}
