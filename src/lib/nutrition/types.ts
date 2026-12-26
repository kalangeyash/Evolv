/**
 * Nutrition domain model (V3). Pure types, shared by the web app and the
 * iOS core. Nutrient values are per 100 g of the food as described
 * (cooked rice is cooked rice). `null` always means "unknown", never zero.
 */

/** Every nutrient EVOLV can track. The first five are the V2 journal nutrients. */
export const EXTENDED_NUTRIENTS = [
  "calories",
  "protein",
  "carbs",
  "fat",
  "fiber",
  "sugar",
  "addedSugar",
  "saturatedFat",
  "sodium",
  "potassium",
  "calcium",
  "iron",
  "magnesium",
  "zinc",
  "vitaminA",
  "vitaminB12",
  "vitaminC",
  "vitaminD",
] as const;
export type ExtNutrientKey = (typeof EXTENDED_NUTRIENTS)[number];
export type NutrientProfile = Record<ExtNutrientKey, number | null>;

export const NUTRIENT_INFO: Record<ExtNutrientKey, { label: string; unit: "kcal" | "g" | "mg" | "µg" }> = {
  calories: { label: "Calories", unit: "kcal" },
  protein: { label: "Protein", unit: "g" },
  carbs: { label: "Carbohydrates", unit: "g" },
  fat: { label: "Fat", unit: "g" },
  fiber: { label: "Fiber", unit: "g" },
  sugar: { label: "Sugars", unit: "g" },
  addedSugar: { label: "Added sugar", unit: "g" },
  saturatedFat: { label: "Saturated fat", unit: "g" },
  sodium: { label: "Sodium", unit: "mg" },
  potassium: { label: "Potassium", unit: "mg" },
  calcium: { label: "Calcium", unit: "mg" },
  iron: { label: "Iron", unit: "mg" },
  magnesium: { label: "Magnesium", unit: "mg" },
  zinc: { label: "Zinc", unit: "mg" },
  vitaminA: { label: "Vitamin A (RAE)", unit: "µg" },
  vitaminB12: { label: "Vitamin B12", unit: "µg" },
  vitaminC: { label: "Vitamin C", unit: "mg" },
  vitaminD: { label: "Vitamin D", unit: "µg" },
};

export const emptyProfile = (): NutrientProfile =>
  Object.fromEntries(EXTENDED_NUTRIENTS.map((k) => [k, null])) as NutrientProfile;

/** Where a food's numbers come from. Drives badges and how much to trust them. */
export type FoodSource =
  | "usda" // USDA FoodData Central (bundled reference)
  | "label" // typed from a nutrition label by the user
  | "recipe" // computed from a recipe version
  | "user" // entered by the user without a label
  | "history"; // saved from an earlier journal entry

/**
 * A household measure for a food. `source` says who defined the gram weight;
 * `uncertaintyPct` is a ± range the UI shows (null when exact or unknown).
 */
export interface PortionDef {
  label: string;
  /** How many of `unit` the label describes ("1 cup" → 1). */
  amount: number;
  grams: number;
  source: "usda" | "user" | "label" | "recipe" | "estimate";
  uncertaintyPct: number | null;
  /** Normalised unit key for matching parser units (cup, tbsp, piece, katori…). */
  unit: string | null;
}

export interface Food {
  id: string;
  name: string;
  brand: string | null;
  category: string;
  aliases: string[];
  per100g: NutrientProfile;
  portions: PortionDef[];
  source: FoodSource;
  /** FDC id, label photo note, recipe version id… */
  sourceRef: string | null;
  /** Diet facts used by the optimizer's exclusions; null = unknown. */
  diet: FoodDietFlags | null;
  /** g per ml, when the food is usually measured by volume (milk ≈ 1.03). Null = unknown. */
  densityGPerMl: number | null;
}

export interface FoodDietFlags {
  vegetarian: boolean | null;
  vegan: boolean | null;
  containsEgg: boolean | null;
  allergens: string[];
}

/** The bundled USDA record (generated). */
export interface ReferenceFoodRecord {
  id: string;
  fdcId: number;
  name: string;
  category: string;
  aliases: string[];
  sourceDescription: string;
  per100g: NutrientProfile;
  portions: { label: string; amount: number; grams: number }[];
}
