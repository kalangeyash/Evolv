"use client";
import { create } from "zustand";

/**
 * Global overlays: the command palette and the quick-add dialogs. These can
 * be opened from anywhere (header, mobile FAB, keyboard shortcut, palette),
 * so their open state lives outside any one page. UI state only; nothing
 * here is persisted.
 */
export type QuickAddKind = "food" | "weight" | "activity" | "workout";

interface OverlayState {
  paletteOpen: boolean;
  setPaletteOpen: (o: boolean) => void;
  quickAddMenuOpen: boolean;
  setQuickAddMenuOpen: (o: boolean) => void;
  quickAdd: QuickAddKind | null;
  openQuickAdd: (k: QuickAddKind) => void;
  closeQuickAdd: () => void;
}

export const useOverlays = create<OverlayState>()((set) => ({
  paletteOpen: false,
  setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
  quickAddMenuOpen: false,
  setQuickAddMenuOpen: (quickAddMenuOpen) => set({ quickAddMenuOpen }),
  quickAdd: null,
  openQuickAdd: (quickAdd) => set({ quickAdd, quickAddMenuOpen: false, paletteOpen: false }),
  closeQuickAdd: () => set({ quickAdd: null }),
}));
