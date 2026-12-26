/**
 * Foods learned from the user's own journal, the honest source for dishes
 * the reference dataset lacks (paneer bhurji, poha, misal…).
 *
 * A Gemini JSON report breaks an entry into items with a weight and macros.
 * Each item with a known weight gives a per-100 g observation:
 *   per100 = value × 100 ÷ weightG.
 * Observations of the same item name (normalised) are combined with the
 * median per nutrient, which resists one mis-estimated photo. The typical
 * weight becomes an "as you usually have it" portion. Items without a weight
 * never become foods: their density per gram is unknown.
 */
import type { FoodEntry } from "@/lib/db/types";
import { normalizeText } from "./search";
import { emptyProfile, type Food, type NutrientProfile } from "./types";

function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

const KEYS = ["calories", "protein", "carbs", "fat", "fiber"] as const;

export interface HistoryFood extends Food {
  observations: number;
  lastDate: string;
}

export function foodsFromHistory(entries: FoodEntry[], minObservations = 1): HistoryFood[] {
  const groups = new Map<string, { name: string; obs: { weight: number; v: Record<(typeof KEYS)[number], number | null> }[]; last: string }>();
  for (const e of entries) {
    for (const item of e.details?.items ?? []) {
      if (!item.weightG || item.weightG <= 0 || item.calories === null) continue;
      const key = normalizeText(item.name);
      if (!key) continue;
      const g = groups.get(key) ?? { name: item.name, obs: [], last: e.date };
      g.obs.push({ weight: item.weightG, v: { calories: item.calories, protein: item.protein, carbs: item.carbs, fat: item.fat, fiber: item.fiber } });
      if (e.date >= g.last) {
        g.last = e.date;
        g.name = item.name;
      }
      groups.set(key, g);
    }
  }
  const out: HistoryFood[] = [];
  for (const [key, g] of groups) {
    if (g.obs.length < minObservations) continue;
    const per100g: NutrientProfile = emptyProfile();
    for (const k of KEYS) {
      const xs = g.obs.filter((o) => o.v[k] !== null).map((o) => (o.v[k]! * 100) / o.weight);
      // Only when every observation supplied it; a partial median would mislead.
      per100g[k] = xs.length === g.obs.length ? Math.round(median(xs)! * 10) / 10 : null;
    }
    const typical = Math.round(median(g.obs.map((o) => o.weight))!);
    out.push({
      id: `history-${key.replace(/ /g, "-")}`,
      name: g.name,
      brand: null,
      category: "my foods",
      aliases: [],
      per100g,
      portions: [{ label: `as you usually have it (${typical} g)`, amount: 1, grams: typical, source: "user", uncertaintyPct: null, unit: "serving" }],
      source: "history",
      sourceRef: `${g.obs.length} logged item${g.obs.length === 1 ? "" : "s"} with weights`,
      diet: null,
      densityGPerMl: null,
      observations: g.obs.length,
      lastDate: g.last,
    });
  }
  return out.sort((a, b) => b.observations - a.observations);
}

/** Recent distinct meals (by name), newest first, for one-tap logging. */
export function recentMeals(entries: FoodEntry[], limit = 12): FoodEntry[] {
  const seen = new Set<string>();
  const out: FoodEntry[] = [];
  for (const e of [...entries].sort((a, b) => b.date.localeCompare(a.date) || b.order - a.order)) {
    const k = normalizeText(e.mealName);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(e);
    if (out.length >= limit) break;
  }
  return out;
}

/** The journal fields copied when repeating or copying a meal to another day. */
export function copyableFood(e: FoodEntry) {
  return {
    time: e.time,
    mealCategory: e.mealCategory,
    mealLabel: e.mealLabel,
    mealName: e.mealName,
    description: e.description,
    quantity: e.quantity,
    brand: e.brand,
    foodScore: null,
    foodScoreScale: null,
    notes: e.notes,
    calories: e.calories,
    protein: e.protein,
    carbs: e.carbs,
    fat: e.fat,
    fiber: e.fiber,
  };
}
