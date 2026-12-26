"use client";
import * as React from "react";
import Link from "next/link";
import { usePersonalData } from "@/hooks/use-v3";
import { COMPONENT_LABEL, recoveryIndicator } from "@/lib/recovery/recovery";
import { formatClock, summarizeNights } from "@/lib/recovery/sleep-insights";
import { shiftDate, formatDay } from "@/lib/utils/dates";
import { fmt } from "@/lib/utils/format";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Callout, SkeletonPage } from "@/components/ui/feedback";
import { Stat } from "@/components/ui/stat";
import { DailyBars } from "@/components/charts/daily-bars";

const BAND: Record<string, string> = { "above-usual": "Above your usual", typical: "Typical for you", "below-usual": "Below your usual", insufficient: "Not enough data" };

export function RecoveryView() {
  const data = usePersonalData(120);
  if (!data) return <SkeletonPage />;
  const r = recoveryIndicator(data.recovery, data.today);
  const last28 = data.recovery.filter((d) => d.date > shiftDate(data.today, -28));
  const trend = last28.map((d) => ({ date: d.date, value: recoveryIndicator(data.recovery, d.date).score }));
  const nights = data.nights.filter((n) => n.date > shiftDate(data.today, -28));
  const s = summarizeNights(nights);

  return (
    <div className="space-y-5">
      <PageHeader title="Recovery" description="Your signals compared with your own recent baseline. An optional summary, not a medical or physiological measurement." />
      <Card>
        <CardHeader title={BAND[r.band]} description={r.score === null ? "Needs at least two signals with a baseline." : `${r.score}/100, where 50 is a typical day for you · ${r.confidence} confidence`} />
        <CardBody className="space-y-3">
          {r.components.length ? (
            <ul className="divide-y divide-line/60">
              {r.components.map((c) => (
                <li key={c.key} className="flex flex-wrap items-center justify-between gap-2 py-2 text-[13.5px]">
                  <span className="font-medium">{COMPONENT_LABEL[c.key]}</span>
                  <span className="text-muted">{c.explanation}</span>
                  <Badge tone={c.status === "better" ? "good" : c.status === "worse" ? "warn" : "neutral"}>{c.status === "better" ? "better than usual" : c.status === "worse" ? "worse than usual" : "typical"}</Badge>
                </li>
              ))}
            </ul>
          ) : null}
          {r.missing.length ? (
            <Callout title="Missing inputs">
              <ul className="list-disc pl-4">{r.missing.map((m) => <li key={m.key}>{COMPONENT_LABEL[m.key]}: {m.reason}</li>)}</ul>
              <p className="mt-1">Energy and soreness come from <Link href="/sleep/" className="underline">wellness check-ins</Link>; resting heart rate and HRV from Apple Health.</p>
            </Callout>
          ) : null}
          <p className="text-[12px] text-muted">{r.method} {r.disclaimer}</p>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Last 28 days" />
        <CardBody><DailyBars name="Recovery score" unit="/100" color="var(--accent)" target={50} data={trend} /></CardBody>
      </Card>

      <Card>
        <CardHeader title="Sleep, last 28 days" description={nights.length ? `${formatDay(nights[0].date, "d MMM")} – ${formatDay(nights[nights.length - 1].date, "d MMM")}` : undefined} />
        <CardBody>
          {s.nights ? (
            <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-6">
              <Stat label="Average asleep" value={s.avgAsleepMin === null ? "—" : fmt(s.avgAsleepMin / 60, { decimals: 1 })} unit="h" sub={`${s.nights} nights`} />
              <Stat label="Bedtime" value={formatClock(s.avgBedtimeMin)} sub={s.bedtimeSdMin !== null ? `±${s.bedtimeSdMin} min` : undefined} />
              <Stat label="Wake time" value={formatClock(s.avgWakeMin)} sub={s.wakeSdMin !== null ? `±${s.wakeSdMin} min` : undefined} />
              <Stat label="Weekdays / weekends" value={`${s.weekdayAvgMin === null ? "—" : fmt(s.weekdayAvgMin / 60, { decimals: 1 })} / ${s.weekendAvgMin === null ? "—" : fmt(s.weekendAvgMin / 60, { decimals: 1 })}`} unit="h" />
              <Stat label="Naps" value={s.napDays} sub={s.avgNapMin ? `avg ${s.avgNapMin} min` : undefined} />
              <Stat label="Stages" value={s.stagePct ? `${s.stagePct.deep}/${s.stagePct.rem}/${s.stagePct.core}` : "—"} unit="%" sub={s.stagePct ? `deep/REM/core, ${s.stagedNights} nights` : "No staged nights"} />
            </div>
          ) : <p className="text-[13px] text-muted">No sleep recorded in the last 28 days.</p>}
        </CardBody>
      </Card>
    </div>
  );
}
