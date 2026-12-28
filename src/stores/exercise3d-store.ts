"use client";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { Body } from "@/lib/exercise3d/catalog";
import type { CameraPreset, Quality } from "@/lib/exercise3d/player/camera";

/**
 * Preferences for the 3D demonstrations and the list of exercises
 * downloaded on this device. Not personal data and useful before sign-in on
 * the same device, so, like the sidebar preference, it lives in localStorage
 * and is not synchronised. Favourites and recently viewed exercises are kept
 * per account instead (lib/exercise3d/personal.ts).
 */
export const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2] as const;

export interface Prefs3D {
  body: Body;
  speed: number;
  camera: CameraPreset;
  highlight: boolean;
  equipment: boolean;
  autoplay: boolean;
  loop: boolean;
  autoRotate: boolean;
  quality: Quality;
  /** Fewer movements of the camera and between forms, on top of the system setting. */
  reducedMotion: boolean;
  wifiOnly: boolean;
  bothBodies: boolean;
  /** Offer the next exercise's demonstration while resting. */
  restPreview: boolean;
}

export const DEFAULT_PREFS: Prefs3D = {
  body: "male", speed: 1, camera: "auto", highlight: true, equipment: true, autoplay: true, loop: true, autoRotate: false, quality: "auto",
  reducedMotion: false, wifiOnly: false, bothBodies: false, restPreview: false,
};

interface State extends Prefs3D {
  /** "exercise:body" */
  downloads: string[];
  /** Version of the files the downloads belong to. */
  version: string | null;
  set: (p: Partial<Prefs3D>) => void;
  reset: () => void;
  addDownloads: (version: string, keys: string[]) => void;
  removeDownloads: (keys: string[]) => void;
  clearDownloads: () => void;
}

/** Ignores values an older or damaged copy might hold. */
export function cleanPrefs(p: Partial<Prefs3D>): Prefs3D {
  const out = { ...DEFAULT_PREFS };
  const take = <K extends keyof Prefs3D>(k: K, ok: (v: unknown) => boolean) => { if (k in p && ok(p[k])) out[k] = p[k] as Prefs3D[K]; };
  take("body", (v) => v === "male" || v === "female");
  take("speed", (v) => (SPEEDS as readonly unknown[]).includes(v));
  take("camera", (v) => ["auto", "front", "back", "left", "right", "three-quarter"].includes(v as string));
  take("quality", (v) => ["auto", "high", "low"].includes(v as string));
  for (const k of ["highlight", "equipment", "autoplay", "loop", "autoRotate", "reducedMotion", "wifiOnly", "bothBodies", "restPreview"] as const) take(k, (v) => typeof v === "boolean");
  return out;
}

export const useExercise3D = create<State>()(
  persist(
    (set) => ({
      ...DEFAULT_PREFS,
      downloads: [],
      version: null,
      set: (p) => set(p),
      reset: () => set(DEFAULT_PREFS),
      addDownloads: (version, keys) => set((s) => ({ version, downloads: [...new Set([...(s.version === version ? s.downloads : []), ...keys])] })),
      removeDownloads: (keys) => set((s) => ({ downloads: s.downloads.filter((k) => !keys.includes(k)) })),
      clearDownloads: () => set({ downloads: [] }),
    }),
    {
      name: "evolv-3d",
      merge: (saved, now) => {
        const s = (saved ?? {}) as Partial<State>;
        return { ...now, ...cleanPrefs(s), downloads: Array.isArray(s.downloads) ? s.downloads.filter((d) => typeof d === "string") : [], version: typeof s.version === "string" ? s.version : null };
      },
    },
  ),
);
