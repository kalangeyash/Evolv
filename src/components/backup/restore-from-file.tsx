"use client";
import * as React from "react";
import { AlertTriangle, ShieldCheck, Upload } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/feedback";
import { useAction } from "@/hooks/use-action";
import { restoreBackup, validateBackupText, type BackupValidation, type RestoreResult } from "@/lib/backup/backup";
import { TABLE_LABEL } from "@/lib/cloud/labels";
import { TABLE_NAMES, type TableName } from "@/lib/cloud/tables";
import { countRows } from "@/lib/cloud/read";
import { invalidateTables } from "@/lib/sync/query-client";
import { useAuth } from "@/components/auth/auth-provider";
import { exportBackupNow } from "@/components/backup-banner";

/**
 * Choose a backup file → validate it completely → show what it contains and
 * whose it is → replace this account's data in one transaction → report.
 */
export function RestoreFromFile({ onRestored, offerSafetyBackup = false }: { onRestored?: () => void; offerSafetyBackup?: boolean }) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const { run, busy } = useAction();
  const fileRef = React.useRef<HTMLInputElement>(null);
  const [check, setCheck] = React.useState<(BackupValidation & { fileName: string }) | null>(null);
  const [result, setResult] = React.useState<RestoreResult | null>(null);

  const [current, setCurrent] = React.useState<Partial<Record<TableName, number>> | null>(null);
  const onFile = async (file: File) => {
    setResult(null);
    setCurrent(null);
    const v = validateBackupText(await file.text());
    setCheck({ ...v, fileName: file.name });
    // What the restore would replace: this account's current row counts.
    if (v.ok) {
      const counts = await Promise.all(TABLE_NAMES.map(async (t) => [t, await countRows(t).catch(() => -1)] as const));
      setCurrent(Object.fromEntries(counts));
    }
  };

  const b = check?.backup;
  const foreign = b ? b.formatVersion < 2 || b.ownerId !== user?.id : false;

  return (
    <div className="space-y-3 text-[13.5px]">
      <input
        ref={fileRef}
        type="file"
        accept="application/json,.json"
        className="sr-only"
        aria-label="Choose backup file"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void onFile(f);
          e.target.value = "";
        }}
      />
      <Button variant="outline" onClick={() => fileRef.current?.click()}>
        <Upload /> Choose backup file
      </Button>

      {result ? (
        <Callout tone="good" title="Backup restored">
          {Object.entries(result.restored)
            .map(([t, n]) => `${n} ${TABLE_LABEL[t as keyof typeof TABLE_LABEL].toLowerCase()}`)
            .join(", ")}
          .{result.idsReissued ? " The file came from another account or an older EVOLV, so records were given new ids for this account." : ""}
          {result.linksCleared ? ` ${result.linksCleared} link(s) to records missing from the file were cleared.` : ""}
        </Callout>
      ) : null}

      {check && !check.ok ? (
        <div className="space-y-2">
          <p className="flex items-center gap-2 text-bad">
            <AlertTriangle className="size-4" /> {check.fileName} cannot be restored. Nothing was changed.
          </p>
          <ul className="list-disc space-y-1 pl-5 text-muted">
            {check.errors.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {b && !result ? (
        <div className="space-y-3">
          <p className="text-muted">
            <strong className="text-text">{check!.fileName}</strong> — exported {new Date(b.exportedAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
            {b.formatVersion < 2 ? " by EVOLV 1.x (browser storage)" : ""}. Contains:
          </p>
          <table className="w-full max-w-lg text-[12.5px]">
            <caption className="sr-only">Records in the backup compared with your account now</caption>
            <thead>
              <tr className="text-left text-muted"><th className="font-normal">Record type</th><th className="text-right font-normal">In backup</th><th className="text-right font-normal">In account now</th></tr>
            </thead>
            <tbody>
              {TABLE_NAMES.filter((t) => (b.data[t]?.length ?? 0) > 0 || (current?.[t] ?? 0) > 0).map((t) => (
                <tr key={t} className="border-t border-line/50">
                  <td className="py-0.5 text-muted">{TABLE_LABEL[t]}</td>
                  <td className="tabular py-0.5 text-right">{b.data[t]?.length ?? 0}</td>
                  <td className="tabular py-0.5 text-right">{current ? (current[t]! < 0 ? "?" : current[t]) : "…"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {foreign ? (
            <Callout tone="info" title={b.formatVersion < 2 ? "Backup from EVOLV 1.x" : "Backup from a different account"}>
              It will be restored into the account you are signed in to ({user?.email}) with new record ids. The other account is not affected.
            </Callout>
          ) : null}
          {check!.warnings.map((w, i) => (
            <Callout key={i} tone="warn">
              {w}
            </Callout>
          ))}
          <Callout tone="warn" title="Restoring replaces everything in your account">
            All current records on every device are replaced by the backup, in one step. If anything fails, nothing changes.
          </Callout>
          <div className="flex flex-wrap gap-2">
            {offerSafetyBackup ? (
              <Button variant="outline" disabled={busy} onClick={() => run(exportBackupNow, "Safety backup downloaded")}>
                <ShieldCheck /> Download safety backup first
              </Button>
            ) : null}
            <Button
              variant="danger"
              disabled={busy}
              onClick={async () => {
                const r = await run(() => restoreBackup(b), "Backup restored");
                if (r.ok) {
                  setResult(r.value);
                  setCheck(null);
                  await invalidateTables(qc, "all");
                  onRestored?.();
                }
              }}
            >
              Replace my data with this backup
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
