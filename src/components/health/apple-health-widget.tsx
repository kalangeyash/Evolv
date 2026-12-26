"use client";
import Link from "next/link";
import { HeartPulse } from "lucide-react";
import type { ISODate, WorkoutSession } from "@/lib/db/types";
import { useHealthIntegrations, useHealthMetrics, useHealthSamples, useHealthWorkouts, useTimeZone } from "@/hooks/use-health";
import { dailySampleAverage, healthNutritionForDay, reconcileWorkouts } from "@/lib/health/reconcile";
import { summarizeSleep } from "@/lib/health/sleep";
import { shiftDate } from "@/lib/utils/dates";
import { fmt } from "@/lib/utils/format";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/feedback";
import { ConnectionBadge, LastSyncLine, SyncNowButtons } from "./health-sync";

const hm = (min: number) => `${Math.floor(min / 60)} h ${String(Math.round(min % 60)).padStart(2, "0")} min`;

/**
 * Overview widget: the day's Apple Health measurements that have no other
 * home on the Overview (heart, sleep, workouts recorded by the watch, water)
 * and the real sync status. Steps and rings are in the Activity widget.
 */
export function AppleHealthWidget({ date, sessions }: { date: ISODate; sessions: WorkoutSession[] }) {
  const integrations = useHealthIntegrations();
  const tz = useTimeZone();
  const metrics = useHealthMetrics(date, date);
  const samples = useHealthSamples(["sleep_analysis", "resting_heart_rate", "hrv_sdnn"], shiftDate(date, -1), date);
  const workouts = useHealthWorkouts(date, date);

  if (!integrations || !tz || !metrics || !samples || !workouts) {
    return (
      <Card>
        <CardHeader title="Apple Health" />
        <CardBody>
          <Skeleton className="h-24 w-full" />
        </CardBody>
      </Card>
    );
  }

  if (!integrations.length) {
    return (
      <Card>
        <CardHeader title={<span className="flex items-center gap-2"><HeartPulse className="size-4 text-[var(--r-move)]" aria-hidden />Apple Health</span>} action={<ConnectionBadge integrations={integrations} />} />
        <CardBody className="space-y-3 text-[13.5px]">
          <p className="text-muted">See steps, workouts, sleep, weight and heart data from your iPhone and Apple Watch here, automatically. It needs the EVOLV iPhone app (More → Apple Health), because browsers cannot read Apple Health.</p>
          <Link href="/integrations/" className="font-medium text-accent-text hover:underline">Set up Apple Health</Link>
        </CardBody>
      </Card>
    );
  }

  const m = (k: string) => metrics.find((x) => x.metric === k)?.value ?? null;
  const night = summarizeSleep(samples, tz).find((n) => n.date === date) ?? null;
  const rhr = dailySampleAverage(samples, "resting_heart_rate").get(date)?.value ?? null;
  const hrv = dailySampleAverage(samples, "hrv_sdnn").get(date)?.value ?? null;
  const extra = reconcileWorkouts(sessions.filter((s) => s.date === date), workouts, tz).healthOnly;
  const nutrition = healthNutritionForDay(metrics, date);
  const items: { label: string; value: string }[] = [
    { label: "Sleep", value: night ? hm(night.asleepMin) : "—" },
    { label: "Resting heart rate", value: rhr !== null ? `${fmt(rhr)} bpm` : "—" },
    { label: "Heart rate (avg)", value: m("heart_rate_avg_bpm") !== null ? `${fmt(m("heart_rate_avg_bpm"))} bpm` : "—" },
    { label: "HRV", value: hrv !== null ? `${fmt(hrv)} ms` : "—" },
    { label: "Resting energy", value: m("basal_energy_kcal") !== null ? `${fmt(m("basal_energy_kcal"))} kcal` : "—" },
    { label: "Water", value: nutrition?.waterMl != null ? `${fmt(nutrition.waterMl)} ml` : "—" },
  ];

  return (
    <Card>
      <CardHeader
        title={<span className="flex items-center gap-2"><HeartPulse className="size-4 text-[var(--r-move)]" aria-hidden />Apple Health</span>}
        action={<ConnectionBadge integrations={integrations} />}
      />
      <CardBody className="space-y-4">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-[13px] sm:grid-cols-3">
          {items.map((i) => (
            <div key={i.label}>
              <dt className="text-muted">{i.label}</dt>
              <dd className="tabular font-semibold">{i.value}</dd>
            </div>
          ))}
        </dl>
        {extra.length ? (
          <p className="text-[13px]">
            <span className="text-muted">Workouts from Apple Health: </span>
            {extra.map((w) => `${w.name}${w.durationSec ? ` (${Math.round(w.durationSec / 60)} min)` : ""}`).join(", ")}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
          <LastSyncLine integrations={integrations} />
          <div className="flex flex-wrap gap-2">
            <SyncNowButtons integrations={integrations} compact />
          </div>
        </div>
        <p className="text-[11.5px] text-faint">“—” means Apple Health has no reading for this day, not zero. <Link href="/sleep/" className="text-accent-text hover:underline">Sleep &amp; Recovery</Link> · <Link href="/integrations/" className="text-accent-text hover:underline">Sync Center</Link></p>
      </CardBody>
    </Card>
  );
}
