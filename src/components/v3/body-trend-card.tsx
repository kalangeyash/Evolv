"use client";
import * as React from "react";
import { Area, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { DailyWeight } from "@/lib/analytics/body";
import { profileAge } from "@/lib/analytics/energy";
import { bmrEstimates, detectPlateau, forecastWeight, sideDifference, weightTrend } from "@/lib/body/adaptive";
import type { BodyMeasurement, UserProfile } from "@/lib/db/types";
import { formatDay, shiftDate, todayISO } from "@/lib/utils/dates";
import { fmt } from "@/lib/utils/format";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Segmented } from "@/components/ui/segmented";
import { ChartFrame } from "@/components/ui/chart";

const WINDOWS = [{ value: "28", label: "4 weeks" }, { value: "90", label: "90 days" }, { value: "180", label: "180 days" }, { value: "365", label: "1 year" }];
const PAIRS = [["Arms", "armLeftCm", "armRightCm"], ["Thighs", "thighLeftCm", "thighRightCm"], ["Calves", "calfLeftCm", "calfRightCm"]] as const;
const PLATEAU_TONE = { stable: "accent", changing: "good", unclear: "neutral", "insufficient-data": "outline" } as const;

/**
 * Robust weight trend (Theil–Sen with outliers flagged), plateau check,
 * a hypothetical forecast band, BMR estimates and left/right differences.
 * Projections are ranges, never promises.
 */
export function BodyTrendCard({ daily, measurements, profile, targetKg }: { daily: DailyWeight[]; measurements: BodyMeasurement[]; profile: UserProfile; targetKg: number | null }) {
  const [win, setWin] = React.useState("90");
  const today = todayISO();
  const days = Number(win);
  const trend = weightTrend(daily, shiftDate(today, -(days - 1)), today);
  const plateau = detectPlateau(daily, today, { expectsChange: targetKg !== null });
  const forecast = trend ? forecastWeight(trend, today, 84, { targetKg }) : null;
  const latestW = daily.at(-1)?.weightKg ?? null;
  const latestFat = [...measurements].reverse().find((m) => m.bodyFatPct !== null)?.bodyFatPct ?? null;
  const bmr = bmrEstimates({ weightKg: latestW, heightCm: profile.heightCm, ageYears: profileAge(profile, today), sex: profile.sex ?? null, bodyFatPct: latestFat });
  const latestM = [...measurements].sort((a, b) => a.date.localeCompare(b.date)).at(-1);
  const sides = latestM ? PAIRS.map(([label, l, r]) => ({ label, d: sideDifference(latestM[l] ?? null, latestM[r] ?? null) })).filter((x) => x.d) : [];

  return (
    <Card className="mb-4">
      <CardHeader title="Trend and outlook" description="A robust trend that ignores single odd weigh-ins, and where it would lead if nothing changed. Not a prediction or a medical assessment."
        action={<Segmented label="Trend window" value={win} onChange={setWin} options={WINDOWS} />} />
      <CardBody className="space-y-3 text-[13.5px]">
        {trend ? (
          <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
            <p><span className="text-[20px] font-semibold tabular-nums">{trend.kgPerWeek > 0 ? "+" : ""}{trend.kgPerWeek.toFixed(2)}</span> kg/week</p>
            <p className="text-muted">likely between {trend.low.toFixed(2)} and {trend.high.toFixed(2)} · {trend.samples} weigh-ins{trend.outliers ? `, ${trend.outliers} unusual reading${trend.outliers === 1 ? "" : "s"} set aside` : ""}</p>
          </div>
        ) : <p className="text-muted">Needs at least 4 weigh-ins over 7+ days in this window.</p>}
        <div className="flex flex-wrap items-center gap-2"><Badge tone={PLATEAU_TONE[plateau.status]}>{plateau.status === "insufficient-data" ? "not enough data" : plateau.status}</Badge><span className="text-muted">{plateau.explanation}</span></div>

        {forecast ? (
          <>
            <ChartFrame label="Weight outlook, next 12 weeks" height={180}>
              <ResponsiveContainer>
                <ComposedChart data={forecast.points.map((p) => ({ ...p, band: [p.low, p.high] }))}>
                  <XAxis dataKey="date" tickFormatter={(d: string) => formatDay(d, "d MMM")} fontSize={11} />
                  <YAxis domain={["auto", "auto"]} fontSize={11} width={40} />
                  <Tooltip formatter={(v) => (Array.isArray(v) ? `${v[0]}–${v[1]} kg` : `${v} kg`)} labelFormatter={(d) => formatDay(String(d), "d MMM yyyy")} />
                  <Area dataKey="band" name="Range" stroke="none" fill="var(--c-body)" fillOpacity={0.15} isAnimationActive={false} />
                  <Line dataKey="mid" name="If the trend continues" stroke="var(--c-body)" strokeDasharray="4 3" dot={false} isAnimationActive={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </ChartFrame>
            <p className="text-[12.5px] text-muted">
              In 12 weeks: {fmt(forecast.points.at(-1)!.low, { decimals: 1 })}–{fmt(forecast.points.at(-1)!.high, { decimals: 1 })} kg.
              {forecast.goalWindow && targetKg !== null ? (forecast.goalWindow.likely !== null ? ` Target ${targetKg} kg: around ${formatDay(shiftDate(today, forecast.goalWindow.likely), "d MMM")} at this trend (range ${forecast.goalWindow.earliest ?? "?"}–${forecast.goalWindow.latest ?? "beyond 12 weeks"} days).` : ` At this trend the target of ${targetKg} kg is not reached within the window.`) : ""}
            </p>
            <details className="text-[12.5px] text-muted"><summary className="cursor-pointer">Assumptions</summary><ul className="mt-1 list-disc pl-5">{forecast.assumptions.map((a) => <li key={a}>{a}</li>)}</ul></details>
          </>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <p className="font-medium">Resting energy estimates</p>
            {bmr.length ? <ul className="text-muted">{bmr.map((b) => <li key={b.method}>{b.method}: {fmt(b.kcal)} kcal/day <span className="text-[12px]">({b.inputs})</span></li>)}</ul>
              : <p className="text-muted">Add height, date of birth and sex (for Mifflin–St Jeor) or a body-fat reading (for Katch–McArdle) in your profile.</p>}
            <p className="text-[12px] text-faint">Formula estimates at rest, before activity. Your observed maintenance on the Goals page uses your own data.</p>
          </div>
          <div>
            <p className="font-medium">Left and right</p>
            {sides.length ? <ul className="text-muted">{sides.map((s) => <li key={s.label}>{s.label}: {s.d!.larger === "equal" ? "equal" : `${s.d!.diff} cm (${s.d!.pct}%) larger on the ${s.d!.larger}`}</li>)}</ul>
              : <p className="text-muted">Log left and right arm, thigh or calf under “More measurements”.</p>}
            <p className="text-[12px] text-faint">Small differences (a few %) are common and partly measurement error.</p>
          </div>
        </div>
      </CardBody>
    </Card>
  );
}
