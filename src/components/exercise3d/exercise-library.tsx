"use client";
/**
 * The exercise library: EVOLV's written guides together with every 3D
 * demonstration. Exercises that exist only in 3D are for browsing and
 * logging; the planner keeps choosing from the reviewed guides alone.
 */
import * as React from "react";
import { ArrowLeft, Box, Dumbbell, Plus, SlidersHorizontal, Star } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/components/auth/auth-provider";
import { useWorkoutData } from "@/hooks/use-data";
import { useWorkoutPlans } from "@/hooks/use-v3";
import { useAction } from "@/hooks/use-action";
import { saveWorkoutPlan } from "@/lib/db/repos-v3";
import { exercise3d, EVOLV_MUSCLE, groupFor, matchesQuery, muscleGroupOf, muscleRoles, variantsOf, type Catalog3D, type Exercise3D } from "@/lib/exercise3d/catalog";
import { exerciseById, EXERCISE_LIBRARY, MUSCLE_GROUP_OF, type ExerciseGuide } from "@/lib/training/library";
import { personalRecords, weeklySetsByMuscle } from "@/lib/training/analytics";
import { historyFor } from "@/lib/training/history";
import { addToLiveDraft } from "@/lib/training/live-draft";
import { suggestNext } from "@/lib/training/overload";
import { estimateMinutes } from "@/lib/training/planner";
import { normalizeText } from "@/lib/nutrition/search";
import { shiftDate, todayISO } from "@/lib/utils/dates";
import { useExercise3D } from "@/stores/exercise3d-store";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Callout, EmptyState } from "@/components/ui/feedback";
import { Input, Select } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { cn } from "@/lib/utils/cn";
import { Alternatives, gearLabel, GuideSteps } from "./demo-sheet";
import { Demonstration, DownloadButton, FavoriteButton, Preview } from "./demonstration";
import { useBackToClose, useCatalog3D, usePersonal3D } from "./hooks";
import { Chip } from "./chip";

/** One row: a guide, a demonstration, or both. */
export interface LibraryItem { key: string; name: string; guide: ExerciseGuide | null; exercise: Exercise3D | null; group: string; gear: string[]; movement: string }

const PATTERN: Record<string, string> = {
  "horizontal-push": "Push", "vertical-push": "Push", "horizontal-pull": "Pull", "vertical-pull": "Pull", squat: "Squat", hinge: "Hinge", lunge: "Lunge", core: "Core", carry: "Carry", cardio: "Cardio", mobility: "Mobility",
};

export function libraryItems(c: Catalog3D | null): LibraryItem[] {
  const guides = EXERCISE_LIBRARY.map((g): LibraryItem => ({
    key: g.id, name: g.name, guide: g, exercise: c ? exercise3d(c, c.guides[g.id]?.animation) : null, group: MUSCLE_GROUP_OF[g.primary[0]], gear: g.equipment, movement: PATTERN[g.pattern] ?? "Isolation",
  }));
  // A demonstration already shown with a guide is not listed a second time.
  const more = (c?.exercises ?? []).filter((e) => !c!.guideOf[e.id]).map((e): LibraryItem => ({ key: `3d:${e.id}`, name: e.name, guide: null, exercise: e, group: groupFor(e), gear: e.equipment, movement: e.movement }));
  return [...guides, ...more];
}

const primaries = (e: Exercise3D, guide: ExerciseGuide | null) => { const roles = muscleRoles(e, guide); return e.muscles.filter((_, i) => roles[i] === "primary").map((m) => m.name); };

const PAGE = 40;
const SHOW = [["all", "All exercises"], ["3d", "With 3D demo"], ["guide", "With written guide"], ["offline", "Downloaded"], ["favorites", "Favourites"], ["recent", "Recently viewed"]] as const;

export function ExerciseLibrary() {
  const { catalog, failed, load } = useCatalog3D();
  const { favorites, recent } = usePersonal3D();
  const downloads = useExercise3D((s) => s.downloads);
  const [q, setQ] = React.useState("");
  const [f, setF] = React.useState({ group: "", gear: "", movement: "", show: "all" as (typeof SHOW)[number][0] });
  const [filters, setFilters] = React.useState(false);
  const [limit, setLimit] = React.useState(PAGE);
  const [selected, setSelected] = React.useState<string | null>(null);
  const deferred = React.useDeferredValue(q);
  const items = React.useMemo(() => libraryItems(catalog), [catalog]);
  const list = React.useMemo(() => {
    const offline = new Set(downloads.map((d) => d.split(":")[0]));
    const query = normalizeText(deferred);
    const out = items.filter((i) =>
      (!f.group || i.group === f.group || (!!i.exercise && primaries(i.exercise, i.guide).some((m) => muscleGroupOf(m) === f.group))) && (!f.gear || i.gear.includes(f.gear)) && (!f.movement || i.movement === f.movement)
      && (f.show === "all" || (f.show === "3d" && i.exercise) || (f.show === "guide" && i.guide) || (f.show === "offline" && i.exercise && offline.has(i.exercise.id)) || (f.show === "favorites" && i.exercise && favorites.includes(i.exercise.id)) || (f.show === "recent" && i.exercise && recent.includes(i.exercise.id)))
      && (!query || (i.exercise ? matchesQuery(i.exercise, i.guide, query) : [i.name, ...i.guide!.aliases, ...i.guide!.primary, ...i.guide!.equipment].some((n) => normalizeText(n).includes(query)))));
    if (f.show === "recent") out.sort((a, b) => recent.indexOf(a.exercise!.id) - recent.indexOf(b.exercise!.id));
    // Names that start with the search come first, e.g. "squat" before "band squat".
    else if (query) out.sort((a, b) => rank(a, query) - rank(b, query));
    return out;
  }, [items, deferred, f, favorites, recent, downloads]);
  const change = (p: Partial<typeof f>) => { setF((x) => ({ ...x, ...p })); setLimit(PAGE); };
  const options = (get: (i: LibraryItem) => string[]) => [...new Set(items.flatMap(get))].sort();
  const at = list.findIndex((i) => i.key === selected);
  const item = at >= 0 ? list[at] : items.find((i) => i.key === selected) ?? null;
  const active = [f.group, f.gear, f.movement].filter(Boolean).length + (f.show === "all" ? 0 : 1);

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
      <Card className={cn(item && "hidden lg:block")}>
        <CardBody className="space-y-2 px-3">
          <div className="flex gap-2">
            <Input aria-label="Search exercises" placeholder="Search by name, muscle or equipment" value={q} onChange={(e) => { setQ(e.target.value); setLimit(PAGE); }} />
            <Button variant="outline" className="h-10 px-3" aria-expanded={filters} aria-label={`Filters${active ? `, ${active} active` : ""}`} onClick={() => setFilters(!filters)}><SlidersHorizontal />{active || null}</Button>
          </div>
          {filters ? (
            <div className="grid grid-cols-2 gap-2">
              <Select aria-label="Show" className="col-span-2 h-9" value={f.show} onChange={(e) => change({ show: e.target.value as typeof f.show })}>{SHOW.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
              <Select aria-label="Muscle group" className="h-9" value={f.group} onChange={(e) => change({ group: e.target.value })}><option value="">Any muscle</option>{options((i) => [i.group]).map((g) => <option key={g}>{g}</option>)}</Select>
              <Select aria-label="Equipment" className="h-9" value={f.gear} onChange={(e) => change({ gear: e.target.value })}><option value="">Any equipment</option>{options((i) => i.gear).map((g) => <option key={g} value={g}>{gearLabel(g)}</option>)}</Select>
              <Select aria-label="Movement type" className="h-9" value={f.movement} onChange={(e) => change({ movement: e.target.value })}><option value="">Any movement</option>{options((i) => [i.movement]).map((g) => <option key={g}>{g}</option>)}</Select>
              <Button size="sm" variant="ghost" className="h-9" disabled={!active} onClick={() => change({ group: "", gear: "", movement: "", show: "all" })}>Clear filters</Button>
            </div>
          ) : null}
          {failed ? <Callout tone="warn">3D demonstrations are currently unavailable. <button className="underline" onClick={load}>Try again</button></Callout> : null}
          <p className="px-1 text-caption text-faint" aria-live="polite">{list.length} {list.length === 1 ? "exercise" : "exercises"}</p>
          {list.length ? (
            <ul className="scrollbar-thin max-h-[62vh] space-y-0.5 overflow-y-auto">
              {list.slice(0, limit).map((i) => (
                <li key={i.key} className="[contain-intrinsic-size:auto_60px] [content-visibility:auto]">
                  <button type="button" aria-current={item?.key === i.key || undefined} onClick={() => setSelected(i.key)} className={cn("flex w-full items-center gap-3 rounded-[10px] p-1.5 text-left text-[13px] hover:bg-surface-2", item?.key === i.key && "bg-surface-2 font-medium")}>
                    {catalog && i.exercise ? <Preview catalog={catalog} id={i.exercise.id} /> : <span className="flex size-12 shrink-0 items-center justify-center rounded-[10px] bg-surface-3 text-faint"><Dumbbell className="size-5" aria-hidden /></span>}
                    <span className="min-w-0 flex-1">{i.name}<span className="block truncate text-[11.5px] font-normal text-muted">{i.group} · {i.gear.map(gearLabel).join(", ")}</span></span>
                    {i.exercise && favorites.includes(i.exercise.id) ? <Star className="size-3.5 fill-current text-accent-text" aria-label="Favourite" /> : null}
                    {i.exercise ? <Badge tone="outline"><Box aria-hidden />3D</Badge> : null}
                  </button>
                </li>
              ))}
              {list.length > limit ? <li><Button size="sm" variant="ghost" className="w-full" onClick={() => setLimit(limit + PAGE)}>Show more ({list.length - limit})</Button></li> : null}
            </ul>
          ) : <p className="px-1 py-6 text-center text-[13px] text-muted">No exercise matches. Try another word or clear the filters.</p>}
        </CardBody>
      </Card>
      {item ? (
        <ExerciseDetails key={item.key} catalog={catalog} item={item} onBack={() => setSelected(null)} onOpen={(id) => setSelected(id)}
          onPrevious={at > 0 ? () => setSelected(list[at - 1].key) : undefined} onNext={at >= 0 && at < list.length - 1 ? () => setSelected(list[at + 1].key) : undefined} />
      ) : (
        <EmptyState className="hidden lg:flex" icon={<Box />} title="Choose an exercise" body="See the movement in 3D, the muscles it works and its common mistakes." />
      )}
    </div>
  );
}

const rank = (i: LibraryItem, q: string) => {
  const n = normalizeText(i.name);
  return (n === q ? 0 : n.startsWith(q) ? 1 : ` ${n}`.includes(` ${q}`) ? 2 : 3) * 2 + (i.guide ? 0 : 1);
};

type Tab = "overview" | "how" | "progress";

export function ExerciseDetails({ catalog, item, onBack, onOpen, onPrevious, onNext }: { catalog: Catalog3D | null; item: LibraryItem; onBack: () => void; onOpen: (key: string) => void; onPrevious?: () => void; onNext?: () => void }) {
  const { guide } = item;
  const { user } = useAuth();
  const plans = useWorkoutPlans();
  const { run, busy } = useAction();
  const [variant, setVariant] = React.useState<string | null>(null);
  const [tab, setTab] = React.useState<Tab>("overview");
  const [small, setSmall] = React.useState(false);
  const card = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const phone = matchMedia("(max-width: 1023px)").matches;
    setSmall(phone);
    if (phone) card.current?.scrollIntoView({ block: "start" });
  }, []);
  // On a phone the details replace the list, so Back returns to the list.
  useBackToClose(small, onBack);
  const variants = catalog && guide ? variantsOf(catalog, guide.id) : [];
  const exercise = variants.find((v) => v.exercise.id === variant)?.exercise ?? item.exercise;
  const gear = exercise && !guide ? exercise.equipment : item.gear;

  const addToPlan = (value: string) => {
    const [planId, day] = value.split("/");
    const plan = plans?.find((p) => p.id === planId);
    if (!plan) return;
    const { id, createdAt: _c, updatedAt: _u, ...rest } = plan;
    void _c; void _u;
    const entry = { exerciseId: item.key, name: item.name, sets: 3, repMin: 8, repMax: 12, restSec: 90, reason: "Added from the exercise library." };
    const days = plan.days.map((d, i) => (i === Number(day) ? { ...d, exercises: [...d.exercises, entry], estimatedMinutes: estimateMinutes([...d.exercises, entry]) } : d));
    void run(() => saveWorkoutPlan({ ...rest, days }, plans!, id), `Added to ${plan.days[Number(day)].label}.`);
  };

  return (
    <Card ref={card} className="scroll-mt-20">
      <div className="flex items-start gap-2 px-4 pt-4 sm:px-5">
        <Button size="icon" variant="ghost" className="size-10 lg:hidden" aria-label="Back to the list" onClick={onBack}><ArrowLeft /></Button>
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-h2 font-semibold">{item.name}</h2>
          <p className="mt-0.5 flex flex-wrap gap-1.5 text-small text-muted">
            {gear.map((g) => <Badge key={g}>{gearLabel(g)}</Badge>)}<Badge>{item.movement}</Badge>{guide ? <Badge>{guide.kind}</Badge> : null}{guide ? <Badge>{guide.difficulty}</Badge> : null}
          </p>
        </div>
        {exercise ? <FavoriteButton id={exercise.id} name={item.name} /> : null}
      </div>
      <CardBody className="space-y-5 px-4 sm:px-5">
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="primary" className="h-10" disabled={!user} onClick={() => {
            const r = addToLiveDraft(user!.id, { name: item.name, muscleGroup: item.group });
            toast.success(r === "added" ? `${item.name} added to your live workout.` : `Workout started with ${item.name}. Open the Live workout tab to log it.`);
          }}><Plus />Add to workout</Button>
          {plans?.length ? (
            <Select aria-label="Add to a routine" className="h-10 w-auto max-w-52" value="" disabled={busy} onChange={(e) => addToPlan(e.target.value)}>
              <option value="">Add to routine…</option>
              {plans.map((p) => <optgroup key={p.id} label={p.name}>{p.days.map((d, i) => <option key={i} value={`${p.id}/${i}`}>{d.label}</option>)}</optgroup>)}
            </Select>
          ) : null}
          {catalog && exercise ? <DownloadButton catalog={catalog} exercise={exercise} className="h-10" /> : null}
        </div>
        {variants.length > 1 ? <Segmented label="Equipment shown" value={exercise!.id} onChange={setVariant} className="[&_button]:h-9" options={variants.map((v) => ({ value: v.exercise.id, label: gearLabel(v.gear) }))} /> : null}
        {catalog && exercise ? <Demonstration catalog={catalog} exercise={exercise} guide={guide} onPrevious={onPrevious} onNext={onNext} />
          : catalog ? <Callout title="This exercise has no 3D demonstration yet."><p>The written guide is below.</p></Callout> : null}
        <div className="flex flex-wrap gap-2" role="group" aria-label="Details">
          <Chip on={tab === "overview"} onClick={() => setTab("overview")}>Overview</Chip>
          {guide ? <Chip on={tab === "how"} onClick={() => setTab("how")}>How to perform</Chip> : null}
          <Chip on={tab === "progress"} onClick={() => setTab("progress")}>My progress</Chip>
        </div>
        {tab === "how" && guide ? <GuideSteps guide={guide} open /> : null}
        {tab === "progress" ? <MyProgress name={item.name} incrementKg={guide?.incrementKg ?? 2.5} /> : null}
        {tab === "overview" ? (
          <div className="space-y-4 text-[13.5px]">
            {guide ? (
              <p><span className="font-medium">Primary:</span> {guide.primary.join(", ")}{guide.secondary.length ? ` · Secondary: ${guide.secondary.join(", ")}` : ""}</p>
            ) : <Callout>EVOLV has no written guide for this exercise yet, so the planner does not choose it. You can still learn it here and log it.</Callout>}
            <MuscleVolume exercise={exercise} guide={guide} />
            {guide ? <Alternatives catalog={catalog} guide={guide} action={{ label: "Open", run: (g) => onOpen(g.id) }} /> : catalog && exercise ? <Similar catalog={catalog} exercise={exercise} onOpen={onOpen} /> : null}
            {guide?.progressions.length ? <p><span className="font-medium">Progressions:</span> {guide.progressions.map((a) => exerciseById(a)?.name ?? a).join(", ")}</p> : null}
            {guide?.regressions.length ? <p><span className="font-medium">Easier options:</span> {guide.regressions.map((a) => exerciseById(a)?.name ?? a).join(", ")}</p> : null}
          </div>
        ) : null}
        <p className="text-[12px] text-muted">General guidance, not individual medical or physiotherapy advice. Stop if you feel sharp pain.</p>
      </CardBody>
    </Card>
  );
}

/** Same movement and main muscle, other equipment first. A list to browse, not a recommendation. */
function Similar({ catalog, exercise, onOpen }: { catalog: Catalog3D; exercise: Exercise3D; onOpen: (key: string) => void }) {
  const same = catalog.exercises.filter((e) => e.id !== exercise.id && e.movement === exercise.movement && e.muscles[0].name === exercise.muscles[0].name)
    .sort((a, b) => Number(a.equipment[0] === exercise.equipment[0]) - Number(b.equipment[0] === exercise.equipment[0])).slice(0, 4);
  if (!same.length) return null;
  return (
    <section aria-label="Similar movements"><h3 className="mb-2 text-[14px] font-semibold">Similar movements</h3>
      <ul className="grid gap-1.5 sm:grid-cols-2">{same.map((e) => (
        <li key={e.id}><button type="button" onClick={() => onOpen(catalog.guideOf[e.id] ?? `3d:${e.id}`)} className="flex w-full items-center gap-3 rounded-[10px] border border-line p-2 text-left text-[13px] hover:bg-surface-2"><Preview catalog={catalog} id={e.id} /><span className="min-w-0"><span className="block font-medium">{e.name}</span><span className="block text-caption text-muted">{e.equipment.map(gearLabel).join(", ")}</span></span></button></li>
      ))}</ul>
    </section>
  );
}

/** The user's own logged sets for these muscles this week. From their records, not from the animation. */
function MuscleVolume({ exercise, guide }: { exercise: Exercise3D | null; guide: ExerciseGuide | null }) {
  const w = useWorkoutData();
  const muscles = guide ? [...guide.primary] : [...new Set((exercise ? primaries(exercise, null) : []).map((m) => EVOLV_MUSCLE[m]).filter((m) => !!m))];
  if (!w?.sessions.length || !muscles.length) return null;
  const weeks = weeklySetsByMuscle(w.sessions, w.exercises, w.sets);
  const now = weeks.find((x) => x.week > shiftDate(todayISO(), -7));
  return <p className="text-muted"><span className="font-medium text-text">Your sets this week:</span> {muscles.map((m) => `${m} ${now?.sets[m!] ?? 0}`).join(" · ")}</p>;
}

function MyProgress({ name, incrementKg }: { name: string; incrementKg: number }) {
  const w = useWorkoutData();
  if (!w) return <p className="text-[13px] text-muted">Loading your records…</p>;
  const logs = historyFor(name, w).sort((a, b) => b.date.localeCompare(a.date));
  if (!logs.length) return <p className="text-[13px] text-muted">You have not logged this exercise yet.</p>;
  const prs = personalRecords(name, w.sessions, w.exercises, w.sets);
  const next = suggestNext(historyFor(name, w), { sets: 3, repMin: 8, repMax: 12, incrementKg }, todayISO());
  return (
    <div className="space-y-3 text-[13px]">
      <p className="rounded-[8px] bg-surface-2 px-2.5 py-1.5 text-muted"><span className="font-medium text-text">Next: </span>{next.weightKg !== null ? `${next.weightKg} kg × ${next.targetReps.join("/")}. ` : ""}{next.reasons.join(" ")}</p>
      {prs.length ? <div><p className="font-medium">Latest records</p><ul>{[...prs].reverse().slice(0, 3).map((r, i) => <li key={i} className="flex justify-between gap-2"><span>{r.detail}</span><span className="text-muted">{r.date}</span></li>)}</ul></div> : null}
      <div><p className="font-medium">Recent sets</p><ul>{logs.slice(0, 5).map((l, i) => <li key={i} className="flex justify-between gap-2"><span className="tabular">{l.sets.map((s) => `${s.weightKg ?? "–"}×${s.reps ?? "–"}`).join(", ") || "No sets"}</span><span className="text-muted">{l.date}</span></li>)}</ul></div>
    </div>
  );
}
