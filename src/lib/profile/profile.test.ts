import { describe, expect, it } from "vitest";
import {
  activeDays, assignPrimary, completeGoal, currentRevision, formatWeight, kgToLb, lbToKg, newGoal, pauseGoal, resumeGoal, reviseGoal, revisionOn,
  validateFitnessProfile, validateGoalRevision, type GoalRevision,
} from "./profile";

const first: Omit<GoalRevision, "status"> = {
  at: "2026-01-01T00:00:00Z", effectiveFrom: "2026-01-01", title: "Lose fat", priority: "primary",
  metric: { kind: "weight", unit: "kg" }, target: { min: 78, max: 80 }, targetDate: "2026-06-30", note: null,
};

describe("fitness profile", () => {
  it("validates and cleans", () => {
    const { value, errors } = validateFitnessProfile({ workoutDays: [1, 3, 3, 9 as never, 5], exclusions: [" peanut ", "peanut", ""], wakeTime: "6:30", equipment: ["dumbbells", "laser" as never] });
    expect(errors).toEqual(["Wake time must be HH:mm."]);
    expect(value.workoutDays).toEqual([1, 3, 5]);
    expect(value.exclusions).toEqual(["peanut"]);
    expect(value.equipment).toEqual(["dumbbells"]);
    expect(validateFitnessProfile({ mealsPerDay: 2.5, sessionMinutes: 5 }).errors).toHaveLength(2);
  });
  it("converts units exactly", () => {
    expect(lbToKg(kgToLb(80))).toBeCloseTo(80, 10);
    expect(kgToLb(1)).toBeCloseTo(2.20462, 4);
    expect(formatWeight(80, "imperial")).toBe("176.4 lb");
    expect(formatWeight(null, "metric")).toBe("—");
  });
});

describe("fitness goals keep their history", () => {
  const g0 = newGoal("g", "fat-loss", first);

  it("appends revisions for pause, resume, revise and complete", () => {
    let g = pauseGoal(g0, "2026-02-01", "t1", "Travel");
    g = resumeGoal(g, "2026-02-15", "t2");
    g = reviseGoal(g, { target: { min: 76, max: 78 } }, "2026-03-01", "t3");
    g = completeGoal(g, "2026-05-20", "t4");
    expect(g.revisions.map((r) => r.status)).toEqual(["active", "paused", "active", "active", "completed"]);
    expect(g.revisions[0].target).toEqual({ min: 78, max: 80 }); // untouched
    expect(currentRevision(g).target).toEqual({ min: 76, max: 78 });
    expect(revisionOn(g, "2026-02-10")?.status).toBe("paused");
    expect(revisionOn(g, "2026-03-05")?.target).toEqual({ min: 76, max: 78 });
    expect(revisionOn(g, "2025-12-31")).toBeNull();
    // Jan (31) + 1–15 Feb paused excluded + 15 Feb–20 May active (94).
    expect(activeDays(g, "2026-06-01")).toBe(31 + 94);
  });

  it("refuses edits to a finished goal and back-dated revisions", () => {
    const done = completeGoal(g0, "2026-02-01", "t");
    expect(() => reviseGoal(done, { title: "x" }, "2026-02-02", "t")).toThrow();
    expect(() => reviseGoal(g0, { title: "x" }, "2025-12-01", "t")).toThrow();
    expect(currentRevision(reviseGoal(done, { status: "active" }, "2026-02-02", "t")).status).toBe("active");
  });

  it("keeps a single active primary goal", () => {
    const a = g0;
    const b = newGoal("b", "strength", { ...first, title: "Bench 100", priority: "secondary" });
    const out = assignPrimary([a, b], "b", "2026-03-01", "t");
    expect(out.map((g) => currentRevision(g).priority)).toEqual(["secondary", "primary"]);
  });

  it("validates revisions", () => {
    expect(validateGoalRevision({ ...first, status: "active", title: "", target: { min: 5, max: 1 }, targetDate: "2025-01-01" })).toHaveLength(3);
  });
});
