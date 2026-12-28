"use client";
/**
 * One exercise's demonstration: the 3D view, the muscles it works and the
 * "Learn proper form" comparison. If any part of the 3D system fails, only
 * this block changes; the written guide and the workout around it stay.
 */
import * as React from "react";
import dynamic from "next/dynamic";
import { Check, Download, HardDriveDownload, Loader2, Star, X } from "lucide-react";
import { assetStore } from "@/lib/exercise3d/assets";
import { bytesFor, muscleRoles, resolveName, type Catalog3D, type Exercise3D } from "@/lib/exercise3d/catalog";
import type { ExerciseGuide } from "@/lib/training/library";
import { useExercise3D } from "@/stores/exercise3d-store";
import { Button } from "@/components/ui/button";
import { Callout, Skeleton } from "@/components/ui/feedback";
import { Segmented } from "@/components/ui/segmented";
import { cn } from "@/lib/utils/cn";
import { downloadKey, itemsFor, mb, useBodies, useCatalog3D, useDownloads, usePersonal3D } from "./hooks";

const StageSkeleton = ({ compact }: { compact?: boolean }) => (
  <div role="status" aria-label="Loading demonstration"><Skeleton className={cn("w-full", compact ? "h-[min(38dvh,340px)]" : "h-[min(52dvh,520px)] min-h-[260px]")} /></div>
);
const Stage = dynamic(() => import("./stage"), { ssr: false, loading: () => <StageSkeleton /> });

/** Keeps a failure inside the 3D block. */
export class Exercise3DBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <Callout tone="warn" title="3D preview is currently unavailable.">
        <p>Everything else keeps working.</p>
        <Button size="sm" className="mt-2" onClick={() => this.setState({ failed: false })}>Try again</Button>
      </Callout>
    );
  }
}

export interface DemonstrationProps {
  catalog: Catalog3D;
  exercise: Exercise3D;
  guide: ExerciseGuide | null;
  compact?: boolean;
  onPrevious?: () => void;
  onNext?: () => void;
  onFullscreen?: (on: boolean) => void;
}

export function Demonstration(props: DemonstrationProps) {
  return <Exercise3DBoundary><Inner {...props} /></Exercise3DBoundary>;
}

function Inner({ catalog, exercise, guide, compact, onPrevious, onNext, onFullscreen }: DemonstrationProps) {
  const store = assetStore(catalog);
  const [pick, setPick] = React.useState<{ of: string; muscle: number; mistake: string | null; wrong: boolean; split: boolean; slow: boolean }>({ of: exercise.id, muscle: 0, mistake: null, wrong: true, split: false, slow: false });
  // Another exercise starts without a chosen muscle or mistake.
  const s = pick.of === exercise.id ? pick : { of: exercise.id, muscle: 0, mistake: null, wrong: true, split: false, slow: false };
  const set = (p: Partial<typeof s>) => setPick({ ...s, ...p });
  const [unsupported, setUnsupported] = React.useState(false);
  const onUnsupported = React.useCallback(() => setUnsupported(true), []);
  const { addRecent } = usePersonal3D();
  React.useEffect(() => addRecent(exercise.id), [exercise.id, addRecent]);
  const roles = React.useMemo(() => muscleRoles(exercise, guide), [exercise, guide]);
  const mistake = React.useMemo(() => exercise.mistakes.find((m) => m.id === s.mistake) ?? null, [exercise, s.mistake]);
  const highlight = useExercise3D((x) => x.highlight);
  const setPrefs = useExercise3D((x) => x.set);

  const muscles = (
    <MuscleList exercise={exercise} roles={roles} selected={s.muscle} disabled={!!mistake} onSelect={(m) => { if (!highlight) setPrefs({ highlight: true }); set({ muscle: m === s.muscle ? 0 : m }); }} />
  );
  const form = mistake ? <FormToggle wrong={s.wrong} split={s.split} slow={s.slow} onChange={set} /> : null;

  if (unsupported) {
    return (
      <div className="space-y-4">
        <Callout title="3D preview is currently unavailable."><p>This browser or device cannot show 3D graphics. The written guide has everything you need.</p></Callout>
        <section aria-label="Muscles worked"><H>Muscles worked</H>{muscles}</section>
        <section aria-label="Common mistakes"><H>Common mistakes</H><ul className="list-disc pl-5 text-body">{exercise.mistakes.map((m) => <li key={m.id}>{m.label}</li>)}</ul></section>
      </div>
    );
  }
  return (
    <div className="min-w-0 space-y-5">
      <Stage exercise={exercise} roles={roles} store={store} muscle={s.muscle} onMuscle={(m) => set({ muscle: m === s.muscle ? 0 : m })} mistake={mistake} wrong={s.wrong} split={s.split} slow={s.slow && !!mistake}
        compact={compact} onPrevious={onPrevious} onNext={onNext} onUnsupported={onUnsupported} onFullscreen={onFullscreen} overlay={form ?? muscles} />
      <section aria-label="Muscles worked">
        <H>Muscles worked</H>
        {muscles}
        <p className="mt-2 text-caption text-faint">Tap a muscle here or on the body to show only that one. The colours show which muscles work, not how much: they are illustrative, not measurements.</p>
      </section>
      {exercise.mistakes.length ? (
        <section aria-label="Learn proper form">
          <H>Learn proper form</H>
          <p className="mb-2 text-small text-muted">Choose a common mistake to see it next to the correct form.</p>
          <div className="flex flex-wrap gap-2">
            {exercise.mistakes.map((m) => (
              <button key={m.id} type="button" aria-pressed={s.mistake === m.id} onClick={() => set(s.mistake === m.id ? { mistake: null } : { mistake: m.id, wrong: true, muscle: 0 })}
                className={cn("min-h-10 rounded-[10px] border px-3 text-left text-small font-medium", s.mistake === m.id ? "border-bad bg-bad-bg text-bad" : "border-line text-text hover:bg-surface-2")}>{m.label}</button>
            ))}
          </div>
          {mistake ? (
            <div className="mt-3 space-y-2">
              {form}
              <p className="text-small text-muted" aria-live="polite">
                {s.split ? <>Left: <span className="font-medium text-bad">{mistake.label.toLowerCase()}</span>. Right: the correct form.</> : s.wrong ? <>Showing the mistake: <span className="font-medium text-bad">{mistake.label}</span>. The marked area ({mistake.region}) is where to look.</> : <>Showing the <span className="font-medium text-good">correct form</span> from the same angle.</>}
              </p>
              <Button size="sm" variant="ghost" onClick={() => set({ mistake: null })}><X />Close comparison</Button>
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

const H = ({ children }: { children: React.ReactNode }) => <h3 className="mb-2 text-[14px] font-semibold">{children}</h3>;

function FormToggle({ wrong, split, slow, onChange }: { wrong: boolean; split: boolean; slow: boolean; onChange: (p: { wrong?: boolean; split?: boolean; slow?: boolean }) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Segmented label="Form shown" value={split ? "both" : wrong ? "wrong" : "right"} className="[&_button]:h-9"
        onChange={(v) => onChange(v === "both" ? { split: true, wrong: true } : { split: false, wrong: v === "wrong" })}
        options={[{ value: "wrong", label: "Mistake" }, { value: "right", label: "Correct form" }, { value: "both", label: "Side by side" }]} />
      <button type="button" aria-pressed={slow} onClick={() => onChange({ slow: !slow })} className={cn("min-h-9 rounded-full border px-3 text-[12.5px] font-medium", slow ? "border-line-strong bg-surface-3 text-text" : "border-line text-muted hover:text-text")}>Slow motion</button>
    </div>
  );
}

function MuscleList({ exercise, roles, selected, disabled, onSelect }: { exercise: Exercise3D; roles: ("primary" | "secondary")[]; selected: number; disabled: boolean; onSelect: (muscle: number) => void }) {
  const groups = [["primary", "Primary", "bg-strength"], ["secondary", "Secondary", "bg-body"]] as const;
  return (
    <div className="space-y-2">
      {groups.map(([role, title, dot]) => {
        const items = exercise.muscles.map((m, i) => ({ m, i: i + 1 })).filter(({ i }) => roles[i - 1] === role);
        if (!items.length) return null;
        return (
          <div key={role} className="flex flex-wrap items-center gap-2">
            <span className="flex w-24 shrink-0 items-center gap-1.5 text-small text-muted"><span className={cn("size-2.5 rounded-full", dot)} aria-hidden />{title}</span>
            {items.map(({ m, i }) => (
              <button key={m.name} type="button" disabled={disabled} aria-pressed={selected === i} onClick={() => onSelect(i)}
                className={cn("min-h-9 rounded-full border px-3 text-small font-medium disabled:opacity-50", selected === i ? "border-accent-text bg-surface-3 text-text" : "border-line text-text hover:bg-surface-2")}>{m.name}</button>
            ))}
          </div>
        );
      })}
      {selected ? <Button size="sm" variant="ghost" onClick={() => onSelect(selected)}>Show all muscles</Button> : null}
    </div>
  );
}

/* ------------------------------------------------------- small pieces */

export function FavoriteButton({ id, name }: { id: string; name: string }) {
  const { favorites, toggleFavorite } = usePersonal3D();
  const on = favorites.includes(id);
  return <Button size="icon" variant="ghost" className="size-10" aria-pressed={on} aria-label={on ? `Remove ${name} from favourites` : `Add ${name} to favourites`} onClick={() => toggleFavorite(id)}><Star className={on ? "fill-current text-accent-text" : ""} /></Button>;
}

/** Download one exercise for offline use, with its size and progress. */
export function DownloadButton({ catalog, exercise, className }: { catalog: Catalog3D; exercise: Exercise3D; className?: string }) {
  const bodies = useBodies();
  const { downloads, removeDownloads } = useExercise3D();
  const { job, start, cancel } = useDownloads();
  const items = itemsFor(catalog, [exercise.id], bodies);
  const have = items.every((i) => downloads.includes(downloadKey(i)));
  if (job?.label === exercise.name) {
    const pct = job.total ? Math.round((100 * job.done) / job.total) : 0;
    return <Button variant="outline" size="sm" className={className} onClick={cancel} aria-label={`Cancel download, ${pct}% done`}><Loader2 className="animate-spin" />{pct}% · Cancel</Button>;
  }
  if (have) return <Button variant="outline" size="sm" className={className} onClick={() => { removeDownloads(items.map(downloadKey)); void assetStore(catalog).trim().catch(() => 0); }}><Check />Offline · Remove</Button>;
  return <Button variant="outline" size="sm" className={className} disabled={!!job} onClick={() => void start(assetStore(catalog), items, exercise.name)}><Download />Download ({mb(bytesFor(catalog, [exercise], bodies))})</Button>;
}

/** Download a whole routine or workout. */
export function DownloadMany({ names, label }: { names: string[]; label: string }) {
  const { catalog } = useCatalog3D();
  const bodies = useBodies();
  const downloads = useExercise3D((s) => s.downloads);
  const { job, start, cancel } = useDownloads();
  const ids = catalog ? [...new Set(names.map((n) => resolveName(catalog, n)?.exercise.id).filter((x): x is string => !!x))] : [];
  if (!catalog || !ids.length) return null;
  const items = itemsFor(catalog, ids, bodies);
  if (job?.label === label) return <Button size="sm" variant="outline" onClick={cancel}><Loader2 className="animate-spin" />{job.total ? Math.round((100 * job.done) / job.total) : 0}% · Cancel</Button>;
  if (items.every((i) => downloads.includes(downloadKey(i)))) return <span className="inline-flex h-8 items-center gap-1.5 text-small text-good"><Check className="size-4" aria-hidden />3D offline</span>;
  return <Button size="sm" variant="outline" disabled={!!job} aria-label={`Download 3D demonstrations for ${label}`} onClick={() => void start(assetStore(catalog), items, label)}><HardDriveDownload />3D offline ({mb(bytesFor(catalog, items.map((i) => i.exercise), bodies))})</Button>;
}

/** Still picture for lists. Falls back to nothing (the name is always next to it) when it cannot load. */
export function Preview({ catalog, id, className }: { catalog: Catalog3D; id: string; className?: string }) {
  const [failed, setFailed] = React.useState(false);
  return (
    <span aria-hidden className={cn("flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-[10px] bg-surface-3", className)}>
      {/* eslint-disable-next-line @next/next/no-img-element -- static export, and these are drawn at their final size */}
      {failed ? null : <img src={assetStore(catalog).preview(id)} alt="" width={48} height={48} loading="lazy" decoding="async" className="size-full object-contain" onError={() => setFailed(true)} />}
    </span>
  );
}
