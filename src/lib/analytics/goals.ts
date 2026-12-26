import type { GoalVersion, ISODate, NutrientKey } from "@/lib/db/types";

/**
 * The goal version in force on a date: the latest version whose
 * effectiveFrom is on or before the date. Dates before every version use the
 * earliest one. `versions` need not be sorted.
 */
export function goalsForDate(versions: GoalVersion[], date: ISODate): GoalVersion | null {
  if (!versions.length) return null;
  const sorted = [...versions].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
  let current = sorted[0];
  for (const v of sorted) {
    if (v.effectiveFrom <= date) current = v;
    else break;
  }
  return current;
}

/** Energy implied by macro targets: protein × 4 + carbs × 4 + fat × 9 (Atwater factors). */
export function macroCalories(t: { protein: number; carbs: number; fat: number }): number {
  return t.protein * 4 + t.carbs * 4 + t.fat * 9;
}

export interface MacroConsistency {
  derived: number;
  target: number;
  difference: number;
  differencePct: number;
  /** True when the macro-derived energy differs from the calorie target by more than 10%. */
  material: boolean;
}

export function macroConsistency(t: { calories: number; protein: number; carbs: number; fat: number }): MacroConsistency {
  const derived = macroCalories(t);
  const difference = derived - t.calories;
  const differencePct = t.calories ? (difference / t.calories) * 100 : 0;
  return { derived, target: t.calories, difference, differencePct, material: Math.abs(differencePct) > 10 };
}

/**
 * The band around a target that counts as "met", as a fraction of the target.
 * These rules are shown in the Goals screen so the definition is never hidden:
 * - calories: within ±tolerance% of target
 * - protein, fiber: at least 95% of target (more is fine; no upper limit)
 * - carbs, fat: within ±10% of target
 */
export function goalBand(key: NutrientKey, calorieTolerancePct = 5): { lower: number; upper: number | null } {
  switch (key) {
    case "calories":
      return { lower: calorieTolerancePct / 100, upper: calorieTolerancePct / 100 };
    case "protein":
    case "fiber":
      return { lower: 0.05, upper: null };
    default:
      return { lower: 0.1, upper: 0.1 };
  }
}

/** Above this ratio, protein and fiber show as "above" (informational; still met). */
const ABOVE_INFO_RATIO = 0.1;

/**
 * Relative tolerance for floating-point boundary comparisons. 1900 / 2000
 * is exactly 95%, but `Math.abs(0.95 - 1) * 100` is 5.000000000000004 in
 * binary floating point; comparing against limits computed from the target
 * with a tiny relative epsilon makes exact limits inclusive. 1e-9 of a
 * 2,000 kcal target is 0.000002 kcal, far below any meaningful difference.
 */
const REL_EPSILON = 1e-9;

const usable = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;

export type TargetComparison = "below" | "within" | "above" | "unknown";

/**
 * Shared, numerically reliable comparison of a value with a target band.
 * Limits are inclusive: a value exactly on a limit is "within".
 * Non-finite or negative values and non-positive targets are "unknown".
 */
export function compareToTarget(key: NutrientKey, consumed: number | null | undefined, target: number | null | undefined, calorieTolerancePct = 5): TargetComparison {
  if (!usable(consumed) || !usable(target) || target <= 0) return "unknown";
  const band = goalBand(key, calorieTolerancePct);
  const eps = target * REL_EPSILON;
  const low = target * (1 - band.lower);
  if (consumed < low - eps) return "below";
  if (band.upper !== null && consumed > target * (1 + band.upper) + eps) return "above";
  return "within";
}

/** Whether a day's intake "met" a nutrient target (see goalBand). Null when unknown. */
export function targetMet(key: NutrientKey, consumed: number | null, target: number | null, calorieTolerancePct = 5): boolean | null {
  const c = compareToTarget(key, consumed, target, calorieTolerancePct);
  return c === "unknown" ? null : c === "within";
}

export type ProgressState = "below" | "within" | "above" | "unknown";

/**
 * Progress-bar state. Agrees with targetMet by construction: "within" ⇔ met,
 * except protein and fiber, which also show "above" past +10% (still met).
 */
export function progressState(key: NutrientKey, consumed: number | null, target: number | null, calorieTolerancePct = 5): ProgressState {
  const c = compareToTarget(key, consumed, target, calorieTolerancePct);
  if ((key === "protein" || key === "fiber") && c === "within" && consumed! > target! * (1 + ABOVE_INFO_RATIO) + target! * REL_EPSILON) return "above";
  return c;
}
