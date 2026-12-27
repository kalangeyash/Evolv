"use client";
import * as React from "react";
import { usePersonalData } from "@/hooks/use-v3";
import { runEngine } from "@/lib/intelligence/engine";
import { discoverPatterns, type PatternFinding } from "@/lib/patterns/patterns";
import { buildHypotheses } from "@/lib/patterns/hypotheses";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Callout, EmptyState, SkeletonPage } from "@/components/ui/feedback";
import { Segmented } from "@/components/ui/segmented";
import { InsightCard } from "@/components/v3/insight-card";
import { formatDay } from "@/lib/utils/dates";
import { ResponsiveContainer, ScatterChart, Scatter, XAxis, YAxis, CartesianGrid, Tooltip } from "recharts";
import { ChartFrame } from "@/components/ui/chart";
import { ChartOrTable } from "@/components/ui/chart-or-table";
import { fmt } from "@/lib/utils/format";

const CATEGORIES = ["all", "nutrition", "training", "body", "activity", "sleep", "recovery", "logging", "goals"] as const;

export function InsightsView() {
  const data = usePersonalData(180);
  const [cat, setCat] = React.useState<(typeof CATEGORIES)[number]>("all");
  const insights = React.useMemo(() => (data ? runEngine(data.engine) : []), [data]);
  const patterns = React.useMemo(() => (data ? discoverPatterns(buildHypotheses(data.assistant, data.recovery)) : []), [data]);
  if (!data) return <SkeletonPage />;
  const shown = insights.filter((i) => cat === "all" || i.category === cat);
  const found = patterns.filter((p) => p.tier !== "insufficient");
  const waiting = patterns.filter((p) => p.tier === "insufficient");

  return (
    <div className="space-y-5">
      <PageHeader title="Personal insights" description="Rules applied to your own records. Each one shows its evidence, method and limits; nothing here is a medical judgement." />
      <Segmented label="Category" value={cat} onChange={setCat} options={CATEGORIES.map((c) => ({ value: c, label: c === "all" ? "All" : c[0].toUpperCase() + c.slice(1) }))} />
      {shown.length ? <div className="space-y-2">{shown.map((i) => <InsightCard key={i.id} insight={i} />)}</div> : (
        <EmptyState title="No insights yet" body="Insights appear once there is enough logged data to support them (usually 5–14 days). Dismissed and snoozed insights are hidden." />
      )}

      <Card>
        <CardHeader title="Patterns in your data" description="Pre-declared relationships, tested together with a false-discovery correction. Associations, not causes." />
        <CardBody className="space-y-3">
          {found.length ? found.map((f) => <PatternRow key={f.id} f={f} />) : <p className="text-[13px] text-muted">No pattern is supported by your data yet.</p>}
          {waiting.length ? (
            <Callout title="Not enough data yet">
              <ul className="list-disc pl-4">{waiting.map((w) => <li key={w.id}><span className="font-medium">{w.title}:</span> {w.summary}</li>)}</ul>
            </Callout>
          ) : null}
        </CardBody>
      </Card>
    </div>
  );
}

function PatternRow({ f }: { f: PatternFinding }) {
  const [open, setOpen] = React.useState(false);
  return (
    <div className="rounded-[10px] border border-line p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-[14px] font-semibold">{f.title}</h3>
        <Badge tone={f.tier === "reliable" ? "good" : "warn"}>{f.tier}</Badge>
        <span className="text-[12px] text-muted">{f.n} days{f.dateRange ? `, ${formatDay(f.dateRange.start, "d MMM")} – ${formatDay(f.dateRange.end, "d MMM yyyy")}` : ""}</span>
      </div>
      <p className="mt-1 text-[13px]">{f.summary}</p>
      <Button size="sm" variant="ghost" className="mt-1" aria-expanded={open} onClick={() => setOpen((v) => !v)}>{open ? "Hide details" : "Show chart and limitations"}</Button>
      {open ? (
        <div className="mt-2 space-y-2">
          <ChartOrTable label={f.title} hasData={f.points.length > 0} emptyText="No paired days." table={{ columns: ["Date", "X", "Y"], rows: f.points.map((p) => [p.date, fmt(p.x, { decimals: 1 }), fmt(p.y, { decimals: 1 })]) }}>
            <ChartFrame height={200}>
              <ResponsiveContainer>
                <ScatterChart margin={{ top: 8, right: 8, bottom: 8, left: -8 }}>
                  <CartesianGrid />
                  <XAxis type="number" dataKey="x" name="x" axisLine={false} tickLine={false} tickFormatter={(v) => fmt(v)} />
                  <YAxis type="number" dataKey="y" name="y" axisLine={false} tickLine={false} width={48} tickFormatter={(v) => fmt(v)} />
                  <Tooltip cursor={{ strokeDasharray: "3 3" }} />
                  <Scatter data={f.points} fill="var(--accent)" />
                </ScatterChart>
              </ResponsiveContainer>
            </ChartFrame>
          </ChartOrTable>
          <ul className="list-disc pl-5 text-[12.5px] text-muted">
            {[...f.limitations, ...f.alternatives.map((a) => `Alternative explanation: ${a}`)].map((l) => <li key={l}>{l}</li>)}
            <li>Spearman ρ {f.spearman}, Pearson r {f.pearson}, q = {f.q?.toFixed(3)}.</li>
          </ul>
        </div>
      ) : null}
    </div>
  );
}
