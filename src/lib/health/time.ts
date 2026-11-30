import type { ISODate } from "@/lib/db/types";

/**
 * Instants are stored in UTC; EVOLV's days are local calendar days in the
 * profile's timezone (Asia/Kolkata by default). These helpers convert with
 * the IANA zone, independent of the browser's own timezone.
 */

const dateFmt = new Map<string, Intl.DateTimeFormat>();
const timeFmt = new Map<string, Intl.DateTimeFormat>();

function fmtFor(cache: Map<string, Intl.DateTimeFormat>, tz: string, opts: Intl.DateTimeFormatOptions) {
  let f = cache.get(tz);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, ...opts });
    } catch {
      f = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", ...opts });
    }
    cache.set(tz, f);
  }
  return f;
}

/** Local calendar day of an instant, "yyyy-MM-dd". */
export function localDate(iso: string, tz: string): ISODate {
  const parts = fmtFor(dateFmt, tz, { year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(iso));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Local time of day of an instant, "HH:mm" (24-hour). */
export function localTime(iso: string, tz: string): string {
  const parts = fmtFor(timeFmt, tz, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(iso));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return `${get("hour")}:${get("minute")}`;
}

/** Minutes after local midnight. */
export function localMinutes(iso: string, tz: string): number {
  const [h, m] = localTime(iso, tz).split(":").map(Number);
  return h * 60 + m;
}
