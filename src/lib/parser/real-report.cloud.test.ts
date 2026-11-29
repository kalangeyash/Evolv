/**
 * The ACTUAL 25 November 2026 report, imported into a real Supabase account.
 * Skipped unless the private fixture exists (see real-report.test.ts).
 */
import { afterAll, describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseReport } from ".";
import { checkDuplicates, commitImport } from "@/lib/import/persist";
import { actAs, deleteTestUsers, newUser } from "@/test/cloud";
import { startFresh } from "@/lib/account/bootstrap";
import { countRows, selectFirst } from "@/lib/cloud/read";
import type { ActivityEntry } from "@/lib/db/types";

const dir = join(process.cwd(), "src/test/fixtures/private");
const file = ["report-2026-11-25.md", "report-2026-11-25.txt"].map((f) => join(dir, f)).find(existsSync);
const RAW = file ? readFileSync(file, "utf8") : "";

afterAll(async () => {
  actAs(null);
  await deleteTestUsers();
});

describe.skipIf(!file)("actual 25 Nov 2026 report — cloud persistence", () => {
  it("imports, persists, and detects the duplicate", async () => {
    actAs(await newUser("real-report"));
    await startFresh();
    const report = parseReport(RAW, { referenceYear: 2026 });
    await commitImport({ report, rawText: RAW, mode: "new", totalsChoice: "calculated", recordWeight: false });
    expect(await countRows("foodEntries", (q) => q.eq("date", "2026-11-25"))).toBe(6);
    expect((await selectFirst<ActivityEntry>("activityEntries", { where: (q) => q.eq("date", "2026-11-25") }))?.steps).toBe(10509);
    const dup = await checkDuplicates(report, RAW);
    expect(dup.identical).not.toBeNull();
  });
});
