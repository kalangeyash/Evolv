"use client";
import * as React from "react";
import * as D from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { cn } from "@/lib/utils/cn";

/**
 * Sheet: a dialog anchored to an edge. `bottom` is the mobile action sheet
 * (quick add, More menu, filters); `left` is the mobile navigation drawer;
 * `right` is a desktop context panel (record detail, drill-downs).
 * Built on Radix Dialog, so focus trapping, Escape and screen-reader
 * semantics come for free.
 */
export const Sheet = D.Root;
export const SheetTrigger = D.Trigger;
export const SheetClose = D.Close;

export function SheetContent({
  side = "bottom",
  title,
  description,
  hideTitle,
  children,
  className,
  footer,
  onEscapeKeyDown,
}: {
  side?: "bottom" | "left" | "right";
  title: React.ReactNode;
  description?: React.ReactNode;
  hideTitle?: boolean;
  children: React.ReactNode;
  className?: string;
  footer?: React.ReactNode;
  /** Call preventDefault to keep the sheet open, e.g. while something inside it is full screen. */
  onEscapeKeyDown?: (e: KeyboardEvent) => void;
}) {
  return (
    <D.Portal>
      <D.Overlay className="fixed inset-0 z-[var(--z-overlay)] bg-black/55 data-[state=open]:animate-fade" />
      <D.Content
        onEscapeKeyDown={onEscapeKeyDown}
        className={cn(
          "fixed z-[var(--z-overlay)] flex flex-col border-line bg-surface shadow-[var(--shadow-pop)] focus:outline-none",
          side === "bottom" && "inset-x-0 bottom-0 max-h-[88dvh] rounded-t-[var(--radius-xl)] border-t data-[state=open]:animate-sheet-up",
          side === "left" && "inset-y-0 left-0 w-[min(86vw,320px)] border-r pt-[env(safe-area-inset-top)] data-[state=open]:animate-sheet-left",
          side === "right" && "inset-y-0 right-0 w-full border-l pt-[env(safe-area-inset-top)] data-[state=open]:animate-fade sm:max-w-md",
          className,
        )}
      >
        {side === "bottom" ? <div className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-line-strong" aria-hidden /> : null}
        <div className={cn("flex items-start justify-between gap-4 px-5 pb-3 pt-3", hideTitle && "sr-only")}>
          <div className="min-w-0">
            <D.Title className="font-display text-title font-semibold">{title}</D.Title>
            {description ? (
              <D.Description className="mt-0.5 text-small text-muted">{description}</D.Description>
            ) : (
              <D.Description className="sr-only">{typeof title === "string" ? title : "Panel"}</D.Description>
            )}
          </div>
          <D.Close className="-mr-1 flex size-9 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-text" aria-label="Close">
            <X className="size-5" />
          </D.Close>
        </div>
        <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-5 pb-5">{children}</div>
        {footer ? <div className="border-t border-line px-5 py-3 safe-bottom">{footer}</div> : <div className="safe-bottom" />}
      </D.Content>
    </D.Portal>
  );
}
