/**
 * Data-confidence vocabulary for nutrition records (brief §9).
 *
 * The stored column (`food_entries.estimation_method`) is part of the
 * backend contract in V2_PLAN.md §3c. Until it exists, `methodForEntry`
 * derives the only classification the current data supports honestly:
 * imported reports come from photographs, so they are photo estimates;
 * manual entries are manual estimates unless stated otherwise.
 */

export type EstimationMethod = "weighed" | "label" | "recipe" | "photo" | "manual" | "unknown";

export const METHOD_LABEL: Record<EstimationMethod, string> = {
  weighed: "Weighed",
  label: "Label verified",
  recipe: "Recipe calculated",
  photo: "Photo estimate",
  manual: "Manual estimate",
  unknown: "Unknown source",
};

export const METHOD_DESCRIPTION: Record<EstimationMethod, string> = {
  weighed: "Portion weighed on a scale; nutrient values from a reference database.",
  label: "Values checked against the product's nutrition label.",
  recipe: "Calculated from a recipe's weighed ingredients.",
  photo: "Estimated from a photograph. Portion size and hidden ingredients can make this differ substantially from the real values.",
  manual: "Estimated by hand without weighing or a label.",
  unknown: "The origin of these values was not recorded.",
};

/** Verified methods measure or read the values; the others estimate them. */
export function isVerified(m: EstimationMethod): boolean {
  return m === "weighed" || m === "label" || m === "recipe";
}

export function methodForEntry(e: { source: string; estimationMethod?: EstimationMethod | null }): EstimationMethod {
  if (e.estimationMethod) return e.estimationMethod;
  if (e.source === "import") return "photo";
  if (e.source === "manual") return "manual";
  return "unknown";
}

export interface ConfidenceSplit<T> {
  verified: T[];
  estimated: T[];
}

export function splitByConfidence<T extends { source: string; estimationMethod?: EstimationMethod | null }>(entries: T[]): ConfidenceSplit<T> {
  const verified: T[] = [];
  const estimated: T[] = [];
  for (const e of entries) (isVerified(methodForEntry(e)) ? verified : estimated).push(e);
  return { verified, estimated };
}
