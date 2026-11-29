"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Activity, ClipboardPaste, Dumbbell, NotebookPen, Scale, type LucideIcon } from "lucide-react";
import { useOverlays, type QuickAddKind } from "@/stores/overlay-store";
import { useUI } from "@/stores/ui-store";
import { useActivityForDate, useExerciseLibrary } from "@/hooks/use-data";
import { FoodEntryDialog } from "@/components/food/food-entry-dialog";
import { WeightDialog } from "@/components/body/weight-dialog";
import { ActivityDialog } from "@/components/activity/activity-dialog";
import { SessionDialog } from "@/components/workouts/session-dialog";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { formatDay, todayISO } from "@/lib/utils/dates";

export interface QuickAction {
  id: QuickAddKind | "import";
  label: string;
  hint: string;
  icon: LucideIcon;
}

/**
 * Quick actions, in order of daily frequency. Water, sleep and wellness join
 * this list when their data modules exist (V2_PLAN.md §3).
 */
export const QUICK_ACTIONS: QuickAction[] = [
  { id: "food", label: "Add food", hint: "Log a meal or snack by hand", icon: NotebookPen },
  { id: "import", label: "Import report", hint: "Paste a daily Gemini report", icon: ClipboardPaste },
  { id: "weight", label: "Log weight", hint: "Record a weigh-in", icon: Scale },
  { id: "workout", label: "Log workout", hint: "Sets, reps and weights, or cardio", icon: Dumbbell },
  { id: "activity", label: "Log activity", hint: "Steps, move, exercise and stand", icon: Activity },
];

export function useRunQuickAction() {
  const router = useRouter();
  const open = useOverlays((s) => s.openQuickAdd);
  const closeMenu = useOverlays((s) => s.setQuickAddMenuOpen);
  return React.useCallback(
    (id: QuickAction["id"]) => {
      if (id === "import") {
        closeMenu(false);
        router.push("/import/");
      } else open(id);
    },
    [router, open, closeMenu],
  );
}

/** Mobile action sheet listing the quick actions. */
export function QuickAddSheet() {
  const open = useOverlays((s) => s.quickAddMenuOpen);
  const setOpen = useOverlays((s) => s.setQuickAddMenuOpen);
  const run = useRunQuickAction();
  const date = useUI((s) => s.selectedDate);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetContent title="Quick add" description={date === todayISO() ? "For today" : `For ${formatDay(date, "EEE, d MMM")}`}>
        <ul className="grid grid-cols-1 gap-1.5">
          {QUICK_ACTIONS.map((a) => (
            <li key={a.id}>
              <button
                type="button"
                onClick={() => run(a.id)}
                className="flex min-h-14 w-full items-center gap-3 rounded-[var(--radius-md)] border border-line bg-surface-2 px-3.5 text-left active:bg-surface-3"
              >
                <span className="flex size-9 shrink-0 items-center justify-center rounded-[9px] bg-accent-wash text-accent-text">
                  <a.icon className="size-[18px]" aria-hidden />
                </span>
                <span className="min-w-0">
                  <span className="block text-body font-medium text-text">{a.label}</span>
                  <span className="block truncate text-small text-muted">{a.hint}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </SheetContent>
    </Sheet>
  );
}

/**
 * Hosts the quick-add dialogs for the selected day. Each dialog's data
 * queries mount only while that dialog is open.
 */
export function QuickAddHost() {
  const kind = useOverlays((s) => s.quickAdd);
  const close = useOverlays((s) => s.closeQuickAdd);
  const date = useUI((s) => s.selectedDate);
  const onOpenChange = (o: boolean) => !o && close();
  if (kind === "food") return <FoodEntryDialog open onOpenChange={onOpenChange} entry={null} date={date} />;
  if (kind === "weight") return <WeightDialog open onOpenChange={onOpenChange} date={date} />;
  if (kind === "activity") return <ActivityQuickAdd date={date} onOpenChange={onOpenChange} />;
  if (kind === "workout") return <WorkoutQuickAdd date={date} onOpenChange={onOpenChange} />;
  return null;
}

function ActivityQuickAdd({ date, onOpenChange }: { date: string; onOpenChange: (o: boolean) => void }) {
  const entry = useActivityForDate(date);
  // Wait for the existing record so the dialog edits it instead of colliding with it.
  if (entry === undefined) return null;
  return <ActivityDialog open onOpenChange={onOpenChange} date={date} entry={entry} />;
}

function WorkoutQuickAdd({ date, onOpenChange }: { date: string; onOpenChange: (o: boolean) => void }) {
  const library = useExerciseLibrary();
  if (!library) return null;
  return <SessionDialog open onOpenChange={onOpenChange} date={date} session={null} exercises={[]} sets={[]} library={library} />;
}
