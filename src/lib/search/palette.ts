/**
 * Command-palette search: pure, deterministic ranking over pages, actions,
 * dates and the user's own records. No fuzzy-matching library; a small
 * scorer that prefers prefix and word-start matches is predictable and fast
 * enough for a personal dataset (thousands of rows).
 */
import { isValid, parse } from "date-fns";
import { fromISODate, isISODate, shiftDate, toISODate } from "@/lib/utils/dates";
import type { ISODate } from "@/lib/db/types";

export type PaletteKind = "page" | "action" | "date" | "food" | "workout";

export interface PaletteItem {
  id: string;
  kind: PaletteKind;
  title: string;
  subtitle?: string;
  keywords?: string[];
  /** Navigation target, or an action id handled by the caller. */
  href?: string;
  action?: string;
  date?: ISODate;
}

/** 0 = no match. Higher is better. */
export function scoreMatch(query: string, text: string): number {
  const q = query.trim().toLowerCase();
  const t = text.toLowerCase();
  if (!q) return 1;
  if (t === q) return 100;
  if (t.startsWith(q)) return 80;
  const words = t.split(/[^a-z0-9]+/);
  if (words.some((w) => w.startsWith(q))) return 60;
  if (t.includes(q)) return 40;
  // Every query token appears somewhere (multi-word queries in any order).
  const tokens = q.split(/\s+/).filter(Boolean);
  if (tokens.length > 1 && tokens.every((tok) => t.includes(tok))) return 30;
  return 0;
}

export function scoreItem(query: string, item: PaletteItem): number {
  const fields = [item.title, ...(item.keywords ?? [])];
  const best = Math.max(...fields.map((f, i) => scoreMatch(query, f) - (i === 0 ? 0 : 5)));
  return best <= 0 ? 0 : best;
}

const KIND_ORDER: Record<PaletteKind, number> = { date: 0, page: 1, action: 2, food: 3, workout: 4 };

/** Rank and group matches. Records are capped so pages and actions stay visible. */
export function searchPalette(query: string, items: PaletteItem[], perKindLimit: Partial<Record<PaletteKind, number>> = { food: 8, workout: 6 }): PaletteItem[] {
  const scored = items
    .map((item) => ({ item, s: scoreItem(query, item) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => KIND_ORDER[a.item.kind] - KIND_ORDER[b.item.kind] || b.s - a.s || a.item.title.localeCompare(b.item.title));
  const counts: Partial<Record<PaletteKind, number>> = {};
  const out: PaletteItem[] = [];
  for (const { item } of scored) {
    const n = (counts[item.kind] ?? 0) + 1;
    const lim = perKindLimit[item.kind];
    if (lim !== undefined && n > lim) continue;
    counts[item.kind] = n;
    out.push(item);
  }
  return out;
}

const DATE_PATTERNS = ["d MMM yyyy", "d MMMM yyyy", "d MMM", "d MMMM", "MMM d", "MMMM d", "d/M/yyyy", "d/M"];

/** Interpret a typed date: ISO, today/yesterday/tomorrow, "3 days ago", "25 nov", "25/11/2026". */
export function parseDateQuery(query: string, today: ISODate): ISODate | null {
  const q: string = query.trim().toLowerCase();
  if (!q) return null;
  // isISODate is a type guard on `string`, so test a copy to keep q a string.
  const candidate: unknown = q;
  if (isISODate(candidate)) return candidate;
  if (q === "today") return today;
  if (q === "yesterday") return shiftDate(today, -1);
  if (q === "tomorrow") return shiftDate(today, 1);
  const ago = q.match(/^(\d{1,3})\s*days?\s*ago$/);
  if (ago) return shiftDate(today, -Number(ago[1]));
  const ref = fromISODate(today);
  for (const p of DATE_PATTERNS) {
    const d = parse(q, p, ref);
    if (isValid(d)) {
      let iso = toISODate(d);
      // A date without a year that would land in the future means last year.
      if (!/yyyy/.test(p) && iso > today) iso = toISODate(new Date(d.getFullYear() - 1, d.getMonth(), d.getDate()));
      return iso;
    }
  }
  return null;
}
