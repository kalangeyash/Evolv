"use client";
import * as React from "react";
import { Check, Pause, Play, Plus, Trash2, Repeat } from "lucide-react";
import { useAuth } from "@/components/auth/auth-provider";
import { useProfile, useWorkoutData } from "@/hooks/use-data";
import { useWorkoutPlans } from "@/hooks/use-v3";
import { useAction } from "@/hooks/use-action";
import { saveLiveWorkout, saveWorkoutPlan } from "@/lib/db/repos-v3";
import { exerciseById, matchExercise, MUSCLE_GROUP_OF } from "@/lib/training/library";
import { draftKey, elapsedMs, reduce, restRemainingSec, restoreDraft, serializeDraft, startWorkout, type LiveAction, type LiveWorkout } from "@/lib/training/live";
import { suggestNext, type Prescription } from "@/lib/training/overload";
import { deloadSignal, personalRecords, plannedVersusCompleted, pushPullBalance, weeklySetsByMuscle } from "@/lib/training/analytics";
import { planWorkouts, type PlannerInput, type PlannedExercise, type TrainingFocus } from "@/lib/training/planner";
import { EQUIPMENT, type Equipment, type ExperienceLevel } from "@/lib/profile/profile";
import { historyFor } from "@/lib/training/history";
import { newId } from "@/lib/utils/ids";
import { shiftDate, todayISO } from "@/lib/utils/dates";
import { normalizeText } from "@/lib/nutrition/search";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Callout, SkeletonPage } from "@/components/ui/feedback";
import { Field, Input, Select, parseInputNumber, numToInput } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DemoButton, DemoSheet, type Replacement } from "@/components/exercise3d/demo-sheet";
import { DownloadMany } from "@/components/exercise3d/demonstration";
import { ExerciseLibrary, libraryItems } from "@/components/exercise3d/exercise-library";
import { useCatalog3D } from "@/components/exercise3d/hooks";
import { useExercise3D } from "@/stores/exercise3d-store";

export function TrainingView() {
  return (
    <div className="space-y-5">
      <PageHeader title="Trainer" description="Plan, log live and progress. Suggestions follow double progression from your own logged sets and never raise the load just because a workout was completed." />
      <Tabs defaultValue="live">
        <TabsList><TabsTrigger value="live">Live workout</TabsTrigger><TabsTrigger value="plan">Planner</TabsTrigger><TabsTrigger value="library">Exercise library</TabsTrigger><TabsTrigger value="progress">Progress</TabsTrigger></TabsList>
        <TabsContent value="live" className="mt-4"><LiveWorkoutPanel /></TabsContent>
        <TabsContent value="plan" className="mt-4"><PlannerPanel /></TabsContent>
        <TabsContent value="library" className="mt-4"><ExerciseLibrary /></TabsContent>
        <TabsContent value="progress" className="mt-4"><ProgressPanel /></TabsContent>
      </Tabs>
    </div>
  );
}

/* --------------------------------------------------------------- live */

function useNow(active: boolean) {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

const mmss = (ms: number) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

function LiveWorkoutPanel() {
  const { user } = useAuth();
  const workouts = useWorkoutData();
  const plans = useWorkoutPlans();
  const { run, busy } = useAction();
  const uid = user?.id ?? null;
  const [w, setW] = React.useState<LiveWorkout | null>(null);
  const [loaded, setLoaded] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const now = useNow(!!w && w.status !== "finished");
  /** The exercise whose demonstration is open. The workout below it stays mounted and keeps running. */
  const [demo, setDemo] = React.useState<number | null>(null);
  const restPreview = useExercise3D((s) => s.restPreview);

  // Crash recovery: restore this account's draft on mount.
  React.useEffect(() => {
    if (!uid) return;
    setW(restoreDraft(localStorage.getItem(draftKey(uid)), uid));
    setLoaded(true);
  }, [uid]);
  // Auto-save after every change.
  React.useEffect(() => {
    if (!uid || !loaded) return;
    if (w) localStorage.setItem(draftKey(uid), serializeDraft(w));
    else localStorage.removeItem(draftKey(uid));
  }, [w, uid, loaded]);
  // Warn before leaving with an unsaved workout.
  React.useEffect(() => {
    if (!w) return;
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [w]);

  if (!uid || !workouts || !plans || !loaded) return <SkeletonPage />;
  const dispatch = (a: LiveAction) => {
    try { setW((cur) => (cur ? reduce(cur, a, Date.now()) : cur)); setError(null); } catch (e) { setError(e instanceof Error ? e.message : "Could not update the workout."); }
  };
  const active = plans.find((p) => p.active);

  if (!w) {
    return <StartPanel planDays={active?.days ?? []} onStart={(name, exs) => setW(startWorkout({
      id: newId(), userId: uid, name, date: todayISO(), now: Date.now(),
      exercises: exs.map((e) => ({ uid: newId(), exerciseId: null, name: e.name, muscleGroup: groupOf(e.name), notes: "", supersetGroup: null, discomfort: false, substitutedFrom: null, sets: [] })),
    }))} />;
  }

  const rest = restRemainingSec(w, now);
  const plannedRx = (name: string): Prescription => {
    const p = active?.days.flatMap((d) => d.exercises).find((x) => normalizeText(x.name) === normalizeText(name));
    return { sets: p?.sets ?? 3, repMin: p?.repMin ?? 8, repMax: p?.repMax ?? 12, incrementKg: matchExercise(name)?.incrementKg ?? 2.5 };
  };

  const last = w.exercises.reduce<{ i: number; at: number }>((m, e, i) => { const at = Math.max(0, ...e.sets.map((x) => x.completedAt ?? 0)); return at > m.at ? { i, at } : m; }, { i: -1, at: 0 });
  const upcoming = rest > 0 && restPreview && last.i >= 0 ? w.exercises[last.i + 1] : undefined;
  const restTime = `${Math.floor(rest / 60)}:${String(rest % 60).padStart(2, "0")}`;

  return (
    <div className="space-y-3 pb-24">
      <Card>
        <CardBody className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1"><p className="truncate font-semibold">{w.name}</p><p className="text-[13px] text-muted" aria-live="off">{w.status === "paused" ? "Paused" : "Active"} · {mmss(elapsedMs(w, now))}</p></div>
          {rest > 0 ? <Badge tone="accent" aria-live="polite">Rest {restTime}</Badge> : null}
          {rest > 0 ? <Button size="sm" variant="ghost" onClick={() => dispatch({ type: "clear-rest" })}>Skip rest</Button> : null}
          {w.status === "paused"
            ? <Button size="sm" onClick={() => dispatch({ type: "resume" })}><Play />Resume</Button>
            : <Button size="sm" onClick={() => dispatch({ type: "pause" })}><Pause />Pause</Button>}
          {upcoming ? (
            <div className="flex w-full items-center gap-3 border-t border-line pt-3 text-[13px]">
              <DemoButton preview name={upcoming.name} onOpen={() => setDemo(last.i + 1)} />
              <p className="min-w-0"><span className="block text-muted">Next exercise</span><span className="font-medium">{upcoming.name}</span></p>
            </div>
          ) : null}
        </CardBody>
      </Card>
      {error ? <Callout tone="bad">{error}</Callout> : null}
      {w.exercises.map((e, index) => {
        const s = suggestNext(historyFor(e.name, workouts), plannedRx(e.name), w.date);
        const guide = matchExercise(e.name);
        return (
          <Card key={e.uid}>
            <CardHeader title={e.name} description={e.substitutedFrom ? `Instead of ${e.substitutedFrom}` : guide ? `${guide.primary.join(", ")}` : undefined}
              action={<Button size="icon" variant="ghost" aria-label={`Remove ${e.name}`} onClick={() => dispatch({ type: "remove-exercise", exercise: e.uid })}><Trash2 /></Button>} />
            <CardBody className="space-y-2">
              <p className="rounded-[8px] bg-surface-2 px-2.5 py-1.5 text-[12.5px] text-muted"><span className="font-medium text-text">Next: </span>{s.weightKg !== null ? `${s.weightKg} kg × ${s.targetReps.join("/")}. ` : ""}{s.reasons.join(" ")}</p>
              {e.sets.map((set, i) => (
                <div key={set.uid} className="grid grid-cols-[2.2rem_5.2rem_1fr_1fr_1fr_2.75rem] items-center gap-1.5">
                  <span className="text-center text-[12px] text-muted">{set.kind === "warm-up" ? "W" : set.kind === "drop" ? "D" : i + 1}</span>
                  <Select aria-label={`Set ${i + 1} type`} value={set.kind} onChange={(ev) => dispatch({ type: "update-set", exercise: e.uid, set: set.uid, patch: { kind: ev.target.value as "warm-up" | "working" | "drop" } })}>
                    <option value="working">Working</option><option value="warm-up">Warm-up</option><option value="drop">Drop</option>
                  </Select>
                  <Input aria-label={`Set ${i + 1} kg`} inputMode="decimal" placeholder="kg" value={numToInput(set.weightKg)} onChange={(ev) => dispatch({ type: "update-set", exercise: e.uid, set: set.uid, patch: { weightKg: parseInputNumber(ev.target.value) } })} />
                  <Input aria-label={`Set ${i + 1} reps`} inputMode="numeric" placeholder="reps" value={numToInput(set.reps)} onChange={(ev) => dispatch({ type: "update-set", exercise: e.uid, set: set.uid, patch: { reps: parseInputNumber(ev.target.value) } })} />
                  <Input aria-label={`Set ${i + 1} RPE`} inputMode="decimal" placeholder="RPE" value={numToInput(set.rpe)} onChange={(ev) => dispatch({ type: "update-set", exercise: e.uid, set: set.uid, patch: { rpe: parseInputNumber(ev.target.value) } })} />
                  <Button size="icon" variant={set.completed ? "primary" : "outline"} aria-pressed={set.completed} aria-label={`${set.completed ? "Undo" : "Complete"} set ${i + 1}`}
                    onClick={() => dispatch(set.completed ? { type: "uncomplete-set", exercise: e.uid, set: set.uid } : { type: "complete-set", exercise: e.uid, set: set.uid })}><Check /></Button>
                </div>
              ))}
              <div className="flex flex-wrap gap-2">
                <DemoButton name={e.name} onOpen={() => setDemo(index)} />
                <Button size="sm" onClick={() => dispatch({ type: "add-set", exercise: e.uid, uid: newId(), copyPrevious: true })}><Plus />Add set</Button>
                {guide?.alternatives.length ? (
                  <Select aria-label={`Substitute ${e.name}`} className="h-8 w-auto" value="" onChange={(ev) => { const alt = exerciseById(ev.target.value); if (alt) dispatch({ type: "substitute", exercise: e.uid, name: alt.name, exerciseId: null, muscleGroup: MUSCLE_GROUP_OF[alt.primary[0]] }); }}>
                    <option value="">Substitute…</option>
                    {guide.alternatives.map((a) => exerciseById(a)).filter(Boolean).map((a) => <option key={a!.id} value={a!.id}>{a!.name}</option>)}
                  </Select>
                ) : null}
                <label className="flex items-center gap-1.5 text-[12.5px] text-muted"><input type="checkbox" checked={e.discomfort} onChange={(ev) => dispatch({ type: "discomfort", exercise: e.uid, value: ev.target.checked })} />Discomfort</label>
              </div>
              <Input aria-label={`Notes for ${e.name}`} placeholder="Notes" value={e.notes} onChange={(ev) => dispatch({ type: "notes", exercise: e.uid, notes: ev.target.value })} />
            </CardBody>
          </Card>
        );
      })}
      <AddExercise onAdd={(g) => dispatch({ type: "add-exercise", uid: newId(), name: g.name, muscleGroup: g.muscleGroup })} />
      <DemoSheet queue={w.exercises} index={demo} onIndex={setDemo} onClose={() => setDemo(null)} returnLabel="Return to workout"
        onReplace={(i, r) => { dispatch({ type: "substitute", exercise: w.exercises[i].uid, name: r.name, exerciseId: null, muscleGroup: r.muscleGroup }); setDemo(null); }}
        status={<div className="flex items-center justify-between gap-2 text-[13px]"><span className="tabular text-muted">{w.status === "paused" ? "Paused" : "Workout"} {mmss(elapsedMs(w, now))}</span>
          {rest > 0 ? <span className="flex items-center gap-2"><Badge tone="accent">Rest {restTime}</Badge><Button size="sm" variant="ghost" onClick={() => dispatch({ type: "clear-rest" })}>Skip rest</Button></span> : null}</div>} />
      <div className="fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+4rem)] z-20 flex justify-center gap-2 px-4 lg:static lg:justify-start lg:px-0">
        <Button variant="outline" onClick={() => { if (confirm("Discard this workout? Nothing will be saved.")) setW(null); }}>Discard</Button>
        <Button variant="primary" disabled={busy} onClick={async () => {
          const finished = reduce(w, { type: "finish" }, Date.now());
          const r = await run(() => saveLiveWorkout(finished, null), "Workout saved.");
          // On failure the draft stays open (and on this device) so nothing is lost.
          if (r.ok) setW(null);
        }}><Repeat />Finish and save</Button>
      </div>
    </div>
  );
}

function StartPanel({ planDays, onStart }: { planDays: { label: string; exercises: PlannedExercise[] }[]; onStart: (name: string, exs: { name: string }[]) => void }) {
  const [name, setName] = React.useState("Workout");
  const [demo, setDemo] = React.useState<{ day: number; i: number } | null>(null);
  return (
    <Card>
      <CardHeader title="Start a workout" description="It saves on this device as you go, so a closed tab or a crash loses nothing. It is saved to your account when you finish." />
      <CardBody className="space-y-3">
        {planDays.length ? (
          <ul className="space-y-3">{planDays.map((d, day) => (
            <li key={d.label} className="space-y-2">
              <div className="flex flex-wrap items-center gap-2"><Button variant="outline" onClick={() => onStart(d.label, d.exercises)}>{d.label} ({d.exercises.length})</Button><DownloadMany label={d.label} names={d.exercises.map((e) => e.name)} /></div>
              <div className="scrollbar-thin flex gap-2 overflow-x-auto">{d.exercises.map((e, i) => <DemoButton key={i} preview name={e.name} onOpen={() => setDemo({ day, i })} />)}</div>
            </li>
          ))}</ul>
        ) : <p className="text-[13px] text-muted">No active plan; start an empty workout or create a plan in the Planner tab.</p>}
        <div className="flex gap-2"><Input aria-label="Workout name" value={name} onChange={(e) => setName(e.target.value)} /><Button variant="primary" disabled={!name.trim()} onClick={() => onStart(name.trim(), [])}>Start</Button></div>
        <DemoSheet queue={demo ? planDays[demo.day]?.exercises ?? [] : []} index={demo?.i ?? null} onIndex={(i) => setDemo((d) => d && { ...d, i })} onClose={() => setDemo(null)} />
      </CardBody>
    </Card>
  );
}

function groupOf(name: string) {
  const g = matchExercise(name);
  return g ? MUSCLE_GROUP_OF[g.primary[0]] : null;
}

function AddExercise({ onAdd }: { onAdd: (g: Replacement) => void }) {
  const [q, setQ] = React.useState("");
  const [demo, setDemo] = React.useState<number | null>(null);
  const { catalog } = useCatalog3D();
  const items = React.useMemo(() => libraryItems(catalog), [catalog]);
  const query = normalizeText(q);
  // Written guides come first in the list, then exercises that only have a demonstration.
  const hits = query ? items.filter((e) => [e.name, ...(e.guide?.aliases ?? [])].some((n) => normalizeText(n).includes(query))).slice(0, 6) : [];
  const add = (i: number) => { onAdd({ name: hits[i].name, muscleGroup: hits[i].group }); setDemo(null); setQ(""); };
  return (
    <Card><CardBody className="space-y-2">
      <Input aria-label="Add an exercise" placeholder="Add exercise: bench, row, squat…" value={q} onChange={(e) => setQ(e.target.value)} />
      {hits.length ? <ul className="grid gap-2 sm:grid-cols-2">{hits.map((h, i) => (
        <li key={h.key} className="flex items-center gap-2"><Button size="sm" variant="outline" className="h-auto min-h-10 min-w-0 flex-1 justify-start whitespace-normal py-1.5 text-left" onClick={() => add(i)}>{h.name}</Button><DemoButton preview name={h.name} onOpen={() => setDemo(i)} /></li>
      ))}</ul> : null}
      <DemoSheet queue={hits} index={demo} onIndex={setDemo} onClose={() => setDemo(null)} />
    </CardBody></Card>
  );
}

/* ------------------------------------------------------------ planner */

function PlannerPanel() {
  const profile = useProfile();
  const plans = useWorkoutPlans();
  const { run, busy } = useAction();
  const fit = profile?.fitness ?? {};
  const [input, setInput] = React.useState<PlannerInput>({
    experience: (fit.experience ?? "beginner") as ExperienceLevel, daysPerWeek: fit.workoutDays?.length || 3, sessionMinutes: fit.sessionMinutes ?? 60,
    equipment: (fit.equipment?.length ? fit.equipment : ["dumbbells"]) as Equipment[], focus: "hypertrophy", limitations: fit.limitations ?? [], preferredDays: fit.workoutDays,
  });
  const [name, setName] = React.useState("My plan");
  const [demo, setDemo] = React.useState<{ day: number; i: number } | null>(null);
  if (profile === undefined || !plans) return <SkeletonPage />;
  const plan = planWorkouts(input);
  const toggle = (e: Equipment) => setInput((s) => ({ ...s, equipment: s.equipment.includes(e) ? s.equipment.filter((x) => x !== e) : [...s.equipment, e] }));
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,20rem)_1fr]">
      <Card><CardBody className="space-y-3">
        <Field label="Experience" htmlFor="xp"><Select id="xp" value={input.experience} onChange={(e) => setInput((s) => ({ ...s, experience: e.target.value as ExperienceLevel }))}><option value="beginner">Beginner</option><option value="intermediate">Intermediate</option><option value="advanced">Advanced</option></Select></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Days / week" htmlFor="dw"><Input id="dw" inputMode="numeric" value={input.daysPerWeek} onChange={(e) => setInput((s) => ({ ...s, daysPerWeek: parseInputNumber(e.target.value) ?? 3 }))} /></Field>
          <Field label="Minutes" htmlFor="mn"><Input id="mn" inputMode="numeric" value={input.sessionMinutes} onChange={(e) => setInput((s) => ({ ...s, sessionMinutes: parseInputNumber(e.target.value) ?? 60 }))} /></Field>
        </div>
        <Field label="Focus" htmlFor="fc"><Select id="fc" value={input.focus} onChange={(e) => setInput((s) => ({ ...s, focus: e.target.value as TrainingFocus }))}><option value="hypertrophy">Muscle size</option><option value="strength">Strength</option><option value="general">General fitness</option></Select></Field>
        <fieldset><legend className="mb-1 text-[13px] font-medium">Equipment</legend>
          <div className="flex flex-wrap gap-1.5">{EQUIPMENT.map((e) => <Button key={e} size="sm" variant={input.equipment.includes(e) ? "primary" : "outline"} aria-pressed={input.equipment.includes(e)} onClick={() => toggle(e)}>{e}</Button>)}</div>
        </fieldset>
        <Field label="Limitations" htmlFor="lim" hint="Comma-separated, e.g. shoulder pain"><Input id="lim" value={input.limitations.join(", ")} onChange={(e) => setInput((s) => ({ ...s, limitations: e.target.value.split(",").map((x) => x.trim()).filter(Boolean) }))} /></Field>
        <div className="flex gap-2"><Input aria-label="Plan name" value={name} onChange={(e) => setName(e.target.value)} />
          <Button variant="primary" disabled={busy || !plan.days.length} onClick={() => run(() => saveWorkoutPlan({ name, split: plan.split, active: true, days: plan.days, inputs: input }, plans), "Plan saved and set active.")}>Save</Button></div>
      </CardBody></Card>
      <div className="space-y-3">
        <Callout title={`${plan.split} plan`}><ul className="list-disc pl-4">{plan.reasons.map((r) => <li key={r}>{r}</li>)}</ul></Callout>
        {plan.warnings.map((w) => <Callout key={w} tone="warn">{w}</Callout>)}
        {plan.days.map((d, day) => (
          <Card key={d.label}><CardHeader title={d.label} description={`${d.weekday === null ? "" : ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.weekday] + " · "}about ${d.estimatedMinutes} min`} action={<DownloadMany label={d.label} names={d.exercises.map((e) => e.name)} />} />
            <CardBody><ul className="space-y-1.5 text-[13px]">{d.exercises.map((e, i) => <li key={e.exerciseId} className="flex items-center gap-3"><DemoButton preview name={e.name} onOpen={() => setDemo({ day, i })} /><span className="min-w-0 flex-1">{e.name}</span><span className="text-right text-muted">{e.sets} × {e.repMin}–{e.repMax}, rest {Math.round(e.restSec / 60 * 10) / 10} min</span></li>)}</ul></CardBody></Card>
        ))}
        <DemoSheet queue={demo ? plan.days[demo.day]?.exercises ?? [] : []} index={demo?.i ?? null} onIndex={(i) => setDemo((d) => d && { ...d, i })} onClose={() => setDemo(null)} returnLabel="Back to plan" />
        <p className="text-[12.5px] text-muted">Weekly sets: {Object.entries(plan.weeklySets).map(([m, n]) => `${m} ${n}`).join(" · ")}</p>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------ progress */

function ProgressPanel() {
  const w = useWorkoutData();
  const plans = useWorkoutPlans();
  const [lift, setLift] = React.useState<string>("");
  const [demo, setDemo] = React.useState<number | null>(null);
  if (!w || !plans) return <SkeletonPage />;
  const today = todayISO();
  const start28 = shiftDate(today, -27);
  const recentSessions = w.sessions.filter((s) => s.date >= start28 && s.date <= today);
  const recentIds = new Set(recentSessions.map((s) => s.id));
  const recentSets = w.sets.filter((s) => recentIds.has(s.sessionId));
  const weeks = weeklySetsByMuscle(w.sessions, w.exercises, w.sets).filter((x) => x.week >= shiftDate(today, -27));
  const muscles = [...new Set(weeks.flatMap((x) => Object.keys(x.sets)))].sort();
  const balance = pushPullBalance(w.exercises, recentSets);
  const deload = deloadSignal(w.sessions, w.exercises, w.sets, today);
  const active = plans.find((p) => p.active);
  const planned = active ? plannedVersusCompleted([...new Set(active.days.flatMap((d) => (d.weekday === null ? [] : [d.weekday as number])))], w.sessions, start28, today) : null;
  const names = [...new Set(w.exercises.map((e) => matchExercise(e.name)?.name ?? e.name))].sort();
  const chosen = lift || names[0] || "";
  const prs = chosen ? personalRecords(chosen, w.sessions, w.exercises, w.sets) : [];
  if (!w.sessions.length) return <p className="text-[13px] text-muted">No workouts yet. Finish a live workout or log one under Training to see progress here.</p>;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card><CardHeader title="Working sets per muscle" description="Last 4 weeks, Monday weeks. Primary muscle = 1 set, secondary = ½. Only exercises EVOLV recognises are mapped." />
        <CardBody className="overflow-x-auto">
          {muscles.length ? (
            <table className="w-full text-[12.5px]"><thead><tr className="text-left text-muted"><th className="font-normal">Muscle</th>{weeks.map((x) => <th key={x.week} className="text-right font-normal">{x.week.slice(5)}</th>)}</tr></thead>
              <tbody>{muscles.map((m) => <tr key={m} className="border-t border-line/50"><td className="py-0.5">{m}</td>{weeks.map((x) => <td key={x.week} className="py-0.5 text-right tabular-nums">{x.sets[m as keyof typeof x.sets] ?? 0}</td>)}</tr>)}</tbody></table>
          ) : <p className="text-muted">No recognised exercises in the last 4 weeks.</p>}
        </CardBody></Card>
      <Card><CardHeader title="Balance and load" />
        <CardBody className="space-y-2 text-[13.5px]">
          <p><span className="font-medium">Push / pull, last 4 weeks:</span> {balance.push} / {balance.pull} sets{balance.ratio !== null ? ` (ratio ${balance.ratio})` : ""}. <span className="text-muted">{balance.note}</span></p>
          <p><span className="font-medium">Lighter week:</span> {deload.suggest ? <Badge tone="warn">worth considering</Badge> : <Badge tone="neutral">not indicated</Badge>} <span className="text-muted">{deload.reason}</span></p>
          {planned ? <p><span className="font-medium">Planned vs done (4 weeks):</span> {planned.completed} of {planned.planned} planned sessions{planned.rate !== null ? ` (${planned.rate}%)` : ""}.</p> : <p className="text-muted">Save a plan in the Planner tab to compare planned and completed sessions.</p>}
        </CardBody></Card>
      <Card className="lg:col-span-2"><CardHeader title="Personal records" description="A record is a set that beats every earlier one: estimated 1RM (Epley, 1–10 reps), heaviest weight, or more reps at a weight already lifted."
        action={<Select aria-label="Exercise" className="h-8 w-auto" value={chosen} onChange={(e) => setLift(e.target.value)}>{names.map((n) => <option key={n} value={n}>{n}</option>)}</Select>} />
        <CardBody className="space-y-2">
          {chosen ? <DemoButton name={chosen} onOpen={() => setDemo(0)} /> : null}
          <DemoSheet queue={[{ name: chosen }]} index={demo} onIndex={setDemo} onClose={() => setDemo(null)} />
          {prs.length ? <ul className="divide-y divide-line/50 text-[13px]">{[...prs].reverse().slice(0, 15).map((r, i) => <li key={i} className="flex justify-between gap-2 py-1"><span>{r.detail}{r.previous !== null ? <span className="text-muted"> (was {r.previous})</span> : null}</span><span className="text-muted">{r.date}</span></li>)}</ul> : <p className="text-[13px] text-muted">No sets with weight and reps for this exercise yet.</p>}
        </CardBody></Card>
    </div>
  );
}
