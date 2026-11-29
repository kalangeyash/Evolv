"use client";
import * as React from "react";
import Link from "next/link";
import { cn } from "@/lib/utils/cn";

/**
 * Menu anchored to a trigger (profile menu, row actions, chart options).
 * Arrow keys move between items, Escape closes and returns focus to the
 * trigger, and clicking outside closes it.
 */
export function Menu({
  trigger,
  label,
  align = "end",
  children,
  className,
}: {
  trigger: (props: { "aria-haspopup": "menu"; "aria-expanded": boolean; "aria-controls": string; onClick: () => void; ref: React.Ref<HTMLButtonElement> }) => React.ReactNode;
  label: string;
  align?: "start" | "end";
  children: React.ReactNode;
  className?: string;
}) {
  const [open, setOpen] = React.useState(false);
  const id = React.useId();
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);

  const items = () => Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])') ?? []);

  React.useEffect(() => {
    if (!open) return;
    items()[0]?.focus();
    const onDown = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node) && !triggerRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const list = items();
    const i = list.indexOf(document.activeElement as HTMLElement);
    const move: Record<string, number> = { ArrowDown: (i + 1) % list.length, ArrowUp: (i - 1 + list.length) % list.length, Home: 0, End: list.length - 1 };
    if (e.key in move) {
      e.preventDefault();
      list[move[e.key]]?.focus();
    } else if (e.key === "Escape" || e.key === "Tab") {
      setOpen(false);
      if (e.key === "Escape") triggerRef.current?.focus();
    }
  };

  return (
    <div className="relative inline-flex">
      {trigger({ "aria-haspopup": "menu", "aria-expanded": open, "aria-controls": id, onClick: () => setOpen((o) => !o), ref: triggerRef })}
      {open ? (
        <div
          ref={menuRef}
          id={id}
          role="menu"
          aria-label={label}
          onKeyDown={onKeyDown}
          onClick={(e) => (e.target as HTMLElement).closest('[role="menuitem"]') && setOpen(false)}
          className={cn(
            "absolute top-full z-[var(--z-overlay)] mt-1.5 min-w-52 rounded-[var(--radius-md)] border border-line bg-surface p-1 shadow-[var(--shadow-pop)] animate-pop",
            align === "end" ? "right-0" : "left-0",
            className,
          )}
        >
          {children}
        </div>
      ) : null}
    </div>
  );
}

const itemCls =
  "flex min-h-9 w-full items-center gap-2.5 rounded-[8px] px-2.5 text-left text-body text-text outline-none hover:bg-surface-2 focus-visible:bg-surface-2 [&_svg]:size-4 [&_svg]:text-muted";

export function MenuItem({ onSelect, href, children, danger }: { onSelect?: () => void; href?: string; children: React.ReactNode; danger?: boolean }) {
  if (href) {
    return (
      <Link role="menuitem" href={href} className={cn(itemCls, danger && "text-bad")} tabIndex={-1}>
        {children}
      </Link>
    );
  }
  return (
    <button role="menuitem" type="button" tabIndex={-1} onClick={onSelect} className={cn(itemCls, danger && "text-bad [&_svg]:text-bad")}>
      {children}
    </button>
  );
}

export function MenuLabel({ children }: { children: React.ReactNode }) {
  return <div className="px-2.5 pb-1 pt-2 text-caption text-faint">{children}</div>;
}

export function MenuSeparator() {
  return <div role="separator" className="my-1 h-px bg-line" />;
}

/** Keyboard shortcut hint. */
export function Kbd({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <kbd className={cn("inline-flex h-5 min-w-5 items-center justify-center rounded border border-line bg-surface-2 px-1 font-sans text-[11px] font-medium text-muted", className)}>
      {children}
    </kbd>
  );
}
