/**
 * Fuzzy food search with typo tolerance and multilingual aliases.
 *
 * Score in [0, 1] from the best of:
 * - exact name or alias match (1.0);
 * - prefix match (0.9);
 * - every query token present in a name/alias as a word or word prefix (0.8);
 * - typo-tolerant token match: each query token matched to its closest word
 *   with Damerau–Levenshtein distance ≤ 1 (≤ 2 for tokens of 7+ letters),
 *   scored 0.75 × (1 − distance / length);
 * - character-trigram Dice similarity (≤ 0.6), which catches run-together or
 *   reordered spellings.
 *
 * Complexity: O(F × A × T × L²) per query (foods × aliases × tokens × word
 * length²), about 10⁵–10⁶ basic operations for a few hundred foods, well
 * under a millisecond-to-low-milliseconds budget. No index is needed at
 * this size; see ALGORITHMS.md.
 */
import type { Food } from "./types";

/** Lower-case, strip accents and punctuation, collapse spaces. */
export function normalizeText(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9\u0900-\u097f]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

const STOP = new Set(["of", "with", "and", "the", "a", "an", "some", "fresh", "homemade", "home", "made", "ka", "ki", "ke", "cha", "chi", "che"]);

export function tokens(s: string): string[] {
  return normalizeText(s)
    .split(" ")
    .filter((t) => t && !STOP.has(t));
}

/** Optimal-string-alignment Damerau–Levenshtein distance, with an early-exit bound. */
export function editDistance(a: string, b: string, max = Infinity): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const n = a.length;
  const m = b.length;
  let prev2 = new Array<number>(m + 1).fill(0);
  let prev = Array.from({ length: m + 1 }, (_, j) => j);
  for (let i = 1; i <= n; i++) {
    const cur = new Array<number>(m + 1);
    cur[0] = i;
    let rowMin = cur[0];
    for (let j = 1; j <= m; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[m];
}

function trigrams(s: string): Set<string> {
  const t = `  ${s} `;
  const out = new Set<string>();
  for (let i = 0; i < t.length - 2; i++) out.add(t.slice(i, i + 3));
  return out;
}

export function trigramSimilarity(a: string, b: string): number {
  const A = trigrams(a);
  const B = trigrams(b);
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return (2 * inter) / (A.size + B.size || 1);
}

export interface SearchMatch {
  food: Food;
  score: number;
  /** The name or alias that matched best. */
  matched: string;
  kind: "exact" | "prefix" | "tokens" | "typo" | "similar";
}

function scorePhrase(query: string, qTokens: string[], phrase: string): { score: number; kind: SearchMatch["kind"] } {
  const p = normalizeText(phrase);
  if (!p) return { score: 0, kind: "similar" };
  if (p === query) return { score: 1, kind: "exact" };
  if (p.startsWith(`${query} `) || (query.length >= 3 && p.startsWith(query))) return { score: 0.9, kind: "prefix" };
  const words = p.split(" ");
  if (qTokens.length && qTokens.every((t) => words.some((w) => w === t || (t.length >= 3 && w.startsWith(t))))) {
    // Prefer phrases with few extra words: "toor dal" beats "toor dal raw" for "toor dal".
    const extra = Math.max(0, words.length - qTokens.length);
    return { score: 0.8 - Math.min(0.1, extra * 0.02), kind: "tokens" };
  }
  let typo = 0;
  if (qTokens.length) {
    let total = 0;
    let ok = true;
    for (const t of qTokens) {
      const max = t.length >= 7 ? 2 : t.length >= 4 ? 1 : 0;
      let best = Infinity;
      for (const w of words) best = Math.min(best, editDistance(t, w, max));
      if (best > max) {
        ok = false;
        break;
      }
      total += 1 - best / Math.max(t.length, 1);
    }
    if (ok) typo = 0.75 * (total / qTokens.length);
  }
  const tri = 0.6 * trigramSimilarity(query.replace(/ /g, ""), p.replace(/ /g, ""));
  return typo >= tri ? { score: typo, kind: "typo" } : { score: tri, kind: "similar" };
}

/** Rank foods for a query. Only matches with score ≥ minScore are returned. */
export function searchFoods(foods: Food[], query: string, opts: { limit?: number; minScore?: number } = {}): SearchMatch[] {
  const q = normalizeText(query);
  if (!q) return [];
  const qTokens = tokens(query);
  const out: SearchMatch[] = [];
  for (const food of foods) {
    let best: SearchMatch | null = null;
    for (const phrase of [food.name, ...food.aliases, ...(food.brand ? [`${food.brand} ${food.name}`] : [])]) {
      const { score, kind } = scorePhrase(q, qTokens, phrase);
      if (!best || score > best.score) best = { food, score, matched: phrase, kind };
    }
    if (best && best.score >= (opts.minScore ?? 0.35)) out.push(best);
  }
  // User foods first among equals: they reflect the user's own recipes and labels.
  const srcRank = (f: Food) => (f.source === "usda" ? 1 : 0);
  return out
    .sort((a, b) => b.score - a.score || srcRank(a.food) - srcRank(b.food) || a.food.name.length - b.food.name.length)
    .slice(0, opts.limit ?? 10);
}
