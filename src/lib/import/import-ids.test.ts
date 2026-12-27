/**
 * BUG-008: concurrent or repeated commits of the same import must derive the
 * same ids (so the database skips the duplicate), while anything that makes
 * the import different must derive different ids.
 */
import { describe, expect, it } from "vitest";
import { importSeed } from "./persist";
import { derivedUuid, idSequence, isUuid } from "@/lib/utils/ids";

const base = { userId: "user-a", date: "2026-03-14", contentHash: "abc", mode: "new" as const, priorImportIds: [] as string[] };

describe("deterministic import ids", () => {
  it("the same import against the same state gets the same ids", () => {
    const a = idSequence(importSeed(base));
    const b = idSequence(importSeed({ ...base, priorImportIds: [] }));
    expect([a("imp"), a("food"), a("food"), a("w")]).toEqual([b("imp"), b("food"), b("food"), b("w")]);
  });

  it("prior import order does not matter", () => {
    expect(importSeed({ ...base, priorImportIds: ["x", "y"] })).toBe(importSeed({ ...base, priorImportIds: ["y", "x"] }));
  });

  it.each([
    ["another user", { userId: "user-b" }],
    ["another date", { date: "2026-03-15" }],
    ["different text", { contentHash: "abd" }],
    ["another mode", { mode: "merge" as const }],
    ["the day changed since", { priorImportIds: ["imp-1"] }],
  ])("%s gets different ids", (_label, over) => {
    expect(idSequence(importSeed({ ...base, ...over }))("imp")).not.toBe(idSequence(importSeed(base))("imp"));
  });

  it("ids within one import are distinct and valid UUIDs", () => {
    const next = idSequence(importSeed(base));
    const ids = Array.from({ length: 500 }, (_, i) => next(i % 2 ? "food" : "set"));
    expect(new Set(ids).size).toBe(500);
    for (const id of ids.slice(0, 20)) expect(isUuid(id)).toBe(true);
  });

  it("derivedUuid has the version 8 and RFC variant bits", () => {
    const id = derivedUuid("anything");
    expect(id[14]).toBe("8");
    expect(["8", "9", "a", "b"]).toContain(id[19]);
    expect(derivedUuid("anything")).toBe(id);
  });
});
