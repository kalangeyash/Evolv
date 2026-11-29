"use client";
import * as React from "react";
import * as D from "@radix-ui/react-dialog";
import { useRouter } from "next/navigation";
import { CalendarDays, CornerDownLeft, Dumbbell, NotebookPen, Search, Zap } from "lucide-react";
import { useOverlays } from "@/stores/overlay-store";
import { useUI } from "@/stores/ui-store";
import { useFoodRange, useWorkoutData } from "@/hooks/use-data";
import { parseDateQuery, searchPalette, type PaletteItem, type PaletteKind } from "@/lib/search/palette";
import { formatDay, shiftDate, todayISO } from "@/lib/utils/dates";
import { cn } from "@/lib/utils/cn";
import { Kbd } from "@/components/ui/popover";
import { ALL_NAV } from "./nav";
import { QUICK_ACTIONS, useRunQuickAction } from "./quick-add";

const KIND_LABEL: Record<PaletteKind, string> = { date: "Go to date", page: "Pages", action: "Actions", food: "Foods logged in the last year", workout: "Workouts" };

/** Global keyboard shortcuts: ⌘K / Ctrl-K or "/" opens search; [ and ] move a day; t jumps to today. */
export function useGlobalShortcuts() {
  const setOpen = useOverlays((s) => s.setPaletteOpen);
  const setDate = useUI((s) => s.setSelectedDate);
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen(!useOverlays.getState().paletteOpen);
        return;
      }
      const t = e.target as HTMLElement | null;
      const typing = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
      if (typing || e.metaKey || e.ctrlKey || e.altKey || document.querySelector('[role="dialog"]')) return;
      const cur = useUI.getState().selectedDate;
      if (e.key === "/") {
        e.preventDefault();
        setOpen(true);
      } else if (e.key === "[") setDate(shiftDate(cur, -1));
      else if (e.key === "]") setDate(shiftDate(cur, 1));
      else if (e.key === "t") setDate(todayISO());
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setOpen, setDate]);
}

export function CommandPalette() {
  const open = useOverlays((s) => s.paletteOpen);
  const setOpen = useOverlays((s) => s.setPaletteOpen);
  return (
    <D.Root open={open} onOpenChange={setOpen}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-[var(--z-overlay)] bg-black/55 data-[state=open]:animate-fade" />
        <D.Content
          className="fixed inset-x-0 top-0 z-[var(--z-overlay)] flex max-h-[100dvh] flex-col border-line bg-surface shadow-[var(--shadow-pop)] focus:outline-none data-[state=open]:animate-pop sm:inset-x-auto sm:left-1/2 sm:top-[12vh] sm:max-h-[70vh] sm:w-[640px] sm:-translate-x-1/2 sm:rounded-[var(--radius-xl)] sm:border"
          style={{ paddingTop: "env(safe-area-inset-top)" }}
          aria-describedby={undefined}
        >
          <D.Title className="sr-only">Search EVOLV</D.Title>
          {open ? <PaletteBody onClose={() => setOpen(false)} /> : null}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

function PaletteBody({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const setDate = useUI((s) => s.setSelectedDate);
  const runQuick = useRunQuickAction();
  const today = todayISO();
  // Bounded: foods logged in the last year (the full history is on the Journal page).
  const food = useFoodRange(shiftDate(today, -365), today);
  const workouts = useWorkoutData();
  const [q, setQ] = React.useState("");
  const [active, setActive] = React.useState(0);
  const listId = React.useId();

  const records = React.useMemo(() => {
    const items: PaletteItem[] = [];
    if (food) {
      // One result per distinct food name: most recent date, how often logged.
      const byName = new Map<string, { title: string; date: string; n: number }>();
      for (const f of food) {
        const k = f.mealName.trim().toLowerCase();
        const cur = byName.get(k);
        if (!cur) byName.set(k, { title: f.mealName.trim(), date: f.date, n: 1 });
        else {
          cur.n += 1;
          if (f.date > cur.date) cur.date = f.date;
        }
      }
      for (const [k, v] of byName)
        items.push({ id: `food:${k}`, kind: "food", title: v.title, subtitle: `Last ${formatDay(v.date, "d MMM yyyy")} · logged ${v.n}×`, date: v.date, href: "/journal/" });
    }
    if (workouts) {
      for (const s of workouts.sessions)
        items.push({ id: `wo:${s.id}`, kind: "workout", title: s.name, subtitle: formatDay(s.date, "EEE, d MMM yyyy"), keywords: [s.type], date: s.date, href: "/workouts/" });
    }
    return items;
  }, [food, workouts]);

  const base = React.useMemo<PaletteItem[]>(
    () => [
      ...ALL_NAV.map((n): PaletteItem => ({ id: `page:${n.href}`, kind: "page", title: n.label, keywords: n.keywords, href: n.href })),
      ...QUICK_ACTIONS.map((a): PaletteItem => ({ id: `act:${a.id}`, kind: "action", title: a.label, subtitle: a.hint, action: a.id })),
      { id: "act:today", kind: "action", title: "Go to today", action: "today", keywords: ["now"] },
    ],
    [],
  );

  const results = React.useMemo(() => {
    const dateHit = parseDateQuery(q, today);
    const dateItem: PaletteItem[] = dateHit ? [{ id: `date:${dateHit}`, kind: "date", title: formatDay(dateHit, "EEEE, d MMMM yyyy"), date: dateHit }] : [];
    // With an empty query, show pages and actions only; records appear once typing starts.
    return [...dateItem, ...searchPalette(q, q.trim() ? [...base, ...records] : base)];
  }, [q, base, records, today]);

  React.useEffect(() => setActive(0), [q]);

  const choose = (item: PaletteItem | undefined) => {
    if (!item) return;
    onClose();
    if (item.kind === "action") {
      if (item.action === "today") setDate(today);
      else runQuick(item.action as Parameters<typeof runQuick>[0]);
      return;
    }
    if (item.date) setDate(item.date);
    if (item.href) router.push(item.href);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => Math.min(results.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      choose(results[active]);
    }
  };

  React.useEffect(() => {
    document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [active, listId]);

  let lastKind: PaletteKind | null = null;
  const loadingRecords = q.trim() && (!food || !workouts);

  return (
    <>
      <div className="flex items-center gap-2.5 border-b border-line px-4">
        <Search className="size-[18px] shrink-0 text-muted" aria-hidden />
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Search foods, workouts, pages, or a date like “25 nov”"
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-activedescendant={results[active] ? `${listId}-${active}` : undefined}
          aria-label="Search EVOLV"
          className="h-14 min-w-0 flex-1 bg-transparent text-[16px] text-text placeholder:text-faint focus:outline-none sm:text-body"
        />
        <D.Close className="rounded-md px-2 py-1 text-small text-muted hover:bg-surface-2 hover:text-text sm:hidden">Cancel</D.Close>
        <Kbd className="hidden sm:inline-flex">Esc</Kbd>
      </div>
      <ul id={listId} role="listbox" aria-label="Results" className="scrollbar-thin min-h-0 flex-1 overflow-y-auto p-2">
        {results.length === 0 ? (
          <li className="px-3 py-10 text-center text-body text-muted">{loadingRecords ? "Searching your records…" : `Nothing matches “${q}”.`}</li>
        ) : null}
        {results.map((item, i) => {
          const header = item.kind !== lastKind ? KIND_LABEL[item.kind] : null;
          lastKind = item.kind;
          const Icon = item.kind === "page" ? ALL_NAV.find((n) => n.href === item.href)?.icon : item.kind === "food" ? NotebookPen : item.kind === "workout" ? Dumbbell : item.kind === "date" ? CalendarDays : Zap;
          return (
            <React.Fragment key={item.id}>
              {header ? (
                <li role="presentation" className="eyebrow px-3 pb-1 pt-3 first:pt-1">
                  {header}
                </li>
              ) : null}
              <li
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                onPointerMove={() => setActive(i)}
                onClick={() => choose(item)}
                className={cn("flex min-h-11 cursor-pointer items-center gap-3 rounded-[var(--radius-md)] px-3 py-1.5", i === active ? "bg-surface-3" : "")}
              >
                {Icon ? <Icon className={cn("size-4 shrink-0", i === active ? "text-accent-text" : "text-muted")} aria-hidden /> : null}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-body text-text">{item.title}</span>
                  {item.subtitle ? <span className="block truncate text-small text-muted">{item.subtitle}</span> : null}
                </span>
                {i === active ? <CornerDownLeft className="hidden size-3.5 text-faint sm:block" aria-hidden /> : null}
              </li>
            </React.Fragment>
          );
        })}
      </ul>
      <div className="hidden items-center gap-4 border-t border-line px-4 py-2 text-caption text-faint sm:flex">
        <span className="flex items-center gap-1"><Kbd>↑</Kbd><Kbd>↓</Kbd> move</span>
        <span className="flex items-center gap-1"><Kbd>↵</Kbd> open</span>
        <span className="flex items-center gap-1"><Kbd>[</Kbd><Kbd>]</Kbd> previous / next day</span>
        <span className="flex items-center gap-1"><Kbd>t</Kbd> today</span>
      </div>
    </>
  );
}
