"use client";
import * as React from "react";
import { create } from "zustand";
import { toast } from "sonner";
import { useAuth } from "@/components/auth/auth-provider";
import { AssetError, assetStore, isAbort, messageFor, onCellular, type AssetStore } from "@/lib/exercise3d/assets";
import { exercise3d, loadCatalog, type Catalog3D, type Exercise3D, type Body } from "@/lib/exercise3d/catalog";
import { addRecent, parsePersonal, personalKey, toggleFavorite, type Personal3D } from "@/lib/exercise3d/personal";
import { useExercise3D } from "@/stores/exercise3d-store";

/* ------------------------------------------------------------- catalog */

interface CatalogState { catalog: Catalog3D | null; failed: boolean; load: () => void }
const useCatalogStore = create<CatalogState>()((set, get) => ({
  catalog: null,
  failed: false,
  load: () => {
    if (get().catalog) return;
    set({ failed: false });
    loadCatalog().then((catalog) => {
      if (get().catalog) return;
      const store = assetStore(catalog);
      store.downloads = () => useExercise3D.getState().downloads;
      // A new version of the 3D files: what was downloaded belongs to files that are no longer used.
      const s = useExercise3D.getState();
      if (s.version && s.version !== catalog.version) s.clearDownloads();
      void store.dropOldVersions().catch(() => 0);
      set({ catalog });
    }, () => set({ failed: true }));
  },
}));

/** The 3D catalog, loaded when a component that shows demonstrations first appears. */
export function useCatalog3D() {
  const s = useCatalogStore();
  React.useEffect(() => s.load(), []); // eslint-disable-line react-hooks/exhaustive-deps
  return s;
}

/* ----------------------------------------------- favourites and recent */

export function usePersonal3D(): Personal3D & { toggleFavorite: (id: string) => void; addRecent: (id: string) => void } {
  const uid = useAuth().user?.id ?? null;
  const [p, setP] = React.useState<Personal3D>({ favorites: [], recent: [] });
  React.useEffect(() => {
    const read = () => setP(uid ? parsePersonal(localStorage.getItem(personalKey(uid))) : { favorites: [], recent: [] });
    read();
    window.addEventListener("evolv:3d-personal", read);
    return () => window.removeEventListener("evolv:3d-personal", read);
  }, [uid]);
  const change = React.useCallback((f: (p: Personal3D) => Personal3D) => {
    if (!uid) return;
    try {
      localStorage.setItem(personalKey(uid), JSON.stringify(f(parsePersonal(localStorage.getItem(personalKey(uid))))));
    } catch { /* storage blocked or full: the list just does not change */ }
    window.dispatchEvent(new Event("evolv:3d-personal"));
  }, [uid]);
  return {
    ...p,
    toggleFavorite: React.useCallback((id: string) => change((x) => toggleFavorite(x, id)), [change]),
    addRecent: React.useCallback((id: string) => change((x) => addRecent(x, id)), [change]),
  };
}

/* ----------------------------------------------------------- downloads */

interface Job { label: string; done: number; total: number; abort: AbortController }
interface DownloadState {
  job: Job | null;
  /** The last download that did not finish, for "Try again". */
  failed: { items: DownloadItem[]; label: string; message: string } | null;
  start: (store: AssetStore, items: DownloadItem[], label: string, allowCellular?: boolean) => Promise<boolean>;
  cancel: () => void;
}
export interface DownloadItem { exercise: Exercise3D; body: Body }
export const downloadKey = (i: DownloadItem) => `${i.exercise.id}:${i.body}`;

/** One download at a time, which goes on while the user moves through the app. */
export const useDownloads = create<DownloadState>()((set, get) => ({
  job: null,
  failed: null,
  start: async (store, items, label, allowCellular) => {
    if (get().job || !items.length) return false;
    const fail = (e: unknown) => {
      const message = messageFor(e);
      set({ job: null, failed: { items, label, message } });
      toast.error(message);
      return false;
    };
    if (useExercise3D.getState().wifiOnly && !allowCellular && onCellular()) return fail(new AssetError("cellular"));
    const abort = new AbortController();
    set({ job: { label, done: 0, total: 0, abort }, failed: null });
    // Ask the browser not to clear these files by itself. It may refuse; the download works either way.
    void navigator.storage?.persist?.().catch(() => false);
    try {
      await store.download(items, { signal: abort.signal, onProgress: (done, total) => set((s) => (s.job?.abort === abort ? { job: { ...s.job, done, total } } : s)) });
      useExercise3D.getState().addDownloads(store.base.split("/").pop()!, items.map(downloadKey));
      set({ job: null });
      toast.success(items.length === 1 ? `${items[0].exercise.name} is available offline.` : `${label}: available offline.`);
      return true;
    } catch (e) {
      if (isAbort(e)) { set({ job: null }); toast("Download cancelled. Finished files are kept."); return false; }
      return fail(e);
    }
  },
  cancel: () => get().job?.abort.abort(),
}));

/** The bodies to download, from the user's preferences. */
export function useBodies(): Body[] {
  const { body, bothBodies } = useExercise3D();
  return React.useMemo(() => (bothBodies ? ["male", "female"] : [body]), [body, bothBodies]);
}

export const itemsFor = (c: Catalog3D, ids: string[], bodies: Body[]): DownloadItem[] =>
  [...new Set(ids)].flatMap((id) => { const e = exercise3d(c, id); return e ? bodies.map((body) => ({ exercise: e, body })) : []; });

/* ---------------------------------------------------------- navigation */

const stack: { id: string; close: () => void }[] = [];
let ignore = 0;
let listening = false;

/**
 * Lets the phone's Back button or gesture close an open panel instead of
 * leaving the page (and an unsaved workout). Panels can be nested.
 */
export function useBackToClose(open: boolean, onClose: () => void) {
  const close = React.useRef(onClose);
  React.useEffect(() => { close.current = onClose; });
  React.useEffect(() => {
    if (!open) return;
    if (!listening) {
      listening = true;
      window.addEventListener("popstate", () => {
        if (ignore) ignore--;
        else stack.pop()?.close();
      });
    }
    const id = Math.random().toString(36).slice(2);
    stack.push({ id, close: () => close.current() });
    window.history.pushState({ evolvPanel: id }, "");
    return () => {
      const at = stack.findIndex((s) => s.id === id);
      if (at < 0) return; // closed by Back: its history entry is gone already
      stack.splice(at, 1);
      // Not after following a link: then the current entry is another page's.
      if ((window.history.state as { evolvPanel?: string } | null)?.evolvPanel === id) { ignore++; window.history.back(); }
    };
  }, [open]);
}

/** The operating system's reduced-motion setting, or the viewer's own. */
export function useReducedMotion(): boolean {
  const own = useExercise3D((s) => s.reducedMotion);
  const system = React.useSyncExternalStore(
    (f) => { const m = matchMedia("(prefers-reduced-motion: reduce)"); m.addEventListener("change", f); return () => m.removeEventListener("change", f); },
    () => matchMedia("(prefers-reduced-motion: reduce)").matches,
    () => false,
  );
  return own || system;
}

export const mb = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e7 ? `${Math.round(n / 1e6)} MB` : `${Math.max(0.1, n / 1e6).toFixed(1)} MB`);
