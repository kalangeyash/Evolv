"use client";
import type { ISODate } from "@/lib/db/types";
import { useHealthMetrics } from "@/hooks/use-health";
import { NUTRITION_HEALTH_METRICS, healthNutritionForDay } from "@/lib/health/reconcile";
import { dateRange, formatDay } from "@/lib/utils/dates";
import { fmt } from "@/lib/utils/format";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { SourceBadge } from "@/components/ui/feedback";

/**
 * Dietary values other apps wrote to Apple Health, shown for reference only.
 * They are never added to EVOLV's intake: a meal logged in EVOLV and the same
 * meal logged in another app would otherwise be counted twice.
 */
export function HealthNutritionReference({ start, end }: { start: ISODate; end: ISODate }) {
  const metrics = useHealthMetrics(start, end, NUTRITION_HEALTH_METRICS);
  if (!metrics?.length) return null;
  const days = dateRange(start, end)
    .map((d) => ({ date: d, n: healthNutritionForDay(metrics, d) }))
    .filter((x) => x.n)
    .reverse();
  if (!days.length) return null;
  const sources = Array.from(new Set(days.flatMap((d) => d.n!.sources)));
  return (
    <Card className="mt-4">
      <CardHeader
        title="Also in Apple Health"
        description={`Recorded by ${sources.join(", ") || "other apps"}. For reference only: not added to the EVOLV totals above, which come from your meals and Gemini imports.`}
        action={<SourceBadge source="apple_health" />}
      />
      <CardBody>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[620px] text-[13px]">
            <thead>
              <tr className="border-b border-line text-left text-[12px] text-muted">
                <th className="py-2 font-medium">Date</th>
                <th className="py-2 text-right font-medium">Energy</th>
                <th className="py-2 text-right font-medium">Protein</th>
                <th className="py-2 text-right font-medium">Carbs</th>
                <th className="py-2 text-right font-medium">Fat</th>
                <th className="py-2 text-right font-medium">Fiber</th>
                <th className="py-2 text-right font-medium">Water</th>
              </tr>
            </thead>
            <tbody>
              {days.map(({ date, n }) => (
                <tr key={date} className="border-b border-line/60">
                  <td className="py-2">{formatDay(date, "EEE, d MMM")}</td>
                  <td className="tabular py-2 text-right">{fmt(n!.calories, { unit: "kcal" })}</td>
                  <td className="tabular py-2 text-right">{fmt(n!.protein, { decimals: 1, unit: "g" })}</td>
                  <td className="tabular py-2 text-right">{fmt(n!.carbs, { decimals: 1, unit: "g" })}</td>
                  <td className="tabular py-2 text-right">{fmt(n!.fat, { decimals: 1, unit: "g" })}</td>
                  <td className="tabular py-2 text-right">{fmt(n!.fiber, { decimals: 1, unit: "g" })}</td>
                  <td className="tabular py-2 text-right">{fmt(n!.waterMl, { unit: "ml" })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardBody>
    </Card>
  );
}
