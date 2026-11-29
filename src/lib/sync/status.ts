"use client";
import { create } from "zustand";

/**
 * Connection and sync status for the UI. Memory only (never persisted) and
 * contains no health data.
 */
export type RealtimeState = "off" | "connecting" | "live" | "error";

interface SyncStatus {
  online: boolean;
  realtime: RealtimeState;
  /** Last time this device confirmed it had the latest data. */
  lastSyncedAt: number | null;
  /** Last load error shown to the user (cleared on the next successful load). */
  loadError: string | null;
  setOnline: (v: boolean) => void;
  setRealtime: (v: RealtimeState) => void;
  markSynced: () => void;
  setLoadError: (m: string | null) => void;
}

export const useSyncStatus = create<SyncStatus>()((set) => ({
  online: typeof navigator === "undefined" ? true : navigator.onLine,
  realtime: "off",
  lastSyncedAt: null,
  loadError: null,
  setOnline: (online) => set({ online }),
  setRealtime: (realtime) => set({ realtime }),
  markSynced: () => set({ lastSyncedAt: Date.now(), loadError: null }),
  setLoadError: (loadError) => set({ loadError }),
}));
