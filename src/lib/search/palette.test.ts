import { describe, expect, it } from "vitest";
import { parseDateQuery, scoreMatch, searchPalette, type PaletteItem } from "./palette";

describe("scoreMatch", () => {
  it("ranks exact > prefix > word start > substring", () => {
    expect(scoreMatch("dal", "dal")).toBeGreaterThan(scoreMatch("dal", "dal makhani"));
    expect(scoreMatch("dal", "dal makhani")).toBeGreaterThan(scoreMatch("dal", "moong dal"));
    expect(scoreMatch("dal", "moong dal")).toBeGreaterThan(scoreMatch("al", "moong dal"));
    expect(scoreMatch("xyz", "moong dal")).toBe(0);
  });

  it("matches multi-word queries in any order", () => {
    expect(scoreMatch("paneer rice", "rice with paneer curry")).toBeGreaterThan(0);
  });
});

describe("searchPalette", () => {
  const items: PaletteItem[] = [
    { id: "p1", kind: "page", title: "Nutrition", keywords: ["macros", "protein"] },
    { id: "f1", kind: "food", title: "Protein shake" },
    { id: "f2", kind: "food", title: "Protein bar" },
    { id: "a1", kind: "action", title: "Add food" },
  ];

  it("groups pages before records and matches keywords", () => {
    const r = searchPalette("protein", items);
    expect(r.map((i) => i.id)).toEqual(["p1", "f2", "f1"]);
  });

  it("caps records per kind", () => {
    const many = Array.from({ length: 20 }, (_, i): PaletteItem => ({ id: `f${i}`, kind: "food", title: `Oats ${i}` }));
    expect(searchPalette("oats", many, { food: 5 })).toHaveLength(5);
  });
});

describe("parseDateQuery", () => {
  const today = "2026-11-29";
  it.each([
    ["today", "2026-11-29"],
    ["yesterday", "2026-11-28"],
    ["3 days ago", "2026-11-26"],
    ["2026-11-01", "2026-11-01"],
    ["25 nov", "2026-11-25"],
    ["25 Nov 2025", "2025-11-25"],
    ["25/11/2026", "2026-11-25"],
  ])("%s → %s", (q, expected) => {
    expect(parseDateQuery(q, today)).toBe(expected);
  });

  it("puts a yearless future date in the previous year", () => {
    expect(parseDateQuery("15 dec", today)).toBe("2025-12-15");
  });

  it("returns null for non-dates", () => {
    expect(parseDateQuery("paneer", today)).toBeNull();
  });
});
