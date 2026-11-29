"use client";
import { cn } from "@/lib/utils/cn";

/** On/off toggle with switch semantics and a visible label. 44px touch target. */
export function Switch({
  checked,
  onChange,
  label,
  description,
  disabled,
  className,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn("flex min-h-11 w-full items-center justify-between gap-4 rounded-[var(--radius-md)] text-left disabled:opacity-50", className)}
    >
      <span className="min-w-0">
        <span className="block text-body font-medium text-text">{label}</span>
        {description ? <span className="mt-0.5 block text-small text-muted">{description}</span> : null}
      </span>
      <span
        aria-hidden
        className={cn(
          "relative h-6 w-10 shrink-0 rounded-full border transition-colors duration-[var(--dur-fast)]",
          checked ? "border-transparent bg-accent" : "border-line-strong bg-surface-3",
        )}
      >
        <span
          className={cn(
            "absolute top-1/2 size-[18px] -translate-y-1/2 rounded-full shadow transition-[left] duration-[var(--dur-base)] ease-[var(--ease-out)]",
            checked ? "left-[19px] bg-accent-ink" : "left-[2px] bg-muted",
          )}
        />
      </span>
    </button>
  );
}
