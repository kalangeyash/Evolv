"use client";
import * as React from "react";
import { Area, ComposedChart, CartesianGrid, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { usePersonalData, useScenarios } from "@/hooks/use-v3";
import { useProfile } from "@/hooks/use-data";
import { useAction } from "@/hooks/use-action";
import { buildBaseline } from "@/lib/simulator/baseline";
import { compareScenarios, type Scenario } from "@/lib/simulator/simulator";
import { deleteScenario, saveScenario } from "@/lib/db/repos-v3";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Callout, SkeletonPage } from "@/components/ui/feedback";
import { Field, Input, parseInputNumber, numToInput } from "@/components/ui/input";
import { ChartFrame, Legend } from "@/components/ui/chart";
import { ChartOrTable } from "@/components/ui/chart-or-table";
import { fmt } from "@/lib/utils/format";
import { formatDay } from "@/lib/utils/dates";

type Form = { intakeDelta: string; steps: string; sessions: string; minutes: string; adherence: string; maintenance: string; weeks: string; target: string };

export function SimulatorView() {
  const data = usePersonalData(120);
  const profile = useProfile();
  const scenarios = useScenarios();
  const { run, busy } = useAction();
  const [f, setF] = React.useState<Form>({ intakeDelta: "", steps: "", sessions: "", minutes: "", adherence: "", maintenance: "", weeks: "12", target: "" });
  const [name, setName] = React.useState("");
  if (!data || profile === undefined || !scenarios) return <SkeletonPage />;

  const userMaint = parseInputNumber(f.maintenance) ?? profile?.maintenanceCaloriesOverride ?? null;
  const { baseline, missing, notes } = buildBaseline(data.assistant, userMaint);
  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement>) => setF((s) => ({ ...s, [k]: e.target.value }));
  const scenario: Scenario = {
    label: "Proposed",
    weeks: parseInputNumber(f.weeks) ?? 12,
    ...(parseInputNumber(f.intakeDelta) !== null ? { intakeDelta: parseInputNumber(f.intakeDelta)! } : {}),
    ...(parseInputNumber(f.steps) !== null ? { steps: parseInputNumber(f.steps)! } : {}),
    ...(parseInputNumber(f.sessions) !== null ? { sessionsPerWeek: parseInputNumber(f.sessions)! } : {}),
    ...(parseInputNumber(f.minutes) !== null ? { sessionMinutes: parseInputNumber(f.minutes)! } : {}),
    ...(parseInputNumber(f.adherence) !== null ? { adherencePct: parseInputNumber(f.adherence)! } : {}),
    targetWeightKg: parseInputNumber(f.target),
  };
  const cmp = baseline ? compareScenarios(baseline, scenario, data.today) : null;
  const load = (s: Scenario) => setF({
    intakeDelta: numToInput(s.intakeDelta), steps: numToInput(s.steps), sessions: numToInput(s.sessionsPerWeek), minutes: numToInput(s.sessionMinutes),
    adherence: numToInput(s.adherencePct), maintenance: numToInput(s.maintenanceOverride), weeks: String(s.weeks), target: numToInput(s.targetWeightKg ?? null),
  });

  return (
    <div className="space-y-5">
      <PageHeader title="What if" description="Explore hypothetical changes. Results are projections from your own averages with uncertainty ranges. Nothing here changes your records or goals." />
      {!baseline ? (
        <Callout tone="warn" title="The simulator needs more data">
          Missing: {missing.join("; ")}.
          <Field label="Your maintenance estimate (kcal/day)" htmlFor="maint" className="mt-2 max-w-xs"><Input id="maint" inputMode="numeric" value={f.maintenance} onChange={set("maintenance")} /></Field>
        </Callout>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,22rem)_1fr]">
        <Card>
          <CardHeader title="Scenario" description="Leave a field empty to keep your current routine." />
          <CardBody className="grid gap-3">
            <Field label="Change in daily intake (kcal)" htmlFor="d" hint={baseline ? `Current average ${fmt(baseline.avgIntake)} kcal on complete days` : undefined}><Input id="d" inputMode="numeric" value={f.intakeDelta} onChange={set("intakeDelta")} placeholder="-150" /></Field>
            <Field label="Average daily steps" htmlFor="s" hint={baseline?.avgSteps ? `Current ${fmt(baseline.avgSteps)}` : "No step history"}><Input id="s" inputMode="numeric" value={f.steps} onChange={set("steps")} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Workouts / week" htmlFor="w" hint={baseline ? `Current ${baseline.sessionsPerWeek}` : undefined}><Input id="w" inputMode="decimal" value={f.sessions} onChange={set("sessions")} /></Field>
              <Field label="Minutes each" htmlFor="m" hint={baseline?.sessionMinutes ? `Current ${baseline.sessionMinutes}` : undefined}><Input id="m" inputMode="numeric" value={f.minutes} onChange={set("minutes")} /></Field>
            </div>
            <Field label="Calorie adherence (%)" htmlFor="a" hint={baseline?.adherencePct !== null && baseline ? `Current ${baseline.adherencePct}% of complete days within target` : "Needs a target"}><Input id="a" inputMode="numeric" value={f.adherence} onChange={set("adherence")} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Weeks" htmlFor="wk"><Input id="wk" inputMode="numeric" value={f.weeks} onChange={set("weeks")} /></Field>
              <Field label="Target weight (kg)" htmlFor="t"><Input id="t" inputMode="decimal" value={f.target} onChange={set("target")} /></Field>
            </div>
            {baseline ? <Field label="Maintenance override (kcal)" htmlFor="mo" hint={notes.join(" ")}><Input id="mo" inputMode="numeric" value={f.maintenance} onChange={set("maintenance")} /></Field> : null}
            <div className="flex gap-2">
              <Input aria-label="Scenario name" placeholder="Name this scenario" value={name} onChange={(e) => setName(e.target.value)} />
              <Button disabled={busy || !name.trim()} onClick={() => run(() => saveScenario(name, { ...scenario, label: name }), "Scenario saved.").then((r) => r.ok && setName(""))}>Save</Button>
            </div>
            {scenarios.length ? (
              <ul className="space-y-1 text-[13px]">{scenarios.map((s) => (
                <li key={s.id} className="flex items-center justify-between gap-2"><button className="truncate text-left text-accent-text hover:underline" onClick={() => load(s.inputs)}>{s.name}</button><Button size="sm" variant="ghost" disabled={busy} onClick={() => run(() => deleteScenario(s.id), "Scenario deleted.")}>Delete</Button></li>
              ))}</ul>
            ) : null}
          </CardBody>
        </Card>

        {cmp ? (
          <Card>
            <CardHeader title="Projection" description={`Current routine vs proposed, ${cmp.proposed.trajectory.length - 1} weeks`} />
            <CardBody className="space-y-4">
              <div className="grid gap-3 text-[13px] sm:grid-cols-2">
                {[cmp.current, cmp.proposed].map((r) => (
                  <div key={r.label} className="rounded-[10px] bg-surface-2 p-3">
                    <p className="font-semibold">{r.label}</p>
                    <p>Intake {fmt(r.dailyIntake)} kcal/day{r.activityDelta.kcal ? `, activity ${r.activityDelta.kcal >= 0 ? "+" : ""}${r.activityDelta.kcal} kcal/day` : ""}</p>
                    <p>Balance {r.balance.kcal >= 0 ? "+" : ""}{r.balance.kcal} kcal/day (range {r.balance.low} to {r.balance.high})</p>
                    <p>{r.kgPerWeek.mid >= 0 ? "+" : ""}{r.kgPerWeek.mid} kg/week (range {r.kgPerWeek.low} to {r.kgPerWeek.high})</p>
                    {r.goal ? <p>Target: {r.goal.likelyWeeks === null ? "not reached on this trend" : `about ${r.goal.likelyWeeks} weeks (range ${r.goal.earliestWeeks ?? "—"}–${r.goal.latestWeeks ?? "not reached"})`}</p> : null}
                  </div>
                ))}
              </div>
              <ChartOrTable label="Projected weight" table={{ columns: ["Week", "Current (kg)", "Proposed (kg)", "Proposed range"], rows: cmp.proposed.trajectory.map((p, i) => [p.week, fmt(cmp.current.trajectory[i].mid, { decimals: 1 }), fmt(p.mid, { decimals: 1 }), `${fmt(p.low, { decimals: 1 })}–${fmt(p.high, { decimals: 1 })}`]) }}>
                <ChartFrame height={240}>
                  <ResponsiveContainer>
                    <ComposedChart data={cmp.proposed.trajectory.map((p, i) => ({ date: p.date, band: [p.low, p.high], proposed: p.mid, current: cmp.current.trajectory[i].mid }))} margin={{ top: 8, right: 8, bottom: 0, left: -8 }}>
                      <CartesianGrid vertical={false} />
                      <XAxis dataKey="date" axisLine={false} tickLine={false} tickFormatter={(d) => formatDay(d, "d MMM")} />
                      <YAxis axisLine={false} tickLine={false} width={48} domain={["auto", "auto"]} tickFormatter={(v) => fmt(v, { decimals: 1 })} />
                      <Tooltip />
                      <Area dataKey="band" stroke="none" fill="var(--accent)" fillOpacity={0.15} isAnimationActive={false} />
                      <Line dataKey="current" stroke="var(--muted)" strokeDasharray="4 4" dot={false} isAnimationActive={false} />
                      <Line dataKey="proposed" stroke="var(--accent)" dot={false} isAnimationActive={false} />
                    </ComposedChart>
                  </ResponsiveContainer>
                </ChartFrame>
              </ChartOrTable>
              <Legend items={[{ label: "Current routine", color: "var(--muted)", dashed: true }, { label: "Proposed", color: "var(--accent)" }]} />
              {cmp.proposed.warnings.map((w) => <Callout key={w} tone="warn">{w}</Callout>)}
              <div className="text-[12.5px] text-muted">
                <p className="font-medium text-text">Assumptions</p>
                <ul className="list-disc pl-4">{[...cmp.proposed.activityDelta.parts, ...cmp.proposed.assumptions].map((a) => <li key={a}>{a}</li>)}</ul>
              </div>
            </CardBody>
          </Card>
        ) : null}
      </div>
    </div>
  );
}
