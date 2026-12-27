import { describe, expect, it } from "vitest";
import { nutritionSeries } from "@/lib/analytics/nutrition";
import { dateRange, fromISODate, shiftDate } from "@/lib/utils/dates";
import { context, food, goal, weight } from "@/test/builders";
import { applyFeedback, runEngine, type EngineInput } from "./engine";

const TODAY = "2026-03-14";
const start = shiftDate(TODAY, -55);
const days = dateRange(start, TODAY);
const isWeekend = (d: string) => [0, 6].includes(fromISODate(d).getDay());

function input(over: Partial<EngineInput> = {}): EngineInput {
  const entries = days.flatMap((d) => [food(d, { calories: isWeekend(d) ? 2700 : 2000, protein: 150 })]);
  const nutrition = nutritionSeries(start, TODAY, entries, []);
  const weights = days.filter((_, i) => i % 2 === 0).map((d, i) => weight(d, 82 - i * 0.1));
  return { ...context({ today: TODAY, nutrition, food: entries, goals: [goal({ calories: 2000 })], weights }), now: "2026-03-14T08:00:00Z", ...over };
}

describe("intelligence engine", () => {
  it("produces evidenced insights with every required field", () => {
    const out = runEngine(input());
    expect(out.length).toBeGreaterThan(2);
    for (const i of out) {
      expect(i.id && i.key && i.category && i.title && i.observation && i.method && i.createdAt).toBeTruthy();
      expect(i.evidence.length).toBeGreaterThan(0);
      expect(["high", "medium", "low"]).toContain(i.confidence);
      expect(i.links.length).toBeGreaterThan(0);
    }
    const weekend = out.find((i) => i.key === "weekend-intake")!;
    expect(weekend.title).toBe("Weekends run higher");
    expect(weekend.observation).toMatch(/700 kcal higher on weekends \(2,700 kcal\) than on weekdays \(2,000 kcal\)/);
    expect(out.find((i) => i.key === "weight-trend")?.title).toMatch(/falling/);
  });

  it("never states insights from future records", () => {
    const base = input();
    const future = food("2026-04-01", { calories: 9000 });
    const out = runEngine({ ...base, food: [...base.food, future], nutrition: nutritionSeries(start, "2026-04-01", [...base.food, future], []) });
    expect(JSON.stringify(out)).not.toMatch(/9,?000/);
  });

  it("de-duplicates equivalent insights", () => {
    const keys = runEngine(input()).map((i) => i.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.filter((k) => k === "weight-trend")).toHaveLength(1);
  });

  it("suggests a maintenance review only with evidence, never applying it", () => {
    const flat = input({ maintenanceInUse: 1500, weights: days.map((d) => weight(d, 80)) });
    const m = runEngine(flat).find((i) => i.key === "maintenance-estimate")!;
    expect(m.action).toMatch(/only if you confirm/);
    expect(runEngine(input({ maintenanceInUse: 1500, weights: [] })).find((i) => i.key === "maintenance-estimate")).toBeUndefined();
  });

  it("respects dismiss (until evidence changes), snooze, irrelevant and helpful", () => {
    const out = runEngine(input());
    const w = out.find((i) => i.key === "weekend-intake")!;
    const at = "2026-03-14T09:00:00Z";
    expect(applyFeedback([w], [{ insightKey: w.key, fingerprint: w.fingerprint, kind: "dismissed", until: null, at }], TODAY)).toEqual([]);
    expect(applyFeedback([{ ...w, fingerprint: "changed" }], [{ insightKey: w.key, fingerprint: w.fingerprint, kind: "dismissed", until: null, at }], TODAY)).toHaveLength(1);
    expect(applyFeedback([w], [{ insightKey: w.key, fingerprint: null, kind: "snoozed", until: "2026-03-20", at }], TODAY)).toEqual([]);
    expect(applyFeedback([w], [{ insightKey: w.key, fingerprint: null, kind: "snoozed", until: "2026-03-20", at }], "2026-03-20")).toHaveLength(1);
    expect(applyFeedback([w], [{ insightKey: w.key, fingerprint: null, kind: "irrelevant", until: null, at }], "2026-04-01")).toEqual([]);
    expect(applyFeedback([w], [{ insightKey: w.key, fingerprint: null, kind: "helpful", until: null, at }], TODAY)[0].priority).toBe(w.priority + 1);
  });

  it("returns nothing for an empty account rather than invented insights", () => {
    expect(runEngine({ ...context({ today: TODAY, goals: [] }), now: "x" })).toEqual([]);
  });
});
