/**
 * Sleep intelligence built on the overlap-safe Apple Health summary
 * (src/lib/health/sleep.ts) and manual sleep entries.
 *
 * Precedence per night: a manual entry for a date replaces the Health
 * figure (it is the user's correction); otherwise the Health main session.
 * Naps are the Health sessions other than the main one. Nothing is summed
 * across sources, so overlapping records are never double-counted.
 */
import type { ISODate, SleepEntry } from "@/lib/db/types";
import type { SleepDay } from "@/lib/health/sleep";
import { localMinutes } from "@/lib/health/time";
import { meanOf, sampleSd } from "@/lib/stats/robust";
import { fromISODate } from "@/lib/utils/dates";

export interface SleepNight {
  date: ISODate;
  asleepMin: number;
  source: "manual" | "apple_health";
  bedtimeMin: number | null; // minutes after local midnight
  wakeMin: number | null;
  napMin: number;
  stages: { deep: number; rem: number; core: number; awake: number } | null;
}

export function sleepNights(entries: SleepEntry[], health: SleepDay[], tz: string): SleepNight[] {
  const out = new Map<ISODate, SleepNight>();
  for (const d of health) {
    const m = d.main;
    out.set(d.date, {
      date: d.date, asleepMin: m.asleepMin, source: "apple_health",
      bedtimeMin: localMinutes(m.start, tz), wakeMin: localMinutes(m.end, tz),
      napMin: d.sessions.filter((s) => s !== m).reduce((a, s) => a + s.asleepMin, 0),
      stages: m.staged ? { deep: m.deepMin, rem: m.remMin, core: m.coreMin, awake: m.awakeMin } : null,
    });
  }
  for (const e of entries) {
    const dur = e.durationMin ?? (e.startAt && e.endAt ? Math.round((Date.parse(e.endAt) - Date.parse(e.startAt)) / 60000) : null);
    if (dur === null || dur <= 0) continue;
    const prev = out.get(e.date);
    out.set(e.date, {
      date: e.date, asleepMin: dur, source: "manual",
      bedtimeMin: e.startAt ? localMinutes(e.startAt, tz) : null, wakeMin: e.endAt ? localMinutes(e.endAt, tz) : null,
      napMin: prev?.napMin ?? 0, stages: null,
    });
  }
  return [...out.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** Whole percentages that add up to exactly 100 (largest-remainder rounding). */
export function percentages(parts: number[]): number[] {
  const tot = parts.reduce((a, b) => a + b, 0);
  if (tot <= 0) return parts.map(() => 0);
  const raw = parts.map((p) => (p / tot) * 100);
  const out = raw.map(Math.floor);
  let left = 100 - out.reduce((a, b) => a + b, 0);
  for (const i of raw.map((r, i) => [r - Math.floor(r), i] as const).sort((a, b) => b[0] - a[0]).map(([, i]) => i)) {
    if (left-- <= 0) break;
    out[i]++;
  }
  return out;
}

const fromNoon = (m: number) => (m - 720 + 1440) % 1440;
const r0 = (v: number | null) => (v === null ? null : Math.round(v));

export interface SleepSummary {
  nights: number;
  avgAsleepMin: number | null;
  sdAsleepMin: number | null;
  /** SD of bedtime/wake time, minutes; bedtimes measured from noon. */
  bedtimeSdMin: number | null;
  wakeSdMin: number | null;
  avgBedtimeMin: number | null;
  avgWakeMin: number | null;
  weekdayAvgMin: number | null;
  weekendAvgMin: number | null;
  napDays: number;
  avgNapMin: number | null;
  stagePct: { deep: number; rem: number; core: number } | null;
  stagedNights: number;
  shortNights: number;
}

/** Nights shorter than this are counted as short (a neutral reference, not a diagnosis). */
export const SHORT_NIGHT_MIN = 6 * 60;

export function summarizeNights(nights: SleepNight[]): SleepSummary {
  const mins = nights.map((n) => n.asleepMin);
  const beds = nights.map((n) => n.bedtimeMin).filter((v): v is number => v !== null).map(fromNoon);
  const wakes = nights.map((n) => n.wakeMin).filter((v): v is number => v !== null);
  // Sleep ending Sat/Sun morning = Fri/Sat nights.
  const weekend = nights.filter((n) => [0, 6].includes(fromISODate(n.date).getDay()));
  const weekday = nights.filter((n) => ![0, 6].includes(fromISODate(n.date).getDay()));
  const naps = nights.filter((n) => n.napMin > 0);
  const staged = nights.filter((n) => n.stages);
  let stagePct: SleepSummary["stagePct"] = null;
  if (staged.length) {
    const t = staged.reduce((a, n) => ({ deep: a.deep + n.stages!.deep, rem: a.rem + n.stages!.rem, core: a.core + n.stages!.core }), { deep: 0, rem: 0, core: 0 });
    const tot = t.deep + t.rem + t.core;
    if (tot > 0) {
      const [deep, rem, core] = percentages([t.deep, t.rem, t.core]);
      stagePct = { deep, rem, core };
    }
  }
  const avgBed = meanOf(beds);
  return {
    nights: nights.length,
    avgAsleepMin: r0(meanOf(mins)),
    sdAsleepMin: r0(sampleSd(mins)),
    bedtimeSdMin: beds.length >= 3 ? r0(sampleSd(beds)) : null,
    wakeSdMin: wakes.length >= 3 ? r0(sampleSd(wakes)) : null,
    avgBedtimeMin: avgBed === null ? null : Math.round((avgBed + 720) % 1440),
    avgWakeMin: r0(meanOf(wakes)),
    weekdayAvgMin: r0(meanOf(weekday.map((n) => n.asleepMin))),
    weekendAvgMin: r0(meanOf(weekend.map((n) => n.asleepMin))),
    napDays: naps.length,
    avgNapMin: r0(meanOf(naps.map((n) => n.napMin))),
    stagePct,
    stagedNights: staged.length,
    shortNights: nights.filter((n) => n.asleepMin < SHORT_NIGHT_MIN).length,
  };
}

export const formatClock = (min: number | null) => (min === null ? "—" : `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(Math.round(min % 60)).padStart(2, "0")}`);
