import { describe, expect, it } from "vitest";
import { dateRange } from "@/lib/utils/dates";
import { calendar, completionRate, stepChallenge, streaks, type Habit, type HabitLog } from "./habits";

const daily: Habit = { id: "h", name: "Walk", schedule: { kind: "daily" }, target: null, startDate: "2026-03-01", archivedAt: null };
const log = (date: string, over: Partial<HabitLog> = {}): HabitLog => ({ habitId: "h", date, done: true, rest: false, value: null, ...over });

describe("habit streaks", () => {
  it("counts consecutive days, excuses rest days, and keeps today pending", () => {
    const logs = [log("2026-03-01"), log("2026-03-02"), log("2026-03-03", { done: false, rest: true }), log("2026-03-04"), log("2026-03-05")];
    expect(streaks(daily, logs, "2026-03-06")).toEqual({ current: 4, best: 4, unit: "days" });
    expect(streaks(daily, logs, "2026-03-07").current).toBe(0); // the 6th was missed
  });
  it("respects weekday schedules and numeric targets", () => {
    const mwf: Habit = { ...daily, schedule: { kind: "weekdays", days: [1, 3, 5] } }; // 2026-03-02 is Monday
    const logs = [log("2026-03-02"), log("2026-03-04"), log("2026-03-06"), log("2026-03-09")];
    expect(streaks(mwf, logs, "2026-03-10").current).toBe(4);
    const water: Habit = { ...daily, target: { value: 2500, unit: "ml" } };
    expect(streaks(water, [log("2026-03-01", { done: false, value: 2600 }), log("2026-03-02", { done: false, value: 2000 })], "2026-03-03").current).toBe(0);
    expect(streaks(water, [log("2026-03-01", { done: false, value: 2600 })], "2026-03-02").current).toBe(1);
  });
  it("handles weekly targets", () => {
    const weekly: Habit = { ...daily, schedule: { kind: "weekly", times: 3 }, startDate: "2026-03-02" };
    const logs = ["2026-03-02", "2026-03-04", "2026-03-06", "2026-03-09", "2026-03-10", "2026-03-12"].map((d) => log(d));
    expect(streaks(weekly, logs, "2026-03-18")).toMatchObject({ current: 2, unit: "weeks" });
    expect(completionRate(weekly, logs, "2026-03-02", "2026-03-15", "2026-03-18")).toEqual({ done: 6, due: 6, pct: 100 });
  });
  it("computes completion and calendars", () => {
    const logs = [log("2026-03-01"), log("2026-03-03")];
    expect(completionRate(daily, logs, "2026-03-01", "2026-03-04", "2026-03-04")).toEqual({ done: 2, due: 3, pct: 67 });
    expect(calendar(daily, logs, "2026-02-28", "2026-03-05", "2026-03-04").map((c) => c.status)).toEqual(["before-start", "done", "missed", "done", "pending", "future"]);
  });
});

describe("step challenge calculator", () => {
  const hist = new Map(dateRange("2026-02-01", "2026-02-28").map((d) => [d, 8000]));
  const steps = new Map(dateRange("2026-03-01", "2026-03-10").map((d) => [d, 9000]));

  it("computes required average, projection and scenarios", () => {
    const all = new Map([...hist, ...steps]);
    const r = stepChallenge({ targetTotal: 310_000, start: "2026-03-01", end: "2026-03-31", today: "2026-03-10", steps, todayFinal: true, history: all });
    expect(r.total).toBe(90_000);
    expect(r.remaining).toBe(220_000);
    expect(r.daysRemaining).toBe(21);
    expect(r.requiredDailyAverage).toBe(Math.ceil(220_000 / 21)); // 10,477
    expect(r.historicalAverage).toBe(8321); // (19 × 8,000 + 9 × 9,000) ÷ 28, Feb 10 → Mar 9
    expect(r.projectedFinal).toBe(90_000 + 8321 * 21);
    expect(r.onTrack).toBe(false);
    expect(r.scenarios.map((s) => s.label)).toEqual(["Your recent average", "Recent average + 2,000", "Needed to reach the target"]);
    expect(r.scenarios[2].reachesTarget).toBe(true);
  });
  it("counts today as remaining while steps are still counting", () => {
    const r = stepChallenge({ targetTotal: 310_000, start: "2026-03-01", end: "2026-03-31", today: "2026-03-10", steps, todayFinal: false, history: hist });
    expect(r.daysRemaining).toBe(22);
  });
  it("compares with manually entered competitors and warns about unsafe targets", () => {
    const r = stepChallenge({ targetTotal: 900_000, start: "2026-03-01", end: "2026-03-31", today: "2026-03-10", steps, todayFinal: true, history: hist, competitors: [{ name: "Friend", total: 120_000 }, { name: "Other", total: 50_000 }] });
    expect(r.competitors[0]).toMatchObject({ gap: -30_000, requiredToPass: Math.ceil(30_001 / 21) });
    expect(r.competitors[1]).toMatchObject({ gap: 40_000, requiredToPass: null });
    expect(r.warnings.join(" ")).toMatch(/consider a smaller target/);
  });
  it("tells you to stop pushing once the target is reached", () => {
    const r = stepChallenge({ targetTotal: 50_000, start: "2026-03-01", end: "2026-03-31", today: "2026-03-10", steps, todayFinal: true, history: hist });
    expect(r.remaining).toBe(0);
    expect(r.warnings.join(" ")).toMatch(/no need to keep pushing/);
  });
});
