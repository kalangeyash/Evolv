import { describe, expect, it } from "vitest";
import type { SleepEntry } from "@/lib/db/types";
import type { SleepDay, SleepSession } from "@/lib/health/sleep";
import { dateRange } from "@/lib/utils/dates";
import { personalBaseline, recoveryIndicator, type RecoveryDay } from "./recovery";
import { formatClock, percentages, sleepNights, summarizeNights } from "./sleep-insights";

const days = dateRange("2026-02-01", "2026-03-01");
const steady = (over: Partial<RecoveryDay> = {}): RecoveryDay[] =>
  days.map((date, i) => ({ date, sleepMin: 420 + (i % 3) * 10 - 10, restingHr: 58 + (i % 2), hrvMs: 60 + (i % 3) * 5, load: i % 7 === 0 ? 0 : 60, energy: null, soreness: null, ...over }));

describe("personal baseline", () => {
  it("is robust and requires enough days", () => {
    expect(personalBaseline([1, 2, 3], 1)).toBeNull();
    const b = personalBaseline([10, 10, 11, 11, 12, 12, 100], 0.5)!;
    expect(b.median).toBe(11);
    expect(b.scale).toBeCloseTo(1.4826, 4);
    expect(personalBaseline([5, 5, 5, 5, 5, 5, 5], 2)!.scale).toBe(2); // floor
  });
});

describe("recovery indicator", () => {
  it("is typical on a typical day", () => {
    const h = steady();
    const r = recoveryIndicator(h, "2026-03-01");
    expect(r.band).toBe("typical");
    expect(r.score).toBeGreaterThanOrEqual(40);
    expect(r.score).toBeLessThanOrEqual(60);
    expect(r.components.map((c) => c.key)).toEqual(["sleep", "restingHr", "hrv", "load"]);
    expect(r.missing.map((m) => m.key)).toEqual(["energy", "soreness"]);
    expect(r.confidence).toBe("high");
    expect(r.disclaimer).toMatch(/not a medical/);
  });
  it("drops after a short night, high resting HR and low HRV, and explains why", () => {
    const h = steady();
    h[h.length - 1] = { ...h[h.length - 1], sleepMin: 300, restingHr: 66, hrvMs: 35, energy: 2, soreness: 4 };
    const r = recoveryIndicator(h, "2026-03-01");
    expect(r.band).toBe("below-usual");
    expect(r.components.find((c) => c.key === "restingHr")!.status).toBe("worse");
    expect(r.components.find((c) => c.key === "sleep")!.explanation).toMatch(/5 h asleep vs your usual 7 h/);
  });
  it("flags a sudden jump in training load", () => {
    const h = steady();
    for (let i = h.length - 7; i < h.length; i++) h[i] = { ...h[i], load: 120 };
    const load = recoveryIndicator(h, "2026-03-01").components.find((c) => c.key === "load")!;
    expect(load.value).toBeGreaterThan(1.4);
    expect(load.status).toBe("worse");
  });
  it("is insufficient with too little data and never treats missing as zero", () => {
    const h = steady({ sleepMin: null, restingHr: null, hrvMs: null, load: null });
    const r = recoveryIndicator(h, "2026-03-01");
    expect(r.score).toBeNull();
    expect(r.band).toBe("insufficient");
    expect(r.missing).toHaveLength(6);
    const few = recoveryIndicator(steady().slice(-4), "2026-03-01");
    expect(few.missing.find((m) => m.key === "sleep")!.reason).toMatch(/Needs 7\+ days/);
  });
});

const T = "2026-01-01T00:00:00.000Z";
const session = (date: string, start: string, end: string, asleepMin: number, staged = false): SleepSession => ({
  date, start, end, asleepMin, awakeMin: 10, remMin: staged ? 90 : 0, coreMin: staged ? asleepMin - 150 : 0, deepMin: staged ? 60 : 0,
  unspecifiedMin: staged ? 0 : asleepMin, inBedMin: null, staged, source: "Watch", sources: ["Watch"],
});
const day = (main: SleepSession, naps: SleepSession[] = []): SleepDay => ({ date: main.date, main, sessions: [main, ...naps], asleepMin: main.asleepMin + naps.reduce((a, n) => a + n.asleepMin, 0), inBedMin: null });

describe("sleep nights and summary", () => {
  const tz = "Asia/Kolkata";
  // 23:30 IST = 18:00Z; 06:30 IST = 01:00Z.
  const health = [
    day(session("2026-03-02", "2026-03-01T18:00:00Z", "2026-03-02T01:00:00Z", 400, true)),
    day(session("2026-03-03", "2026-03-02T19:00:00Z", "2026-03-03T01:30:00Z", 360, true), [session("2026-03-03", "2026-03-03T09:00:00Z", "2026-03-03T09:30:00Z", 30)]),
    day(session("2026-03-07", "2026-03-06T17:30:00Z", "2026-03-07T02:30:00Z", 500)),
  ];
  const manual: SleepEntry = { id: "m", date: "2026-03-03", startAt: "2026-03-02T18:30:00Z", endAt: "2026-03-03T01:30:00Z", durationMin: 420, quality: null, source: "manual", note: null, createdAt: T, updatedAt: T };

  it("rounds percentages to exactly 100", () => {
    expect(percentages([120, 180, 460])).toEqual([16, 24, 60]);
    expect(percentages([1, 1, 1])).toEqual([34, 33, 33]);
    expect(percentages([0, 0])).toEqual([0, 0]);
  });
  it("lets a manual entry correct the Health night and keeps naps separate", () => {
    const n = sleepNights([manual], health, tz);
    expect(n.map((x) => [x.date, x.asleepMin, x.source, x.napMin])).toEqual([
      ["2026-03-02", 400, "apple_health", 0],
      ["2026-03-03", 420, "manual", 30],
      ["2026-03-07", 500, "apple_health", 0],
    ]);
    expect(formatClock(n[0].bedtimeMin)).toBe("23:30");
    expect(formatClock(n[0].wakeMin)).toBe("06:30");
  });
  it("summarises duration, timing, weekends, naps and stages", () => {
    const s = summarizeNights(sleepNights([], health, tz));
    expect(s.nights).toBe(3);
    expect(s.avgAsleepMin).toBe(420);
    expect(s.weekendAvgMin).toBe(500); // 2026-03-07 is a Saturday
    expect(s.weekdayAvgMin).toBe(380);
    expect(s.napDays).toBe(1);
    expect(s.avgNapMin).toBe(30);
    expect(s.stagedNights).toBe(2);
    expect(s.stagePct).toEqual({ deep: 16, rem: 24, core: 60 });
    expect(s.shortNights).toBe(0);
    // Bedtimes 23:30, 00:30, 23:00 (IST) from noon: 690, 750, 660 → mean 700 → 23:40.
    expect(formatClock(s.avgBedtimeMin)).toBe("23:40");
    expect(s.bedtimeSdMin).toBe(46);
  });
});
