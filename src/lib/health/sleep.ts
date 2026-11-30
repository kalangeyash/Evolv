/**
 * Sleep from Apple Health sleep-analysis samples, without double-counting.
 *
 * Several apps can record the same night (Apple Watch, the iPhone's Sleep
 * schedule, a third-party tracker), and one source's samples can overlap.
 * Adding sample durations would therefore overstate sleep. The method:
 *
 * 1. Sessions. Samples from all sources are grouped into sessions: a gap of
 *    more than 90 minutes starts a new session. A session belongs to the
 *    local day it ends on (the morning you woke up), the same convention as
 *    EVOLV's sleep entries. Naps are separate sessions on their day.
 * 2. One source per session. Like the Health app, which shows the
 *    highest-priority source rather than a blend, EVOLV uses one source per
 *    session: the one that recorded sleep stages (core / deep / REM) if any,
 *    otherwise the one with the most time asleep.
 * 3. No overlap. Within that source, time is split at every sample boundary
 *    and each slice is counted once, as the most specific stage covering it
 *    (deep > REM > core > unspecified asleep > awake).
 * 4. Time in bed is the union of every source's "in bed" samples, or missing
 *    when no source recorded it. It is never inferred.
 *
 * A day with no sleep samples has no sleep record. It is never zero hours.
 */
import type { ISODate } from "@/lib/db/types";
import type { SleepStage } from "./catalog";
import type { HealthSample } from "./types";
import { localDate, localMinutes } from "./time";

const SESSION_GAP_MS = 90 * 60_000;
const ASLEEP: SleepStage[] = ["asleep_deep", "asleep_rem", "asleep_core", "asleep_unspecified"];
/** Higher wins when stages overlap within the chosen source. */
const PRIORITY: Record<SleepStage, number> = { asleep_deep: 5, asleep_rem: 4, asleep_core: 3, asleep_unspecified: 2, awake: 1, in_bed: 0 };

export interface SleepSession {
  date: ISODate;
  start: string;
  end: string;
  asleepMin: number;
  awakeMin: number;
  remMin: number;
  coreMin: number;
  deepMin: number;
  unspecifiedMin: number;
  /** Union of "in bed" from all sources; null when none recorded it. */
  inBedMin: number | null;
  /** True when the source recorded sleep stages. */
  staged: boolean;
  source: string;
  /** Every source that recorded something in this session. */
  sources: string[];
}

export interface SleepDay {
  date: ISODate;
  /** The longest session of the day (usually the night). */
  main: SleepSession;
  sessions: SleepSession[];
  asleepMin: number;
  inBedMin: number | null;
}

interface Interval {
  s: number;
  e: number;
  stage: SleepStage;
  src: string;
}

const STAGES = new Set<string>(["in_bed", "asleep_unspecified", "awake", "asleep_core", "asleep_deep", "asleep_rem"]);

function toIntervals(samples: HealthSample[]): Interval[] {
  const out: Interval[] = [];
  for (const x of samples) {
    if (x.sampleType !== "sleep_analysis" || x.deletedAt || !x.categoryValue || !STAGES.has(x.categoryValue)) continue;
    const s = Date.parse(x.startAt);
    const e = Date.parse(x.endAt);
    if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) continue;
    out.push({ s, e, stage: x.categoryValue as SleepStage, src: x.sourceBundleId || x.sourceName || "unknown" });
  }
  return out.sort((a, b) => a.s - b.s || a.e - b.e);
}

/** Total length of the union of intervals, in ms. */
function unionMs(list: { s: number; e: number }[]): number {
  const sorted = [...list].sort((a, b) => a.s - b.s);
  let total = 0;
  let cs = -Infinity;
  let ce = -Infinity;
  for (const i of sorted) {
    if (i.s > ce) {
      if (ce > cs) total += ce - cs;
      cs = i.s;
      ce = i.e;
    } else if (i.e > ce) ce = i.e;
  }
  if (ce > cs) total += ce - cs;
  return total;
}

/** Split into slices at every boundary; each slice takes the highest-priority stage covering it. */
function stageDurations(list: Interval[]): Record<SleepStage, number> {
  const out: Record<SleepStage, number> = { in_bed: 0, asleep_unspecified: 0, awake: 0, asleep_core: 0, asleep_deep: 0, asleep_rem: 0 };
  const points = Array.from(new Set(list.flatMap((i) => [i.s, i.e]))).sort((a, b) => a - b);
  for (let k = 0; k < points.length - 1; k++) {
    const a = points[k];
    const b = points[k + 1];
    let best: SleepStage | null = null;
    for (const i of list) {
      if (i.s <= a && i.e >= b && (best === null || PRIORITY[i.stage] > PRIORITY[best])) best = i.stage;
    }
    if (best) out[best] += b - a;
  }
  return out;
}

const min = (ms: number) => Math.round(ms / 60_000);

function summarizeSession(list: Interval[], tz: string, names: Map<string, string>): SleepSession | null {
  const sleepish = list.filter((i) => i.stage !== "in_bed");
  const bySource = new Map<string, Interval[]>();
  for (const i of sleepish) bySource.set(i.src, [...(bySource.get(i.src) ?? []), i]);
  const candidates = Array.from(bySource.entries()).map(([src, items]) => ({
    src,
    items,
    staged: items.some((i) => i.stage === "asleep_core" || i.stage === "asleep_deep" || i.stage === "asleep_rem"),
    asleep: unionMs(items.filter((i) => ASLEEP.includes(i.stage))),
  }));
  candidates.sort((a, b) => Number(b.staged) - Number(a.staged) || b.asleep - a.asleep);
  const inBed = list.filter((i) => i.stage === "in_bed");
  const pick = candidates[0];
  if (!pick && !inBed.length) return null;
  const d = pick ? stageDurations(pick.items) : null;
  const span = pick ? pick.items : inBed;
  const start = Math.min(...span.map((i) => i.s));
  const end = Math.max(...span.map((i) => i.e));
  const asleepMs = d ? d.asleep_deep + d.asleep_rem + d.asleep_core + d.asleep_unspecified : 0;
  const endIso = new Date(end).toISOString();
  return {
    date: localDate(endIso, tz),
    start: new Date(start).toISOString(),
    end: endIso,
    asleepMin: min(asleepMs),
    awakeMin: min(d?.awake ?? 0),
    remMin: min(d?.asleep_rem ?? 0),
    coreMin: min(d?.asleep_core ?? 0),
    deepMin: min(d?.asleep_deep ?? 0),
    unspecifiedMin: min(d?.asleep_unspecified ?? 0),
    inBedMin: inBed.length ? min(unionMs(inBed)) : null,
    staged: pick?.staged ?? false,
    source: names.get(pick?.src ?? inBed[0].src) ?? pick?.src ?? inBed[0].src,
    sources: Array.from(new Set(list.map((i) => names.get(i.src) ?? i.src))),
  };
}

/** Sleep sessions, grouped per wake-up day, in date order. */
export function summarizeSleep(samples: HealthSample[], tz: string): SleepDay[] {
  const names = new Map<string, string>();
  for (const s of samples) {
    const key = s.sourceBundleId || s.sourceName || "unknown";
    if (s.sourceName) names.set(key, s.sourceName);
  }
  const intervals = toIntervals(samples);
  const sessions: SleepSession[] = [];
  let cur: Interval[] = [];
  let curEnd = -Infinity;
  const flush = () => {
    if (!cur.length) return;
    const s = summarizeSession(cur, tz, names);
    if (s && (s.asleepMin > 0 || (s.inBedMin ?? 0) > 0)) sessions.push(s);
    cur = [];
  };
  for (const i of intervals) {
    if (cur.length && i.s > curEnd + SESSION_GAP_MS) flush();
    cur.push(i);
    curEnd = cur.length === 1 ? i.e : Math.max(curEnd, i.e);
  }
  flush();
  const byDay = new Map<ISODate, SleepSession[]>();
  for (const s of sessions) byDay.set(s.date, [...(byDay.get(s.date) ?? []), s]);
  return Array.from(byDay.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, list]) => {
      const main = [...list].sort((a, b) => b.asleepMin - a.asleepMin || (b.inBedMin ?? 0) - (a.inBedMin ?? 0))[0];
      const beds = list.map((s) => s.inBedMin).filter((v): v is number => v !== null);
      return {
        date,
        main,
        sessions: list,
        asleepMin: list.reduce((a, s) => a + s.asleepMin, 0),
        inBedMin: beds.length ? beds.reduce((a, b) => a + b, 0) : null,
      };
    });
}

/**
 * Sleep timing consistency: standard deviation (minutes) of bedtime and
 * wake time of the main session over the given days. Bedtimes are measured
 * from noon so 23:30 and 00:30 are an hour apart, not 23 hours. Needs at
 * least 3 nights; otherwise null.
 */
export function sleepConsistency(days: SleepDay[], tz: string): { bedtimeSdMin: number; wakeSdMin: number; nights: number } | null {
  const nights = days.filter((d) => d.main.asleepMin >= 180);
  if (nights.length < 3) return null;
  const sd = (xs: number[]) => {
    const m = xs.reduce((a, b) => a + b, 0) / xs.length;
    return Math.round(Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length));
  };
  const fromNoon = (iso: string) => (localMinutes(iso, tz) - 720 + 1440) % 1440;
  return {
    bedtimeSdMin: sd(nights.map((d) => fromNoon(d.main.start))),
    wakeSdMin: sd(nights.map((d) => localMinutes(d.main.end, tz))),
    nights: nights.length,
  };
}
