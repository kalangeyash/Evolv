"use client";
import * as React from "react";
import { MoonStar } from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useUI } from "@/stores/ui-store";
import { useDateFromQuery } from "@/hooks/use-date-query";
import { useHealthIntegrations, useHealthSamples, useTimeZone } from "@/hooks/use-health";
import { summarizeSleep, sleepConsistency, type SleepDay } from "@/lib/health/sleep";
import { dailySampleAverage, latestSample } from "@/lib/health/reconcile";
import { localTime } from "@/lib/health/time";
import { dateRange, formatDay, shiftDate } from "@/lib/utils/dates";
import { fmt } from "@/lib/utils/format";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Callout, EmptyState, LoadingBlock, SourceBadge } from "@/components/ui/feedback";
import { Segmented } from "@/components/ui/segmented";
import { Stat } from "@/components/ui/stat";
import { DailyBars } from "@/components/charts/daily-bars";
import { ChartFrame, ChartTooltip, Legend } from "@/components/ui/chart";
import { ChartOrTable } from "@/components/ui/chart-or-table";
import { LastSyncLine } from "@/components/health/health-sync";

const TYPES = ["sleep_analysis", "resting_heart_rate", "hrv_sdnn", "respiratory_rate", "oxygen_saturation", "vo2_max", "mindful_session"] as const;

const STAGES = [
  { key: "deepMin", label: "Deep", color: "var(--c-body)" },
  { key: "remMin", label: "REM", color: "var(--r-stand)" },
  { key: "coreMin", label: "Core", color: "var(--c-carbs)" },
  { key: "unspecifiedMin", label: "Asleep (no stage)", color: "var(--spark)" },
] as const;

const hm = (min: number | null) => (min === null ? "—" : `${Math.floor(min / 60)} h ${String(Math.round(min % 60)).padStart(2, "0")} min`);
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/**
 * Sleep & Recovery from Apple Health. Durations, stages and vitals are shown
 * as measured; EVOLV does not compute a proprietary "recovery score".
 */
export function SleepView() {
  useDateFromQuery();
  const date = useUI((s) => s.selectedDate);
  const [days, setDays] = React.useState<7 | 30 | 90>(30);
  const start = shiftDate(date, -(days - 1));
  // Sleep attributed to `start` can begin the evening before.
  const samples = useHealthSamples(TYPES, shiftDate(start, -1), date);
  const prevSamples = useHealthSamples(["sleep_analysis", "resting_heart_rate", "hrv_sdnn"], shiftDate(start, -days - 1), shiftDate(start, -1));
  const tz = useTimeZone();
  const integrations = useHealthIntegrations();

  if (!samples || !prevSamples || !tz || !integrations) return <LoadingBlock label="Loading sleep" />;

  const nights = summarizeSleep(samples, tz).filter((d) => d.date >= start && d.date <= date);
  const prevNights = summarizeSleep(prevSamples, tz).filter((d) => d.date < start);
  const byDate = new Map(nights.map((n) => [n.date, n]));
  const consistency = sleepConsistency(nights, tz);
  const rhr = dailySampleAverage(samples, "resting_heart_rate");
  const hrv = dailySampleAverage(samples, "hrv_sdnn");
  const prevRhr = mean(Array.from(dailySampleAverage(prevSamples, "resting_heart_rate").values()).map((v) => v.value));
  const prevHrv = mean(Array.from(dailySampleAverage(prevSamples, "hrv_sdnn").values()).map((v) => v.value));
  const avgAsleep = mean(nights.map((n) => n.asleepMin));
  const prevAvgAsleep = mean(prevNights.map((n) => n.asleepMin));
  const avgRhr = mean(Array.from(rhr.entries()).filter(([d]) => d >= start).map(([, v]) => v.value));
  const avgHrv = mean(Array.from(hrv.entries()).filter(([d]) => d >= start).map(([, v]) => v.value));
  const last = byDate.get(date) ?? nights.at(-1) ?? null;
  const vo2 = latestSample(samples, "vo2_max", date);
  const resp = dailySampleAverage(samples, "respiratory_rate");
  const spo2 = dailySampleAverage(samples, "oxygen_saturation");
  const mindful = samples.filter((s) => s.sampleType === "mindful_session" && s.date >= start && s.date <= date).reduce((a, s) => a + (s.value ?? 0), 0);
  const series = dateRange(start, date);
  const hasAny = nights.length || rhr.size || hrv.size;

  return (
    <div>
      <PageHeader
        title="Sleep & Recovery"
        description="From Apple Health, synced by the EVOLV iPhone app. Nights without sleep data are gaps, never zero hours."
        actions={<Segmented label="Range" value={days} onChange={setDays} options={[{ value: 7, label: "7 days" }, { value: 30, label: "30 days" }, { value: 90, label: "90 days" }]} />}
      />
      {!hasAny ? (
        <EmptyState
          icon={<MoonStar />}
          title="No sleep or recovery data in this range"
          body={integrations.length ? "The EVOLV iPhone app has not uploaded sleep, resting heart rate or HRV for these days. Sleep needs Apple Watch (or another sleep app) writing to Apple Health." : "Connect Apple Health in the EVOLV iPhone app to see sleep stages, resting heart rate and HRV here."}
          action={{ label: integrations.length ? "Open Sync Center" : "Set up Apple Health", href: "/integrations/" }}
        />
      ) : (
        <>
          <div className="mb-3 flex justify-end"><LastSyncLine integrations={integrations} /></div>
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
            <Card>
              <CardHeader title={last ? `Night ending ${formatDay(last.date, "EEE, d MMM")}` : "Last night"} action={last ? <SourceBadge source="apple_health" /> : null} />
              <CardBody>{last ? <NightDetail night={last} tz={tz} /> : <p className="text-[13px] text-muted">No sleep recorded for this day.</p>}</CardBody>
            </Card>
            <Card>
              <CardHeader title={`Last ${days} days`} description={`${nights.length} of ${days} nights have sleep data; averages use those nights only. Compared with the ${days} days before.`} />
              <CardBody className="grid grid-cols-2 gap-5 sm:grid-cols-3">
                <Stat label="Avg time asleep" value={hm(avgAsleep)} sub={prevAvgAsleep !== null && avgAsleep !== null ? `Before: ${hm(prevAvgAsleep)}` : undefined} />
                <Stat label="Resting heart rate" value={fmt(avgRhr)} unit="bpm" sub={prevRhr !== null && avgRhr !== null ? `Before: ${fmt(prevRhr)} bpm` : `${rhr.size} days measured`} />
                <Stat label="HRV (SDNN)" value={fmt(avgHrv)} unit="ms" sub={prevHrv !== null && avgHrv !== null ? `Before: ${fmt(prevHrv)} ms` : `${hrv.size} days measured`} />
                <Stat label="Bedtime consistency" value={consistency ? `± ${consistency.bedtimeSdMin} min` : "—"} sub={consistency ? `Wake ± ${consistency.wakeSdMin} min over ${consistency.nights} nights` : "Needs 3+ nights of 3 h+"} />
                <Stat label="VO2 max" value={vo2 ? fmt(vo2.value, { decimals: 1 }) : "—"} unit={vo2 ? "mL/kg·min" : undefined} sub={vo2 ? `Measured ${formatDay(vo2.date, "d MMM")}` : "Not measured"} />
                <Stat label="Mindful minutes" value={fmt(mindful || null)} unit={mindful ? "min" : undefined} />
              </CardBody>
            </Card>
          </div>

          <Card className="mt-4">
            <CardHeader title="Sleep stages per night" description="Hours asleep, by stage. Apple Watch records stages; other sources may record only “asleep”." />
            <CardBody>
              <StageChart nights={series.map((d) => byDate.get(d) ?? null)} dates={series} />
            </CardBody>
          </Card>

          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader title="Resting heart rate" description="Daily average of Apple Health's resting heart rate. Lower usually reflects better recovery and fitness." />
              <CardBody>
                <DailyBars data={series.map((d) => ({ date: d, value: rhr.get(d)?.value ?? null }))} color="var(--r-move)" unit="bpm" name="Resting heart rate" />
              </CardBody>
            </Card>
            <Card>
              <CardHeader title="Heart rate variability" description="SDNN in milliseconds. Compare with your own baseline; values vary widely between people." />
              <CardBody>
                <DailyBars data={series.map((d) => ({ date: d, value: hrv.get(d)?.value ?? null }))} color="var(--r-exercise)" unit="ms" name="HRV" />
              </CardBody>
            </Card>
          </div>

          {resp.size || spo2.size ? (
            <Card className="mt-4">
              <CardHeader title="Vitals" description="Daily averages of the readings in Apple Health" />
              <CardBody className="grid gap-4 lg:grid-cols-2">
                {resp.size ? <DailyBars data={series.map((d) => ({ date: d, value: resp.get(d)?.value ?? null }))} color="var(--r-stand)" unit="breaths/min" decimals={1} name="Respiratory rate" /> : null}
                {spo2.size ? <DailyBars data={series.map((d) => ({ date: d, value: spo2.get(d)?.value ?? null }))} color="var(--c-carbs)" unit="%" name="Blood oxygen" /> : null}
              </CardBody>
            </Card>
          ) : null}

          <Callout className="mt-4" tone="info">
            EVOLV does not compute a “recovery score”: there is no validated formula for one from these inputs. Read resting heart rate and HRV against your own trend, alongside how you feel and how training is going.
          </Callout>
        </>
      )}
    </div>
  );
}

function NightDetail({ night, tz }: { night: SleepDay; tz: string }) {
  const m = night.main;
  return (
    <div className="space-y-4">
      <div>
        <p className="font-display text-[34px] font-semibold leading-none tabular">{hm(night.asleepMin)}</p>
        <p className="mt-1.5 text-[13px] text-muted">
          asleep · {localTime(m.start, tz)} to {localTime(m.end, tz)}
          {night.inBedMin !== null ? ` · ${hm(night.inBedMin)} in bed` : ""}
        </p>
      </div>
      {m.staged ? (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[13px]">
          {STAGES.filter((s) => s.key !== "unspecifiedMin" || m.unspecifiedMin > 0).map((s) => (
            <div key={s.key} className="flex items-center justify-between gap-2">
              <dt className="flex items-center gap-2 text-muted"><span className="size-2 rounded-full" style={{ background: s.color }} aria-hidden />{s.label}</dt>
              <dd className="tabular font-semibold">{hm(m[s.key])}</dd>
            </div>
          ))}
          <div className="flex items-center justify-between gap-2">
            <dt className="text-muted">Awake</dt>
            <dd className="tabular font-semibold">{hm(m.awakeMin)}</dd>
          </div>
        </dl>
      ) : (
        <p className="text-[13px] text-muted">The source recorded time asleep without stages.</p>
      )}
      <p className="text-[12px] text-faint">
        Source: {m.source}
        {m.sources.length > 1 ? `. Also recorded by ${m.sources.filter((s) => s !== m.source).join(", ")}; not added, to avoid counting the night twice.` : "."}
        {night.sessions.length > 1 ? ` Includes ${night.sessions.length - 1} nap${night.sessions.length > 2 ? "s" : ""}.` : ""}
      </p>
    </div>
  );
}

function StageChart({ nights, dates }: { nights: (SleepDay | null)[]; dates: string[] }) {
  const data = dates.map((d, i) => {
    const n = nights[i];
    const row: Record<string, number | string | null> = { date: d };
    for (const s of STAGES) row[s.key] = n ? Math.round((n.sessions.reduce((a, x) => a + x[s.key], 0) / 60) * 100) / 100 : null;
    return row;
  });
  const withData = nights.filter(Boolean) as SleepDay[];
  return (
    <ChartOrTable
      label="Sleep stages per night"
      hasData={withData.length > 0}
      emptyText="No sleep data in this range."
      table={{
        columns: ["Night ending", "Asleep", "Deep", "REM", "Core", "No stage", "Awake", "In bed", "Source"],
        rows: withData.slice().reverse().map((n) => [formatDay(n.date, "EEE, d MMM"), hm(n.asleepMin), hm(n.main.deepMin), hm(n.main.remMin), hm(n.main.coreMin), hm(n.main.unspecifiedMin), hm(n.main.awakeMin), hm(n.inBedMin), n.main.source]),
      }}
    >
      <ChartFrame height={240}>
        <ResponsiveContainer>
          <BarChart data={data} margin={{ top: 8, right: 8, left: 0 }}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="date" axisLine={false} tickLine={false} tickFormatter={(d) => formatDay(d, "d MMM")} minTickGap={20} />
            <YAxis axisLine={false} tickLine={false} width={44} unit=" h" />
            <Tooltip cursor={{ fill: "var(--surface-2)" }} content={(p) => <ChartTooltip active={p.active} label={p.label as string} payload={p.payload as never} labelFormatter={(l) => formatDay(String(l), "EEE, d MMM")} valueFormatter={(v) => hm(Number(v) * 60)} />} />
            {STAGES.map((s, i) => (
              <Bar key={s.key} dataKey={s.key} name={s.label} stackId="sleep" fill={s.color} radius={i === STAGES.length - 1 ? [3, 3, 0, 0] : undefined} maxBarSize={28} isAnimationActive={false} />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </ChartFrame>
      <Legend className="mt-2" items={STAGES.map((s) => ({ label: s.label, color: s.color }))} />
    </ChartOrTable>
  );
}
