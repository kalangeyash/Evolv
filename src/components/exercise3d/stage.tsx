"use client";
/**
 * The 3D view with its playback and camera controls. The only component that
 * imports three.js; load it with next/dynamic (see demonstration.tsx).
 */
import * as React from "react";
import { ChevronLeft, ChevronRight, Maximize2, Minimize2, Minus, Pause, Play, Plus, RotateCcw, Rotate3d, Scan, SkipBack, SkipForward } from "lucide-react";
import { AssetError, isAbort, messageFor, type AssetStore } from "@/lib/exercise3d/assets";
import type { Exercise3D, MuscleRole } from "@/lib/exercise3d/catalog";
import type { CameraPreset } from "@/lib/exercise3d/player/camera";
import { ExercisePlayer, type Mistake, type PlayerOptions } from "@/lib/exercise3d/player/player";
import { SPEEDS, useExercise3D } from "@/stores/exercise3d-store";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/feedback";
import { Select } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { cn } from "@/lib/utils/cn";
import { Chip } from "./chip";
import { useBackToClose, useReducedMotion } from "./hooks";

export interface StageProps {
  exercise: Exercise3D;
  roles: MuscleRole[];
  store: AssetStore;
  muscle: number;
  onMuscle: (muscle: number) => void;
  mistake: Mistake | null;
  wrong: boolean;
  split: boolean;
  slow: boolean;
  compact?: boolean;
  onPrevious?: () => void;
  onNext?: () => void;
  /** Shown above the controls in full screen, where the page around the view is hidden. */
  overlay?: React.ReactNode;
  onUnsupported: () => void;
  /** Full screen is open: the surrounding dialog must not react to Escape. */
  onFullscreen?: (on: boolean) => void;
}

const VIEWS: { value: CameraPreset; label: string }[] = [
  { value: "auto", label: "Best view" }, { value: "front", label: "Front" }, { value: "back", label: "Back" }, { value: "left", label: "Left" }, { value: "right", label: "Right" }, { value: "three-quarter", label: "Three-quarter" },
];
const BODIES = [{ value: "male" as const, label: "Male" }, { value: "female" as const, label: "Female" }];

function themeColors(): PlayerOptions["colors"] {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => css.getPropertyValue(name).trim();
  return { primary: v("--c-strength"), secondary: v("--c-body"), wrong: v("--bad"), right: v("--good") };
}

export default function Stage(p: StageProps) {
  const { exercise, roles, store, muscle, onMuscle, mistake, wrong, split, slow, compact, onPrevious, onNext, overlay, onUnsupported, onFullscreen } = p;
  const prefs = useExercise3D();
  const { body, set } = prefs;
  const reduced = useReducedMotion();
  const box = React.useRef<HTMLDivElement>(null);
  const canvas = React.useRef<HTMLCanvasElement>(null);
  const slider = React.useRef<HTMLInputElement>(null);
  const counter = React.useRef<HTMLSpanElement>(null);
  const player = React.useRef<ExercisePlayer | null>(null);
  const shown = React.useRef<string | null>(null);
  /** The player itself, not a flag: "Try again" makes a new one in the same render, and the effects below must notice. */
  const [ready, setReady] = React.useState<ExercisePlayer | null>(null);
  const [state, setState] = React.useState<{ kind: "loading" } | { kind: "ready" } | { kind: "error"; error: unknown }>({ kind: "loading" });
  const [attempt, setAttempt] = React.useState(0);
  const [playing, setPlaying] = React.useState(prefs.autoplay);
  const [full, setFull] = React.useState(false);
  const cb = React.useRef({ onMuscle, onUnsupported });
  React.useEffect(() => { cb.current = { onMuscle, onUnsupported }; });

  /* One player for the life of this component. */
  React.useEffect(() => {
    let pl: ExercisePlayer;
    try {
      pl = new ExercisePlayer(canvas.current!, {
        load: (path, signal) => store.get(path, signal),
        colors: themeColors(),
        onFrame: (frame, frames) => {
          // Written directly: re-rendering React for every frame would cost more than drawing it.
          if (slider.current) { slider.current.value = String(frame); slider.current.style.setProperty("--at", `${(100 * frame) / Math.max(1, frames - 1)}%`); }
          if (counter.current) counter.current.textContent = `${frame + 1} / ${frames}`;
        },
        onMuscle: (m) => cb.current.onMuscle(m),
        onEnd: () => setPlaying(false),
        onContext: (s) => { if (s === "restored") setState((x) => (x.kind === "error" ? { kind: "ready" } : x)); else setState({ kind: "error", error: new Error("context") }); },
      });
    } catch {
      cb.current.onUnsupported();
      return;
    }
    player.current = pl;
    // Lets the automated leak and rendering checks look at the live player; holds no data.
    (canvas.current as HTMLCanvasElement & { player?: ExercisePlayer }).player = pl;
    setReady(pl);
    const theme = new MutationObserver(() => pl.setColors(themeColors()));
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    const seen = new IntersectionObserver(([e]) => pl.setActive(e.isIntersecting), { rootMargin: "50px" });
    seen.observe(canvas.current!);
    return () => {
      theme.disconnect();
      seen.disconnect();
      pl.dispose();
      player.current = null;
      shown.current = null;
      setReady(null);
    };
  }, [store, attempt]);

  /* Preferences. */
  React.useEffect(() => { const pl = player.current; if (pl) { pl.speed = slow ? 0.5 : prefs.speed; pl.loop = prefs.loop; } }, [ready, prefs.speed, prefs.loop, slow]);
  React.useEffect(() => { if (player.current) player.current.reducedMotion = reduced; }, [ready, reduced]);
  React.useEffect(() => { if (player.current) player.current.autoRotate = prefs.autoRotate && !reduced; }, [ready, prefs.autoRotate, reduced]);
  React.useEffect(() => player.current?.setQuality(prefs.quality), [ready, prefs.quality]);
  React.useEffect(() => player.current?.highlight(prefs.highlight), [ready, prefs.highlight]);
  React.useEffect(() => player.current?.showEquipment(prefs.equipment), [ready, prefs.equipment]);
  React.useEffect(() => { if (player.current) player.current.touch = full ? "all" : "page"; }, [ready, full]);
  const camera = prefs.camera;
  React.useEffect(() => player.current?.setCamera(camera), [ready, camera]);

  /* The exercise and body on screen. */
  const muscles = React.useMemo(() => exercise.muscles.map((m, i) => ({ share: m.share, primary: roles[i] === "primary" })), [exercise, roles]);
  React.useEffect(() => {
    const pl = player.current;
    if (!pl) return;
    let current = true;
    const keep = shown.current === exercise.id;
    setState({ kind: "loading" });
    if (!keep) { if (useExercise3D.getState().autoplay) { pl.play(); setPlaying(true); } else { pl.pause(); setPlaying(false); } }
    pl.load(exercise.id, body, muscles, keep).then((ok) => {
      if (!ok || !current) return;
      shown.current = exercise.id;
      setState({ kind: "ready" });
      void store.trim().catch(() => 0);
    }, (error) => {
      if (current && !isAbort(error)) setState({ kind: "error", error });
    });
    return () => { current = false; };
  }, [ready, exercise, body, muscles, store]);

  const isReady = state.kind === "ready";
  React.useEffect(() => { if (isReady) player.current?.select(muscle); }, [isReady, muscle, exercise]);
  React.useEffect(() => { if (isReady) player.current?.compare(mistake, wrong, split ? "split" : "one"); }, [isReady, mistake, wrong, split, exercise]);

  // On a phone the lists are below the view: bring it back when something is chosen there.
  const mistakeId = mistake?.id;
  React.useEffect(() => { if ((mistakeId || muscle) && !document.fullscreenElement) canvas.current?.scrollIntoView({ block: "nearest", behavior: reduced ? "auto" : "smooth" }); }, [mistakeId, muscle, reduced]);

  const toggle = () => {
    const pl = player.current;
    if (!pl) return;
    if (pl.playing) pl.pause(); else pl.play();
    setPlaying(pl.playing);
  };
  const seek = (frame: number) => { const pl = player.current; if (!pl) return; pl.pause(); setPlaying(false); pl.seek(frame); };
  const restart = () => { player.current?.restart(); setPlaying(true); };

  /*
   * Full screen: the browser's own where it exists. iPhones have none for
   * pages, so there the view becomes a popover, which the browser draws above
   * the app's header, tab bar and dialogs. Moving the canvas to another
   * parent instead would lose the loaded scene.
   */
  const setFullscreen = React.useCallback((on: boolean) => {
    const el = box.current;
    setFull(on);
    if (!el) return;
    const cover = () => {
      if (!el.showPopover || !el.isConnected) return;
      el.setAttribute("popover", "manual");
      try { el.showPopover(); } catch { el.removeAttribute("popover"); }
    };
    if (on) {
      if (el.requestFullscreen) el.requestFullscreen().catch(cover);
      else cover();
    } else {
      el.removeAttribute("popover"); // closes it too
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    }
  }, []);
  useBackToClose(full, () => setFullscreen(false));
  React.useEffect(() => { onFullscreen?.(full); }, [full, onFullscreen]);
  React.useEffect(() => {
    const h = () => { if (!document.fullscreenElement) setFull(false); };
    document.addEventListener("fullscreenchange", h);
    return () => document.removeEventListener("fullscreenchange", h);
  }, []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const el = e.target as HTMLElement;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "Escape" && full) { e.preventDefault(); e.stopPropagation(); setFullscreen(false); return; }
    // Sliders, menus and buttons keep their own keys.
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) || (el.tagName === "BUTTON" && (e.key === " " || e.key === "Enter")) || el.getAttribute("role") === "radio") return;
    const pl = player.current;
    if (!pl) return;
    const act: Record<string, () => void> = {
      " ": toggle, k: toggle, ",": () => seek(pl.frame - 1), ".": () => seek(pl.frame + 1), "0": () => pl.resetCamera(),
      ArrowLeft: () => pl.orbit(-12, 0), ArrowRight: () => pl.orbit(12, 0), ArrowUp: () => pl.orbit(0, -8), ArrowDown: () => pl.orbit(0, 8),
      "+": () => pl.zoom(1.25), "=": () => pl.zoom(1.25), "-": () => pl.zoom(0.8), f: () => setFullscreen(!full), r: restart,
    };
    if (act[e.key]) { e.preventDefault(); act[e.key](); }
  };

  const working = exercise.muscles.map((m) => m.name).join(", ");
  const label = `3D demonstration of ${exercise.name}, ${body} body. Working muscles: ${working}.${mistake ? (split ? " Mistake on the left, correct form on the right." : wrong ? " Showing a common mistake." : " Showing the correct form.") : ""}`;

  return (
    <div
      ref={box}
      onKeyDown={onKeyDown}
      data-3d-state={state.kind}
      className={cn("flex min-w-0 flex-col bg-surface", full && "fixed inset-0 z-[70] m-0 h-full max-h-none w-full max-w-none overflow-hidden border-0 bg-bg text-text pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] pt-[env(safe-area-inset-top)]")}
    >
      <div className={cn("relative min-h-0 overflow-hidden bg-[radial-gradient(circle_at_50%_40%,var(--surface-3),var(--surface-2)_70%)]", full ? "flex-1" : cn("rounded-[var(--radius-lg)]", compact ? "h-[min(38dvh,340px)]" : "h-[min(52dvh,520px)] min-h-[260px]"))}>
        {/* A new canvas for every new player: a canvas keeps the graphics context it lost. */}
        <canvas key={attempt} ref={canvas} role="img" aria-label={label} tabIndex={0} className="block size-full scroll-mb-32 scroll-mt-20 cursor-grab outline-offset-[-3px] active:cursor-grabbing" />
        {mistake && isReady ? (
          split ? (
            <>
              <FormTag wrong className="left-2" /><FormTag className="left-[calc(50%+0.5rem)]" />
              <div className="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-line-strong" aria-hidden />
            </>
          ) : <FormTag wrong={wrong} className="left-2" />
        ) : full ? <p className="pointer-events-none absolute left-3 top-3 max-w-[60%] font-display text-title font-semibold">{exercise.name}</p> : null}
        <div className="absolute right-2 top-2 flex flex-col gap-1.5">
          <StageButton label={full ? "Close full screen" : "Full screen"} onClick={() => setFullscreen(!full)}>{full ? <Minimize2 /> : <Maximize2 />}</StageButton>
          <StageButton label="Reset camera" onClick={() => player.current?.resetCamera()}><Scan /></StageButton>
          <StageButton label="Zoom in" onClick={() => player.current?.zoom(1.3)}><Plus /></StageButton>
          <StageButton label="Zoom out" onClick={() => player.current?.zoom(1 / 1.3)}><Minus /></StageButton>
        </div>
        {state.kind === "loading" ? (
          <div role="status" className="absolute inset-0 flex items-end justify-center p-4"><Skeleton className="absolute inset-0 rounded-none opacity-40" /><span className="relative rounded-full bg-surface px-3 py-1 text-small text-muted shadow-[var(--shadow-card)]">Loading demonstration…</span></div>
        ) : null}
        {state.kind === "error" ? (
          <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-surface-2/95 p-6 text-center">
            <p className="max-w-xs text-body">{state.error instanceof AssetError ? messageFor(state.error) : "3D preview is currently unavailable."}</p>
            <Button variant="primary" size="sm" onClick={() => { shown.current = null; setAttempt((n) => n + 1); }}><RotateCcw />Try again</Button>
            <p className="text-small text-muted">The written instructions still work.</p>
          </div>
        ) : null}
      </div>

      {full && overlay ? <div className="scrollbar-thin max-h-[24dvh] overflow-y-auto px-3 pt-2">{overlay}</div> : null}

      <div className={cn("space-y-2 pt-2", full && "mx-auto w-full max-w-2xl px-3 pb-3")}>
        <div className="flex items-center gap-2">
          <input
            ref={slider} type="range" min={0} max={exercise.frames - 1} step={1} defaultValue={0} aria-label="Position in the movement" disabled={!isReady}
            onChange={(e) => seek(Number(e.target.value))}
            className="h-6 min-w-0 flex-1 cursor-pointer accent-[var(--accent-text)] disabled:opacity-40"
          />
          <span ref={counter} className="tabular w-16 text-right text-caption text-faint">1 / {exercise.frames}</span>
        </div>
        <div className="flex items-center justify-center gap-1">
          {onPrevious ? <Control label="Previous exercise" onClick={onPrevious}><SkipBack /></Control> : null}
          <Control label="Restart" onClick={restart} disabled={!isReady}><RotateCcw /></Control>
          <Control label="One frame back" onClick={() => seek((player.current?.frame ?? 0) - 1)} disabled={!isReady}><ChevronLeft /></Control>
          <Button variant="primary" className="size-12 rounded-full p-0 [&_svg]:size-5" aria-label={playing ? "Pause" : "Play"} onClick={toggle} disabled={!isReady}>{playing ? <Pause /> : <Play />}</Button>
          <Control label="One frame forward" onClick={() => seek((player.current?.frame ?? 0) + 1)} disabled={!isReady}><ChevronRight /></Control>
          <Control label="Turn automatically" pressed={prefs.autoRotate} onClick={() => set({ autoRotate: !prefs.autoRotate })} disabled={reduced}><Rotate3d /></Control>
          {onNext ? <Control label="Next exercise" onClick={onNext}><SkipForward /></Control> : null}
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Select aria-label="Playback speed" className="h-9 w-[5.75rem]" value={slow ? 0.5 : prefs.speed} disabled={slow} onChange={(e) => set({ speed: Number(e.target.value) })}>{SPEEDS.map((s) => <option key={s} value={s}>{s}×</option>)}</Select>
          <Select aria-label="Camera view" className="h-9 w-36" value={camera} onChange={(e) => { const v = e.target.value as CameraPreset; if (v === camera) player.current?.resetCamera(); else set({ camera: v }); }}>{VIEWS.map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}</Select>
          <Segmented label="Body" value={body} onChange={(v) => set({ body: v })} options={BODIES} className="[&_button]:h-8" />
        </div>
        {compact ? null : (
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Chip on={prefs.loop} onClick={() => set({ loop: !prefs.loop })}>Loop</Chip>
            <Chip on={prefs.highlight} onClick={() => set({ highlight: !prefs.highlight })}>Muscles</Chip>
            {exercise.hasEquipment ? <Chip on={prefs.equipment} onClick={() => set({ equipment: !prefs.equipment })}>Equipment</Chip> : null}
          </div>
        )}
      </div>
    </div>
  );
}

function FormTag({ wrong, className }: { wrong?: boolean; className: string }) {
  return <span className={cn("pointer-events-none absolute top-2 rounded-full px-2.5 py-1 text-small font-semibold", wrong ? "bg-bad-bg text-bad" : "bg-good-bg text-good", className)}>{wrong ? "✕ Mistake" : "✓ Correct form"}</span>;
}

function StageButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return <button type="button" aria-label={label} title={label} onClick={onClick} className="flex size-10 items-center justify-center rounded-full border border-line bg-surface/90 text-muted hover:text-text [&_svg]:size-4">{children}</button>;
}

function Control({ label, pressed, ...props }: { label: string; pressed?: boolean; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return <Button variant="ghost" className={cn("size-11 p-0 [&_svg]:size-[18px]", pressed && "bg-surface-3 text-text")} aria-label={label} title={label} aria-pressed={pressed} {...props} />;
}
