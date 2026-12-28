"use client";
import * as React from "react";
import { exercise3d, type Exercise3D } from "@/lib/exercise3d/catalog";
import { useExercise3D } from "@/stores/exercise3d-store";
import { DemoSheet } from "./demo-sheet";
import { Preview } from "./demonstration";
import { useCatalog3D } from "./hooks";

/**
 * Downloaded demonstrations on the "You are offline" screen. EVOLV's records
 * need a connection after a restart, but these files are on the device and
 * hold nothing personal, so they stay usable in a gym without reception.
 */
export default function OfflineDemos() {
  const { catalog } = useCatalog3D();
  const downloads = useExercise3D((s) => s.downloads);
  const [open, setOpen] = React.useState<number | null>(null);
  if (!catalog) return null;
  const list = [...new Set(downloads.map((d) => d.split(":")[0]))].map((id) => exercise3d(catalog, id)).filter((e): e is Exercise3D => !!e);
  if (!list.length) return null;
  return (
    <section aria-label="Downloaded exercises" className="border-t border-line pt-4 text-left">
      <h2 className="mb-2 text-[14px] font-semibold">Downloaded exercises</h2>
      <ul className="scrollbar-thin grid max-h-[45dvh] gap-1.5 overflow-y-auto">
        {list.map((e, i) => (
          <li key={e.id}><button type="button" onClick={() => setOpen(i)} className="flex w-full items-center gap-3 rounded-[10px] border border-line p-2 text-left text-[13px] font-medium hover:bg-surface-2"><Preview catalog={catalog} id={e.id} />{e.name}</button></li>
        ))}
      </ul>
      <DemoSheet queue={list.map((e) => ({ name: e.name }))} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />
    </section>
  );
}
