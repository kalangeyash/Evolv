import { describe, expect, it } from "vitest";
import { isVerified, methodForEntry, splitByConfidence } from "./provenance";

describe("provenance", () => {
  it("classifies imported report entries as photo estimates", () => {
    expect(methodForEntry({ source: "import" })).toBe("photo");
  });

  it("classifies manual entries as manual estimates by default", () => {
    expect(methodForEntry({ source: "manual" })).toBe("manual");
  });

  it("prefers a stored method over the source", () => {
    expect(methodForEntry({ source: "import", estimationMethod: "label" })).toBe("label");
  });

  it("falls back to unknown for other sources", () => {
    expect(methodForEntry({ source: "backup" })).toBe("unknown");
  });

  it("never counts a photo estimate as verified", () => {
    expect(isVerified("photo")).toBe(false);
    expect(isVerified("weighed")).toBe(true);
  });

  it("splits entries into verified and estimated", () => {
    const s = splitByConfidence([
      { source: "import" },
      { source: "manual", estimationMethod: "weighed" as const },
      { source: "manual" },
    ]);
    expect(s.verified).toHaveLength(1);
    expect(s.estimated).toHaveLength(2);
  });
});
