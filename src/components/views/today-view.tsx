"use client";
import * as React from "react";
import Link from "next/link";
import { usePersonalData } from "@/hooks/use-v3";
import { todaySummary, morningSummary, eveningSummary, periodReview, type CoachData, type PeriodReview } from "@/lib/coach/coach";
import { runEngine } from "@/lib/intelligence/engine";
import { monthBounds, shiftDate, weekBounds, formatDay } from "@/lib/utils/dates";
import { fmt } from "@/lib/utils/format";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Callout, SkeletonPage } from "@/components/ui/feedback";
import { Segmented } from "@/components/ui/segmented";
import { Stat } from "@/components/ui/stat";
import { Button } from "@/components/ui/button";
import { InsightCard } from "@/components/v3/insight-card";

type Kind = "week" | "month" | "year";

export function TodayView() {
  const data = usePersonalData(400);
  const [kind, setKind] = React.useState<Kind>("week");
  const [prev, setPrev] = React.useState(false);
  const coach = React.useMemo<CoachData | null>(() => {
    if (!data) return null;
    return { ...data.assistant, plan: data.plan, recovery: data.recovery, insights: runEngine(data.engine) };
  }, [data]);
  if (!data || !coach) return <SkeletonPage />;
  const t = todaySummary(coach);
  const hour = new Date().getHours();
  const summary = hour < 15 ? morningSummary(coach) : eveningSummary(coach);
  const range = reviewRange(data.today, kind, prev);
  const review = periodReview(coach, range.start, range.end, kind);

  return (
    <div className="space-y-5">
      <PageHeader title="Today" description="Your day from your own records. Every number links back to where it came from." />
      <Card>
        <CardHeader title={hour < 15 ? "Morning summary" : "Evening summary"} description={formatDay(data.today, "EEEE, d MMMM")} />
        <CardBody>
          {summary.length ? <ul className="list-disc space-y-1 pl-5 text-[13.5px]">{summary.map((l) => <li key={l}>{l}</li>)}</ul> : <p className="text-[13px] text-muted">Nothing recorded yet today.</p>}
        </CardBody>
      </Card>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Calories" value={t.calories.consumed === null ? "—" : fmt(t.calories.consumed)} unit="kcal" sub={t.calories.target ? `${t.calories.remaining! >= 0 ? `${fmt(t.calories.remaining!)} remaining` : `${fmt(-t.calories.remaining!)} over`} of ${fmt(t.calories.target)}${t.calories.complete ? "" : " · partial"}` : "No target set"} />
        <Stat label="Protein" value={fmtNull(t.macros[0].consumed, 1)} unit="g" sub={t.macros[0].target ? `of ${t.macros[0].target} g${t.macros[0].met ? " · met" : ""}` : undefined} />
        <Stat label="Steps" value={fmtNull(t.steps.value)} sub={t.steps.goal ? `goal ${fmt(t.steps.goal)}` : undefined} />
        <Stat label="Weight trend" value={t.weightTrend ? `${t.weightTrend.kgPerWeek >= 0 ? "+" : ""}${t.weightTrend.kgPerWeek}` : "—"} unit="kg/wk" sub={t.weightTrend ? `90% range ${t.weightTrend.low} to ${t.weightTrend.high}` : "Needs 4+ weigh-ins over a week"} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Training today" action={<Button size="sm" variant="outline" asChild><Link href="/trainer/">Open trainer</Link></Button>} />
          <CardBody className="text-[13.5px]">
            {t.plannedWorkout ? (
              <p><span className="font-medium">{t.plannedWorkout.label}</span> is planned{t.plannedWorkout.exercises.length ? `: ${t.plannedWorkout.exercises.join(", ")}` : ""}.{t.lastSameWorkout ? ` Last done ${formatDay(t.lastSameWorkout.date, "d MMM")}${t.lastSameWorkout.durationMin ? `, ${t.lastSameWorkout.durationMin} min` : ""}.` : ""}</p>
            ) : <p className="text-muted">No workout planned for today{data.activePlan ? "" : " (no active plan)"}.</p>}
            {t.trainedToday ? <p className="mt-1 text-good">A workout is logged today.</p> : null}
            {t.recovery ? <p className="mt-2 text-muted">Recovery signals: {t.recovery.band.replace("-", " ")} ({t.recovery.score}/100 vs your usual 50, {t.recovery.confidence} confidence). <Link className="text-accent-text hover:underline" href="/recovery/">Details</Link></p> : null}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Missing data" description="What would make today's numbers more reliable." />
          <CardBody>
            {t.missing.length ? <ul className="list-disc space-y-1 pl-5 text-[13.5px]">{t.missing.map((m) => <li key={m}>{m}</li>)}</ul> : <p className="text-[13px] text-good">Nothing missing for today.</p>}
          </CardBody>
        </Card>
      </div>

      {t.priorities.length ? (
        <section aria-labelledby="prio" className="space-y-2">
          <h2 id="prio" className="text-[15px] font-semibold">Priorities</h2>
          {t.priorities.map((i) => <InsightCard key={i.id} insight={i} />)}
        </section>
      ) : null}

      <Card>
        <CardHeader
          title="Review"
          description={`${formatDay(review.start, "d MMM yyyy")} – ${formatDay(review.end, "d MMM yyyy")}`}
          action={
            <div className="flex flex-wrap items-center gap-2">
              <Segmented label="Review period" value={kind} onChange={(k) => setKind(k)} options={[{ value: "week", label: "Week" }, { value: "month", label: "Month" }, { value: "year", label: "Year" }]} />
              <Segmented label="Which period" value={prev ? "prev" : "cur"} onChange={(v) => setPrev(v === "prev")} options={[{ value: "cur", label: "Current" }, { value: "prev", label: "Previous" }]} />
            </div>
          }
        />
        <CardBody><ReviewBody r={review} /></CardBody>
      </Card>
    </div>
  );
}

function reviewRange(today: string, kind: Kind, prev: boolean) {
  if (kind === "week") { const w = weekBounds(prev ? shiftDate(weekBounds(today).start, -1) : today); return w; }
  if (kind === "month") return monthBounds(prev ? shiftDate(monthBounds(today).start, -1) : today);
  const y = Number(today.slice(0, 4)) - (prev ? 1 : 0);
  return { start: `${y}-01-01`, end: `${y}-12-31` };
}

const fmtNull = (v: number | null, decimals: 0 | 1 = 0) => (v === null ? "—" : fmt(v, { decimals }));
const delta = (a: number | null, b: number | null, unit = "") => (a === null || b === null ? "" : ` (${a - b >= 0 ? "+" : ""}${fmt(a - b)}${unit} vs previous)`);

function ReviewBody({ r }: { r: PeriodReview }) {
  const n = r.nutrition;
  return (
    <div className="space-y-4 text-[13.5px]">
      {r.achievements.length ? (
        <div><h3 className="font-semibold">Achievements</h3><ul className="mt-1 list-disc space-y-0.5 pl-5">{r.achievements.map((a) => <li key={a}>{a}</li>)}</ul></div>
      ) : <p className="text-muted">No achievements to report from the data in this period.</p>}
      <dl className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
        <Row k="Food logging" v={`${n.completeDays} complete, ${n.loggedDays - n.completeDays} partial, ${n.days - n.loggedDays} unlogged of ${n.days} days`} />
        <Row k="Average calories" v={n.avgCalories === null ? "—" : `${fmt(n.avgCalories)} kcal${delta(n.avgCalories, r.comparison.avgCalories)}`} />
        <Row k="Average protein" v={n.avgProtein === null ? "—" : `${fmt(n.avgProtein, { decimals: 1 })} g${delta(n.avgProtein, r.comparison.avgProtein, " g")}`} />
        <Row k="Calories within target" v={n.caloriesMet.of ? `${n.caloriesMet.met} of ${n.caloriesMet.of} complete days` : "—"} />
        <Row k="Protein target met" v={n.proteinMet.of ? `${n.proteinMet.met} of ${n.proteinMet.of} complete days` : "—"} />
        <Row k="Average steps" v={r.activity.avgSteps === null ? "—" : `${fmt(r.activity.avgSteps)}${delta(r.activity.avgSteps, r.comparison.avgSteps)}`} />
        <Row k="Workouts" v={`${r.training.sessions}${r.training.planned !== null ? ` of ${r.training.planned} planned` : ""}${delta(r.training.sessions, r.comparison.sessions)}`} />
        <Row k="Weight trend" v={r.weight ? `${r.weight.kgPerWeek >= 0 ? "+" : ""}${r.weight.kgPerWeek} kg/week (${r.weight.samples} weigh-ins)` : "Not enough weigh-ins"} />
        <Row k="Sleep" v={r.sleep ? `${r.sleep.avgHours ?? "—"} h average over ${r.sleep.nights} nights${r.sleep.bedtimeSdMin !== null ? `, bedtime ±${r.sleep.bedtimeSdMin} min` : ""}` : "No sleep recorded"} />
        <Row k="Recovery" v={r.recovery ? `${r.recovery.belowUsualDays} of ${r.recovery.assessedDays} assessed days below your usual` : "Not enough data"} />
      </dl>
      {r.training.records.length ? <div><h3 className="font-semibold">Strength records</h3><ul className="mt-1 list-disc pl-5">{r.training.records.map((x) => <li key={x}>{x}</li>)}</ul></div> : null}
      {r.attention.length ? <div><h3 className="font-semibold">Needs attention</h3><ul className="mt-1 list-disc pl-5">{r.attention.map((x) => <li key={x}>{x}</li>)}</ul></div> : null}
      {r.priorities.length ? <Callout title="Suggested priorities">{<ol className="list-decimal pl-4">{r.priorities.map((p) => <li key={p}>{p}</li>)}</ol>}</Callout> : null}
    </div>
  );
}

const Row = ({ k, v }: { k: string; v: string }) => (<div className="flex justify-between gap-3 border-b border-line/60 py-1"><dt className="text-muted">{k}</dt><dd className="text-right">{v}</dd></div>);
