"use client";
import * as React from "react";
import { cn } from "@/lib/utils/cn";

export interface SparkPoint {
  label: string;
  value: number | null;
}

/**
 * Inline trend line for stat tiles. Missing values break the line (a gap,
 * never a dip to zero). History is drawn in the recessive spark colour; the
 * latest point carries the accent. Hover/focus reveals the value under the
 * pointer, and the accessible name summarises the range.
 */
export function Sparkline({
  points,
  height = 32,
  className,
  format = (v) => String(v),
  label,
  color = "var(--accent)",
}: {
  points: SparkPoint[];
  height?: number;
  className?: string;
  format?: (v: number) => string;
  label: string;
  color?: string;
}) {
  const [hover, setHover] = React.useState<number | null>(null);
  const ref = React.useRef<SVGSVGElement>(null);
  const values = points.map((p) => p.value).filter((v): v is number => v !== null && Number.isFinite(v));
  if (values.length < 2) return null;

  const W = 100;
  const H = height;
  const pad = 3;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const n = points.length;
  const x = (i: number) => (n === 1 ? W / 2 : (i / (n - 1)) * W);
  const y = (v: number) => pad + (1 - (v - min) / span) * (H - pad * 2);

  // Build path segments that break across nulls.
  let d = "";
  let pen = false;
  points.forEach((p, i) => {
    if (p.value === null || !Number.isFinite(p.value)) {
      pen = false;
      return;
    }
    d += `${pen ? "L" : "M"}${x(i).toFixed(2)},${y(p.value).toFixed(2)}`;
    pen = true;
  });

  const lastIdx = (() => {
    for (let i = n - 1; i >= 0; i--) if (points[i].value !== null) return i;
    return -1;
  })();
  const shown = hover ?? lastIdx;
  const shownPoint = points[shown];

  const onMove = (e: React.PointerEvent) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const i = Math.round(((e.clientX - r.left) / r.width) * (n - 1));
    setHover(Math.max(0, Math.min(n - 1, i)));
  };

  const summary = `${label}: ${values.length} of ${n} days logged, range ${format(min)} to ${format(max)}${lastIdx >= 0 ? `, latest ${format(points[lastIdx].value as number)} on ${points[lastIdx].label}` : ""}.`;

  return (
    <div className={cn("relative", className)}>
      <svg
        ref={ref}
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        className="block h-full w-full overflow-visible"
        style={{ height }}
        role="img"
        aria-label={summary}
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
      >
        <path d={d} fill="none" stroke="var(--spark)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
        {hover !== null ? (
          <line x1={x(hover)} x2={x(hover)} y1={0} y2={H} stroke="var(--line-strong)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        ) : null}
        {shownPoint && shownPoint.value !== null ? (
          <circle cx={x(shown)} cy={y(shownPoint.value)} r={2.6} fill={color} stroke="var(--surface)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
        ) : null}
      </svg>
      {hover !== null && shownPoint ? (
        <div
          className="pointer-events-none absolute -top-7 z-10 -translate-x-1/2 whitespace-nowrap rounded-md border border-line bg-surface px-1.5 py-0.5 text-caption tabular text-text shadow-[var(--shadow-pop)]"
          style={{ left: `${(x(hover) / W) * 100}%` }}
          aria-hidden
        >
          <span className="text-muted">{shownPoint.label}</span> {shownPoint.value === null ? "not logged" : format(shownPoint.value)}
        </div>
      ) : null}
    </div>
  );
}
