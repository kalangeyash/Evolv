"use client";
import type { ImportDetails, Range } from "@/lib/db/types";
import { NUTRIENT_KEYS } from "@/lib/db/types";
import { Badge } from "@/components/ui/badge";
import { NUTRIENT_LABELS, NUTRIENT_UNITS, fmt } from "@/lib/utils/format";

const range = (r: Range | null, unit = "kcal") =>
  r && r.min !== null ? `${r.min === r.max ? fmt(r.min, { signed: true }) : `${fmt(r.min, { signed: true })} to ${fmt(r.max, { signed: true })}`} ${unit}` : null;

function List({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <div>
      <p className="mb-1 font-medium">{title}</p>
      <ul className="list-disc space-y-0.5 pl-5 text-muted">
        {items.map((s, i) => (
          <li key={i}>{s}</li>
        ))}
      </ul>
    </div>
  );
}

export function hasAnalysis(d: ImportDetails | null | undefined): d is ImportDetails {
  return (
    !!d &&
    !!(
      d.variance ||
      d.mealRows.length ||
      d.weighIn ||
      d.energy ||
      d.awards.length ||
      d.insights.strengths.length ||
      d.insights.watchouts.length ||
      d.insights.nextSteps.length
    )
  );
}

/**
 * Gemini's own analysis from a structured report: weigh-in comparison,
 * energy estimates, target variance, per-meal table, awards and advice.
 * Reference only: EVOLV's calculations never use these figures.
 */
export function ReportAnalysis({ d }: { d: ImportDetails }) {
  const w = d.weighIn;
  const e = d.energy;
  return (
    <div className="space-y-4 text-[13.5px]">
      {w || e ? (
        <dl className="grid gap-x-6 gap-y-1.5 sm:grid-cols-[auto_1fr]">
          {w?.previousKg !== null && w?.previousKg !== undefined ? (
            <>
              <dt className="text-muted">Previous weigh-in</dt>
              <dd className="tabular">
                {w.previousKg} kg{w.previousDate ? ` (${w.previousDate})` : ""}
                {w.deltaFromPreviousKg !== null ? `, change ${fmt(w.deltaFromPreviousKg, { decimals: 1, signed: true })} kg` : ""}
              </dd>
            </>
          ) : null}
          {w?.baselineKg !== null && w?.baselineKg !== undefined ? (
            <>
              <dt className="text-muted">Starting weight</dt>
              <dd className="tabular">
                {w.baselineKg} kg{w.deltaFromBaselineKg !== null ? `, change ${fmt(w.deltaFromBaselineKg, { decimals: 1, signed: true })} kg` : ""}
              </dd>
            </>
          ) : null}
          {e?.bmrKcal ? (
            <>
              <dt className="text-muted">Estimated BMR</dt>
              <dd className="tabular">{range(e.bmrKcal)?.replace(/\+/g, "")}</dd>
            </>
          ) : null}
          {e?.tdeeKcal ? (
            <>
              <dt className="text-muted">Estimated TDEE</dt>
              <dd className="tabular">{range(e.tdeeKcal)?.replace(/\+/g, "")}</dd>
            </>
          ) : null}
          {e?.netKcal || e?.balanceType ? (
            <>
              <dt className="text-muted">Estimated net balance</dt>
              <dd className="tabular">
                {range(e.netKcal) ?? ""} {e.balanceType ? <Badge tone="outline">{e.balanceType}</Badge> : null}
              </dd>
            </>
          ) : null}
        </dl>
      ) : null}

      {d.variance ? (
        <div>
          <p className="mb-1 font-medium">Against targets (Gemini)</p>
          <p className="tabular text-muted">
            {NUTRIENT_KEYS.filter((k) => d.variance![k] !== null)
              .map((k) => `${NUTRIENT_LABELS[k]} ${fmt(d.variance![k], { decimals: k === "calories" ? 0 : 1, signed: true })} ${NUTRIENT_UNITS[k]}`)
              .join(" · ")}
          </p>
          <p className="text-[12px] text-faint">Negative is under target, positive is over.</p>
        </div>
      ) : null}

      {d.mealRows.length ? (
        <div className="overflow-x-auto">
          <p className="mb-1 font-medium">Gemini&apos;s meal table for the day</p>
          <table className="w-full min-w-[520px] text-[13px]">
            <thead>
              <tr className="border-b border-line text-left text-[12px] text-muted">
                <th className="py-1.5 font-medium">#</th>
                <th className="py-1.5 font-medium">Meal</th>
                <th className="py-1.5 font-medium">Time</th>
                {NUTRIENT_KEYS.map((k) => (
                  <th key={k} className="py-1.5 text-right font-medium">
                    {NUTRIENT_LABELS[k]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="tabular">
              {d.mealRows.map((r, i) => (
                <tr key={i} className="border-b border-line/60">
                  <td className="py-1.5 text-muted">{r.entryNumber ?? "—"}</td>
                  <td className="py-1.5">{r.meal}</td>
                  <td className="py-1.5 text-muted">{r.time ?? "—"}</td>
                  {NUTRIENT_KEYS.map((k) => (
                    <td key={k} className="py-1.5 text-right">
                      {fmt(r[k], { decimals: k === "calories" ? 0 : 1 })}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {d.awards.length ? (
        <div>
          <p className="mb-1 font-medium">Apple Watch awards</p>
          <div className="flex flex-wrap gap-1.5">
            {d.awards.map((a, i) => (
              <Badge key={i} tone="accent">
                {a}
              </Badge>
            ))}
          </div>
        </div>
      ) : null}

      <List title="Strengths" items={d.insights.strengths} />
      <List title="Watch-outs and adjustments" items={d.insights.watchouts} />
      <List title="Next steps" items={d.insights.nextSteps} />
    </div>
  );
}
