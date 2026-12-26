import {
  addDays,
  differenceInCalendarDays,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isValid,
  parseISO,
  startOfMonth,
  startOfWeek,
} from "date-fns";
import type { ISODate } from "@/lib/db/types";

/** Weeks start on Monday throughout EVOLV (ISO-8601, common in India). */
export const WEEK_OPTIONS = { weekStartsOn: 1 as const };

export function toISODate(d: Date): ISODate {
  return format(d, "yyyy-MM-dd");
}

/**
 * EVOLV days are calendar days in the profile's timezone (BUG-009), not the
 * browser's. The signed-in app sets the zone once the profile loads; until
 * then, and in tests or tools without a profile, the device's zone is used.
 */
let appTimeZone: string | null = null;

export function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== "string" || !tz.trim()) return false;
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Set (or clear, with null) the zone that defines "today". Returns true when it changed. */
export function setAppTimeZone(tz: string | null): boolean {
  const next = isValidTimeZone(tz) ? tz : null;
  if (next === appTimeZone) return false;
  appTimeZone = next;
  return true;
}

export function getAppTimeZone(): string | null {
  return appTimeZone;
}

const zoneDayFormats = new Map<string, Intl.DateTimeFormat>();

/** The calendar day of an instant in an IANA zone, "yyyy-MM-dd". DST-safe (uses Intl). */
export function dateInZone(instant: Date, tz: string): ISODate {
  let f = zoneDayFormats.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" });
    zoneDayFormats.set(tz, f);
  }
  const parts = f.formatToParts(instant);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Today in the given zone, else the app's profile zone, else the device's zone. */
export function todayISO(tz: string | null = appTimeZone): ISODate {
  const now = new Date();
  return tz && isValidTimeZone(tz) ? dateInZone(now, tz) : toISODate(now);
}

/** Today in the device's own zone (only for comparing with todayISO). */
export function deviceTodayISO(): ISODate {
  return toISODate(new Date());
}

/** Parse "yyyy-MM-dd" as a *local* date (never UTC-shifted). */
export function fromISODate(s: ISODate): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1);
}

export function isISODate(s: unknown): s is ISODate {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = parseISO(s);
  return isValid(d) && toISODate(d) === s;
}

export function shiftDate(s: ISODate, days: number): ISODate {
  return toISODate(addDays(fromISODate(s), days));
}

export function daysBetween(a: ISODate, b: ISODate): number {
  return differenceInCalendarDays(fromISODate(b), fromISODate(a));
}

export function dateRange(start: ISODate, end: ISODate): ISODate[] {
  if (start > end) return [];
  return eachDayOfInterval({
    start: fromISODate(start),
    end: fromISODate(end),
  }).map(toISODate);
}

export function weekBounds(s: ISODate): { start: ISODate; end: ISODate } {
  const d = fromISODate(s);
  return {
    start: toISODate(startOfWeek(d, WEEK_OPTIONS)),
    end: toISODate(endOfWeek(d, WEEK_OPTIONS)),
  };
}

export function monthBounds(s: ISODate): { start: ISODate; end: ISODate } {
  const d = fromISODate(s);
  return {
    start: toISODate(startOfMonth(d)),
    end: toISODate(endOfMonth(d)),
  };
}

export function weekKey(s: ISODate): ISODate {
  return weekBounds(s).start;
}

export function monthKey(s: ISODate): string {
  return s.slice(0, 7);
}

export function formatDay(s: ISODate, pattern = "EEE, d MMM yyyy"): string {
  return format(fromISODate(s), pattern);
}

export function formatTime12(t: string | null): string {
  if (!t) return "—";
  const [h, m] = t.split(":").map(Number);
  const suffix = h >= 12 ? "pm" : "am";
  const hh = h % 12 === 0 ? 12 : h % 12;
  return `${hh}:${String(m).padStart(2, "0")} ${suffix}`;
}

/** Whole years between dob and `on`. */
export function ageOn(dob: ISODate, on: ISODate): number {
  const b = fromISODate(dob);
  const o = fromISODate(on);
  let age = o.getFullYear() - b.getFullYear();
  const m = o.getMonth() - b.getMonth();
  if (m < 0 || (m === 0 && o.getDate() < b.getDate())) age--;
  return age;
}

const offsetFormats = new Map<string, Intl.DateTimeFormat>();

/** Offset of an IANA zone from UTC at an instant, in minutes (IST = +330). */
export function zoneOffsetMinutes(instant: Date, tz: string): number {
  let f = offsetFormats.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    offsetFormats.set(tz, f);
  }
  const p = Object.fromEntries(f.formatToParts(instant).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
  return Math.round((asUtc - Math.floor(instant.getTime() / 1000) * 1000) / 60000);
}

/**
 * The UTC instant of a local wall-clock time ("yyyy-MM-dd", "HH:mm") in an IANA
 * zone, DST-aware. A time skipped by a spring-forward transition resolves to
 * the same wall-clock distance after the transition (02:30 → 03:30).
 */
export function zonedInstant(date: ISODate, time: string, tz: string): string {
  const [y, m, d] = date.split("-").map(Number);
  const [h, mi] = time.split(":").map(Number);
  const wall = Date.UTC(y, m - 1, d, h, mi);
  let guess = wall - zoneOffsetMinutes(new Date(wall), tz) * 60000;
  guess = wall - zoneOffsetMinutes(new Date(guess), tz) * 60000;
  return new Date(guess).toISOString();
}
