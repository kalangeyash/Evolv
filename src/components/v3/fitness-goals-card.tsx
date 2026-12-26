"use client";
import * as React from "react";
import { Pause, Play, Check, Plus, Trash2 } from "lucide-react";
import { useFitnessGoals } from "@/hooks/use-v3";
import { useAction } from "@/hooks/use-action";
import { createFitnessGoal, deleteFitnessGoal, reviseFitnessGoal } from "@/lib/db/repos-v3";
import { GOAL_TYPES, GOAL_TYPE_LABEL, activeDays, currentRevision, type FitnessGoalType, type GoalMetric } from "@/lib/profile/profile";
import type { FitnessGoalRecord } from "@/lib/db/types";
import { formatDay, todayISO } from "@/lib/utils/dates";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ConfirmDialog } from "@/components/ui/dialog";
import { SkeletonPage } from "@/components/ui/feedback";
import { Field, Input, Select, parseInputNumber, numToInput } from "@/components/ui/input";

const METRICS: { key: GoalMetric["kind"]; label: string; metric: GoalMetric }[] = [
  { key: "none", label: "No number", metric: { kind: "none" } },
  { key: "weight", label: "Body weight (kg)", metric: { kind: "weight", unit: "kg" } },
  { key: "waist", label: "Waist (cm)", metric: { kind: "waist", unit: "cm" } },
  { key: "weekly-workouts", label: "Workouts per week", metric: { kind: "weekly-workouts", unit: "sessions" } },
  { key: "daily-steps", label: "Daily steps", metric: { kind: "daily-steps", unit: "steps" } },
  { key: "sleep-duration", label: "Sleep (minutes)", metric: { kind: "sleep-duration", unit: "min" } },
];
const STATUS_TONE = { active: "good", paused: "warn", completed: "accent", abandoned: "neutral" } as const;

const targetText = (r: ReturnType<typeof currentRevision>) => {
  if (!r.target || r.metric.kind === "none") return null;
  const u = "unit" in r.metric ? r.metric.unit : "";
  const { min, max } = r.target;
  return min !== null && max !== null ? `${min}–${max} ${u}` : min !== null ? `at least ${min} ${u}` : `at most ${max} ${u}`;
};

/** Fitness goals with append-only history: every change adds a revision. */
export function FitnessGoalsCard() {
  const goals = useFitnessGoals();
  const { run, busy } = useAction();
  const [del, setDel] = React.useState<FitnessGoalRecord | null>(null);
  const [open, setOpen] = React.useState<string | null>(null);
  if (!goals) return <SkeletonPage />;
  const today = todayISO();
  const rank = (g: FitnessGoalRecord) => (currentRevision(g).priority === "primary" ? 0 : 1);
  const sorted = [...goals].sort((a, b) => rank(a) - rank(b) || b.startDate.localeCompare(a.startDate));
  return (
    <Card>
      <CardHeader title="Fitness goals" description="Separate from your daily nutrition targets. Pausing, completing or changing a goal adds to its history; earlier versions are never overwritten." />
      <CardBody className="space-y-3">
        {sorted.map((g) => {
          const r = currentRevision(g);
          const t = targetText(r);
          const finished = r.status === "completed" || r.status === "abandoned";
          return (
            <div key={g.id} className="rounded-[10px] border border-line/70 p-2.5 text-[13px]">
              <div className="flex flex-wrap items-center gap-2">
                <p className="min-w-0 flex-1 font-medium">{r.title}</p>
                <Badge tone={STATUS_TONE[r.status]}>{r.status}</Badge>
                {r.priority === "primary" ? <Badge tone="outline">primary</Badge> : null}
              </div>
              <p className="text-muted">{GOAL_TYPE_LABEL[g.type]}{t ? ` · ${t}` : ""}{r.targetDate ? ` · by ${formatDay(r.targetDate, "d MMM yyyy")}` : ""} · since {formatDay(g.startDate, "d MMM yyyy")}, {activeDays(g, today)} active days</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {r.status === "active" ? <Button size="sm" variant="outline" disabled={busy} onClick={() => run(() => reviseFitnessGoal(g, { status: "paused" }, today), "Goal paused.")}><Pause />Pause</Button> : null}
                {r.status === "paused" ? <Button size="sm" variant="outline" disabled={busy} onClick={() => run(() => reviseFitnessGoal(g, { status: "active" }, today), "Goal resumed.")}><Play />Resume</Button> : null}
                {!finished ? <Button size="sm" variant="outline" disabled={busy} onClick={() => run(() => reviseFitnessGoal(g, { status: "completed" }, today), "Goal marked complete.")}><Check />Complete</Button> : null}
                {!finished && r.priority !== "primary" ? (
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(async () => {
                    for (const o of goals) {
                      const or = currentRevision(o);
                      if (o.id !== g.id && or.priority === "primary" && or.status !== "completed" && or.status !== "abandoned") await reviseFitnessGoal(o, { priority: "secondary" }, today);
                    }
                    await reviseFitnessGoal(g, { priority: "primary" }, today);
                  }, "Primary goal changed.")}>Make primary</Button>
                ) : null}
                <Button size="sm" variant="ghost" aria-expanded={open === g.id} onClick={() => setOpen(open === g.id ? null : g.id)}>History ({g.revisions.length})</Button>
                <Button size="icon" variant="ghost" aria-label={`Delete ${r.title}`} onClick={() => setDel(g)}><Trash2 /></Button>
              </div>
              {open === g.id ? (
                <ol className="mt-2 space-y-1 border-l border-line pl-3 text-[12.5px] text-muted">
                  {g.revisions.map((v, i) => <li key={i}>From {formatDay(v.effectiveFrom, "d MMM yyyy")}: {v.status}, {v.priority}{targetText(v) ? `, ${targetText(v)}` : ""}{v.note ? ` · ${v.note}` : ""}</li>)}
                </ol>
              ) : null}
            </div>
          );
        })}
        {!goals.length ? <p className="text-[13px] text-muted">No fitness goals yet.</p> : null}
        <NewGoal hasPrimary={goals.some((g) => currentRevision(g).priority === "primary" && currentRevision(g).status === "active")} />
      </CardBody>
      <ConfirmDialog open={!!del} onOpenChange={(o) => !o && setDel(null)} title="Delete this goal and its history?" description="This removes the goal entirely. To keep the record, mark it complete or pause it instead." confirmLabel="Delete goal" busy={busy}
        onConfirm={async () => { if (del) await run(() => deleteFitnessGoal(del.id), "Goal deleted."); setDel(null); }} />
    </Card>
  );
}

function NewGoal({ hasPrimary }: { hasPrimary: boolean }) {
  const { run, busy } = useAction();
  const [type, setType] = React.useState<FitnessGoalType>("general-fitness");
  const [title, setTitle] = React.useState("");
  const [metric, setMetric] = React.useState<GoalMetric["kind"]>("none");
  const [min, setMin] = React.useState<number | null>(null);
  const [max, setMax] = React.useState<number | null>(null);
  const [by, setBy] = React.useState("");
  return (
    <div className="grid gap-2 border-t border-line/60 pt-3 sm:grid-cols-3">
      <Field label="Goal type" htmlFor="fg-t"><Select id="fg-t" value={type} onChange={(e) => setType(e.target.value as FitnessGoalType)}>{GOAL_TYPES.map((t) => <option key={t} value={t}>{GOAL_TYPE_LABEL[t]}</option>)}</Select></Field>
      <Field label="Goal title" htmlFor="fg-n" className="sm:col-span-2"><Input id="fg-n" value={title} placeholder="e.g. Squat 100 kg for 5" onChange={(e) => setTitle(e.target.value)} /></Field>
      <Field label="Measured by" htmlFor="fg-m"><Select id="fg-m" value={metric} onChange={(e) => setMetric(e.target.value as GoalMetric["kind"])}>{METRICS.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}</Select></Field>
      {metric !== "none" ? (
        <>
          <Field label="At least" htmlFor="fg-min" hint="Leave one side empty for a one-sided target"><Input id="fg-min" inputMode="decimal" value={numToInput(min)} onChange={(e) => setMin(parseInputNumber(e.target.value))} /></Field>
          <Field label="At most" htmlFor="fg-max"><Input id="fg-max" inputMode="decimal" value={numToInput(max)} onChange={(e) => setMax(parseInputNumber(e.target.value))} /></Field>
        </>
      ) : null}
      <Field label="Target date" htmlFor="fg-d" hint="Optional"><Input id="fg-d" type="date" min={todayISO()} value={by} onChange={(e) => setBy(e.target.value)} /></Field>
      <Button className="sm:col-span-3 sm:w-fit" disabled={busy || !title.trim() || (metric !== "none" && min === null && max === null)} onClick={async () => {
        const r = await run(() => createFitnessGoal(type, {
          effectiveFrom: todayISO(), title: title.trim(), priority: hasPrimary ? "secondary" : "primary",
          metric: METRICS.find((m) => m.key === metric)!.metric, target: metric === "none" ? null : { min, max }, targetDate: by || null, note: null,
        }), "Goal added.");
        if (r.ok) { setTitle(""); setMin(null); setMax(null); setBy(""); }
      }}><Plus />Add goal</Button>
    </div>
  );
}
