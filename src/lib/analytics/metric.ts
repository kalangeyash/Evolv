/**
 * Shared arithmetic for "value against a target" displays. Deterministic and
 * null-safe: a missing value or target yields null fields, never zero.
 */

/**
 * How a target is read.
 * - `atLeast`: reaching or passing it is the aim (protein, fiber, steps, water).
 * - `atMost`: staying at or under it is the aim (sugar, sodium).
 * - `near`: landing within ±tolerance is the aim (calories).
 */
export type TargetMode = "atLeast" | "atMost" | "near";

export type TargetStatus = "met" | "under" | "over" | "within" | "unknown";

export interface TargetProgress {
  value: number | null;
  target: number | null;
  /** target − value. Positive = still to go; negative = past the target. */
  remaining: number | null;
  /** value / target × 100, unclamped. */
  percent: number | null;
  status: TargetStatus;
}

export function targetProgress(
  value: number | null | undefined,
  target: number | null | undefined,
  mode: TargetMode = "atLeast",
  tolerancePct = 5,
): TargetProgress {
  const v = value ?? null;
  const t = target ?? null;
  if (v === null || t === null || !Number.isFinite(v) || !Number.isFinite(t) || t <= 0) {
    return { value: v, target: t, remaining: v !== null && t !== null ? t - v : null, percent: null, status: "unknown" };
  }
  const percent = (v / t) * 100;
  const remaining = t - v;
  let status: TargetStatus;
  if (mode === "atLeast") status = v >= t ? "met" : "under";
  else if (mode === "atMost") status = v <= t ? "within" : "over";
  else {
    const band = (t * tolerancePct) / 100;
    status = Math.abs(v - t) <= band ? "within" : v < t ? "under" : "over";
  }
  return { value: v, target: t, remaining, percent, status };
}

export interface Change {
  /** current − previous. */
  diff: number;
  /** Relative change in percent, null when previous is 0. */
  percent: number | null;
  direction: "up" | "down" | "flat";
}

/** Change between two values. Null when either side is missing. */
export function change(current: number | null | undefined, previous: number | null | undefined, flatEpsilon = 1e-9): Change | null {
  if (current === null || current === undefined || previous === null || previous === undefined) return null;
  if (!Number.isFinite(current) || !Number.isFinite(previous)) return null;
  const diff = current - previous;
  const direction = Math.abs(diff) <= flatEpsilon ? "flat" : diff > 0 ? "up" : "down";
  return { diff, percent: previous === 0 ? null : (diff / Math.abs(previous)) * 100, direction };
}

/**
 * Whether a direction of change is favourable. `goodDirection` is "up" for
 * steps/protein, "down" for e.g. resting heart rate, and "none" when no
 * direction is inherently better (weight, during recomposition).
 */
export function changeTone(c: Change | null, goodDirection: "up" | "down" | "none"): "good" | "bad" | "neutral" {
  if (!c || c.direction === "flat" || goodDirection === "none") return "neutral";
  return c.direction === goodDirection ? "good" : "bad";
}
