/**
 * Habits, streaks and challenges (V3, Phase 12).
 *
 * Streaks are forgiving by design: a rest day or a day the habit is not
 * scheduled never breaks a streak, and today does not count as missed
 * until it is over. Nothing here encourages training through rest days.
 */
import type { ISODate } from "@/lib/db/types";
import { dateRange, daysBetween, fromISODate, shiftDate, weekKey } from "@/lib/utils/dates";

export type HabitSchedule = { kind: "daily" } | { kind: "weekdays"; days: number[] } | { kind: "weekly"; times: number };

export interface Habit {
  id: string;
  name: string;
  schedule: HabitSchedule;
  /** Optional numeric target per day (e.g. 2,500 ml water). */
  target: { value: number; unit: string } | null;
  startDate: ISODate;
  archivedAt: ISODate | null;
}

export interface HabitLog {
  habitId: string;
  date: ISODate;
  done: boolean;
  /** A planned rest or skip: excused, never counted as missed. */
  rest: boolean;
  value: number | null;
}

export type DayStatus = "done" | "missed" | "rest" | "not-due" | "pending" | "future" | "before-start";

export function isDue(h: Habit, date: ISODate): boolean {
  if (date < h.startDate || (h.archivedAt && date > h.archivedAt)) return false;
  if (h.schedule.kind === "weekdays") return h.schedule.days.includes(fromISODate(date).getDay());
  return true;
}

const isDone = (h: Habit, l: HabitLog | undefined) => !!l && (l.done || (h.target !== null && l.value !== null && l.value >= h.target.value));

export function dayStatus(h: Habit, logs: Map<ISODate, HabitLog>, date: ISODate, today: ISODate): DayStatus {
  if (date < h.startDate) return "before-start";
  if (date > today) return "future";
  const l = logs.get(date);
  if (isDone(h, l)) return "done";
  if (l?.rest) return "rest";
  if (h.schedule.kind === "weekly") return date === today ? "pending" : "not-due";
  if (!isDue(h, date)) return "not-due";
  return date === today ? "pending" : "missed";
}

const indexLogs = (h: Habit, logs: HabitLog[]) => new Map(logs.filter((l) => l.habitId === h.id).map((l) => [l.date, l]));

/** Current and best streak, in scheduled days (or weeks for weekly habits). */
export function streaks(h: Habit, logs: HabitLog[], today: ISODate): { current: number; best: number; unit: "days" | "weeks" } {
  const idx = indexLogs(h, logs);
  if (h.schedule.kind === "weekly") {
    const times = h.schedule.times;
    const weeks: { week: ISODate; met: boolean; current: boolean }[] = [];
    for (let w = weekKey(h.startDate); w <= weekKey(today); w = shiftDate(w, 7)) {
      const done = dateRange(w, shiftDate(w, 6)).filter((d) => d <= today && isDone(h, idx.get(d))).length;
      weeks.push({ week: w, met: done >= times, current: w === weekKey(today) });
    }
    let best = 0, run = 0;
    for (const w of weeks) { run = w.met ? run + 1 : w.current ? run : 0; best = Math.max(best, run); }
    let current = 0;
    for (let i = weeks.length - 1; i >= 0; i--) {
      if (weeks[i].met) current++;
      else if (!weeks[i].current) break;
    }
    return { current, best, unit: "weeks" };
  }
  let best = 0, run = 0;
  const days = h.startDate <= today ? dateRange(h.startDate, today) : [];
  for (const d of days) {
    const s = dayStatus(h, idx, d, today);
    if (s === "done") run++;
    else if (s === "missed") run = 0;
    best = Math.max(best, run);
  }
  let current = 0;
  for (let i = days.length - 1; i >= 0; i--) {
    const s = dayStatus(h, idx, days[i], today);
    if (s === "done") current++;
    else if (s === "missed") break;
  }
  return { current, best, unit: "days" };
}

/** Completion rate over scheduled, non-rest days in a range (today counts only once done). */
export function completionRate(h: Habit, logs: HabitLog[], start: ISODate, end: ISODate, today: ISODate): { done: number; due: number; pct: number | null } {
  const idx = indexLogs(h, logs);
  let done = 0, due = 0;
  for (const d of dateRange(start, end > today ? today : end)) {
    const s = dayStatus(h, idx, d, today);
    if (s === "done") { done++; due++; }
    else if (s === "missed") due++;
  }
  if (h.schedule.kind === "weekly") {
    const weeks = new Set(dateRange(start, end > today ? today : end).filter((d) => d >= h.startDate).map(weekKey));
    due = weeks.size * h.schedule.times;
    done = Math.min(done, due);
  }
  return { done, due, pct: due ? Math.round((done / due) * 100) : null };
}

export function calendar(h: Habit, logs: HabitLog[], start: ISODate, end: ISODate, today: ISODate): { date: ISODate; status: DayStatus }[] {
  const idx = indexLogs(h, logs);
  return dateRange(start, end).map((date) => ({ date, status: dayStatus(h, idx, date, today) }));
}

/* ------------------------------------------------------- step challenge */

export interface StepChallengeInput {
  targetTotal: number;
  start: ISODate;
  end: ISODate;
  today: ISODate;
  /** Steps per day inside the challenge so far. */
  steps: Map<ISODate, number>;
  /** Whether today's steps are final (e.g. evening) or still counting. */
  todayFinal: boolean;
  /** Recent daily steps before/including the challenge, for the historical average. */
  history: Map<ISODate, number>;
  competitors?: { name: string; total: number }[];
}

export const SAFE_DAILY_STEPS = 25_000;

export interface StepChallengeResult {
  total: number;
  remaining: number;
  daysRemaining: number;
  requiredDailyAverage: number | null;
  historicalAverage: number | null;
  historicalDays: number;
  projectedFinal: number | null;
  onTrack: boolean | null;
  scenarios: { label: string; dailyAverage: number; projectedFinal: number; reachesTarget: boolean }[];
  competitors: { name: string; total: number; gap: number; requiredToPass: number | null }[];
  warnings: string[];
}

export function stepChallenge(c: StepChallengeInput): StepChallengeResult {
  const warnings: string[] = [];
  const inRange = [...c.steps.entries()].filter(([d]) => d >= c.start && d <= c.end && d <= c.today);
  const total = inRange.reduce((a, [, v]) => a + v, 0);
  const remaining = Math.max(0, c.targetTotal - total);
  const firstOpen = c.todayFinal ? shiftDate(c.today, 1) : c.today;
  const daysRemaining = firstOpen > c.end ? 0 : daysBetween(firstOpen < c.start ? c.start : firstOpen, c.end) + 1;
  // Today's partial count is already in `total`; the required average applies to what is left.
  const required = daysRemaining > 0 ? Math.ceil(remaining / daysRemaining) : null;

  const hist = [...c.history.entries()].filter(([d]) => d < c.today && d >= shiftDate(c.today, -28)).map(([, v]) => v);
  const histAvg = hist.length >= 7 ? Math.round(hist.reduce((a, b) => a + b, 0) / hist.length) : null;
  const projected = histAvg !== null ? total + histAvg * daysRemaining : null;

  const scenarios: StepChallengeResult["scenarios"] = [];
  const add = (label: string, avg: number) => scenarios.push({ label, dailyAverage: Math.round(avg), projectedFinal: Math.round(total + avg * daysRemaining), reachesTarget: total + avg * daysRemaining >= c.targetTotal });
  if (histAvg !== null) {
    add("Your recent average", histAvg);
    add("Recent average + 2,000", histAvg + 2000);
  }
  if (required !== null && required > 0) add("Needed to reach the target", required);

  if (required !== null && required > SAFE_DAILY_STEPS) warnings.push(`Reaching the target would need ${required.toLocaleString("en-IN")} steps a day. That is a lot to sustain; consider a smaller target rather than risking overuse.`);
  else if (required !== null && histAvg !== null && required > histAvg * 1.5) warnings.push("The required average is well above your recent average; increase gradually.");
  if (remaining === 0) warnings.push("Target reached. There is no need to keep pushing for the challenge.");

  const competitors = (c.competitors ?? []).map((o) => {
    const gap = total - o.total;
    return { name: o.name, total: o.total, gap, requiredToPass: gap > 0 || daysRemaining === 0 ? null : Math.ceil((o.total - total + 1) / daysRemaining) };
  });
  return { total, remaining, daysRemaining, requiredDailyAverage: required, historicalAverage: histAvg, historicalDays: hist.length, projectedFinal: projected, onTrack: projected === null ? null : projected >= c.targetTotal, scenarios, competitors, warnings };
}
