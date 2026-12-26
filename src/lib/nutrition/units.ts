/**
 * Quantity units and how a quantity of a food becomes grams.
 *
 * Mass units convert exactly. Volume units are fixed definitions (1 US cup =
 * 236.6 ml, 1 tbsp = 14.8 ml, 1 tsp = 4.93 ml), but a volume only becomes
 * grams through a density, which is food-specific. Household units with no
 * standard size (katori, bowl, glass, piece) become grams only through a
 * portion the food defines (USDA, label or the user). Otherwise the result is
 * an explicit *estimate* that needs the user's confirmation. Nothing is
 * silently assumed.
 */
import type { Food, PortionDef } from "./types";

export type UnitKind = "mass" | "volume" | "household" | "count";

export interface UnitDef {
  key: string;
  kind: UnitKind;
  /** Grams per unit (mass) or millilitres per unit (volume). */
  factor: number | null;
  words: string[];
}

export const UNITS: UnitDef[] = [
  { key: "g", kind: "mass", factor: 1, words: ["g", "gm", "gms", "gram", "grams", "gramme", "gr"] },
  { key: "kg", kind: "mass", factor: 1000, words: ["kg", "kgs", "kilo", "kilos", "kilogram", "kilograms"] },
  { key: "mg", kind: "mass", factor: 0.001, words: ["mg", "milligram", "milligrams"] },
  { key: "oz", kind: "mass", factor: 28.3495, words: ["oz", "ounce", "ounces"] },
  { key: "ml", kind: "volume", factor: 1, words: ["ml", "mls", "millilitre", "milliliter", "millilitres", "milliliters"] },
  { key: "l", kind: "volume", factor: 1000, words: ["l", "litre", "liter", "litres", "liters", "ltr"] },
  { key: "cup", kind: "volume", factor: 236.6, words: ["cup", "cups"] },
  { key: "tbsp", kind: "volume", factor: 14.79, words: ["tbsp", "tbsps", "tablespoon", "tablespoons", "tbs", "tbl"] },
  { key: "tsp", kind: "volume", factor: 4.93, words: ["tsp", "tsps", "teaspoon", "teaspoons", "chamach", "chammach", "chamcha"] },
  { key: "katori", kind: "household", factor: null, words: ["katori", "katoris", "vati", "vatis", "wati"] },
  { key: "bowl", kind: "household", factor: null, words: ["bowl", "bowls"] },
  { key: "glass", kind: "household", factor: null, words: ["glass", "glasses"] },
  { key: "plate", kind: "household", factor: null, words: ["plate", "plates", "thali"] },
  { key: "serving", kind: "household", factor: null, words: ["serving", "servings", "portion", "portions", "helping"] },
  { key: "slice", kind: "count", factor: null, words: ["slice", "slices"] },
  { key: "scoop", kind: "count", factor: null, words: ["scoop", "scoops"] },
  { key: "piece", kind: "count", factor: null, words: ["piece", "pieces", "pc", "pcs", "nos", "no", "number"] },
  { key: "handful", kind: "household", factor: null, words: ["handful", "handfuls", "mutthi"] },
];

const UNIT_BY_WORD = new Map(UNITS.flatMap((u) => u.words.map((w) => [w, u] as const)));

export function unitFromWord(word: string): UnitDef | null {
  return UNIT_BY_WORD.get(word.toLowerCase().replace(/\.$/, "")) ?? null;
}

export function unitDef(key: string): UnitDef | null {
  return UNITS.find((u) => u.key === key) ?? null;
}

/**
 * Typical sizes for household units, used ONLY as a flagged estimate when a
 * food has no portion of its own. Values are volumes of common Indian
 * tableware, with wide uncertainty; they are a starting point the user is
 * asked to confirm or correct, never applied silently.
 */
export const HOUSEHOLD_ESTIMATES_ML: Record<string, { ml: number; uncertaintyPct: number; note: string }> = {
  katori: { ml: 150, uncertaintyPct: 35, note: "A katori (vati) is commonly 100–200 ml." },
  bowl: { ml: 250, uncertaintyPct: 40, note: "Bowls vary widely, about 150–350 ml." },
  glass: { ml: 250, uncertaintyPct: 25, note: "A glass is commonly 200–300 ml." },
};

export interface GramResolution {
  grams: number | null;
  /** How the grams were obtained, shown in the review screen. */
  method: "mass" | "portion" | "volume-density" | "volume-portion" | "estimate" | "unresolved";
  /** ± percentage, when known; estimates always carry one. */
  uncertaintyPct: number | null;
  /** True when the user must confirm before saving. */
  needsConfirmation: boolean;
  explanation: string;
  portion: PortionDef | null;
}

function findPortion(food: Food, unitKey: string): PortionDef | null {
  const exact = food.portions.filter((p) => p.unit === unitKey);
  if (!exact.length) return null;
  // Prefer the user's own definition, then label, recipe, USDA, estimate.
  const rank: Record<PortionDef["source"], number> = { user: 0, label: 1, recipe: 2, usda: 3, estimate: 4 };
  return [...exact].sort((a, b) => rank[a.source] - rank[b.source] || a.grams - b.grams)[0];
}

/** Grams of `amount` × `unitKey` of a food, with the method and its certainty. */
export function resolveGrams(food: Food, amount: number, unitKey: string | null): GramResolution {
  const none = (explanation: string): GramResolution => ({ grams: null, method: "unresolved", uncertaintyPct: null, needsConfirmation: true, explanation, portion: null });
  if (!Number.isFinite(amount) || amount <= 0) return none("The quantity must be a positive number.");
  const unit = unitKey ? unitDef(unitKey) : null;

  if (unit?.kind === "mass") {
    return { grams: amount * unit.factor!, method: "mass", uncertaintyPct: null, needsConfirmation: false, explanation: `${amount} ${unit.key} by weight.`, portion: null };
  }

  // A portion the food defines for this unit (or "piece" when no unit was given).
  const key = unit?.key ?? "piece";
  const portion = findPortion(food, key) ?? (unit ? null : findPortion(food, "serving"));
  if (portion) {
    const grams = (amount / portion.amount) * portion.grams;
    const est = portion.source === "estimate";
    return {
      grams,
      method: "portion",
      uncertaintyPct: portion.uncertaintyPct,
      needsConfirmation: est,
      explanation: `${portion.label} = ${round(portion.grams)} g (${portionSourceLabel(portion.source)}).`,
      portion,
    };
  }

  if (unit?.kind === "volume") {
    const ml = amount * unit.factor!;
    if (food.densityGPerMl) {
      return { grams: ml * food.densityGPerMl, method: "volume-density", uncertaintyPct: 5, needsConfirmation: false, explanation: `${round(ml)} ml × ${food.densityGPerMl} g/ml.`, portion: null };
    }
    // A cup portion lets other volume units scale from it (USDA often gives only "1 cup").
    const cup = findPortion(food, "cup");
    if (cup) {
      const grams = (ml / (236.6 * cup.amount)) * cup.grams;
      return { grams, method: "volume-portion", uncertaintyPct: cup.uncertaintyPct ?? 10, needsConfirmation: false, explanation: `Scaled from ${cup.label} = ${round(cup.grams)} g (${portionSourceLabel(cup.source)}).`, portion: cup };
    }
    return none(`${food.name} has no density or cup weight, so ${amount} ${unit.key} cannot be converted to grams. Enter grams, or add a portion.`);
  }

  if (unit && HOUSEHOLD_ESTIMATES_ML[unit.key]) {
    const h = HOUSEHOLD_ESTIMATES_ML[unit.key];
    const ml = amount * h.ml;
    const cup = findPortion(food, "cup");
    const grams = food.densityGPerMl ? ml * food.densityGPerMl : cup ? (ml / (236.6 * cup.amount)) * cup.grams : null;
    if (grams !== null) {
      return {
        grams,
        method: "estimate",
        uncertaintyPct: h.uncertaintyPct,
        needsConfirmation: true,
        explanation: `Estimate: ${h.note} Assumed ${h.ml} ml each; please confirm or set your own ${unit.key} size.`,
        portion: null,
      };
    }
    return none(`No size is known for a ${unit.key} of ${food.name}. Enter grams, or define your ${unit.key}.`);
  }

  return none(unit ? `No ${unit.key} size is defined for ${food.name}. Enter grams, or add a portion.` : `How much ${food.name}? Enter grams or a unit (for example “150 g” or “1 cup”).`);
}

export function portionSourceLabel(s: PortionDef["source"]): string {
  return { usda: "USDA", user: "your portion", label: "label", recipe: "recipe", estimate: "estimate" }[s];
}

function round(v: number) {
  return Math.round(v * 10) / 10;
}
