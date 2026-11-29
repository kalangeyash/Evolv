/**
 * Pure planning for how a report's food entries land on a day that may
 * already hold entries. Used by persistence and by the preview (so the
 * preview's day total matches what will actually be saved).
 */
import type { FoodEntry, NutrientKey } from "@/lib/db/types";
import { NUTRIENT_KEYS } from "@/lib/db/types";
import { entrySignature, normalizeFoodName, type ParsedEntry } from "@/lib/parser";

export type ImportMode = "new" | "replace" | "merge";

export type FoodAction =
  | { kind: "insert" }
  /** A JSON report re-sent an entry_number already imported for the day, with changes. */
  | { kind: "update"; existing: FoodEntry; changed: string[] }
  /** Already stored with the same values. */
  | { kind: "same"; existing: FoodEntry }
  /** Already stored and edited by the user in EVOLV; the user's version wins. */
  | { kind: "keep-corrected"; existing: FoodEntry }
  /** Text merge: matched an existing entry by time, name and calories. */
  | { kind: "duplicate" }
  /** A day-table row for a meal the day already holds. */
  | { kind: "in-day"; existing: FoodEntry };

export interface FoodPlanItem {
  entry: ParsedEntry;
  action: FoodAction;
}

/** Fields an update may change, compared to decide "same" vs "update". */
export const UPDATABLE_FOOD_FIELDS = [
  "time",
  "mealCategory",
  "mealLabel",
  "mealName",
  "description",
  "quantity",
  "brand",
  ...NUTRIENT_KEYS,
  "foodScore",
  "foodScoreScale",
  "approximateFields",
  "notes",
  "details",
] as const;

export function foodValuesFrom(e: ParsedEntry): Pick<FoodEntry, (typeof UPDATABLE_FOOD_FIELDS)[number]> {
  return {
    time: e.time,
    mealCategory: e.mealCategory,
    mealLabel: e.mealLabel,
    mealName: e.mealName.trim(),
    description: e.description,
    quantity: e.quantity,
    brand: e.brand,
    calories: e.calories,
    protein: e.protein,
    carbs: e.carbs,
    fat: e.fat,
    fiber: e.fiber,
    foodScore: e.foodScore,
    foodScoreScale: e.foodScoreScale,
    approximateFields: e.approximateFields,
    notes: e.notes ?? null,
    details: e.details ?? null,
  };
}

/** Key order of stored jsonb is not preserved, so objects are compared canonically. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v as object)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v ?? null);
}

const sameValue = (a: unknown, b: unknown) =>
  Array.isArray(a) && Array.isArray(b) && a.every((x) => typeof x === "string")
    ? canonical([...a].sort()) === canonical([...(b as unknown[])].sort())
    : canonical(a) === canonical(b);

/**
 * Decide what happens to each included entry.
 *
 * - JSON reports (byEntryNumber): an entry whose entry_number was already
 *   imported for the day updates that stored entry, unless the user corrected
 *   it in EVOLV. Entries without a number fall back to the text rules.
 * - Text merge: entries matching an existing one by time + name (+ calories)
 *   are skipped.
 * - Day-table rows (fromSummary) are added only when the day holds no entry
 *   with that number, time or name; they never update anything.
 *
 * `existing` must already exclude rows a replace will remove.
 */
export function planFood(opts: { entries: ParsedEntry[]; existing: FoodEntry[]; mode: ImportMode; byEntryNumber: boolean }): FoodPlanItem[] {
  const { entries, existing, mode, byEntryNumber } = opts;
  const imported = new Map<number, FoodEntry>();
  if (byEntryNumber) {
    for (const f of existing) {
      if (f.source === "import" && f.entryNumber !== null && !imported.has(f.entryNumber)) imported.set(f.entryNumber, f);
    }
  }
  const sigs = new Set(existing.map((f) => entrySignature(f)));
  const names = new Set(existing.map((f) => `${f.time ?? ""}|${normalizeFoodName(f.mealName)}`));
  const inDay = (e: ParsedEntry) =>
    existing.find(
      (f) =>
        (e.entryNumber !== null && f.entryNumber === e.entryNumber) ||
        (e.time !== null && f.time === e.time) ||
        normalizeFoodName(f.mealName) === normalizeFoodName(e.mealName),
    );

  return entries
    .filter((e) => e.include)
    .map((entry): FoodPlanItem => {
      if (entry.fromSummary) {
        const found = inDay(entry);
        return { entry, action: found ? { kind: "in-day", existing: found } : { kind: "insert" } };
      }
      const match = entry.entryNumber !== null ? imported.get(entry.entryNumber) : undefined;
      if (match) {
        if (match.corrected) return { entry, action: { kind: "keep-corrected", existing: match } };
        const next = foodValuesFrom(entry);
        const changed = UPDATABLE_FOOD_FIELDS.filter((k) => !sameValue(next[k], match[k]));
        return changed.length ? { entry, action: { kind: "update", existing: match, changed } } : { entry, action: { kind: "same", existing: match } };
      }
      if (mode === "merge" && (sigs.has(entrySignature(entry)) || names.has(`${entry.time ?? ""}|${normalizeFoodName(entry.mealName)}`))) {
        return { entry, action: { kind: "duplicate" } };
      }
      return { entry, action: { kind: "insert" } };
    });
}

/** The day's food after the plan is applied (nutrients only), for total checks. */
export function projectDay(existing: FoodEntry[], plan: FoodPlanItem[]): Pick<ParsedEntry, NutrientKey>[] {
  const updates = new Map(plan.filter((p) => p.action.kind === "update").map((p) => [(p.action as { existing: FoodEntry }).existing.id, p.entry]));
  return [
    ...existing.map((f) => updates.get(f.id) ?? f),
    ...plan.filter((p) => p.action.kind === "insert").map((p) => p.entry),
  ];
}
