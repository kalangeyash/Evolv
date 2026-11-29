"use client";
import * as React from "react";
import Link from "next/link";
import { ArrowDownRight, ArrowRight, ArrowUpRight, CheckCircle2, ChevronRight, CircleAlert } from "lucide-react";
import { change, changeTone, targetProgress, type TargetMode } from "@/lib/analytics/metric";
import { fmt } from "@/lib/utils/format";
import { cn } from "@/lib/utils/cn";
import { ProgressBar } from "./progress";
import { Sparkline, type SparkPoint } from "./sparkline";

export interface MetricCardProps {
  label: string;
  value: number | null | undefined;
  unit?: string;
  decimals?: 0 | 1;
  /** Series colour dot, for identity only. Text never takes this colour. */
  color?: string;
  target?: number | null;
  targetMode?: TargetMode;
  tolerancePct?: number;
  /** Comparison value and what it is (e.g. "yesterday", "last week's average"). */
  compare?: { value: number | null | undefined; label: string; goodDirection?: "up" | "down" | "none" };
  /** Context under the figure: sample size, date range, provenance. */
  sub?: React.ReactNode;
  trend?: SparkPoint[];
  /** Drill-down destination. The whole card becomes a link. */
  href?: string;
  /** Extra element in the header row (e.g. an estimate badge). */
  badge?: React.ReactNode;
  size?: "md" | "lg";
  className?: string;
}

/**
 * The standard stat tile: label, figure, target with remaining amount and
 * completion, change against a named period, a trend, and sample context.
 * A missing value renders as "Not logged", never as 0.
 */
export function MetricCard({
  label,
  value,
  unit,
  decimals = 0,
  color,
  target,
  targetMode = "atLeast",
  tolerancePct = 5,
  compare,
  sub,
  trend,
  href,
  badge,
  size = "md",
  className,
}: MetricCardProps) {
  const v = value ?? null;
  const p = target !== undefined ? targetProgress(v, target, targetMode, tolerancePct) : null;
  const c = compare ? change(v, compare.value ?? null) : null;
  const tone = changeTone(c, compare?.goodDirection ?? "none");
  const f = (n: number) => fmt(n, { decimals });

  const body = (
    <>
      <div className="flex items-start justify-between gap-2">
        <p className="flex min-w-0 items-center gap-1.5 text-small font-medium text-muted">
          {color ? <span className="size-2 shrink-0 rounded-full" style={{ background: color }} aria-hidden /> : null}
          <span className="truncate">{label}</span>
        </p>
        <div className="flex shrink-0 items-center gap-1">
          {badge}
          {p ? <StatusChip status={p.status} mode={targetMode} /> : null}
          {href ? <ChevronRight className="size-4 text-faint transition-transform group-hover:translate-x-0.5" aria-hidden /> : null}
        </div>
      </div>

      <p className={cn("mt-1.5 font-display font-semibold tabular text-text", size === "lg" ? "text-hero" : "text-metric")}>
        {v === null ? (
          <span className="text-h2 font-medium text-faint">Not logged</span>
        ) : (
          <>
            {f(v)}
            {unit ? <span className="ml-1 font-sans text-body font-normal text-muted">{unit}</span> : null}
            {p?.target !== null && p?.target !== undefined ? (
              <span className="ml-1.5 font-sans text-body font-normal text-faint">/ {f(p.target)}</span>
            ) : null}
          </>
        )}
      </p>

      {p && p.target !== null ? (
        <div className="mt-2.5">
          <ProgressBar value={v} target={p.target} color={color ?? "var(--accent)"} label={`${label} against target`} />
          <p className="mt-1.5 flex items-center justify-between gap-2 text-small text-muted">
            <span className="tabular">{remainingText(p.remaining, targetMode, unit, f, v === null)}</span>
            {p.percent !== null ? <span className="tabular text-faint">{Math.round(p.percent)}%</span> : null}
          </p>
        </div>
      ) : null}

      {compare ? (
        <p className="mt-1.5 flex items-center gap-1 text-small">
          {c ? (
            <>
              <DeltaIcon direction={c.direction} className={toneClass(tone)} />
              <span className={cn("tabular font-medium", toneClass(tone))}>
                {c.direction === "flat" ? "No change" : `${c.diff > 0 ? "+" : "−"}${f(Math.abs(c.diff))}${unit ? ` ${unit}` : ""}`}
              </span>
              <span className="text-faint">vs {compare.label}</span>
            </>
          ) : (
            <span className="text-faint">No {compare.label} value to compare</span>
          )}
        </p>
      ) : null}

      {trend ? <Sparkline className="mt-3" points={trend} label={`${label} trend`} format={(n) => `${f(n)}${unit ? ` ${unit}` : ""}`} color={color} /> : null}
      {sub ? <div className="mt-2 text-caption text-faint">{sub}</div> : null}
    </>
  );

  const cls = cn(
    "group block min-w-0 rounded-[var(--radius-lg)] border border-line bg-surface p-4 shadow-[var(--shadow-card)]",
    href && "hover-lift focus-visible:border-accent-text",
    className,
  );
  return href ? (
    <Link href={href} className={cls} aria-label={`${label}: open details`}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

function remainingText(remaining: number | null, mode: TargetMode, unit: string | undefined, f: (n: number) => string, missing: boolean) {
  if (missing || remaining === null) return "Nothing logged yet";
  const u = unit ? ` ${unit}` : "";
  if (mode === "atMost") return remaining >= 0 ? `${f(remaining)}${u} under limit` : `${f(-remaining)}${u} over limit`;
  if (remaining > 0) return mode === "near" ? `${f(remaining)}${u} remaining` : `${f(remaining)}${u} to go`;
  if (remaining === 0) return "Exactly on target";
  return `${f(-remaining)}${u} ${mode === "near" ? "over" : "past target"}`;
}

function StatusChip({ status, mode }: { status: ReturnType<typeof targetProgress>["status"]; mode: TargetMode }) {
  const map: Partial<Record<typeof status, { text: string; good: boolean }>> = {
    met: { text: "Met", good: true },
    within: { text: mode === "atMost" ? "Within" : "On target", good: true },
    over: { text: mode === "atMost" ? "Over limit" : "Above", good: false },
    ...(mode === "near" ? { under: { text: "Below", good: false } } : {}),
  };
  const s = map[status];
  if (!s) return null;
  const Icon = s.good ? CheckCircle2 : CircleAlert;
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-caption font-medium", s.good ? "bg-good-bg text-good" : "bg-warn-bg text-warn")}>
      <Icon className="size-3" aria-hidden />
      {s.text}
    </span>
  );
}

function DeltaIcon({ direction, className }: { direction: "up" | "down" | "flat"; className?: string }) {
  const Icon = direction === "up" ? ArrowUpRight : direction === "down" ? ArrowDownRight : ArrowRight;
  return <Icon className={cn("size-3.5", className)} aria-hidden />;
}

function toneClass(t: "good" | "bad" | "neutral") {
  return t === "good" ? "text-good" : t === "bad" ? "text-warn" : "text-muted";
}

/** Responsive grid of metric cards: 2 columns on phones, up to 4 on desktop. */
export function MetricGrid({ children, className, cols = 4 }: { children: React.ReactNode; className?: string; cols?: 2 | 3 | 4 }) {
  return (
    <div
      className={cn(
        "grid grid-cols-1 gap-3 min-[380px]:grid-cols-2",
        cols >= 3 && "lg:grid-cols-3",
        cols === 4 && "xl:grid-cols-4",
        className,
      )}
    >
      {children}
    </div>
  );
}
