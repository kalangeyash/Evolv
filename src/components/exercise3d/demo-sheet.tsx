"use client";
/**
 * Opens a demonstration over whatever the user is doing: a live workout, a
 * plan, a routine or the history. The page below stays mounted, so nothing
 * typed there is touched and its timers keep running.
 */
import * as React from "react";
import { ArrowLeft, Box, Repeat } from "lucide-react";
import { guideNamed, resolveName, variantsOf, type Catalog3D, type Resolved3D } from "@/lib/exercise3d/catalog";
import { exerciseById, MUSCLE_GROUP_OF, type ExerciseGuide } from "@/lib/training/library";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/feedback";
import { Segmented } from "@/components/ui/segmented";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { DownloadButton, Demonstration, FavoriteButton, Preview } from "./demonstration";
import { useBackToClose, useCatalog3D } from "./hooks";

export interface DemoTarget { name: string; equipment?: string | null }
export interface Replacement { name: string; muscleGroup: string | null }

export function DemoSheet({ queue, index, onIndex, onClose, status, returnLabel = "Back", onReplace }: {
  /** What Previous and Next move through, e.g. the exercises of the workout. */
  queue: DemoTarget[];
  /** null: closed. */
  index: number | null;
  onIndex: (i: number) => void;
  onClose: () => void;
  /** Shown at the top, e.g. the running rest timer. */
  status?: React.ReactNode;
  returnLabel?: string;
  onReplace?: (index: number, r: Replacement) => void;
}) {
  const open = index !== null && index < queue.length;
  useBackToClose(open, onClose);
  const { catalog, failed, load } = useCatalog3D();
  const full = React.useRef(false);
  const target = open ? queue[index] : null;
  return (
    <Sheet open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      {target ? (
        <SheetContent
          title={target.name}
          description={queue.length > 1 ? `Exercise ${index! + 1} of ${queue.length}` : undefined}
          className="max-h-[94dvh] lg:inset-y-0 lg:left-auto lg:right-0 lg:max-h-none lg:w-[min(560px,48vw)] lg:rounded-none lg:border-l lg:border-t-0"
          onEscapeKeyDown={(e) => { if (full.current) e.preventDefault(); }}
          footer={<div className="flex items-center gap-2"><Button variant="primary" className="h-11 flex-1" onClick={onClose}><ArrowLeft />{returnLabel}</Button></div>}
        >
          {status ? <div className="sticky top-0 z-10 -mx-5 mb-3 border-b border-line bg-surface px-5 pb-2">{status}</div> : null}
          {catalog ? (
            <DemoBody key={target.name} catalog={catalog} target={target} onPrevious={index! > 0 ? () => onIndex(index! - 1) : undefined} onNext={index! < queue.length - 1 ? () => onIndex(index! + 1) : undefined}
              onFullscreen={(on) => { full.current = on; }} onReplace={onReplace ? (r) => onReplace(index!, r) : undefined} />
          ) : failed ? (
            <Callout tone="warn" title="3D preview is currently unavailable."><Button size="sm" className="mt-2" onClick={load}>Try again</Button></Callout>
          ) : <div role="status" className="h-64 animate-pulse rounded-[12px] bg-surface-2" aria-label="Loading demonstration" />}
        </SheetContent>
      ) : null}
    </Sheet>
  );
}

function DemoBody({ catalog, target, onPrevious, onNext, onFullscreen, onReplace }: { catalog: Catalog3D; target: DemoTarget; onPrevious?: () => void; onNext?: () => void; onFullscreen: (on: boolean) => void; onReplace?: (r: Replacement) => void }) {
  const found = resolveName(catalog, target.name, target.equipment);
  // With a demonstration, only the guide of that same movement; without one, only an exact name.
  const guide = found ? found.guide : guideNamed(target.name);
  const [variant, setVariant] = React.useState<string | null>(null);
  const variants = found?.guide ? variantsOf(catalog, found.guide.id) : [];
  const exercise = variants.find((v) => v.exercise.id === variant)?.exercise ?? found?.exercise ?? null;
  return (
    <div className="space-y-5">
      {exercise ? (
        <>
          {variants.length > 1 ? <Segmented label="Equipment" value={exercise.id} onChange={setVariant} className="[&_button]:h-9" options={variants.map((v) => ({ value: v.exercise.id, label: gearLabel(v.gear) }))} /> : null}
          <Demonstration catalog={catalog} exercise={exercise} guide={found!.guide} compact onPrevious={onPrevious} onNext={onNext} onFullscreen={onFullscreen} />
          <div className="flex flex-wrap items-center gap-2"><DownloadButton catalog={catalog} exercise={exercise} /><FavoriteButton id={exercise.id} name={exercise.name} /></div>
        </>
      ) : (
        <>
          <Callout title="This exercise has no 3D demonstration yet.">{guide ? <p>The written guide is below.</p> : null}</Callout>
          <div className="flex justify-between">
            {onPrevious ? <Button size="sm" onClick={onPrevious}>Previous exercise</Button> : <span />}
            {onNext ? <Button size="sm" onClick={onNext}>Next exercise</Button> : null}
          </div>
        </>
      )}
      {guide ? <GuideSteps guide={guide} /> : null}
      {guide ? <Alternatives catalog={catalog} guide={guide} action={onReplace ? { label: "Use instead", run: (g) => onReplace({ name: g.name, muscleGroup: MUSCLE_GROUP_OF[g.primary[0]] }) } : undefined} /> : null}
      <p className="text-caption text-faint">General education, not medical or physiotherapy advice. Stop if you feel sharp pain.</p>
    </div>
  );
}

export const gearLabel = (g: string) => (g === "other" ? "Other" : g.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase()));

/** The written guide, folded so the demonstration stays in view on a phone. */
export function GuideSteps({ guide, open }: { guide: ExerciseGuide; open?: boolean }) {
  return (
    <details open={open} className="group rounded-[12px] border border-line">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between px-4 text-body font-medium">How to perform<span aria-hidden className="text-muted transition-transform group-open:rotate-180">⌄</span></summary>
      <div className="space-y-3 px-4 pb-4 text-[13.5px]">
        <Steps title="Starting position" items={guide.setup} ordered />
        <Steps title="Movement" items={guide.steps} ordered />
        <p><span className="font-medium">Breathing:</span> {guide.breathing}</p>
        <p><span className="font-medium">Range of motion:</span> {guide.rom}</p>
        <Steps title="Common mistakes" items={guide.mistakes} />
        <Steps title="Safety" items={guide.safety} />
      </div>
    </details>
  );
}

export function Steps({ title, items, ordered }: { title: string; items: string[]; ordered?: boolean }) {
  const L = ordered ? "ol" : "ul";
  return <div><p className="font-medium">{title}</p><L className={`${ordered ? "list-decimal" : "list-disc"} pl-5`}>{items.map((x) => <li key={x}>{x}</li>)}</L></div>;
}

/** EVOLV's existing substitutions, with what each one works and needs. */
export function Alternatives({ catalog, guide, action }: { catalog: Catalog3D | null; guide: ExerciseGuide; action?: { label: string; run: (g: ExerciseGuide) => void } }) {
  const known = guide.alternatives.map(exerciseById).filter((g): g is ExerciseGuide => !!g);
  const others = guide.alternatives.filter((a) => !exerciseById(a));
  if (!known.length && !others.length) return null;
  return (
    <section aria-label="Alternatives">
      <h3 className="mb-2 text-[14px] font-semibold">Alternatives</h3>
      <ul className="space-y-1.5">
        {known.map((g) => {
          const animation = catalog?.guides[g.id]?.animation;
          return (
            <li key={g.id} className="flex items-center gap-3 rounded-[10px] border border-line p-2">
              {catalog && animation ? <Preview catalog={catalog} id={animation} /> : null}
              <span className="min-w-0 flex-1 text-[13px]"><span className="block font-medium">{g.name}</span><span className="block text-caption text-muted">{g.primary.join(", ")} · {g.equipment.join(" or ")}{animation ? " · 3D" : ""}</span></span>
              {action ? <Button size="sm" variant="outline" className="h-10" aria-label={`${action.label}: ${g.name}`} onClick={() => action.run(g)}><Repeat />{action.label}</Button> : null}
            </li>
          );
        })}
      </ul>
      {others.length ? <p className="mt-1.5 text-small text-muted">Also: {others.join(", ")}.</p> : null}
    </section>
  );
}

/**
 * Button that opens the demonstration of an exercise. It is shown for names
 * without one too when there is a written guide to read.
 */
export function DemoButton({ name, equipment, onOpen, preview }: DemoTarget & { onOpen: () => void; preview?: boolean }) {
  const { catalog } = useCatalog3D();
  const found: Resolved3D | null = catalog ? resolveName(catalog, name, equipment) : null;
  if (!catalog || !found) return null;
  if (preview) return <button type="button" onClick={onOpen} aria-label={`Show 3D demonstration of ${name}`} className="shrink-0 rounded-[10px] hover:opacity-85"><Preview catalog={catalog} id={found.exercise.id} /></button>;
  return <Button size="sm" variant="outline" onClick={onOpen} aria-label={`Show 3D demonstration of ${name}`}><Box />3D demo</Button>;
}

