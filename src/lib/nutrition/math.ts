import { EXTENDED_NUTRIENTS, emptyProfile, type ExtNutrientKey, type Food, type NutrientProfile } from "./types";

const round = (v: number, dp = 1) => {
  const p = 10 ** dp;
  return Math.round(v * p) / p;
};

/** Nutrients in `grams` of a food. Unknown stays unknown (null). */
export function nutrientsFor(food: Pick<Food, "per100g">, grams: number): NutrientProfile {
  const out = emptyProfile();
  if (!Number.isFinite(grams) || grams < 0) return out;
  for (const k of EXTENDED_NUTRIENTS) {
    const v = food.per100g[k];
    out[k] = v === null ? null : (v * grams) / 100;
  }
  return out;
}

export interface ProfileSum {
  totals: NutrientProfile;
  /** For each nutrient: how many parts supplied it, out of `parts`. */
  coverage: Record<ExtNutrientKey, { known: number; of: number }>;
  parts: number;
}

/**
 * Sum several nutrient profiles. A nutrient is a lower bound (partial) when
 * some parts lack it; `coverage` says how many supplied it. A nutrient no
 * part supplies stays null.
 */
export function sumProfiles(parts: NutrientProfile[]): ProfileSum {
  const totals = emptyProfile();
  const coverage = Object.fromEntries(EXTENDED_NUTRIENTS.map((k) => [k, { known: 0, of: parts.length }])) as ProfileSum["coverage"];
  for (const k of EXTENDED_NUTRIENTS) {
    let s: number | null = null;
    for (const p of parts) {
      const v = p[k];
      if (v === null || !Number.isFinite(v)) continue;
      s = (s ?? 0) + v;
      coverage[k].known++;
    }
    totals[k] = s;
  }
  return { totals, coverage, parts: parts.length };
}

export const isComplete = (s: ProfileSum, k: ExtNutrientKey) => s.parts > 0 && s.coverage[k].known === s.parts;

/** Round every value for display or storage (kcal and mg to whole numbers). */
export function roundProfile(p: NutrientProfile): NutrientProfile {
  const out = emptyProfile();
  for (const k of EXTENDED_NUTRIENTS) {
    const v = p[k];
    out[k] = v === null ? null : round(v, k === "calories" || k === "sodium" || k === "potassium" || k === "calcium" || k === "magnesium" ? 0 : 1);
  }
  return out;
}

/** Scale a profile measured over `fromGrams` to per-100 g. Null if fromGrams is not positive. */
export function per100From(total: NutrientProfile, fromGrams: number): NutrientProfile | null {
  if (!(fromGrams > 0)) return null;
  const out = emptyProfile();
  for (const k of EXTENDED_NUTRIENTS) {
    const v = total[k];
    out[k] = v === null ? null : (v * 100) / fromGrams;
  }
  return out;
}

/** Protein per 100 kcal: the density measure the optimizer and recommendations use. */
export function proteinDensity(food: Pick<Food, "per100g">): number | null {
  const { protein, calories } = food.per100g;
  if (protein === null || calories === null || calories <= 0) return null;
  return (protein / calories) * 100;
}
