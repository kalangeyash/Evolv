"use client";
import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, CloudUpload, Download, HardDrive, RotateCcw, Trash2, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/feedback";
import { ConfirmDialog } from "@/components/ui/dialog";
import { ProgressBar } from "@/components/ui/progress";
import { describeCloudError } from "@/lib/cloud/errors";
import { TABLE_LABEL } from "@/lib/cloud/labels";
import { TABLE_NAMES } from "@/lib/cloud/tables";
import type { ConflictPolicy } from "@/lib/migration/plan";
import { prepareLegacyMigration, reportToText, runMigration, type PreparedMigration } from "@/lib/migration/migrate";
import type { MigrationReport } from "@/lib/migration/run";
import { deleteLegacyDatabase, readMarker, writeMarker } from "@/lib/migration/legacy-indexeddb";
import { downloadText } from "@/lib/backup/backup";
import { todayISO } from "@/lib/utils/dates";
import { invalidateTables } from "@/lib/sync/query-client";

type Step =
  | { kind: "scanning" }
  | { kind: "review"; prepared: PreparedMigration }
  | { kind: "running"; done: number; total: number; table: string }
  | { kind: "done"; report: MigrationReport }
  | { kind: "deleted" }
  | { kind: "error"; message: string }
  | { kind: "none" };

/**
 * Moves the v1 IndexedDB data in THIS browser to the signed-in account.
 * Nothing local is deleted unless the migration verified cleanly and the
 * user explicitly asks for it.
 */
export function MigrationWizard({ onFinished }: { onFinished?: () => void }) {
  const qc = useQueryClient();
  const [policy, setPolicy] = React.useState<ConflictPolicy>("newer");
  const [step, setStep] = React.useState<Step>({ kind: "scanning" });
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);

  const scan = React.useCallback(async (p: ConflictPolicy) => {
    setStep({ kind: "scanning" });
    try {
      const prepared = await prepareLegacyMigration(p);
      setStep(prepared ? { kind: "review", prepared } : { kind: "none" });
    } catch (e) {
      setStep({ kind: "error", message: describeCloudError(e).replace("Nothing was saved. ", "") });
    }
  }, []);

  React.useEffect(() => {
    void scan("newer");
  }, [scan]);

  const run = async (prepared: PreparedMigration) => {
    if (!navigator.onLine) {
      setStep({ kind: "error", message: "You are offline. Nothing was uploaded. Reconnect and try again." });
      return;
    }
    setStep({ kind: "running", done: 0, total: 1, table: "" });
    try {
      const report = await runMigration(prepared, (p) => setStep({ kind: "running", done: p.done, total: p.total, table: TABLE_LABEL[p.table] }));
      await invalidateTables(qc, "all");
      setStep({ kind: "done", report });
    } catch (e) {
      setStep({
        kind: "error",
        message: `${describeCloudError(e).replace("Nothing was saved. ", "")} Records already uploaded are safe, and running the migration again will finish the job without creating duplicates.`,
      });
    }
  };

  const removeLocal = async () => {
    setDeleting(true);
    try {
      await deleteLegacyDatabase();
      const m = readMarker();
      if (m) writeMarker({ ...m, deleted: true });
      setConfirmDelete(false);
      setStep({ kind: "deleted" });
    } catch (e) {
      setStep({ kind: "error", message: (e as Error).message });
    } finally {
      setDeleting(false);
    }
  };

  if (step.kind === "scanning") return <p className="text-[13.5px] text-muted">Looking for EVOLV data saved in this browser…</p>;
  if (step.kind === "none") return <Callout tone="info" title="Nothing to move">This browser has no data from the previous version of EVOLV.</Callout>;

  if (step.kind === "error") {
    return (
      <div className="space-y-3">
        <Callout tone="bad" title="The migration did not finish">
          {step.message}
        </Callout>
        <Button variant="primary" onClick={() => scan(policy)}>
          <RotateCcw /> Try again
        </Button>
      </div>
    );
  }

  if (step.kind === "review") {
    const { plan, cloudRecords } = step.prepared;
    const rows = TABLE_NAMES.filter((t) => plan.sourceCounts[t] > 0);
    const conflicts = plan.conflicts;
    const toWrite = TABLE_NAMES.reduce((n, t) => n + plan.data[t].length, 0);
    return (
      <div className="space-y-4 text-[13.5px]">
        <p className="text-muted">
          Found in this browser (kept here until you choose to remove it):
        </p>
        <ul className="grid grid-cols-2 gap-x-6 gap-y-1 text-[13px]">
          {rows.map((t) => (
            <li key={t} className="flex justify-between">
              <span className="text-muted">{TABLE_LABEL[t]}</span>
              <span className="tabular">{plan.sourceCounts[t]}</span>
            </li>
          ))}
        </ul>
        {cloudRecords > 0 ? (
          <Callout tone="warn" title={`Your account already holds ${cloudRecords.toLocaleString("en-IN")} records`}>
            Records are merged, never duplicated. {conflicts.length ? `${conflicts.length} record${conflicts.length === 1 ? "" : "s"} exist in both places (for example your profile, settings or the same day's activity).` : null}
          </Callout>
        ) : null}
        {conflicts.length ? (
          <fieldset className="space-y-2">
            <legend className="mb-1 text-[13px] font-medium">When a record exists in both places</legend>
            {(
              [
                ["newer", "Keep whichever version was edited most recently (recommended)"],
                ["incoming", "Use this browser's version"],
              ] as const
            ).map(([v, label]) => (
              <label key={v} className="flex items-center gap-2">
                <input
                  type="radio"
                  name="policy"
                  className="accent-[var(--accent)]"
                  checked={policy === v}
                  onChange={() => {
                    setPolicy(v);
                    void scan(v);
                  }}
                />
                {label}
              </label>
            ))}
          </fieldset>
        ) : null}
        {plan.supersededImports ? (
          <Callout tone="info" title={`${plan.supersededImports} day${plan.supersededImports === 1 ? " is" : "s are"} already imported in your account`}>
            For those days your account&apos;s version is kept. The older copy of the report is saved as a replaced import (its text is preserved), and its meals, activity and weight are not added a second time.
          </Callout>
        ) : null}
        {plan.danglingRefs.length ? (
          <p className="text-[12.5px] text-faint">
            {plan.danglingRefs.reduce((n, d) => n + d.count, 0)} record(s) point to an import that was deleted earlier; they will be kept without that link.
          </p>
        ) : null}
        <Button variant="primary" onClick={() => run(step.prepared)} disabled={!toWrite && !plan.conflicts.length}>
          <CloudUpload /> Move {toWrite.toLocaleString("en-IN")} records to my account
        </Button>
        {!toWrite ? <p className="text-[12.5px] text-good">Everything here is already in your account.</p> : null}
      </div>
    );
  }

  if (step.kind === "running") {
    return (
      <div className="space-y-2" role="status" aria-live="polite">
        <p className="text-[13.5px]">Uploading {step.table || "records"}… Keep this page open.</p>
        <ProgressBar value={step.done} target={Math.max(step.total, 1)} color="var(--accent)" label="Migration progress" />
        <p className="tabular text-[12.5px] text-muted">
          {step.done.toLocaleString("en-IN")} of {step.total.toLocaleString("en-IN")}
        </p>
      </div>
    );
  }

  if (step.kind === "deleted") {
    return (
      <Callout tone="good" title="Done">
        Your data is in your EVOLV account and the old copy has been removed from this browser.
        {onFinished ? (
          <Button className="mt-3" size="sm" variant="primary" onClick={onFinished}>
            Continue
          </Button>
        ) : null}
      </Callout>
    );
  }

  const { report } = step;
  const totals = report.tables.filter((t) => t.source > 0);
  return (
    <div className="space-y-4 text-[13.5px]">
      {report.ok ? (
        <Callout tone="good" title="Migration verified">
          Every record was found in your account with identical values; {report.relationships.checked} links and {report.nutrition.days} days of nutrition totals were checked.
        </Callout>
      ) : (
        <Callout tone="bad" title="Some records did not verify">
          Your local copy has NOT been touched. Download the report, then run the migration again; it finishes uploads without duplicating anything.
        </Callout>
      )}
      <table className="w-full text-[12.5px]">
        <thead>
          <tr className="border-b border-line text-left text-muted">
            <th className="py-1.5 font-medium">Records</th>
            <th className="py-1.5 text-right font-medium">This browser</th>
            <th className="py-1.5 text-right font-medium">Verified in cloud</th>
          </tr>
        </thead>
        <tbody>
          {totals.map((t) => (
            <tr key={t.table} className="border-b border-line/60">
              <td className="py-1.5">{TABLE_LABEL[t.table]}</td>
              <td className="tabular py-1.5 text-right">{t.source}</td>
              <td className="tabular py-1.5 text-right">
                {t.found + t.keptCloud - t.mismatched.length}
                {t.missing.length || t.mismatched.length ? <XCircle className="ml-1 inline size-3.5 text-bad" /> : <CheckCircle2 className="ml-1 inline size-3.5 text-good" />}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => downloadText(`evolv-migration-report-${todayISO()}.txt`, reportToText(report), "text/plain")}>
          <Download /> Download report
        </Button>
        {report.ok ? (
          <>
            <Button variant="danger" onClick={() => setConfirmDelete(true)}>
              <Trash2 /> Remove old copy from this browser
            </Button>
            {onFinished ? (
              <Button variant="primary" onClick={onFinished}>
                <HardDrive /> Keep it for now and continue
              </Button>
            ) : null}
          </>
        ) : (
          <Button variant="primary" onClick={() => scan(policy)}>
            <RotateCcw /> Run again
          </Button>
        )}
      </div>
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Remove the old copy from this browser?"
        description="Your data is verified in your EVOLV account. This deletes only the pre-cloud copy stored in this browser. It cannot be undone."
        confirmLabel="Remove old copy"
        busy={deleting}
        onConfirm={removeLocal}
      />
    </div>
  );
}
