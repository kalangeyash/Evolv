"use client";
import type { FoodDetails } from "@/lib/db/types";
import { Badge } from "@/components/ui/badge";
import { fmt } from "@/lib/utils/format";
import { cn } from "@/lib/utils/cn";

const FIBER_LABEL = { high: "High fiber", moderate: "Moderate fiber", low: "Low fiber" } as const;

/** Protein-rich and fiber-level chips. Never coloured alone: the text says it. */
export function FoodDetailChips({ details, className }: { details: FoodDetails | null | undefined; className?: string }) {
  if (!details || (details.proteinRich === null && details.fiberLevel === null && !details.items.length)) return null;
  return (
    <span className={cn("inline-flex flex-wrap items-center gap-1", className)}>
      {details.proteinRich ? <Badge tone="good">Protein-rich</Badge> : details.proteinRich === false ? <Badge tone="outline">Low protein</Badge> : null}
      {details.fiberLevel ? <Badge tone={details.fiberLevel === "high" ? "good" : details.fiberLevel === "low" ? "warn" : "neutral"}>{FIBER_LABEL[details.fiberLevel]}</Badge> : null}
      {details.items.length ? <Badge tone="outline">{details.items.length} item{details.items.length > 1 ? "s" : ""}</Badge> : null}
    </span>
  );
}

/** The food breakdown behind an entry: items with their macros, and Gemini's assumptions. */
export function FoodDetailsView({ details, className }: { details: FoodDetails | null | undefined; className?: string }) {
  if (!details) return null;
  const { items, assumptions } = details;
  if (!items.length && !assumptions.length && details.proteinRich === null && details.fiberLevel === null) return null;
  return (
    <div className={cn("space-y-2 text-[12.5px]", className)}>
      <FoodDetailChips details={details} />
      {items.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[460px]">
            <caption className="sr-only">Items in this entry</caption>
            <thead>
              <tr className="border-b border-line text-left text-[11.5px] text-faint">
                <th className="py-1 pr-2 font-medium">Item</th>
                <th className="py-1 pr-2 font-medium">Portion</th>
                <th className="py-1 text-right font-medium">kcal</th>
                <th className="py-1 text-right font-medium">P</th>
                <th className="py-1 text-right font-medium">C</th>
                <th className="py-1 text-right font-medium">F</th>
                <th className="py-1 text-right font-medium">Fiber</th>
              </tr>
            </thead>
            <tbody className="tabular text-muted">
              {items.map((it, i) => (
                <tr key={i} className="border-b border-line/50 last:border-0">
                  <td className="py-1 pr-2 text-text">
                    {it.name}
                    {it.brand ? <span className="text-faint"> · {it.brand}</span> : null}
                  </td>
                  <td className="py-1 pr-2">
                    {[it.portion, it.weightG !== null ? `${fmt(it.weightG)} g` : null].filter(Boolean).join(", ") || "—"}
                  </td>
                  <td className="py-1 text-right">{fmt(it.calories)}</td>
                  <td className="py-1 text-right">{fmt(it.protein, { decimals: 1 })}</td>
                  <td className="py-1 text-right">{fmt(it.carbs, { decimals: 1 })}</td>
                  <td className="py-1 text-right">{fmt(it.fat, { decimals: 1 })}</td>
                  <td className="py-1 text-right">{fmt(it.fiber, { decimals: 1 })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {assumptions.length ? (
        <div>
          <p className="text-[11.5px] font-medium text-faint">Assumptions</p>
          <ul className="list-disc pl-4 text-muted">
            {assumptions.map((a, i) => (
              <li key={i}>{a}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
