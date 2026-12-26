"use client";
import * as React from "react";
import { useAction } from "@/hooks/use-action";
import { saveFitnessProfile } from "@/lib/db/repos-v3";
import { EQUIPMENT, emptyFitnessProfile, validateFitnessProfile, type DietType, type Equipment, type ExperienceLevel, type FitnessProfile, type OccupationActivity, type Weekday } from "@/lib/profile/profile";
import type { UserProfile } from "@/lib/db/types";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, parseInputNumber, numToInput } from "@/components/ui/input";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const list = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);

/**
 * The V3 training and food profile used by the planner, the meal
 * suggestions and the coach. Every field is optional; blank stays blank.
 */
export function FitnessProfileCard({ profile }: { profile: UserProfile }) {
  const { run, busy } = useAction();
  const initial = React.useMemo<FitnessProfile>(() => ({ ...emptyFitnessProfile(), experience: profile.fitnessExperience ?? null, ...profile.fitness }), [profile]);
  const [p, setP] = React.useState<FitnessProfile>(initial);
  const [text, setText] = React.useState({ exclusions: initial.exclusions.join(", "), cuisines: initial.cuisines.join(", "), limitations: initial.limitations.join(", ") });
  const set = <K extends keyof FitnessProfile>(k: K, v: FitnessProfile[K]) => setP((x) => ({ ...x, [k]: v }));
  const toggle = <T,>(xs: T[], v: T) => (xs.includes(v) ? xs.filter((x) => x !== v) : [...xs, v]);
  const draft: FitnessProfile = { ...p, exclusions: list(text.exclusions), cuisines: list(text.cuisines), limitations: list(text.limitations) };
  const { errors } = validateFitnessProfile(draft);

  return (
    <Card>
      <CardHeader title="Training and food preferences" description="Used by the Trainer's planner, meal suggestions and the daily coach. Exclusions and allergies are always respected in suggestions." />
      <CardBody className="space-y-3">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Field label="Experience" htmlFor="fp-xp"><Select id="fp-xp" value={p.experience ?? ""} onChange={(e) => set("experience", (e.target.value || null) as ExperienceLevel | null)}><option value="">Not set</option><option value="beginner">Beginner</option><option value="intermediate">Intermediate</option><option value="advanced">Advanced</option></Select></Field>
          <Field label="Years training" htmlFor="fp-yr"><Input id="fp-yr" inputMode="decimal" value={numToInput(p.trainingYears)} onChange={(e) => set("trainingYears", parseInputNumber(e.target.value))} /></Field>
          <Field label="Work day" htmlFor="fp-oc"><Select id="fp-oc" value={p.occupationActivity ?? ""} onChange={(e) => set("occupationActivity", (e.target.value || null) as OccupationActivity | null)}><option value="">Not set</option><option value="desk">Mostly sitting</option><option value="mixed">Mixed</option><option value="on-feet">On my feet</option><option value="physical">Physical work</option></Select></Field>
          <Field label="Session length (min)" htmlFor="fp-sm"><Input id="fp-sm" inputMode="numeric" value={numToInput(p.sessionMinutes)} onChange={(e) => set("sessionMinutes", parseInputNumber(e.target.value))} /></Field>
          <Field label="Usual wake time" htmlFor="fp-wk"><Input id="fp-wk" type="time" value={p.wakeTime ?? ""} onChange={(e) => set("wakeTime", e.target.value || null)} /></Field>
          <Field label="Usual bedtime" htmlFor="fp-bd"><Input id="fp-bd" type="time" value={p.bedTime ?? ""} onChange={(e) => set("bedTime", e.target.value || null)} /></Field>
          <Field label="Meals per day" htmlFor="fp-mp"><Input id="fp-mp" inputMode="numeric" value={numToInput(p.mealsPerDay)} onChange={(e) => set("mealsPerDay", parseInputNumber(e.target.value))} /></Field>
          <Field label="Daily food budget" htmlFor="fp-fb" hint="Optional, your currency"><Input id="fp-fb" inputMode="decimal" value={numToInput(p.dailyFoodBudget)} onChange={(e) => set("dailyFoodBudget", parseInputNumber(e.target.value))} /></Field>
        </div>
        <fieldset><legend className="mb-1 text-[13px] font-medium">Workout days</legend>
          <div className="flex flex-wrap gap-1.5">{WEEKDAYS.map((d, i) => <Button key={d} type="button" size="sm" variant={p.workoutDays.includes(i as Weekday) ? "primary" : "outline"} aria-pressed={p.workoutDays.includes(i as Weekday)} onClick={() => set("workoutDays", toggle(p.workoutDays, i as Weekday))}>{d}</Button>)}</div>
        </fieldset>
        <fieldset><legend className="mb-1 text-[13px] font-medium">Equipment you can use</legend>
          <div className="flex flex-wrap gap-1.5">{EQUIPMENT.map((e) => <Button key={e} type="button" size="sm" variant={p.equipment.includes(e) ? "primary" : "outline"} aria-pressed={p.equipment.includes(e)} onClick={() => set("equipment", toggle<Equipment>(p.equipment, e))}>{e}</Button>)}</div>
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Diet type (for suggestions)" htmlFor="fp-dt"><Select id="fp-dt" value={p.dietType ?? ""} onChange={(e) => set("dietType", (e.target.value || null) as DietType | null)}><option value="">Not set</option><option value="vegetarian">Vegetarian</option><option value="eggetarian">Eggetarian</option><option value="vegan">Vegan</option><option value="non-vegetarian">Non-vegetarian</option></Select></Field>
          <Field label="Allergies and foods you don't eat" htmlFor="fp-ex" hint="Comma-separated, e.g. peanut, mushroom"><Input id="fp-ex" value={text.exclusions} onChange={(e) => setText((t) => ({ ...t, exclusions: e.target.value }))} /></Field>
          <Field label="Preferred cuisines" htmlFor="fp-cu" hint="Comma-separated"><Input id="fp-cu" value={text.cuisines} onChange={(e) => setText((t) => ({ ...t, cuisines: e.target.value }))} /></Field>
          <Field label="Limitations to respect" htmlFor="fp-li" hint="e.g. knee pain, no overhead pressing"><Input id="fp-li" value={text.limitations} onChange={(e) => setText((t) => ({ ...t, limitations: e.target.value }))} /></Field>
          <Field label="Units" htmlFor="fp-un"><Select id="fp-un" value={p.units} onChange={(e) => set("units", e.target.value as FitnessProfile["units"])}><option value="metric">Metric (kg, cm)</option><option value="imperial">Imperial (lb, in)</option></Select></Field>
        </div>
        {errors.length ? <p className="text-[12.5px] text-bad" role="alert">{errors.join(" ")}</p> : null}
        <Button type="button" variant="primary" disabled={busy || errors.length > 0} onClick={() => run(() => saveFitnessProfile(profile.id, draft), "Preferences saved.")}>Save preferences</Button>
      </CardBody>
    </Card>
  );
}
