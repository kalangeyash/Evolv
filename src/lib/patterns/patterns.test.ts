import { describe, expect, it } from "vitest";
import { dateRange, fromISODate } from "@/lib/utils/dates";
import { benjaminiHochberg, compareGroups, correlationInference, discoverPatterns, mannWhitney, pairSeries, pearson, ranks, spearman, type Series } from "./patterns";

describe("correlation statistics", () => {
  it("matches hand-computed values", () => {
    expect(pearson([1, 2, 3, 4, 5], [2, 4, 6, 8, 10])).toBeCloseTo(1, 12);
    expect(pearson([1, 2, 3, 4, 5], [5, 4, 3, 2, 1])).toBeCloseTo(-1, 12);
    // x = 1..5, y = 2,4,5,4,5 → r = 6 / √(10 × 6) = 0.7746
    expect(pearson([1, 2, 3, 4, 5], [2, 4, 5, 4, 5])).toBeCloseTo(0.774597, 5);
    expect(pearson([1, 1, 1], [1, 2, 3])).toBeNull();
  });
  it("ranks ties by average and Spearman is monotone-invariant", () => {
    expect(ranks([10, 20, 20, 30])).toEqual([1, 2.5, 2.5, 4]);
    expect(spearman([1, 2, 3, 4, 5], [1, 8, 27, 64, 125])).toBeCloseTo(1, 12);
  });
  it("Fisher z inference", () => {
    // r = 0.5, n = 28: z = 0.5493, SE = 0.2 → p ≈ 0.006, CI tanh(0.5493 ± 0.392) = 0.155–0.736
    const i = correlationInference(0.5, 28, "pearson");
    expect(i.p).toBeCloseTo(0.006, 3);
    expect(i.low).toBeCloseTo(0.155, 2);
    expect(i.high).toBeCloseTo(0.736, 2);
  });
  it("Benjamini–Hochberg", () => {
    // Classic example: p = .01, .04, .03, .005 (m = 4) → q = .02, .04, .04, .02
    expect(benjaminiHochberg([0.01, 0.04, 0.03, 0.005]).map((q) => Number(q.toFixed(3)))).toEqual([0.02, 0.04, 0.04, 0.02]);
  });
  it("Mann–Whitney", () => {
    const r = mannWhitney([1, 2, 3, 4, 5, 6, 7, 8], [11, 12, 13, 14, 15, 16, 17, 18])!;
    expect(r.u).toBe(0);
    expect(r.effect).toBe(-1);
    expect(r.p).toBeLessThan(0.01);
  });
});

const days = dateRange("2026-01-01", "2026-03-31");
const series = (f: (i: number) => number | null): Series => new Map(days.flatMap((d, i) => { const v = f(i); return v === null ? [] : [[d, v] as const]; }));
// Deterministic pseudo-noise.
const noise = (i: number) => ((Math.sin(i * 12.9898) * 43758.5453) % 1);

describe("pattern discovery", () => {
  it("pairs with lags", () => {
    const x: Series = new Map([["2026-01-01", 1], ["2026-01-02", 2], ["2026-01-03", 3]]);
    const y: Series = new Map([["2026-01-02", 10], ["2026-01-03", 20]]);
    expect(pairSeries(x, y, 1)).toEqual({ dates: ["2026-01-01", "2026-01-02"], xs: [1, 2], ys: [10, 20], unpaired: 1 });
  });

  it("reports a reliable lagged relationship and refuses with little data", () => {
    const sleep = series((i) => 400 + 60 * noise(i));
    const volume = series((i) => (i === 0 ? null : 5000 + 20 * (400 + 60 * noise(i - 1)) + 300 * noise(i * 7)));
    const random = series((i) => 100 + 50 * noise(i * 3 + 1));
    const few = series((i) => (i < 10 ? i : null));
    const out = discoverPatterns([
      { id: "sleep-volume", title: "Sleep and next-day volume", xLabel: "Sleep", yLabel: "Training volume", x: sleep, y: volume, lagDays: 1, alternatives: ["Rest days"] },
      { id: "noise", title: "Unrelated", xLabel: "Sleep", yLabel: "Noise", x: sleep, y: random, lagDays: 0, alternatives: [] },
      { id: "few", title: "Too few", xLabel: "A", yLabel: "B", x: few, y: few, lagDays: 0, alternatives: [] },
    ]);
    const [a, b, c] = out;
    expect(a.tier).toBe("reliable");
    expect(a.direction).toBe("positive");
    expect(a.summary).toMatch(/next day/);
    expect(a.limitations[0]).toMatch(/not evidence that one causes/);
    expect(b.tier).not.toBe("reliable");
    expect(c).toMatchObject({ tier: "insufficient", spearman: null });
    expect(c.summary).toMatch(/at least 14 days/);
  });

  it("screens outliers before correlating", () => {
    const x = series((i) => i % 10);
    const y = series((i) => (i === 5 ? 10_000 : 50 + 10 * noise(i)));
    const [f] = discoverPatterns([{ id: "o", title: "o", xLabel: "X", yLabel: "Y", x, y, lagDays: 0, alternatives: [] }]);
    expect(f.outliersRemoved).toBe(1);
  });
});

describe("group comparison", () => {
  it("compares weekends with weekdays", () => {
    const intake = series((i) => ([0, 6].includes(fromISODate(days[i]).getDay()) ? 2600 : 2000) + 50 * noise(i));
    const r = compareGroups({ id: "wk", title: "Weekend intake", metricLabel: "Calories", unit: "kcal", series: intake, inA: (d) => [0, 6].includes(fromISODate(d).getDay()), aLabel: "Weekends", bLabel: "Weekdays" });
    expect(r.tier).toBe("reliable");
    expect(r.difference).toBeGreaterThan(500);
    expect(r.summary).toMatch(/higher on weekends/);
    const tiny = compareGroups({ id: "t", title: "t", metricLabel: "Calories", unit: "kcal", series: new Map([["2026-01-03", 1]]), inA: () => true, aLabel: "A", bLabel: "B" });
    expect(tiny.tier).toBe("insufficient");
  });
});
