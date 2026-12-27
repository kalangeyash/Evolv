/**
 * Deterministic natural-language meal parser.
 *
 *   "2 chapati, 150g paneer bhurji, 1 katori dal, 100g curd and tea with little sugar"
 *
 * Pipeline (no network, no model):
 *  1. split into items on , ; + & newlines and " and ";
 *  2. read a leading quantity: digits, decimals, fractions (1/2, ½, 1 1/2),
 *     English / Hindi / Marathi number words (two, do, don, aadha, dedh…),
 *     multipliers (2x, x2), and an attached or following unit (150g, 1 katori);
 *  3. split off modifiers ("with little sugar", "without sugar", "no oil")
 *     and preparation words (fried, boiled, bhurji, tadka…);
 *  4. match the food phrase against the food list (fuzzy search), trying the
 *     full phrase first and the phrase without preparation words second;
 *  5. resolve grams through units.ts (exact, portion, density or flagged
 *     estimate);
 *  6. score confidence, and list every ambiguity for the review screen.
 *
 * Nothing is saved by the parser: the UI shows a review step, asks for
 * missing quantities and needs confirmation for estimates.
 */
import { nutrientsFor, sumProfiles, type ProfileSum } from "./math";
import { searchFoods, normalizeText, type SearchMatch } from "./search";
import type { Food, NutrientProfile } from "./types";
import { resolveGrams, unitFromWord, type GramResolution } from "./units";

const NUMBER_WORDS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12,
  half: 0.5, quarter: 0.25, couple: 2, dozen: 12,
  // Hindi
  ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, aadha: 0.5, adha: 0.5, aadhi: 0.5, dedh: 1.5, dhai: 2.5, paav: 0.25, pav: 0.25,
  // Marathi
  don: 2, tin: 3, ardha: 0.5, ardhi: 0.5, deed: 1.5, adich: 2.5,
};

const FRACTIONS: Record<string, number> = { "½": 0.5, "¼": 0.25, "¾": 0.75, "⅓": 1 / 3, "⅔": 2 / 3 };

const PREPARATIONS = [
  "fried", "deep fried", "shallow fried", "boiled", "roasted", "grilled", "steamed", "baked", "raw", "cooked", "sauteed", "stir fried",
  "bhurji", "curry", "tadka", "fry", "masala", "sabzi", "sabji", "bhaji", "usal", "dry", "gravy", "plain", "homemade",
];

const QUALITATIVE: Record<string, { amount: number; unit: string; reading: string }> = {
  little: { amount: 1, unit: "tsp", reading: "“little” read as about 1 teaspoon" },
  "a little": { amount: 1, unit: "tsp", reading: "“a little” read as about 1 teaspoon" },
  less: { amount: 1, unit: "tsp", reading: "“less” read as about 1 teaspoon" },
  thoda: { amount: 1, unit: "tsp", reading: "“thoda” read as about 1 teaspoon" },
  thodi: { amount: 1, unit: "tsp", reading: "“thodi” read as about 1 teaspoon" },
  some: { amount: 1, unit: "tsp", reading: "“some” read as about 1 teaspoon" },
  extra: { amount: 2, unit: "tsp", reading: "“extra” read as about 2 teaspoons" },
};

export type ParseIssueKind = "missing-quantity" | "no-match" | "ambiguous-match" | "unit-unresolved" | "estimate" | "excluded-modifier";

export interface ParseIssue {
  kind: ParseIssueKind;
  message: string;
}

export interface ParsedQuantity {
  amount: number | null;
  unit: string | null;
  /** The quantity was implied (e.g. a modifier read as "about 1 tsp"), not stated. */
  implied: boolean;
  text: string;
}

export interface ParsedMealItem {
  /** The original text of this item. */
  text: string;
  /** What was searched for. */
  foodQuery: string;
  quantity: ParsedQuantity;
  preparation: string[];
  modifiers: string[];
  /** Best candidates, best first. */
  matches: SearchMatch[];
  /** The candidate used, if confident enough; otherwise null (the user picks). */
  chosen: Food | null;
  grams: GramResolution | null;
  nutrients: NutrientProfile | null;
  /** 0–1: match quality × quantity certainty. */
  confidence: number;
  issues: ParseIssue[];
  /** Set for items created from a modifier ("with little sugar" → sugar). */
  componentOf: number | null;
}

export interface ParsedMeal {
  items: ParsedMealItem[];
  /** Sum over items that resolved to a food and grams. */
  totals: ProfileSum;
  /** Items that still need input before the meal can be saved without guesses. */
  unresolved: number;
  needsConfirmation: number;
}

function splitItems(text: string): string[] {
  return text
    .replace(/\s+\+\s+|\s*&\s*|\s*;\s*|\s*\n\s*/g, ",")
    .split(/,|\s+and\s+|\s+aur\s+|\s+ani\s+/i)
    .map((s) => s.trim())
    .filter(Boolean);
}

function readNumber(tok: string): number | null {
  if (FRACTIONS[tok] !== undefined) return FRACTIONS[tok];
  const mixed = tok.match(/^(\d+)([½¼¾⅓⅔])$/);
  if (mixed) return Number(mixed[1]) + FRACTIONS[mixed[2]];
  const frac = tok.match(/^(\d+)\/(\d+)$/);
  if (frac && Number(frac[2]) > 0) return Number(frac[1]) / Number(frac[2]);
  if (/^\d+(\.\d+)?$/.test(tok)) return Number(tok);
  return NUMBER_WORDS[tok] ?? null;
}

/** Leading quantity and unit, and the rest of the text. */
export function readQuantity(raw: string): { quantity: ParsedQuantity; rest: string } {
  let words = raw.trim().split(/\s+/);
  let amount: number | null = null;
  let unit: string | null = null;
  const used: string[] = [];

  const lower = (w: string) => w.toLowerCase().replace(/[.,]$/, "");
  // "2x eggs", "x2"
  const mult = lower(words[0] ?? "").match(/^(\d+(?:\.\d+)?)x$|^x(\d+(?:\.\d+)?)$/);
  if (mult) {
    amount = Number(mult[1] ?? mult[2]);
    used.push(words.shift()!);
  }
  if (amount === null && words.length) {
    // "150g", "200ml", "1.5kg"
    const attached = lower(words[0]).match(/^(\d+(?:\.\d+)?|\d+\/\d+)([a-z]+)$/);
    if (attached && unitFromWord(attached[2])) {
      amount = readNumber(attached[1]);
      unit = unitFromWord(attached[2])!.key;
      used.push(words.shift()!);
    } else {
      const n = readNumber(lower(words[0]));
      if (n !== null && !(lower(words[0]) === "a" && words.length === 1)) {
        amount = n;
        used.push(words.shift()!);
        // "1 1/2"
        const next = words[0] ? readNumber(lower(words[0])) : null;
        if (next !== null && next < 1 && /\//.test(words[0])) {
          amount += next;
          used.push(words.shift()!);
        }
      }
    }
  }
  if (unit === null && words.length > 1) {
    const u = unitFromWord(lower(words[0]));
    if (u) {
      unit = u.key;
      used.push(words.shift()!);
      if (lower(words[0] ?? "") === "of") used.push(words.shift()!);
    }
  }
  // Trailing quantity: "paneer 150g", "dal 1 katori"
  if (amount === null && words.length >= 2) {
    const last = lower(words[words.length - 1]);
    const attached = last.match(/^(\d+(?:\.\d+)?)([a-z]+)$/);
    if (attached && unitFromWord(attached[2])) {
      amount = Number(attached[1]);
      unit = unitFromWord(attached[2])!.key;
      used.push(words.pop()!);
    } else if (words.length >= 3 && unitFromWord(last) && readNumber(lower(words[words.length - 2])) !== null) {
      unit = unitFromWord(last)!.key;
      used.push(words.pop()!);
      amount = readNumber(lower(words.pop()!));
    }
  }
  words = words.filter(Boolean);
  return { quantity: { amount, unit, implied: false, text: used.join(" ") }, rest: words.join(" ") };
}

function splitModifiers(phrase: string): { food: string; modifiers: { kind: "with" | "without"; text: string }[] } {
  const parts = phrase.split(/\s+(with|without|no|less|minus|bina|shivay)\s+/i);
  const food = parts[0];
  const modifiers: { kind: "with" | "without"; text: string }[] = [];
  for (let i = 1; i < parts.length; i += 2) {
    const k = parts[i].toLowerCase();
    const text = (parts[i + 1] ?? "").trim();
    if (!text) continue;
    if (k === "less") modifiers.push({ kind: "with", text: `less ${text}` });
    else modifiers.push({ kind: k === "with" ? "with" : "without", text });
  }
  return { food, modifiers };
}

function splitPreparation(food: string): { base: string; preparation: string[] } {
  let base = ` ${normalizeText(food)} `;
  const found: string[] = [];
  for (const p of [...PREPARATIONS].sort((a, b) => b.length - a.length)) {
    if (base.includes(` ${p} `)) {
      found.push(p);
      base = base.replace(` ${p} `, " ");
    }
  }
  return { base: base.trim(), preparation: found };
}

const CONFIDENT = 0.6;

function chooseMatch(matches: SearchMatch[]): { chosen: Food | null; issue: ParseIssue | null } {
  const [a, b] = matches;
  if (!a || a.score < CONFIDENT) return { chosen: null, issue: { kind: "no-match", message: a ? `No confident match; closest is “${a.food.name}”.` : "No matching food. Search, or create a custom food." } };
  if (b && a.kind !== "exact" && a.score - b.score < 0.05 && a.food.id !== b.food.id) {
    return { chosen: null, issue: { kind: "ambiguous-match", message: `Did you mean “${a.food.name}” or “${b.food.name}”?` } };
  }
  return { chosen: a.food, issue: null };
}

function buildItem(text: string, query: string, quantity: ParsedQuantity, preparation: string[], modifiers: string[], foods: Food[], componentOf: number | null, extraIssues: ParseIssue[] = []): ParsedMealItem {
  const issues: ParseIssue[] = [...extraIssues];
  let matches = searchFoods(foods, query, { limit: 4 });
  // The full phrase failed? try it without preparation words ("paneer bhurji" → "paneer").
  if ((!matches[0] || matches[0].score < CONFIDENT) && preparation.length) {
    const base = splitPreparation(query).base;
    if (base && base !== normalizeText(query)) matches = searchFoods(foods, base, { limit: 4 });
  }
  const { chosen, issue } = chooseMatch(matches);
  if (issue) issues.push(issue);

  let grams: GramResolution | null = null;
  if (chosen) {
    if (quantity.amount === null) {
      issues.push({ kind: "missing-quantity", message: `How much ${chosen.name}? Enter grams or a unit.` });
    } else {
      grams = resolveGrams(chosen, quantity.amount, quantity.unit);
      if (grams.grams === null) issues.push({ kind: "unit-unresolved", message: grams.explanation });
      else if (grams.needsConfirmation) issues.push({ kind: "estimate", message: grams.explanation });
    }
  } else if (quantity.amount === null) {
    issues.push({ kind: "missing-quantity", message: "No quantity given." });
  }
  if (quantity.implied) issues.push({ kind: "estimate", message: `Quantity was not stated: ${quantity.text}. Please confirm.` });

  const matchScore = chosen ? matches[0].score : 0;
  const qtyScore = grams?.grams == null ? 0.3 : grams.needsConfirmation || quantity.implied ? 0.6 : grams.method === "mass" ? 1 : 0.9;
  return {
    text,
    foodQuery: query,
    quantity,
    preparation,
    modifiers,
    matches,
    chosen,
    grams,
    nutrients: chosen && grams?.grams != null ? nutrientsFor(chosen, grams.grams) : null,
    confidence: Math.round(matchScore * qtyScore * 100) / 100,
    issues,
    componentOf,
  };
}

/** Parse free text into reviewable items. `foods` is the user's foods plus the reference list. */
export function parseMealText(text: string, foods: Food[]): ParsedMeal {
  const items: ParsedMealItem[] = [];
  for (const chunk of splitItems(text)) {
    const { quantity, rest } = readQuantity(chunk);
    const { food, modifiers } = splitModifiers(rest);
    const { preparation } = splitPreparation(food);
    const index = items.length;
    items.push(buildItem(chunk, food.trim(), quantity, preparation, modifiers.map((m) => `${m.kind} ${m.text}`), foods, null));

    // "with little sugar" → a separate sugar component with an implied, flagged quantity.
    for (const m of modifiers) {
      if (m.kind === "without") continue;
      const q = readQuantity(m.text);
      let quantity2 = q.quantity;
      let name = q.rest;
      if (quantity2.amount === null) {
        const lowered = normalizeText(m.text);
        const key = Object.keys(QUALITATIVE).sort((a, b) => b.length - a.length).find((k) => lowered.startsWith(`${k} `));
        if (key) {
          const qv = QUALITATIVE[key];
          quantity2 = { amount: qv.amount, unit: qv.unit, implied: true, text: qv.reading };
          name = lowered.slice(key.length).trim();
        }
      }
      if (name) items.push(buildItem(`${m.kind} ${m.text}`, name, quantity2, [], [], foods, index));
    }
  }
  const resolved = items.filter((i) => i.nutrients);
  return {
    items,
    totals: sumProfiles(resolved.map((i) => i.nutrients!)),
    unresolved: items.filter((i) => !i.nutrients).length,
    needsConfirmation: items.filter((i) => i.issues.some((x) => x.kind === "estimate")).length,
  };
}
