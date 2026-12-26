"use client";
import * as React from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Info, ThumbsUp, X, Clock, EyeOff } from "lucide-react";
import type { EngineInsight } from "@/lib/intelligence/engine";
import { giveInsightFeedback } from "@/lib/db/repos-v3";
import { useAction } from "@/hooks/use-action";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { shiftDate, todayISO, formatDay } from "@/lib/utils/dates";
import { cn } from "@/lib/utils/cn";

const TONE_ICON = { attention: AlertTriangle, positive: CheckCircle2, neutral: Info } as const;
const CONF_TONE = { high: "good", medium: "accent", low: "warn" } as const;

/** One explainable insight: observation, evidence, method and limitations, with feedback controls. */
export function InsightCard({ insight, feedback = true }: { insight: EngineInsight; feedback?: boolean }) {
  const [open, setOpen] = React.useState(false);
  const { run, busy } = useAction();
  const Icon = TONE_ICON[insight.tone];
  const send = (kind: "dismissed" | "snoozed" | "helpful" | "irrelevant", label: string) =>
    run(() => giveInsightFeedback(insight.key, insight.fingerprint, kind, kind === "snoozed" ? shiftDate(todayISO(), 7) : null), label);
  const id = `insight-${insight.id}`;
  return (
    <article className="rounded-[12px] border border-line bg-surface p-4" aria-labelledby={`${id}-t`}>
      <div className="flex items-start gap-2.5">
        <Icon className={cn("mt-0.5 size-4 shrink-0", insight.tone === "attention" ? "text-warn" : insight.tone === "positive" ? "text-good" : "text-muted")} aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h3 id={`${id}-t`} className="text-[14px] font-semibold text-text">{insight.title}</h3>
            <Badge tone={CONF_TONE[insight.confidence]}>{insight.confidence} confidence</Badge>
            <Badge tone="outline">{insight.category}</Badge>
          </div>
          <p className="mt-1 text-[13px] text-text">{insight.observation}</p>
          {insight.action ? <p className="mt-1.5 text-[13px] text-muted"><span className="font-medium text-text">Consider: </span>{insight.action}</p> : null}
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <Button size="sm" variant="ghost" aria-expanded={open} aria-controls={`${id}-d`} onClick={() => setOpen((v) => !v)}>
              {open ? "Hide calculation" : "Inspect calculation"}
            </Button>
            {insight.links.map((l) => (
              <Button key={l.href} size="sm" variant="ghost" asChild><Link href={l.href}>{l.label}</Link></Button>
            ))}
            {feedback ? (
              <span className="ml-auto flex flex-wrap gap-1">
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => send("helpful", "Thanks — noted as helpful.")} aria-label="Mark helpful"><ThumbsUp /></Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => send("snoozed", "Snoozed for 7 days.")} aria-label="Snooze for 7 days"><Clock /></Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => send("irrelevant", "Hidden for 30 days.")} aria-label="Not relevant to me"><EyeOff /></Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => send("dismissed", "Dismissed until the evidence changes.")} aria-label="Dismiss"><X /></Button>
              </span>
            ) : null}
          </div>
          {open ? (
            <dl id={`${id}-d`} className="mt-2 grid gap-1.5 rounded-[10px] bg-surface-2 p-3 text-[12.5px] text-muted sm:grid-cols-[9rem_1fr]">
              <dt className="font-medium text-text">Evidence</dt><dd>{insight.evidence.join(" · ")}</dd>
              <dt className="font-medium text-text">Method</dt><dd>{insight.method}</dd>
              <dt className="font-medium text-text">Sample</dt><dd>{insight.sampleSize ?? "—"}{insight.dateRange ? `, ${formatDay(insight.dateRange.start, "d MMM yyyy")} – ${formatDay(insight.dateRange.end, "d MMM yyyy")}` : ""}</dd>
              <dt className="font-medium text-text">Data quality</dt><dd>{insight.dataQuality}</dd>
              <dt className="font-medium text-text">Interpretation</dt><dd>{insight.interpretation}</dd>
              {insight.limitations.length ? (<><dt className="font-medium text-text">Limitations</dt><dd><ul className="list-disc pl-4">{insight.limitations.map((l) => <li key={l}>{l}</li>)}</ul></dd></>) : null}
            </dl>
          ) : null}
        </div>
      </div>
    </article>
  );
}
