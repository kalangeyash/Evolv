"use client";
import * as React from "react";
import { Check, Moon, Plus, Trash2 } from "lucide-react";
import { useActivityRange } from "@/hooks/use-data";
import { useChallenges, useHabitLogs, useHabits } from "@/hooks/use-v3";
import { useAction } from "@/hooks/use-action";
import { deleteChallenge, deleteHabit, saveChallenge, saveHabit, setHabitLog } from "@/lib/db/repos-v3";
import { calendar, completionRate, dayStatus, SAFE_DAILY_STEPS, stepChallenge, streaks, type DayStatus, type HabitSchedule } from "@/lib/habits/habits";
import type { ChallengeRecord, HabitLogRecord, HabitRecord, ISODate } from "@/lib/db/types";
import { fmt } from "@/lib/utils/format";
import { formatDay, shiftDate, todayISO } from "@/lib/utils/dates";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Callout, EmptyState, SkeletonPage } from "@/components/ui/feedback";
import { Field, Input, Select, parseInputNumber, numToInput } from "@/components/ui/input";
import { Stat } from "@/components/ui/stat";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const CELL: Record<DayStatus, string> = {
  done: "bg-good", missed: "bg-bad/50", rest: "bg-line", "not-due": "bg-transparent border border-line/50", pending: "bg-transparent border border-accent", future: "bg-transparent", "before-start": "bg-transparent",
};
const CELL_LABEL: Record<DayStatus, string> = { done: "done", missed: "missed", rest: "rest day", "not-due": "not scheduled", pending: "today, not yet done", future: "", "before-start": "" };

export function HabitsView() {
  const habits = useHabits();
  const logs = useHabitLogs();
  const challenges = useChallenges();
  if (!habits || !logs || !challenges) return <SkeletonPage />;
  return (
    <div className="space-y-5">
      <PageHeader title="Habits & challenges" description="Rest days don't break a streak, and missing a day doesn't wipe your record. Your best streak is kept. Nothing here asks you to train through pain or fatigue." />
      <HabitList habits={habits} logs={logs} />
      <Challenges challenges={challenges} />
    </div>
  );
}

function HabitList({ habits, logs }: { habits: HabitRecord[]; logs: HabitLogRecord[] }) {
  const { run, busy } = useAction();
  const today = todayISO();
  const active = habits.filter((h) => !h.archivedAt);
  return (
    <Card>
      <CardHeader title="Habits" description="Check in for today, or mark a planned rest." />
      <CardBody className="space-y-3">
        {active.length ? active.map((h) => {
          const mine = logs.filter((l) => l.habitId === h.id);
          const byDate = new Map(mine.map((l) => [l.date, l] as const));
          const todayLog = byDate.get(today);
          const status = dayStatus(h, byDate, today, today);
          const s = streaks(h, mine, today);
          const rate = completionRate(h, mine, shiftDate(today, -27), today, today);
          const cal = calendar(h, mine, shiftDate(today, -27), today, today);
          return (
            <div key={h.id} className="space-y-2 rounded-[10px] border border-line/70 p-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <p className="min-w-0 flex-1 font-medium">{h.name}{h.target ? <span className="text-[12px] text-muted"> · {fmt(h.target.value)} {h.target.unit}</span> : null}</p>
                {h.target ? <Input aria-label={`${h.name} amount today`} className="w-24" inputMode="decimal" placeholder={h.target.unit} value={numToInput(todayLog?.value ?? null)}
                  onChange={(e) => { const v = parseInputNumber(e.target.value); void run(() => setHabitLog(h.id, today, { done: v !== null && v >= h.target!.value, rest: false, value: v }, todayLog)); }} /> : null}
                <Button size="sm" variant={todayLog?.done ? "primary" : "outline"} aria-pressed={!!todayLog?.done} disabled={busy}
                  onClick={() => run(() => setHabitLog(h.id, today, { done: !todayLog?.done, rest: false, value: todayLog?.value ?? null }, todayLog))}><Check />{todayLog?.done ? "Done" : "Mark done"}</Button>
                <Button size="sm" variant={todayLog?.rest ? "secondary" : "ghost"} aria-pressed={!!todayLog?.rest} disabled={busy}
                  onClick={() => run(() => setHabitLog(h.id, today, { done: false, rest: !todayLog?.rest, value: null }, todayLog))}><Moon />Rest</Button>
                <Button size="icon" variant="ghost" aria-label={`Delete ${h.name}`} onClick={() => { if (confirm(`Delete “${h.name}” and its history?`)) void run(() => deleteHabit(h.id), "Habit deleted."); }}><Trash2 /></Button>
              </div>
              <div className="flex flex-wrap gap-x-4 text-[12.5px] text-muted">
                <span>Streak {s.current} {s.unit} (best {s.best})</span>
                <span>Last 28 days: {rate.pct === null ? "nothing due" : `${rate.done}/${rate.due} (${Math.round(rate.pct)}%)`}</span>
                {status === "not-due" ? <span>Not scheduled today</span> : null}
              </div>
              <ol className="flex flex-wrap gap-1" aria-label={`${h.name}, last 28 days`}>
                {cal.map((c) => <li key={c.date} title={`${formatDay(c.date, "d MMM")}: ${CELL_LABEL[c.status]}`} aria-label={`${formatDay(c.date, "d MMM")}: ${CELL_LABEL[c.status] || "n/a"}`} className={`size-3.5 rounded-[3px] ${CELL[c.status]}`} />)}
              </ol>
            </div>
          );
        }) : <EmptyState title="No habits yet" body="Add one below, for example ‘10 minutes of mobility’ or ‘2,500 ml water’." />}
        <NewHabit order={habits.length} />
      </CardBody>
    </Card>
  );
}

function NewHabit({ order }: { order: number }) {
  const { run, busy } = useAction();
  const [name, setName] = React.useState("");
  const [kind, setKind] = React.useState<HabitSchedule["kind"]>("daily");
  const [days, setDays] = React.useState<number[]>([1, 3, 5]);
  const [times, setTimes] = React.useState(3);
  const [target, setTarget] = React.useState<number | null>(null);
  const [unit, setUnit] = React.useState("");
  const schedule: HabitSchedule = kind === "daily" ? { kind } : kind === "weekdays" ? { kind, days } : { kind, times };
  return (
    <div className="space-y-2 border-t border-line/60 pt-3">
      <div className="grid gap-2 sm:grid-cols-[1fr_10rem_7rem_6rem]">
        <Field label="New habit" htmlFor="h-n"><Input id="h-n" value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Schedule" htmlFor="h-k"><Select id="h-k" value={kind} onChange={(e) => setKind(e.target.value as HabitSchedule["kind"])}><option value="daily">Every day</option><option value="weekdays">Chosen days</option><option value="weekly">Times per week</option></Select></Field>
        <Field label="Daily target" htmlFor="h-t" hint="Optional"><Input id="h-t" inputMode="decimal" value={numToInput(target)} onChange={(e) => setTarget(parseInputNumber(e.target.value))} /></Field>
        <Field label="Unit" htmlFor="h-u"><Input id="h-u" placeholder="ml" value={unit} onChange={(e) => setUnit(e.target.value)} /></Field>
      </div>
      {kind === "weekdays" ? <div className="flex flex-wrap gap-1">{WEEKDAYS.map((d, i) => <Button key={d} size="sm" variant={days.includes(i) ? "primary" : "outline"} aria-pressed={days.includes(i)} onClick={() => setDays((xs) => (xs.includes(i) ? xs.filter((x) => x !== i) : [...xs, i].sort()))}>{d}</Button>)}</div> : null}
      {kind === "weekly" ? <Field label="Times per week" htmlFor="h-w"><Select id="h-w" value={times} onChange={(e) => setTimes(Number(e.target.value))}>{[1, 2, 3, 4, 5, 6, 7].map((n) => <option key={n} value={n}>{n}</option>)}</Select></Field> : null}
      <Button disabled={busy || !name.trim() || (target !== null && !unit.trim())} onClick={async () => {
        const r = await run(() => saveHabit({ name, schedule, target: target !== null ? { value: target, unit: unit.trim() } : null, startDate: todayISO(), archivedAt: null, order }), "Habit added.");
        if (r.ok) { setName(""); setTarget(null); setUnit(""); }
      }}><Plus />Add habit</Button>
    </div>
  );
}

/* ---------------------------------------------------------- challenges */

function Challenges({ challenges }: { challenges: ChallengeRecord[] }) {
  return (
    <Card>
      <CardHeader title="Challenges" description="Step challenges use your recorded steps. Other people's totals are typed in by you; EVOLV never reads anyone else's data." />
      <CardBody className="space-y-4">
        {challenges.map((c) => (c.kind === "steps" ? <StepChallengeCard key={c.id} c={c} /> : <SimpleChallenge key={c.id} c={c} />))}
        {!challenges.length ? <p className="text-[13px] text-muted">No challenges yet.</p> : null}
        <NewChallenge />
      </CardBody>
    </Card>
  );
}

function StepChallengeCard({ c }: { c: ChallengeRecord }) {
  const today = todayISO();
  const activity = useActivityRange(shiftDate(c.startDate < today ? c.startDate : today, -28), today);
  const { run } = useAction();
  const [rival, setRival] = React.useState({ name: "", total: null as number | null });
  if (!activity) return <SkeletonPage />;
  const steps = new Map<ISODate, number>();
  for (const a of activity) if (a.steps !== null) steps.set(a.date, a.steps);
  const res = stepChallenge({ targetTotal: c.target, start: c.startDate, end: c.endDate, today, steps, todayFinal: new Date().getHours() >= 22, history: steps, competitors: c.competitors });
  return (
    <div className="space-y-2 rounded-[10px] border border-line/70 p-3">
      <div className="flex items-center justify-between gap-2"><p className="font-medium">{c.name}</p>
        <Button size="icon" variant="ghost" aria-label={`Delete ${c.name}`} onClick={() => { if (confirm(`Delete challenge “${c.name}”?`)) void run(() => deleteChallenge(c.id), "Challenge deleted."); }}><Trash2 /></Button></div>
      <p className="text-[12px] text-muted">{formatDay(c.startDate, "d MMM")} – {formatDay(c.endDate, "d MMM yyyy")} · target {fmt(c.target)} steps</p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="So far" value={fmt(res.total)} sub={`${fmt(res.remaining)} to go`} />
        <Stat label="Days left" value={res.daysRemaining} />
        <Stat label="Needed per day" value={res.requiredDailyAverage === null ? "—" : fmt(res.requiredDailyAverage)} />
        <Stat label="Projected" value={res.projectedFinal === null ? "—" : fmt(res.projectedFinal)} sub={res.historicalAverage !== null ? `at your ${fmt(res.historicalAverage)}/day average (${res.historicalDays} days)` : "Needs 7 days of steps"} />
      </div>
      {res.onTrack !== null ? <Badge tone={res.onTrack ? "good" : "warn"}>{res.onTrack ? "On track at your usual pace" : "Behind at your usual pace"}</Badge> : null}
      {res.scenarios.length ? <ul className="text-[12.5px] text-muted">{res.scenarios.map((s) => <li key={s.label}>{s.label}: {fmt(s.dailyAverage)}/day → {fmt(s.projectedFinal)} {s.reachesTarget ? "(reaches target)" : ""}</li>)}</ul> : null}
      {res.competitors.length ? <ul className="text-[12.5px]">{res.competitors.map((o) => <li key={o.name}>{o.name}: {fmt(o.total)} ({o.gap >= 0 ? `${fmt(o.gap)} ahead of you` : `${fmt(-o.gap)} behind you`}){o.requiredToPass !== null ? ` · ${fmt(o.requiredToPass)}/day to pass` : ""}</li>)}</ul> : null}
      {res.warnings.map((w) => <Callout key={w} tone="warn">{w}</Callout>)}
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Someone else's total" htmlFor={`rv-${c.id}`}><Input id={`rv-${c.id}`} placeholder="Name" value={rival.name} onChange={(e) => setRival((r) => ({ ...r, name: e.target.value }))} /></Field>
        <Input aria-label="Their total steps" className="w-32" inputMode="numeric" placeholder="Total" value={numToInput(rival.total)} onChange={(e) => setRival((r) => ({ ...r, total: parseInputNumber(e.target.value) }))} />
        <Button size="sm" variant="outline" disabled={!rival.name.trim() || rival.total === null} onClick={async () => {
          const others = c.competitors.filter((o) => o.name !== rival.name.trim());
          const r = await run(() => saveChallenge({ ...strip(c), competitors: [...others, { name: rival.name.trim(), total: rival.total! }] }, c.id), "Updated.");
          if (r.ok) setRival({ name: "", total: null });
        }}>Save total</Button>
      </div>
      <p className="text-[11.5px] text-muted">Required averages above {fmt(SAFE_DAILY_STEPS)} steps a day are flagged. Missing a target is better than overdoing it.</p>
    </div>
  );
}

const strip = (c: ChallengeRecord) => ({ kind: c.kind, name: c.name, startDate: c.startDate, endDate: c.endDate, target: c.target, unit: c.unit, competitors: c.competitors, notes: c.notes });

function SimpleChallenge({ c }: { c: ChallengeRecord }) {
  const { run } = useAction();
  return (
    <div className="flex items-center justify-between gap-2 rounded-[10px] border border-line/70 p-3 text-[13px]">
      <div><p className="font-medium">{c.name}</p><p className="text-muted">{formatDay(c.startDate, "d MMM")} – {formatDay(c.endDate, "d MMM")} · {fmt(c.target)} {c.unit}. Track the daily part as a habit above.</p></div>
      <Button size="icon" variant="ghost" aria-label={`Delete ${c.name}`} onClick={() => { if (confirm(`Delete challenge “${c.name}”?`)) void run(() => deleteChallenge(c.id), "Challenge deleted."); }}><Trash2 /></Button>
    </div>
  );
}

function NewChallenge() {
  const { run, busy } = useAction();
  const today = todayISO();
  const [f, setF] = React.useState({ kind: "steps" as ChallengeRecord["kind"], name: "", start: today, end: shiftDate(today, 29), target: null as number | null, unit: "steps" });
  return (
    <div className="grid gap-2 border-t border-line/60 pt-3 sm:grid-cols-6">
      <Field label="Type" htmlFor="c-k"><Select id="c-k" value={f.kind} onChange={(e) => setF((x) => ({ ...x, kind: e.target.value as ChallengeRecord["kind"], unit: e.target.value === "steps" ? "steps" : x.unit }))}>
        <option value="steps">Steps</option><option value="workouts">Workouts</option><option value="protein">Protein</option><option value="sleep">Sleep</option><option value="hydration">Hydration</option><option value="custom">Custom</option></Select></Field>
      <Field label="Name" htmlFor="c-n"><Input id="c-n" value={f.name} onChange={(e) => setF((x) => ({ ...x, name: e.target.value }))} /></Field>
      <Field label="Start" htmlFor="c-s"><Input id="c-s" type="date" value={f.start} onChange={(e) => setF((x) => ({ ...x, start: e.target.value }))} /></Field>
      <Field label="End" htmlFor="c-e"><Input id="c-e" type="date" value={f.end} onChange={(e) => setF((x) => ({ ...x, end: e.target.value }))} /></Field>
      <Field label="Target" htmlFor="c-t"><Input id="c-t" inputMode="numeric" value={numToInput(f.target)} onChange={(e) => setF((x) => ({ ...x, target: parseInputNumber(e.target.value) }))} /></Field>
      <Field label="Unit" htmlFor="c-u"><Input id="c-u" value={f.unit} disabled={f.kind === "steps"} onChange={(e) => setF((x) => ({ ...x, unit: e.target.value }))} /></Field>
      <Button className="sm:col-span-6 sm:w-fit" disabled={busy || !f.name.trim() || !f.target} onClick={async () => {
        const r = await run(() => saveChallenge({ kind: f.kind, name: f.name, startDate: f.start, endDate: f.end, target: f.target!, unit: f.unit || "units", competitors: [], notes: null }), "Challenge added.");
        if (r.ok) setF((x) => ({ ...x, name: "", target: null }));
      }}><Plus />Add challenge</Button>
    </div>
  );
}
