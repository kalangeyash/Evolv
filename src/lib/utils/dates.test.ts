/**
 * BUG-009: days are calendar days in the profile's timezone, and calendar
 * arithmetic must survive DST, month, year and leap-day boundaries.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { dateInZone, dateRange, daysBetween, isValidTimeZone, setAppTimeZone, shiftDate, todayISO, weekBounds } from "./dates";

afterEach(() => {
  vi.useRealTimers();
  setAppTimeZone(null);
});

describe("today in the profile timezone", () => {
  it("uses the profile zone, not the device zone", () => {
    vi.useFakeTimers();
    // 20:00 UTC on 14 March = 01:30 IST on 15 March.
    vi.setSystemTime(new Date("2026-03-14T20:00:00Z"));
    expect(todayISO("UTC")).toBe("2026-03-14");
    expect(todayISO("Asia/Kolkata")).toBe("2026-03-15");
    setAppTimeZone("Asia/Kolkata");
    expect(todayISO()).toBe("2026-03-15");
    setAppTimeZone("UTC");
    expect(todayISO()).toBe("2026-03-14");
  });

  it("treats midnight exactly and the minute before correctly (IST)", () => {
    expect(dateInZone(new Date("2026-03-14T18:29:00Z"), "Asia/Kolkata")).toBe("2026-03-14"); // 23:59 IST
    expect(dateInZone(new Date("2026-03-14T18:30:00Z"), "Asia/Kolkata")).toBe("2026-03-15"); // 00:00 IST
  });

  it("follows daylight-saving zones across the transition", () => {
    // New York springs forward on 8 March 2026 at 02:00 local (07:00 UTC).
    expect(dateInZone(new Date("2026-03-08T04:59:00Z"), "America/New_York")).toBe("2026-03-07"); // 23:59 EST
    expect(dateInZone(new Date("2026-03-08T05:00:00Z"), "America/New_York")).toBe("2026-03-08");
    expect(dateInZone(new Date("2026-03-09T03:59:00Z"), "America/New_York")).toBe("2026-03-08"); // 23:59 EDT
    expect(dateInZone(new Date("2026-03-09T04:00:00Z"), "America/New_York")).toBe("2026-03-09");
  });

  it("ignores an invalid zone instead of failing", () => {
    expect(isValidTimeZone("Mars/Olympus")).toBe(false);
    expect(setAppTimeZone("Mars/Olympus")).toBe(false);
    expect(todayISO("Mars/Olympus")).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("travel: the same instant is a different day in different zones", () => {
    const late = new Date("2026-06-30T23:30:00Z");
    expect(dateInZone(late, "Europe/London")).toBe("2026-07-01"); // BST
    expect(dateInZone(late, "America/Los_Angeles")).toBe("2026-06-30");
    expect(dateInZone(late, "Asia/Kolkata")).toBe("2026-07-01");
  });
});

describe("calendar arithmetic", () => {
  it("crosses month, year and leap-day boundaries", () => {
    expect(shiftDate("2028-02-28", 1)).toBe("2028-02-29");
    expect(shiftDate("2028-02-29", 1)).toBe("2028-03-01");
    expect(shiftDate("2027-02-28", 1)).toBe("2027-03-01");
    expect(shiftDate("2026-12-31", 1)).toBe("2027-01-01");
    expect(shiftDate("2027-01-01", -1)).toBe("2026-12-31");
    expect(daysBetween("2028-01-01", "2029-01-01")).toBe(366);
  });

  it("counts every calendar day once across DST weeks", () => {
    const days = dateRange("2026-03-01", "2026-03-31");
    expect(days).toHaveLength(31);
    expect(new Set(days).size).toBe(31);
    expect(dateRange("2026-10-20", "2026-11-05")).toHaveLength(17);
  });

  it("weeks start on Monday, including across a year boundary", () => {
    expect(weekBounds("2027-01-01")).toEqual({ start: "2026-12-28", end: "2027-01-03" });
  });
});

describe("zonedInstant (BUG-012)", () => {
  it("converts local wall-clock times in any zone", async () => {
    const { zonedInstant } = await import("./dates");
    expect(zonedInstant("2026-11-29", "23:40", "Asia/Kolkata")).toBe("2026-11-29T18:10:00.000Z");
    expect(zonedInstant("2026-03-08", "01:30", "America/New_York")).toBe("2026-03-08T06:30:00.000Z"); // EST
    expect(zonedInstant("2026-03-08", "03:30", "America/New_York")).toBe("2026-03-08T07:30:00.000Z"); // EDT
    expect(zonedInstant("2026-07-01", "07:00", "Europe/London")).toBe("2026-07-01T06:00:00.000Z"); // BST
    expect(zonedInstant("2026-01-01", "00:00", "UTC")).toBe("2026-01-01T00:00:00.000Z");
  });
});
