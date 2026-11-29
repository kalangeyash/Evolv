"use client";
import * as React from "react";
import { Info } from "lucide-react";
import { cn } from "@/lib/utils/cn";

/**
 * Lightweight tooltip for explanations (how a metric is calculated, what an
 * estimate means). Opens on hover and keyboard focus, closes on Escape, and is
 * linked with aria-describedby. On touch devices a tap toggles it. Content is
 * supplementary: nothing essential lives only in a tooltip.
 */
export function Tooltip({
  content,
  children,
  side = "top",
  className,
}: {
  content: React.ReactNode;
  children: React.ReactElement<React.HTMLAttributes<HTMLElement>>;
  side?: "top" | "bottom";
  className?: string;
}) {
  const id = React.useId();
  const [open, setOpen] = React.useState(false);
  const child = React.Children.only(children);
  const trigger = React.cloneElement(child, {
    "aria-describedby": open ? id : undefined,
    onMouseEnter: (e: React.MouseEvent<HTMLElement>) => (child.props.onMouseEnter?.(e), setOpen(true)),
    onMouseLeave: (e: React.MouseEvent<HTMLElement>) => (child.props.onMouseLeave?.(e), setOpen(false)),
    onFocus: (e: React.FocusEvent<HTMLElement>) => (child.props.onFocus?.(e), setOpen(true)),
    onBlur: (e: React.FocusEvent<HTMLElement>) => (child.props.onBlur?.(e), setOpen(false)),
    onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => (child.props.onKeyDown?.(e), e.key === "Escape" && setOpen(false)),
  } as React.HTMLAttributes<HTMLElement>);
  return (
    <span className={cn("relative inline-flex", className)}>
      {trigger}
      {open ? (
        <span
          role="tooltip"
          id={id}
          className={cn(
            "pointer-events-none absolute left-1/2 z-[var(--z-toast)] w-max max-w-[260px] -translate-x-1/2 rounded-[var(--radius-md)] border border-line bg-surface px-2.5 py-1.5 text-small font-normal leading-snug text-text shadow-[var(--shadow-pop)] animate-pop",
            side === "top" ? "bottom-full mb-1.5" : "top-full mt-1.5",
          )}
        >
          {content}
        </span>
      ) : null}
    </span>
  );
}

/** A small (i) button that explains a figure. */
export function InfoTip({ children, label = "How this is calculated" }: { children: React.ReactNode; label?: string }) {
  return (
    <Tooltip content={children}>
      <button type="button" aria-label={label} className="inline-flex size-5 items-center justify-center rounded-full text-faint hover:text-text">
        <Info className="size-3.5" aria-hidden />
      </button>
    </Tooltip>
  );
}
