"use client";
import * as React from "react";
import { CloudUpload, Download, FileJson, Trash2 } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useSettings, useUsage } from "@/hooks/use-data";
import { useAction } from "@/hooks/use-action";
import { activityCsv, clearAllData, downloadText, foodCsv, measurementsCsv, weightCsv, workoutCsv } from "@/lib/backup/backup";
import { TABLE_LABEL } from "@/lib/cloud/labels";
import { LEGACY_TABLE_NAMES, TABLES, TABLE_NAMES } from "@/lib/cloud/tables";
import { hasUserData, legacyDatabaseExists, readLegacyDatabase } from "@/lib/migration/legacy-indexeddb";
import { invalidateTables } from "@/lib/sync/query-client";
import { todayISO } from "@/lib/utils/dates";
import { BackupBanner, exportBackupNow } from "@/components/backup-banner";
import { RestoreFromFile } from "@/components/backup/restore-from-file";
import { MigrationWizard } from "@/components/migration/migration-wizard";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/feedback";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

const exportJson = exportBackupNow;

/** Shows the legacy-migration card only if this browser still holds v1 data. */
function useLegacyData() {
  const [state, setState] = React.useState<"none" | "present" | "unknown">("unknown");
  React.useEffect(() => {
    (async () => {
      if (!(await legacyDatabaseExists())) return setState("none");
      const ds = await readLegacyDatabase();
      setState(ds && hasUserData(ds) ? "present" : "none");
    })().catch(() => setState("none"));
  }, []);
  return state;
}

export function DataView() {
  const settings = useSettings();
  const usage = useUsage();
  const legacy = useLegacyData();
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const [clearOpen, setClearOpen] = React.useState(false);
  const [typed, setTyped] = React.useState("");

  const csv = (name: string, fn: () => Promise<string>) => () =>
    run(async () => downloadText(`evolv-${name}-${todayISO()}.csv`, await fn(), "text/csv"), `${name[0].toUpperCase() + name.slice(1)} CSV downloaded`);

  const last = settings?.lastBackupAt ? new Date(settings.lastBackupAt) : null;
  const counts = usage?.counts;

  return (
    <div>
      <PageHeader title="Data Management" description="Your records live in your private EVOLV cloud account and sync to every device you sign in on. A backup file is your own copy outside it." />
      <BackupBanner />

      <Callout tone={last ? "info" : "warn"} title={last ? `Last backup: ${last.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}` : "No backup yet"} className="mb-4">
        EVOLV uses the Supabase Free Plan, which does not include backups you can restore. Download a backup regularly and keep it somewhere safe; it is the only copy that does not depend on the cloud service.
      </Callout>

      <div className="grid gap-4 lg:grid-cols-2">
        {legacy === "present" ? (
          <Card className="border-accent-text/40 lg:col-span-2">
            <CardHeader title="Data from before the cloud update" description="This browser still holds records saved by EVOLV 1.x. Move them into your account; they are verified before anything local can be removed." />
            <CardBody>
              <MigrationWizard />
            </CardBody>
          </Card>
        ) : null}
        <Card>
          <CardHeader title="Full backup" description="A versioned JSON file with every record in your account, including original report text." />
          <CardBody className="space-y-3">
            <Button variant="primary" onClick={() => run(exportJson, "Backup downloaded")} disabled={busy}>
              <Download /> Download backup (JSON)
            </Button>
            {counts ? (
              <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-[12.5px] text-muted">
                {TABLE_NAMES.filter((t) => LEGACY_TABLE_NAMES.includes(t) || (counts[TABLES[t].sql] ?? 0) > 0).map((t) => (
                  <li key={t} className="flex justify-between">
                    <span>{TABLE_LABEL[t]}</span>
                    <span className="tabular">{counts[TABLES[t].sql] ?? 0}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Restore from backup" description="The file is checked completely before anything changes. A bad file never touches your data." />
          <CardBody>
            <RestoreFromFile offerSafetyBackup />
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Spreadsheet exports" description="CSV files open in Excel, Numbers or Google Sheets." />
          <CardBody className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={csv("food", foodCsv)}>
              <FileJson /> Food
            </Button>
            <Button variant="secondary" onClick={csv("weight", weightCsv)}>
              <FileJson /> Weight
            </Button>
            <Button variant="secondary" onClick={csv("measurements", measurementsCsv)}>
              <FileJson /> Measurements
            </Button>
            <Button variant="secondary" onClick={csv("activity", activityCsv)}>
              <FileJson /> Activity
            </Button>
            <Button variant="secondary" onClick={csv("workouts", workoutCsv)}>
              <FileJson /> Workouts
            </Button>
          </CardBody>
        </Card>
        <Card className="border-bad/40">
          <CardHeader title="Erase all data" description="Deletes every record in your account, on every device, and restores the default profile and targets." />
          <CardBody className="space-y-3">
            {legacy === "none" ? null : (
              <p className="flex items-center gap-2 text-[12.5px] text-faint">
                <CloudUpload className="size-3.5" /> Data from EVOLV 1.x in this browser is not affected.
              </p>
            )}
            <Button variant="danger" onClick={() => { setTyped(""); setClearOpen(true); }}>
              <Trash2 /> Erase all data
            </Button>
          </CardBody>
        </Card>
      </div>

      <ConfirmDialog
        open={clearOpen}
        onOpenChange={setClearOpen}
        title="Erase all EVOLV data?"
        description="Every food entry, import, weigh-in, measurement, workout and setting will be permanently deleted from your cloud account, on every device. This cannot be undone. Download a backup first if you might need it."
        confirmLabel="Erase everything"
        busy={busy}
        disabled={typed !== "ERASE"}
        onConfirm={async () => {
          if (typed !== "ERASE") return;
          const r = await run(clearAllData, "All data erased");
          if (r.ok) {
            setClearOpen(false);
            await invalidateTables(qc, "all");
          }
        }}
      >
        <label htmlFor="erase-confirm" className="mb-1.5 block text-[13px] text-muted">
          Type <strong className="text-text">ERASE</strong> to confirm
        </label>
        <Input id="erase-confirm" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
      </ConfirmDialog>
    </div>
  );
}
