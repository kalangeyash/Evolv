"use client";
import * as React from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { cn } from "@/lib/utils/cn";

export interface Column<T> {
  key: string;
  header: string;
  /** Rendered cell. Defaults to `value` formatted as text. */
  cell?: (row: T) => React.ReactNode;
  /** Sort/compare value. null sorts last regardless of direction. */
  value?: (row: T) => string | number | null;
  numeric?: boolean;
  sortable?: boolean;
  /** Hide this column in the mobile card layout (it still appears on wider screens). */
  hideOnMobile?: boolean;
  /** The column shown as the card title on mobile. */
  primary?: boolean;
  className?: string;
}

type Sort = { key: string; dir: "asc" | "desc" } | null;

export function sortRows<T>(rows: T[], columns: Column<T>[], sort: Sort): T[] {
  if (!sort) return rows;
  const col = columns.find((c) => c.key === sort.key);
  if (!col?.value) return rows;
  const get = col.value;
  const mul = sort.dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const va = get(a);
    const vb = get(b);
    if (va === null && vb === null) return 0;
    if (va === null) return 1;
    if (vb === null) return -1;
    if (typeof va === "number" && typeof vb === "number") return (va - vb) * mul;
    return String(va).localeCompare(String(vb)) * mul;
  });
}

/**
 * Sortable data table. On narrow screens each row becomes a card with the
 * primary column as its title and the remaining fields as label/value pairs,
 * so nothing scrolls sideways. Missing values show an em dash.
 */
export function DataTable<T>({
  rows,
  columns,
  rowKey,
  caption,
  onRowClick,
  initialSort = null,
  empty = "No records.",
  dense,
  maxHeight,
  className,
}: {
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T) => string;
  caption: string;
  onRowClick?: (row: T) => void;
  initialSort?: Sort;
  empty?: React.ReactNode;
  dense?: boolean;
  maxHeight?: number;
  className?: string;
}) {
  const [sort, setSort] = React.useState<Sort>(initialSort);
  const sorted = React.useMemo(() => sortRows(rows, columns, sort), [rows, columns, sort]);
  const primary = columns.find((c) => c.primary) ?? columns[0];

  const render = (c: Column<T>, r: T) => {
    if (c.cell) return c.cell(r);
    const v = c.value?.(r);
    return v === null || v === undefined || v === "" ? <span className="text-faint">—</span> : String(v);
  };

  const toggle = (key: string) =>
    setSort((s) => (s?.key !== key ? { key, dir: "desc" } : s.dir === "desc" ? { key, dir: "asc" } : null));

  if (rows.length === 0) return <p className="py-8 text-center text-body text-muted">{empty}</p>;

  return (
    <div className={cn("min-w-0", className)}>
      {/* Desktop / tablet table */}
      <div className="scrollbar-thin hidden overflow-auto rounded-[var(--radius-md)] border border-line sm:block" style={maxHeight ? { maxHeight } : undefined}>
        <table className="w-full text-body">
          <caption className="sr-only">{caption}</caption>
          <thead className="sticky top-0 z-[1] bg-surface-2">
            <tr className="text-left text-small text-muted">
              {columns.map((c) => {
                const active = sort?.key === c.key;
                return (
                  <th
                    key={c.key}
                    scope="col"
                    aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}
                    className={cn("whitespace-nowrap px-3 font-medium", dense ? "py-1.5" : "py-2", c.numeric && "text-right", c.className)}
                  >
                    {c.sortable && c.value ? (
                      <button type="button" onClick={() => toggle(c.key)} className={cn("inline-flex items-center gap-1 rounded hover:text-text", c.numeric && "flex-row-reverse")}>
                        {c.header}
                        {active ? sort.dir === "asc" ? <ArrowUp className="size-3" aria-hidden /> : <ArrowDown className="size-3" aria-hidden /> : <ArrowUpDown className="size-3 opacity-40" aria-hidden />}
                      </button>
                    ) : (
                      c.header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {sorted.map((r) => (
              <tr
                key={rowKey(r)}
                className={cn("border-t border-line/70", onRowClick && "cursor-pointer hover:bg-surface-2")}
                onClick={onRowClick ? () => onRowClick(r) : undefined}
                onKeyDown={onRowClick ? (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onRowClick(r)) : undefined}
                tabIndex={onRowClick ? 0 : undefined}
              >
                {columns.map((c) => (
                  <td key={c.key} className={cn("px-3 tabular", dense ? "py-1.5" : "py-2", c.numeric && "text-right", c.className)}>
                    {render(c, r)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile cards */}
      <ul className="space-y-2 sm:hidden" aria-label={caption}>
        {sorted.map((r) => {
          const inner = (
            <>
              <p className="font-medium text-text">{render(primary, r)}</p>
              <dl className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1 text-small">
                {columns
                  .filter((c) => c !== primary && !c.hideOnMobile)
                  .map((c) => (
                    <div key={c.key} className="flex min-w-0 justify-between gap-2">
                      <dt className="truncate text-muted">{c.header}</dt>
                      <dd className="tabular text-text">{render(c, r)}</dd>
                    </div>
                  ))}
              </dl>
            </>
          );
          return (
            <li key={rowKey(r)}>
              {onRowClick ? (
                <button type="button" onClick={() => onRowClick(r)} className="block w-full rounded-[var(--radius-md)] border border-line bg-surface p-3 text-left active:bg-surface-2">
                  {inner}
                </button>
              ) : (
                <div className="rounded-[var(--radius-md)] border border-line bg-surface p-3">{inner}</div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
