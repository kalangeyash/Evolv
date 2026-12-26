/**
 * Constraint-based meal suggestions.
 *
 * Problem: from the user's eligible foods, choose up to `maxItems` distinct
 * foods, each in one of a few realistic portions, so that
 *   calories ≤ caloriesMax  (and ≥ caloriesMin, if given)
 *   protein  ≥ proteinMin
 *   carbs ≤ carbsMax, fat ≤ fatMax (optional)
 * Suggestions are ranked by: fewer items, foods the user eats more often,
 * then the least calories used (leaving room).
 *
 * Method: bounded depth-first search with pruning (a small integer program).
 * Portions come only from defined portions (USDA, label, user, recipe) or
 * plain gram steps, never from invented servings. Candidates are limited to
 * the `candidateLimit` best by protein density plus the user's frequent
 * foods, so the search is at most C(k, maxItems) × p^maxItems nodes
 * (k = 24, p = 4, maxItems = 3: about 130 k), before pruning.
 *
 * Infeasibility is proved with the LP relaxation: with fractional amounts,
 * the most protein reachable within B kcal is B × (best protein per kcal)
 * (a fractional knapsack). If even that is below the target, no
 * combination exists, and the explanation says so with the numbers.
 */
import { nutrientsFor, proteinDensity } from "./math";
import type { Food, FoodDietFlags } from "./types";

export type DietType = "vegetarian" | "vegan" | "eggetarian" | "non-vegetarian" | "any";

export interface MealConstraints {
  caloriesMax: number;
  caloriesMin?: number;
  proteinMin: number;
  carbsMax?: number;
  fatMax?: number;
  maxItems?: number;
}

export interface CandidateFood {
  food: Food;
  /** How often the user has eaten it (0 if never); used as a preference. */
  timesEaten: number;
}

export interface PortionOption {
  label: string;
  grams: number;
}

export interface SuggestionItem {
  food: Food;
  portion: PortionOption;
  calories: number;
  protein: number;
  carbs: number | null;
  fat: number | null;
}

export interface MealSuggestion {
  items: SuggestionItem[];
  calories: number;
  protein: number;
  carbs: number | null;
  fat: number | null;
  /** Why this combination ranks where it does. */
  rationale: string;
}

export interface OptimizeResult {
  feasible: boolean;
  suggestions: MealSuggestion[];
  /** Plain explanation, always present; says why when nothing fits. */
  explanation: string;
  /** LP upper bound on protein within the calorie budget. */
  proteinUpperBound: number | null;
  searched: number;
}

/** Whether a food is allowed by a diet and the user's exclusions (names, aliases, allergens). */
export function allowedByDiet(food: Food, diet: DietType, exclusions: string[] = []): boolean {
  const d: FoodDietFlags | null = food.diet;
  if (diet === "vegetarian" && d?.vegetarian === false) return false;
  if (diet === "vegetarian" && d?.containsEgg) return false;
  if (diet === "vegan" && d?.vegan !== true) return false;
  if (diet === "eggetarian" && d?.vegetarian === false && !d.containsEgg) return false;
  const text = [food.name, ...food.aliases].join(" ").toLowerCase();
  for (const ex of exclusions.map((e) => e.trim().toLowerCase()).filter(Boolean)) {
    if (text.includes(ex) || d?.allergens.includes(ex)) return false;
  }
  return true;
}

/** Realistic portion options for a food: its defined portions (×1, ×2) or gram steps. */
export function portionOptions(food: Food): PortionOption[] {
  const defined = food.portions.filter((p) => p.source !== "estimate" && p.grams > 0 && p.grams <= 500);
  const out: PortionOption[] = [];
  for (const p of defined.slice(0, 3)) {
    out.push({ label: p.label, grams: p.grams });
    if (p.grams * 2 <= 400) out.push({ label: `2 × ${p.label}`, grams: p.grams * 2 });
  }
  if (!out.length) for (const g of [50, 100, 150, 200]) out.push({ label: `${g} g`, grams: g });
  // Distinct by weight, at most 4.
  const seen = new Set<number>();
  return out.filter((o) => (seen.has(Math.round(o.grams)) ? false : (seen.add(Math.round(o.grams)), true))).slice(0, 4);
}

function itemFor(food: Food, portion: PortionOption): SuggestionItem | null {
  const n = nutrientsFor(food, portion.grams);
  if (n.calories === null || n.protein === null) return null;
  return { food, portion, calories: n.calories, protein: n.protein, carbs: n.carbs, fat: n.fat };
}

const r0 = (v: number) => Math.round(v);
const r1 = (v: number) => Math.round(v * 10) / 10;

export function suggestMeals(candidates: CandidateFood[], c: MealConstraints, opts: { limit?: number; candidateLimit?: number } = {}): OptimizeResult {
  const maxItems = Math.max(1, Math.min(c.maxItems ?? 3, 4));
  const usable = candidates.filter((x) => x.food.per100g.calories !== null && x.food.per100g.protein !== null && (x.food.per100g.calories ?? 0) > 0);
  if (!(c.caloriesMax > 0)) return { feasible: false, suggestions: [], explanation: "No calories remain in the budget, so there is nothing to suggest.", proteinUpperBound: 0, searched: 0 };
  if (!usable.length) return { feasible: false, suggestions: [], explanation: "No eligible foods with known calories and protein. Add foods or relax exclusions.", proteinUpperBound: null, searched: 0 };

  // LP relaxation bound.
  const best = [...usable].sort((a, b) => (proteinDensity(b.food) ?? 0) - (proteinDensity(a.food) ?? 0))[0];
  const bestDensity = proteinDensity(best.food) ?? 0; // g protein per 100 kcal
  const bound = (c.caloriesMax * bestDensity) / 100;
  if (bound < c.proteinMin) {
    return {
      feasible: false,
      suggestions: [],
      explanation: `Not possible with your foods: even ${best.food.name}, the most protein-dense eligible food (${r1(bestDensity)} g protein per 100 kcal), gives at most ${r1(bound)} g protein within ${r0(c.caloriesMax)} kcal, short of ${r1(c.proteinMin)} g. Consider a smaller protein goal for this meal or a larger calorie allowance.`,
      proteinUpperBound: r1(bound),
      searched: 0,
    };
  }

  const k = opts.candidateLimit ?? 24;
  const byDensity = [...usable].sort((a, b) => (proteinDensity(b.food) ?? 0) - (proteinDensity(a.food) ?? 0)).slice(0, k);
  const frequent = [...usable].filter((x) => x.timesEaten > 0).sort((a, b) => b.timesEaten - a.timesEaten).slice(0, Math.ceil(k / 2));
  const pool = [...new Map([...frequent, ...byDensity].map((x) => [x.food.id, x])).values()];
  const options = pool.map((x) => ({ cand: x, items: portionOptions(x.food).map((p) => itemFor(x.food, p)).filter((i): i is SuggestionItem => !!i) })).filter((o) => o.items.length);

  const found: { items: SuggestionItem[]; pref: number }[] = [];
  let searched = 0;
  const maxProteinPer = options.map((o) => Math.max(...o.items.map((i) => i.protein)));
  // Suffix maxima of the best single-food protein, for a cheap optimistic bound.
  const suffixTop = (from: number, slots: number) => maxProteinPer.slice(from).sort((a, b) => b - a).slice(0, slots).reduce((a, b) => a + b, 0);

  const dfs = (start: number, chosen: SuggestionItem[], kcal: number, prot: number, carbs: number, fat: number, pref: number) => {
    if (chosen.length && prot >= c.proteinMin && kcal >= (c.caloriesMin ?? 0)) {
      found.push({ items: [...chosen], pref });
      return; // adding more items only makes the meal larger
    }
    if (chosen.length >= maxItems || found.length > 5000) return;
    if (prot + suffixTop(start, maxItems - chosen.length) < c.proteinMin) return;
    for (let i = start; i < options.length; i++) {
      for (const it of options[i].items) {
        searched++;
        const nk = kcal + it.calories;
        if (nk > c.caloriesMax) continue;
        const nc = carbs + (it.carbs ?? 0);
        const nf = fat + (it.fat ?? 0);
        if (c.carbsMax !== undefined && nc > c.carbsMax) continue;
        if (c.fatMax !== undefined && nf > c.fatMax) continue;
        chosen.push(it);
        dfs(i + 1, chosen, nk, prot + it.protein, nc, nf, pref + Math.log1p(options[i].cand.timesEaten));
        chosen.pop();
      }
    }
  };
  dfs(0, [], 0, 0, 0, 0, 0);

  if (!found.length) {
    return {
      feasible: false,
      suggestions: [],
      explanation: `No combination of up to ${maxItems} foods in their usual portions reaches ${r1(c.proteinMin)} g protein within ${r0(c.caloriesMax)} kcal${c.carbsMax !== undefined || c.fatMax !== undefined ? " and the carb/fat limits" : ""}. In theory up to ${r1(bound)} g is possible with ${best.food.name}, but only in amounts outside its usual portions. Try allowing more items or a custom portion.`,
      proteinUpperBound: r1(bound),
      searched,
    };
  }

  const total = (items: SuggestionItem[], key: "carbs" | "fat") => (items.every((i) => i[key] !== null) ? r1(items.reduce((a, i) => a + (i[key] ?? 0), 0)) : null);
  const ranked = found
    .map((f) => ({ ...f, kcal: f.items.reduce((a, i) => a + i.calories, 0), prot: f.items.reduce((a, i) => a + i.protein, 0) }))
    .sort((a, b) => a.items.length - b.items.length || b.pref - a.pref || a.kcal - b.kcal);
  // Diversity: no two suggestions with the same set of foods.
  const seen = new Set<string>();
  const suggestions: MealSuggestion[] = [];
  for (const f of ranked) {
    const key = f.items.map((i) => i.food.id).sort().join("+");
    if (seen.has(key)) continue;
    seen.add(key);
    const familiar = f.items.filter((i) => (pool.find((p) => p.food.id === i.food.id)?.timesEaten ?? 0) > 0).length;
    suggestions.push({
      items: f.items,
      calories: r0(f.kcal),
      protein: r1(f.prot),
      carbs: total(f.items, "carbs"),
      fat: total(f.items, "fat"),
      rationale: `${f.items.length} item${f.items.length === 1 ? "" : "s"}; ${r1(f.prot)} g protein in ${r0(f.kcal)} of ${r0(c.caloriesMax)} kcal${familiar ? `; ${familiar} you eat regularly` : ""}.`,
    });
    if (suggestions.length >= (opts.limit ?? 5)) break;
  }
  return {
    feasible: true,
    suggestions,
    explanation: `${suggestions.length} combination${suggestions.length === 1 ? "" : "s"} meet ${r1(c.proteinMin)} g protein within ${r0(c.caloriesMax)} kcal, using only your eligible foods in their usual portions.`,
    proteinUpperBound: r1(bound),
    searched,
  };
}
