"use client";
import * as React from "react";
import { toast } from "sonner";
import licenses from "@/lib/exercise3d/data/licenses.json";
import { assetStore } from "@/lib/exercise3d/assets";
import { bytesFor } from "@/lib/exercise3d/catalog";
import { SPEEDS, useExercise3D } from "@/stores/exercise3d-store";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { ConfirmDialog, Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Callout } from "@/components/ui/feedback";
import { Field, Select } from "@/components/ui/input";
import { ProgressBar } from "@/components/ui/progress";
import { Segmented } from "@/components/ui/segmented";
import { Switch } from "@/components/ui/switch";
import { itemsFor, mb, useBodies, useCatalog3D, useDownloads, usePersonal3D } from "./hooks";

/** Settings → 3D exercises. Kept on this device; nothing here is health data. */
export function Exercise3DSettings() {
  const p = useExercise3D();
  const { catalog } = useCatalog3D();
  const { job, failed, start, cancel } = useDownloads();
  const { favorites } = usePersonal3D();
  const bodies = useBodies();
  const [bytes, setBytes] = React.useState<number | null>(null);
  const [confirm, setConfirm] = React.useState<"clear" | "all" | null>(null);
  const refresh = React.useCallback(() => { if (catalog) void assetStore(catalog).storedBytes().then(setBytes, () => setBytes(null)); }, [catalog]);
  React.useEffect(refresh, [refresh, job, p.downloads]);
  const everything = catalog ? bytesFor(catalog, catalog.exercises, bodies) : 0;
  const downloaded = new Set(p.downloads.map((d) => d.split(":")[0])).size;

  return (
    <Card className="lg:col-span-2" id="exercise-3d">
      <CardHeader title="3D exercises" description="How demonstrations look and what is stored on this device" />
      <CardBody className="grid gap-x-8 gap-y-5 md:grid-cols-2">
        <div className="space-y-4">
          <div><p className="mb-1.5 text-[13px] font-medium text-muted">Body</p><Segmented label="Default 3D body" value={p.body} onChange={(body) => p.set({ body })} options={[{ value: "male", label: "Male" }, { value: "female", label: "Female" }]} className="[&_button]:h-9" /></div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Speed" htmlFor="x3-speed"><Select id="x3-speed" value={p.speed} onChange={(e) => p.set({ speed: Number(e.target.value) })}>{SPEEDS.map((s) => <option key={s} value={s}>{s}×</option>)}</Select></Field>
            <Field label="Camera" htmlFor="x3-cam"><Select id="x3-cam" value={p.camera} onChange={(e) => p.set({ camera: e.target.value as typeof p.camera })}><option value="auto">Best view</option><option value="front">Front</option><option value="back">Back</option><option value="left">Left</option><option value="right">Right</option><option value="three-quarter">Three-quarter</option></Select></Field>
            <Field label="Rendering quality" htmlFor="x3-q" className="col-span-2" hint="Automatic lowers the detail when this device cannot keep up"><Select id="x3-q" value={p.quality} onChange={(e) => p.set({ quality: e.target.value as typeof p.quality })}><option value="auto">Automatic</option><option value="high">High</option><option value="low">Battery saver</option></Select></Field>
          </div>
          <Switch label="Play automatically" checked={p.autoplay} onChange={(autoplay) => p.set({ autoplay })} />
          <Switch label="Loop" checked={p.loop} onChange={(loop) => p.set({ loop })} />
          <Switch label="Highlight muscles" checked={p.highlight} onChange={(highlight) => p.set({ highlight })} />
          <Switch label="Reduce motion" description="Always on when your device asks for reduced motion" checked={p.reducedMotion} onChange={(reducedMotion) => p.set({ reducedMotion })} />
          <Switch label="Preview the next exercise while resting" description="In the live workout" checked={p.restPreview} onChange={(restPreview) => p.set({ restPreview })} />
          <Button size="sm" variant="ghost" onClick={() => { p.reset(); toast("3D settings reset. Downloads are kept."); }}>Reset viewer settings</Button>
        </div>
        <div className="space-y-4">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[13px]">
            <dt className="text-muted">Downloaded for offline</dt><dd className="tabular">{downloaded} {downloaded === 1 ? "exercise" : "exercises"}</dd>
            <dt className="text-muted">Stored on this device</dt><dd className="tabular">{bytes === null ? "…" : mb(bytes)}</dd>
          </dl>
          <p className="text-[12.5px] text-muted">Demonstrations you open are kept for a while (up to about 80 MB) so they start faster. Downloaded ones stay until you remove them, unless the browser runs out of space.</p>
          {job ? (
            <div className="space-y-2" role="status"><p className="text-[13px]">{job.label}: {mb(job.done)} of {mb(job.total)}</p><ProgressBar value={job.done} target={job.total || null} color="var(--accent-text)" label={`Downloading ${job.label}`} /><Button size="sm" onClick={cancel}>Cancel download</Button></div>
          ) : (
            <>
              {failed && catalog ? <Callout tone="warn">{failed.message} <button className="font-medium underline" onClick={() => void start(assetStore(catalog), failed.items, failed.label, true)}>{failed.message.includes("Wi-Fi") ? "Download anyway" : "Try again"}</button></Callout> : null}
              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={!catalog || !favorites.length} onClick={() => void start(assetStore(catalog!), itemsFor(catalog!, favorites, bodies), "Favourites")}>Download favourites{catalog && favorites.length ? ` (${mb(bytesFor(catalog, itemsFor(catalog, favorites, [p.body]).map((i) => i.exercise), bodies))})` : ""}</Button>
                <Button size="sm" variant="outline" disabled={!catalog} onClick={() => setConfirm("all")}>Download everything{catalog ? ` (${mb(everything)})` : ""}</Button>
                <Button size="sm" variant="ghost" className="text-bad" disabled={!bytes} onClick={() => setConfirm("clear")}>Clear 3D storage</Button>
              </div>
            </>
          )}
          <Switch label="Download on Wi-Fi only" description="Works where the browser reports the connection (mostly Android)" checked={p.wifiOnly} onChange={(wifiOnly) => p.set({ wifiOnly })} />
          <Switch label="Download both bodies" checked={p.bothBodies} onChange={(bothBodies) => p.set({ bothBodies })} />
          <Dialog>
            <DialogTrigger asChild><Button size="sm" variant="ghost">Licences</Button></DialogTrigger>
            <DialogContent wide title="Third-party licences" description="Work by others that EVOLV includes">
              <div className="space-y-5 text-[13px]">
                {licenses.map((l) => (
                  <section key={l.name}><h3 className="font-semibold">{l.name}</h3><p className="text-muted">{l.use}</p><p className="text-muted">{l.source}, <a className="underline" href={l.url} target="_blank" rel="noreferrer">{l.url.replace("https://", "")}</a></p><pre className="mt-2 whitespace-pre-wrap rounded-[10px] bg-surface-2 p-3 font-sans text-[11.5px] text-muted">{l.text}</pre></section>
                ))}
              </div>
            </DialogContent>
          </Dialog>
        </div>
      </CardBody>
      <ConfirmDialog open={confirm === "clear"} onOpenChange={() => setConfirm(null)} title="Remove all 3D files from this device?" description="Your workouts and settings are not affected. Demonstrations can be downloaded again." confirmLabel="Remove"
        onConfirm={async () => { await assetStore(catalog!).clear(); p.clearDownloads(); setConfirm(null); refresh(); }} />
      <ConfirmDialog open={confirm === "all"} onOpenChange={() => setConfirm(null)} tone="primary" title="Download every demonstration?" description={`About ${mb(everything)} for ${bodies.length === 2 ? "both bodies" : `the ${bodies[0]} body`}. Use Wi-Fi. You can cancel at any time.`} confirmLabel="Download"
        onConfirm={() => { setConfirm(null); void start(assetStore(catalog!), itemsFor(catalog!, catalog!.exercises.map((e) => e.id), bodies), "All exercises"); }} />
    </Card>
  );
}
