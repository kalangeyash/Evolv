"use client";
import * as React from "react";
import Link from "next/link";
import { formatDistanceToNowStrict } from "date-fns";
import { AlertTriangle, BadgeCheck, Camera, CheckCircle2, Clock, Info, PencilLine, RotateCw, XCircle } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import type { RecordSource } from "@/lib/db/types";
import { isVerified, METHOD_DESCRIPTION, METHOD_LABEL, type EstimationMethod } from "@/lib/analytics/provenance";
import { Badge } from "./badge";

export function EmptyState({
  icon,
  title,
  body,
  action,
  className,
}: {
  icon?: React.ReactNode;
  title: string;
  body?: React.ReactNode;
  action?: { label: string; href?: string; onClick?: () => void };
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center justify-center rounded-[var(--radius-lg)] border border-dashed border-line px-6 py-10 text-center", className)}>
      {icon ? <div className="mb-3 text-faint [&_svg]:size-6">{icon}</div> : null}
      <p className="font-medium text-text">{title}</p>
      {body ? <p className="mt-1 max-w-sm text-[13px] text-muted">{body}</p> : null}
      {action ? (
        action.href ? (
          <Link href={action.href} className="mt-4 inline-flex h-9 items-center rounded-[10px] bg-accent px-4 text-sm font-semibold text-accent-ink hover:bg-accent-strong">
            {action.label}
          </Link>
        ) : (
          <button type="button" onClick={action.onClick} className="mt-4 inline-flex h-9 items-center rounded-[10px] bg-accent px-4 text-sm font-semibold text-accent-ink hover:bg-accent-strong">
            {action.label}
          </button>
        )
      ) : null}
    </div>
  );
}

export function Skeleton({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return <div aria-hidden className={cn("animate-pulse rounded-[10px] bg-surface-3", className)} style={style} />;
}

export function LoadingBlock({ label = "Loading", className }: { label?: string; className?: string }) {
  return (
    <div role="status" aria-label={label} className={cn("space-y-3", className)}>
      <Skeleton className="h-6 w-40" />
      <Skeleton className="h-28 w-full" />
      <Skeleton className="h-28 w-full" />
    </div>
  );
}

const ICONS = { info: Info, good: CheckCircle2, warn: AlertTriangle, bad: XCircle };
const TONES = {
  info: "border-line bg-surface-2 text-muted",
  good: "border-transparent bg-good-bg text-good",
  warn: "border-transparent bg-warn-bg text-warn",
  bad: "border-transparent bg-bad-bg text-bad",
};

/** Inline message. Status is always conveyed by icon + text, never colour alone. */
export function Callout({ tone = "info", title, children, className }: { tone?: keyof typeof ICONS; title?: React.ReactNode; children?: React.ReactNode; className?: string }) {
  const Icon = ICONS[tone];
  return (
    <div role={tone === "bad" ? "alert" : undefined} className={cn("flex gap-2.5 rounded-[10px] border px-3.5 py-2.5 text-[13px]", TONES[tone], className)}>
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0">
        {title ? <p className="font-semibold">{title}</p> : null}
        {children ? <div className={cn(title ? "mt-0.5" : "", "text-text/85 [&_p+p]:mt-1")}>{children}</div> : null}
      </div>
    </div>
  );
}

const SOURCE_LABEL: Record<RecordSource, string> = {
  import: "Imported",
  manual: "Manual",
  profile: "Profile",
  backup: "Restored",
  apple_health: "Apple Health",
};

/** Provenance chip shown wherever a record's origin matters. */
export function SourceBadge({ source, corrected }: { source: RecordSource; corrected?: boolean }) {
  if (corrected) return <Badge tone="warn" title="Imported, then corrected by you">Corrected</Badge>;
  return (
    <Badge tone={source === "manual" ? "outline" : source === "apple_health" ? "accent" : "neutral"} title={source === "apple_health" ? "Source: Apple Health, synced by the EVOLV iPhone app. Read-only in EVOLV." : `Source: ${SOURCE_LABEL[source]}`}>
      {SOURCE_LABEL[source]}
    </Badge>
  );
}

export function EstimateBadge({ label = "Estimate" }: { label?: string }) {
  return (
    <Badge tone="outline" title="This value is estimated, not measured">
      {label}
    </Badge>
  );
}

/** How a nutrition value was obtained. Estimates are visibly distinct from verified values. */
export function ConfidenceBadge({ method }: { method: EstimationMethod }) {
  const verified = isVerified(method);
  const Icon = verified ? BadgeCheck : method === "photo" ? Camera : PencilLine;
  return (
    <Badge tone={verified ? "good" : "outline"} title={METHOD_DESCRIPTION[method]}>
      <Icon aria-hidden />
      {METHOD_LABEL[method]}
    </Badge>
  );
}

/** A failed load, with a retry. Says what failed and that nothing was lost. */
export function ErrorState({
  title = "This section could not load",
  error,
  onRetry,
  className,
}: {
  title?: string;
  error?: unknown;
  onRetry?: () => void;
  className?: string;
}) {
  const detail = error instanceof Error ? error.message : typeof error === "string" ? error : null;
  return (
    <div role="alert" className={cn("flex flex-col items-center justify-center rounded-[var(--radius-lg)] border border-line bg-surface px-6 py-8 text-center", className)}>
      <XCircle className="mb-2 size-6 text-bad" aria-hidden />
      <p className="font-medium text-text">{title}</p>
      <p className="mt-1 max-w-sm text-small text-muted">Your saved records are not affected. Check your connection and try again.</p>
      {detail ? <p className="mt-2 max-w-sm rounded-md bg-surface-2 px-2 py-1 text-caption text-faint">{detail}</p> : null}
      {onRetry ? (
        <button type="button" onClick={onRetry} className="mt-4 inline-flex h-9 items-center gap-2 rounded-[var(--radius-md)] border border-line px-4 text-sm font-medium text-text hover:bg-surface-2">
          <RotateCw className="size-4" aria-hidden />
          Try again
        </button>
      ) : null}
    </div>
  );
}

/** "Updated 4 min ago". Re-renders each minute; the exact time is in the title. */
export function Freshness({ at, prefix = "Updated", className }: { at: string | null | undefined; prefix?: string; className?: string }) {
  const [, tick] = React.useReducer((x: number) => x + 1, 0);
  React.useEffect(() => {
    const t = window.setInterval(tick, 60_000);
    return () => window.clearInterval(t);
  }, []);
  if (!at) return null;
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return null;
  return (
    <time dateTime={at} title={d.toLocaleString()} className={cn("inline-flex items-center gap-1 text-caption text-faint", className)}>
      <Clock className="size-3" aria-hidden />
      {prefix} {formatDistanceToNowStrict(d, { addSuffix: true })}
    </time>
  );
}

export function SkeletonMetricGrid({ count = 4 }: { count?: number }) {
  return (
    <div role="status" aria-label="Loading metrics" className="grid grid-cols-1 gap-3 min-[380px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="rounded-[var(--radius-lg)] border border-line bg-surface p-4">
          <Skeleton className="h-3.5 w-24" />
          <Skeleton className="mt-3 h-8 w-32" />
          <Skeleton className="mt-3 h-2 w-full rounded-full" />
          <Skeleton className="mt-2 h-3 w-20" />
        </div>
      ))}
    </div>
  );
}

export function SkeletonChart({ height = 220 }: { height?: number }) {
  return (
    <div role="status" aria-label="Loading chart" className="rounded-[var(--radius-lg)] border border-line bg-surface p-5">
      <Skeleton className="h-4 w-40" />
      <Skeleton className="mt-1.5 h-3 w-56" />
      <Skeleton className="mt-4 w-full" style={{ height }} />
    </div>
  );
}

/** Full-page loading layout: header, KPI row, two charts. */
export function SkeletonPage() {
  return (
    <div role="status" aria-label="Loading" className="space-y-6">
      <div>
        <Skeleton className="h-8 w-56" />
        <Skeleton className="mt-2 h-4 w-80 max-w-full" />
      </div>
      <SkeletonMetricGrid />
      <div className="grid gap-4 lg:grid-cols-2">
        <SkeletonChart />
        <SkeletonChart />
      </div>
    </div>
  );
}
