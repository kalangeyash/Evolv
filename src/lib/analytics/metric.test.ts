import { describe, expect, it } from "vitest";
import { change, changeTone, targetProgress } from "./metric";

describe("targetProgress", () => {
  it("treats a missing value as unknown, never zero", () => {
    const p = targetProgress(null, 150);
    expect(p.status).toBe("unknown");
    expect(p.percent).toBeNull();
    expect(p.remaining).toBeNull();
  });

  it("treats an actual zero as zero", () => {
    const p = targetProgress(0, 150);
    expect(p.percent).toBe(0);
    expect(p.remaining).toBe(150);
    expect(p.status).toBe("under");
  });

  it("reads atLeast targets", () => {
    expect(targetProgress(160, 150).status).toBe("met");
    expect(targetProgress(160, 150).remaining).toBe(-10);
    expect(targetProgress(100, 150).status).toBe("under");
  });

  it("reads atMost targets", () => {
    expect(targetProgress(20, 25, "atMost").status).toBe("within");
    expect(targetProgress(30, 25, "atMost").status).toBe("over");
  });

  it("reads near targets with a tolerance band", () => {
    expect(targetProgress(2300, 2250, "near", 5).status).toBe("within");
    expect(targetProgress(2000, 2250, "near", 5).status).toBe("under");
    expect(targetProgress(2500, 2250, "near", 5).status).toBe("over");
  });

  it("reports an unknown status for a missing or non-positive target", () => {
    expect(targetProgress(100, null).status).toBe("unknown");
    expect(targetProgress(100, 0).status).toBe("unknown");
  });

  it("keeps the percentage unclamped", () => {
    expect(targetProgress(300, 150).percent).toBe(200);
  });
});

describe("change", () => {
  it("is null when either side is missing", () => {
    expect(change(null, 5)).toBeNull();
    expect(change(5, undefined)).toBeNull();
  });

  it("computes the difference, percentage and direction", () => {
    expect(change(110, 100)).toEqual({ diff: 10, percent: 10, direction: "up" });
    expect(change(90, 100)?.direction).toBe("down");
    expect(change(100, 100)?.direction).toBe("flat");
  });

  it("has no percentage when the previous value is zero", () => {
    expect(change(5, 0)?.percent).toBeNull();
  });
});

describe("changeTone", () => {
  it("is neutral when no direction is inherently better", () => {
    expect(changeTone(change(89, 90), "none")).toBe("neutral");
  });
  it("respects the good direction", () => {
    expect(changeTone(change(9000, 8000), "up")).toBe("good");
    expect(changeTone(change(9000, 8000), "down")).toBe("bad");
  });
});
