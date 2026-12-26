import { describe, expect, it } from "vitest";
import { compareScenarios, kcalPerStep, simulate, type SimulationBaseline } from "./simulator";

const base: SimulationBaseline = {
  weightKg: 80, maintenance: { kcal: 2600, low: 2500, high: 2700, source: "observed" }, avgIntake: 2400, targetIntake: 2200, adherencePct: 70, offTargetIntake: 2800,
  avgSteps: 7000, sessionsPerWeek: 6, kcalPerSession: 300, sessionMinutes: 60,
};

describe("simulator", () => {
  it("current routine: intake − maintenance, ÷ 7700", () => {
    const r = simulate(base, { label: "now", weeks: 12 }, "2026-03-01");
    expect(r.balance).toEqual({ kcal: -200, low: -300, high: -100 });
    expect(r.kgPerWeek.mid).toBeCloseTo((-200 * 7) / 7700, 2); // −0.18
    expect(r.activityDelta.kcal).toBe(0);
    expect(r.trajectory[12].mid).toBeCloseTo(80 - 0.18 * 12, 1);
    expect(r.assumptions.join(" ")).toMatch(/Nothing in your records or goals is changed/);
  });

  it("adds only the change in steps (no double counting)", () => {
    const r = simulate(base, { label: "10k", steps: 10_000, weeks: 12 }, "2026-03-01");
    const d = 3000 * kcalPerStep(80); // 136.8
    expect(r.activityDelta.kcal).toBe(Math.round(d));
    expect(r.balance.kcal).toBe(Math.round(-200 - d));
    expect(simulate(base, { label: "same", steps: 7000, weeks: 4 }, "2026-03-01").activityDelta.kcal).toBe(0);
  });

  it("uses logged session energy for workout frequency changes", () => {
    const r = simulate(base, { label: "4 days", sessionsPerWeek: 4, weeks: 8 }, "2026-03-01");
    expect(r.activityDelta.kcal).toBe(Math.round((-2 * 300) / 7)); // −86
    expect(r.balance.kcal).toBe(-200 + 86);
  });

  it("models adherence as a mix of on- and off-target days", () => {
    const r = simulate(base, { label: "90%", adherencePct: 90, weeks: 8 }, "2026-03-01");
    expect(r.dailyIntake).toBe(Math.round(0.9 * 2200 + 0.1 * 2800)); // 2260
  });

  it("gives goal windows as ranges and warns on aggressive scenarios", () => {
    const r = simulate(base, { label: "cut", intakeDelta: -300, weeks: 20, targetWeightKg: 76 }, "2026-03-01");
    expect(r.goal!.earliestWeeks!).toBeLessThanOrEqual(r.goal!.likelyWeeks!);
    expect(r.goal!.likelyWeeks!).toBeLessThanOrEqual(r.goal!.latestWeeks!);
    expect(r.warnings.join(" ")).toMatch(/Beyond 12 weeks/);
    const crash = simulate(base, { label: "crash", intake: 1000, weeks: 4 }, "2026-03-01");
    expect(crash.warnings.join(" ")).toMatch(/medical supervision/);
    expect(crash.warnings.join(" ")).toMatch(/1% of body weight/);
  });

  it("has no goal window when the scenario moves away from the target", () => {
    expect(simulate(base, { label: "bulk", intakeDelta: 600, weeks: 8, targetWeightKg: 75 }, "2026-03-01").goal?.likelyWeeks).toBeNull();
  });

  it("compares with the current routine and never mutates the baseline", () => {
    const copy = structuredClone(base);
    const c = compareScenarios(base, { label: "−150", intakeDelta: -150, weeks: 12 }, "2026-03-01");
    expect(c.difference.kcalPerDay).toBe(-150);
    expect(c.difference.kgAtEnd).toBeCloseTo((-150 * 7 * 12) / 7700, 1);
    expect(base).toEqual(copy);
  });
});
