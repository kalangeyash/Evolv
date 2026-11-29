import { describe, expect, it } from "vitest";
import { loadFixture } from "@/test/fixtures";
import { parseReport } from ".";

/** Header layout from the 29 Nov 2026 report (reported by the owner). */
const HEADER = `DAILY NUTRITION & FITNESS JOURNAL — Sunday, November 29, 2026 (IST)
Goal: Body Recomposition (Fat Loss + Muscle Gain) | Height: 6'0"
Morning Weigh-In: 88.0 kg (-0.8 kg from Nov 28 [88.8 kg] | -2.0 kg total from 90.0 kg start)
`;

describe("morning weigh-in line", () => {
  const body = loadFixture("report-2026-11-25.md").split("\n").slice(7).join("\n");
  const report = parseReport(HEADER + "\n" + body, { referenceYear: 2026 });

  it("reads today's weight, not the previous or starting weight mentioned on the same line", () => {
    expect(report.metadata.weightKg).toBe(88);
  });

  it("still reads the date and goal from the same header", () => {
    expect(report.metadata.date).toBe("2026-11-29");
    expect(report.metadata.goal).toMatch(/Body Recomposition/);
  });

  it.each([
    ["Weigh-in: 87.6 kg", 87.6],
    ["**Morning weigh-in:** 87.6kg", 87.6],
    ["Fasted weight: 87.6 kg", 87.6],
  ])("%s", (line, kg) => {
    const r = parseReport(`Date: 29 November 2026\n${line}\n\n` + body, { referenceYear: 2026 });
    expect(r.metadata.weightKg).toBe(kg);
  });
});
