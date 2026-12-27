/**
 * Robust and descriptive statistics shared by body, recovery, pattern and
 * simulator engines. Pure; inputs are never mutated.
 */

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Median absolute deviation (raw, not scaled). */
export function mad(xs: number[]): number | null {
  const m = median(xs);
  if (m === null) return null;
  return median(xs.map((x) => Math.abs(x - m)));
}

/**
 * Modified z-score (Iglewicz & Hoaglin): 0.6745 × (x − median) / MAD.
 * |z| > 3.5 is the usual outlier rule. Null when MAD is 0.
 */
export function modifiedZ(x: number, xs: number[]): number | null {
  const m = median(xs);
  const d = mad(xs);
  if (m === null || d === null || d === 0) return null;
  return (0.6745 * (x - m)) / d;
}

export function meanOf(xs: number[]): number | null {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
}

/** Sample standard deviation (n − 1). */
export function sampleSd(xs: number[]): number | null {
  if (xs.length < 2) return null;
  const m = meanOf(xs)!;
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1));
}

export function quantile(xs: number[], q: number): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const pos = (s.length - 1) * Math.min(1, Math.max(0, q));
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}

/** Standard normal quantile (Acklam's rational approximation; |error| < 1.2e-9). */
export function normalQuantile(p: number): number {
  if (p <= 0 || p >= 1) throw new RangeError("p must be in (0, 1)");
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628274631];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const pl = 0.02425;
  if (p < pl) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > 1 - pl) return -normalQuantile(1 - p);
  const q = p - 0.5;
  const r = q * q;
  return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

/** Standard normal CDF (Abramowitz & Stegun 7.1.26 via erf; |error| < 1.5e-7). */
export function normalCdf(z: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(z * z) / 2);
  return z >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

export interface TheilSen {
  /** Median of pairwise slopes (y per unit x). */
  slope: number;
  intercept: number;
  /** Confidence interval for the slope (Sen 1968, normal approximation). */
  low: number;
  high: number;
  n: number;
}

/**
 * Theil–Sen estimator: slope = median of (yⱼ − yᵢ)/(xⱼ − xᵢ) over pairs with
 * xⱼ ≠ xᵢ; intercept = median(y − slope·x). Breakdown point ≈ 29%, so a few
 * outlying weigh-ins cannot drag the trend. CI: with N pair slopes sorted,
 * C = z·√(n(n−1)(2n+5)/18), bounds at ranks (N − C)/2 and (N + C)/2.
 * O(n²) time and memory; n ≤ ~400 daily points here.
 */
export function theilSen(points: { x: number; y: number }[], confidence = 0.9): TheilSen | null {
  const n = points.length;
  if (n < 3) return null;
  const slopes: number[] = [];
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const dx = points[j].x - points[i].x;
      if (dx !== 0) slopes.push((points[j].y - points[i].y) / dx);
    }
  }
  if (!slopes.length) return null;
  slopes.sort((a, b) => a - b);
  const slope = median(slopes)!;
  const intercept = median(points.map((p) => p.y - slope * p.x))!;
  const N = slopes.length;
  const z = normalQuantile(1 - (1 - confidence) / 2);
  const C = z * Math.sqrt((n * (n - 1) * (2 * n + 5)) / 18);
  const lo = Math.max(0, Math.floor((N - C) / 2));
  const hi = Math.min(N - 1, Math.ceil((N + C) / 2));
  return { slope, intercept, low: slopes[lo], high: slopes[hi], n };
}

/**
 * Time-aware exponentially weighted moving average. For a gap of Δ days,
 * α = 1 − 0.5^(Δ / halfLife), so a missed week counts as much as it should
 * and irregular weigh-ins are handled without resampling.
 */
export function ewma(points: { t: number; v: number }[], halfLife: number): { t: number; v: number; smooth: number }[] {
  const out: { t: number; v: number; smooth: number }[] = [];
  let s: number | null = null;
  let prevT = 0;
  for (const p of [...points].sort((a, b) => a.t - b.t)) {
    if (s === null) s = p.v;
    else {
      const alpha = 1 - 0.5 ** (Math.max(0, p.t - prevT) / halfLife);
      s = s + alpha * (p.v - s);
    }
    prevT = p.t;
    out.push({ t: p.t, v: p.v, smooth: s });
  }
  return out;
}
