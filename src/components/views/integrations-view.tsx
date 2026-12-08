"use client";
import * as React from "react";
import { HeartPulse, Info, Smartphone, Trash2, Unplug } from "lucide-react";
import { useHealthIntegrations, useHealthRuns, useHealthSummary, useHealthSyncStates } from "@/hooks/use-health";
import { useAction } from "@/hooks/use-action";
import { CATEGORY_LABEL, DAILY_METRICS, SAMPLE_TYPES, type HealthCategory, type MetricSpec, syncTypeLabel } from "@/lib/health/catalog";
import { deleteImportedHealthData, disconnectIntegration } from "@/lib/health/read";
import type { HealthIntegration, HealthSummary } from "@/lib/health/types";
import { formatDay } from "@/lib/utils/dates";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Callout, EmptyState, LoadingBlock } from "@/components/ui/feedback";
import { ConnectionBadge, RunStatusBadge, SyncNowButtons, absoluteTime, latestSync, relativeTime } from "@/components/health/health-sync";

/**
 * Settings → Integrations → Apple Health, and the Sync Center.
 *
 * Everything shown here is what EVOLV's database actually holds and what
 * the iPhone app reported. Nothing is estimated: there is no "next sync"
 * countdown, because iOS alone decides when background syncs run.
 */
export function IntegrationsView() {
  const integrations = useHealthIntegrations();
  const states = useHealthSyncStates();
  const runs = useHealthRuns(50);
  const summary = useHealthSummary();

  if (!integrations || !states || !runs || !summary) return <LoadingBlock label="Loading integrations" />;
  const connected = integrations.filter((i) => i.connectionStatus === "connected");
  const last = latestSync(integrations);
  const lastRun = runs[0] ?? null;
  const failedTypes = states.filter((s) => s.syncStatus === "failed");
  const pendingTypes = lastRun?.details?.pendingTypes ?? [];

  return (
    <div>
      <PageHeader
        title="Integrations"
        description="Apple Health reaches EVOLV through the EVOLV iPhone app, which also does everything this website does. Websites, including Safari and the installed EVOLV web app, cannot read Apple Health."
        actions={<SyncNowButtons integrations={integrations} />}
      />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader
            title={
              <span className="flex items-center gap-2">
                <HeartPulse className="size-5 text-[var(--r-move)]" aria-hidden /> Apple Health
              </span>
            }
            action={<ConnectionBadge integrations={integrations} />}
          />
          <CardBody className="space-y-4">
            <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-[13.5px]">
              <dt className="text-muted">Companion app</dt>
              <dd>{connected.length ? `EVOLV app on ${connected.length} iPhone${connected.length > 1 ? "s" : ""}` : integrations.length ? "Disconnected" : "Not installed or not signed in yet"}</dd>
              <dt className="text-muted">Last successful sync</dt>
              <dd title={absoluteTime(last.at)}>
                {relativeTime(last.at)}
                {last.at ? <span className="text-faint"> · {absoluteTime(last.at)}</span> : null}
              </dd>
              <dt className="text-muted">Last attempt</dt>
              <dd className="flex flex-wrap items-center gap-2">
                <span title={absoluteTime(last.attempt)}>{relativeTime(last.attempt)}</span>
                <RunStatusBadge status={last.status} />
              </dd>
              <dt className="text-muted">Imported records</dt>
              <dd className="tabular">{totalRecords(summary).toLocaleString("en-IN")}</dd>
            </dl>
            {last.error && (last.status === "failed" || last.status === "warning") ? (
              <Callout tone={last.status === "failed" ? "bad" : "warn"} title="Last sync problem">
                <p>{last.error}</p>
                <p className="text-muted">The iPhone app retries automatically with increasing delays. Data that was not confirmed stays on the iPhone and is sent on the next successful run.</p>
              </Callout>
            ) : null}
            {failedTypes.length || pendingTypes.length ? (
              <Callout tone="warn" title="Waiting on the iPhone">
                {failedTypes.length ? <p>Failed: {failedTypes.map((s) => syncTypeLabel(s.dataType)).join(", ")}.</p> : null}
                {pendingTypes.length ? <p>Not finished in the last run: {pendingTypes.map(syncTypeLabel).join(", ")}.</p> : null}
                <p className="text-muted">Retry from the iPhone app (More → Apple Health → Sync Now, or Failed syncs → Retry now).</p>
              </Callout>
            ) : null}
            <Callout tone="info">
              Background synchronization is controlled by iOS. The EVOLV iPhone app asks to be woken when Apple Health changes, but iOS decides when that happens (often within an hour, sometimes much later, and not while the iPhone is locked after a restart). Opening the app or tapping Sync Now there syncs immediately.
            </Callout>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="iPhones" description="Each installation of the EVOLV iPhone app connected to Apple Health" />
          <CardBody>
            {integrations.length ? <DeviceList integrations={integrations} /> : <EmptyState icon={<Smartphone />} title="No iPhone connected yet" body="Install the EVOLV iPhone app, sign in with this EVOLV account and connect Apple Health in More → Apple Health." action={{ label: "How to set it up", href: "/integrations/#setup" }} />}
          </CardBody>
        </Card>
      </div>

      <Card className="mt-4">
        <CardHeader title="Imported records by category" description="Rows EVOLV holds from Apple Health (deleted ones excluded)" />
        <CardBody>
          <CategoryCounts summary={summary} enabled={new Set(connected.flatMap((i) => i.enabledTypes))} />
        </CardBody>
      </Card>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Data types" description="Per type, as last reported by the iPhone app" />
          <CardBody>
            {states.length ? (
              <div className="max-h-[420px] overflow-auto">
                <table className="w-full text-[13px]">
                  <thead className="sticky top-0 bg-surface">
                    <tr className="border-b border-line text-left text-[12px] text-muted">
                      <th className="py-2 font-medium">Type</th>
                      <th className="py-2 font-medium">Status</th>
                      <th className="py-2 text-right font-medium">Last success</th>
                    </tr>
                  </thead>
                  <tbody>
                    {states.map((s) => (
                      <tr key={s.id} className="border-b border-line/60 align-top">
                        <td className="py-2 pr-2">
                          {syncTypeLabel(s.dataType)}
                          {s.lastError ? <span className="block text-[12px] text-warn">{s.lastError}</span> : null}
                        </td>
                        <td className="py-2">
                          <Badge tone={s.syncStatus === "ok" ? "good" : s.syncStatus === "failed" ? "bad" : "neutral"}>{s.syncStatus === "ok" ? "OK" : s.syncStatus === "failed" ? "Failed" : "Pending"}</Badge>
                        </td>
                        <td className="tabular py-2 text-right text-muted" title={absoluteTime(s.lastSuccessfulSyncAt)}>{relativeTime(s.lastSuccessfulSyncAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-[13px] text-muted">No data types have synced yet.</p>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Sync history" description="The newest 50 runs, from every iPhone" />
          <CardBody>
            {runs.length ? (
              <ul className="max-h-[420px] divide-y divide-line overflow-auto">
                {runs.map((r) => (
                  <li key={r.id} className="py-2.5 text-[13px]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="flex items-center gap-2">
                        <RunStatusBadge status={r.status} />
                        <span className="text-muted">{TRIGGER[r.trigger] ?? r.trigger}</span>
                      </span>
                      <span className="tabular text-faint">{absoluteTime(r.finishedAt)}</span>
                    </div>
                    <p className="tabular mt-1 text-muted">
                      +{r.inserted} new · {r.updated} updated · {r.deleted} deleted · {r.skipped} unchanged{r.failed ? ` · ${r.failed} failed` : ""} · {(r.durationMs / 1000).toFixed(1)} s
                    </p>
                    {r.error ? <p className="mt-0.5 text-[12px] text-warn">{r.error}</p> : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[13px] text-muted">No synchronization has run yet.</p>
            )}
          </CardBody>
        </Card>
      </div>

      <ReconciliationCard />
      <SetupCard />
      <DangerZone hasData={totalRecords(summary) > 0} hasConnected={connected.length > 0} />
    </div>
  );
}

const TRIGGER: Record<string, string> = {
  manual: "Sync Now",
  background: "Background",
  foreground: "App opened",
  initial: "First import",
  backfill: "History import",
  retry: "Automatic retry",
};

function totalRecords(s: HealthSummary): number {
  return Object.values(s.samples).reduce((a, c) => a + c.count, 0) + Object.values(s.metrics).reduce((a, c) => a + c.count, 0) + s.workouts.count;
}

function DeviceList({ integrations }: { integrations: HealthIntegration[] }) {
  const { run, busy } = useAction();
  const [confirm, setConfirm] = React.useState<HealthIntegration | null>(null);
  return (
    <>
      <ul className="divide-y divide-line">
        {integrations.map((i) => (
          <li key={i.id} className="flex flex-wrap items-start justify-between gap-3 py-3 text-[13.5px]">
            <div className="min-w-0">
              <p className="flex items-center gap-2 font-medium">
                <Smartphone className="size-4 text-muted" aria-hidden />
                {i.deviceName ?? "iPhone"} {i.deviceModel ? <span className="text-faint">({i.deviceModel})</span> : null}
              </p>
              <p className="mt-0.5 text-[12.5px] text-muted">
                iOS {i.osVersion ?? "?"} · EVOLV {i.appVersion ?? "?"} · {i.enabledTypes.length} data types
              </p>
              <p className="text-[12.5px] text-muted">
                {i.connectionStatus === "connected" ? `Connected ${relativeTime(i.connectedAt).toLowerCase()}` : `Disconnected ${relativeTime(i.disconnectedAt).toLowerCase()}`} · History from {i.historyStart ? formatDay(i.historyStart, "d MMM yyyy") : "the beginning"}
              </p>
            </div>
            {i.connectionStatus === "connected" ? (
              <Button size="sm" variant="outline" onClick={() => setConfirm(i)}>
                <Unplug /> Disconnect
              </Button>
            ) : (
              <Badge tone="warn">Disconnected</Badge>
            )}
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={!!confirm}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Disconnect this iPhone?"
        description="EVOLV will refuse further uploads from it, and the iPhone app stops syncing the next time it runs. Records already imported stay in EVOLV. To reconnect, open EVOLV on the iPhone → More → Apple Health."
        confirmLabel="Disconnect"
        busy={busy}
        onConfirm={async () => {
          const r = await run(() => disconnectIntegration(confirm!.id), "iPhone disconnected");
          if (r.ok) setConfirm(null);
        }}
      />
    </>
  );
}

function CategoryCounts({ summary, enabled }: { summary: HealthSummary; enabled: Set<string> }) {
  const rows = new Map<HealthCategory, { label: string; count: number; first: string | null; last: string | null }[]>();
  const add = (cat: HealthCategory, label: string, c: { count: number; first: string | null; last: string | null }) => {
    if (!rows.has(cat)) rows.set(cat, []);
    rows.get(cat)!.push({ label, ...c });
  };
  for (const [k, c] of Object.entries(summary.samples)) {
    const spec = (SAMPLE_TYPES as Record<string, MetricSpec>)[k];
    add(spec?.category ?? "activity", spec?.label ?? k, c);
  }
  for (const [k, c] of Object.entries(summary.metrics)) {
    const spec = (DAILY_METRICS as Record<string, MetricSpec>)[k];
    add(spec?.category ?? "activity", `${spec?.label ?? k} (daily)`, c);
  }
  if (summary.workouts.count) add("workouts", "Workouts", summary.workouts);
  if (!rows.size) {
    return <p className="text-[13px] text-muted">{enabled.size ? "Nothing imported yet. Run Sync Now in the iPhone app (More → Apple Health)." : "Nothing imported. Connect Apple Health in the iPhone app (More → Apple Health) to start."}</p>;
  }
  return (
    <div className="grid gap-x-8 gap-y-5 md:grid-cols-2 xl:grid-cols-3">
      {Array.from(rows.entries()).map(([cat, list]) => (
        <section key={cat}>
          <h3 className="mb-1.5 text-[12px] font-semibold uppercase tracking-wide text-faint">{CATEGORY_LABEL[cat]}</h3>
          <ul className="space-y-1 text-[13px]">
            {list.sort((a, b) => b.count - a.count).map((r) => (
              <li key={r.label} className="flex justify-between gap-3">
                <span className="truncate">{r.label}</span>
                <span className="tabular shrink-0 text-muted">
                  {r.count.toLocaleString("en-IN")}
                  {r.first ? <span className="text-faint"> · {formatDay(r.first, "d MMM yy")}–{formatDay(r.last!, "d MMM yy")}</span> : null}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {summary.deleted ? <p className="text-[12px] text-faint md:col-span-2 xl:col-span-3">{summary.deleted.toLocaleString("en-IN")} records were deleted in Apple Health; EVOLV keeps them marked as deleted for audit and never shows or counts them.</p> : null}
    </div>
  );
}

function ReconciliationCard() {
  return (
    <Card className="mt-4">
      <CardHeader title="How Apple Health and EVOLV data are combined" description="Nothing is counted twice, and nothing you entered is overwritten" />
      <CardBody className="grid gap-4 text-[13px] md:grid-cols-2">
        <ul className="list-disc space-y-1.5 pl-4">
          <li><strong>Activity</strong>: a value you entered or corrected in EVOLV wins; otherwise Apple Health (measured, whole day); otherwise the value from a Gemini report.</li>
          <li><strong>Steps, energy, distance</strong>: daily totals are computed by Apple Health itself, which merges iPhone and Apple Watch so overlapping readings are not added up.</li>
          <li><strong>Active vs total energy</strong>: Move (active) calories are never treated as total burn. Total = active + resting, only where both are measured.</li>
        </ul>
        <ul className="list-disc space-y-1.5 pl-4">
          <li><strong>Weight and measurements</strong>: your EVOLV entries for a day take precedence; Apple Health fills days you did not log.</li>
          <li><strong>Workouts</strong>: an Apple Watch workout that matches an EVOLV session (same day and type, start within 20 min) is shown once, keeping your sets and reps.</li>
          <li><strong>Nutrition</strong>: intake comes only from your EVOLV meals and Gemini imports. Dietary data other apps wrote to Apple Health is shown separately for reference.</li>
          <li><strong>Deletions</strong> in Apple Health remove only the matching Apple Health records here, never EVOLV entries.</li>
        </ul>
      </CardBody>
    </Card>
  );
}

function SetupCard() {
  return (
    <Card className="mt-4" id="setup">
      <CardHeader title="Set up Apple Health on iPhone" description="About five minutes, once per iPhone" />
      <CardBody className="grid gap-6 text-[13.5px] md:grid-cols-2">
        <ol className="list-decimal space-y-2 pl-5">
          <li>Install <strong>EVOLV</strong> on your iPhone: from TestFlight if you were invited, or build it from the project&rsquo;s <code>ios/</code> folder in Xcode (needs a Mac and an Apple Developer account; see <code>ios/README.md</code>).</li>
          <li>Open it and sign in with the same email and password as this website. Everything you log on either one appears on the other.</li>
          <li>Go to <strong>More → Apple Health</strong>, choose the categories to share, then confirm them on Apple&rsquo;s screen.</li>
          <li>Pick how much history to import (7 days to all of it). The first import shows its progress and can be resumed if interrupted.</li>
          <li>Done. New data syncs in the background when iOS allows, whenever you open EVOLV, and when you tap Sync Now.</li>
        </ol>
        <div className="space-y-3 text-muted">
          <p className="flex gap-2"><Info className="mt-0.5 size-4 shrink-0" aria-hidden /> To review or revoke access later: iPhone Settings → Health → Data Access &amp; Devices → EVOLV. Apple does not tell apps which types you allowed, so EVOLV never claims access it cannot verify; types you turn off simply stop receiving data.</p>
          <p>What reaches EVOLV depends on your devices, iOS version and the apps that write to Apple Health. Not every iPhone or Apple Watch measures every type.</p>
        </div>
      </CardBody>
    </Card>
  );
}

function DangerZone({ hasData, hasConnected }: { hasData: boolean; hasConnected: boolean }) {
  const { run, busy } = useAction();
  const [open, setOpen] = React.useState(false);
  const [alsoDisconnect, setAlsoDisconnect] = React.useState(true);
  const [typed, setTyped] = React.useState("");
  const [discOpen, setDiscOpen] = React.useState(false);
  return (
    <Card className="mt-4">
      <CardHeader title="Disconnect or delete" />
      <CardBody className="flex flex-col gap-4 text-[13.5px] md:flex-row md:items-start md:justify-between">
        <div className="max-w-2xl space-y-1 text-muted">
          <p><strong className="text-text">Disconnect</strong> stops every iPhone from uploading. Imported records stay.</p>
          <p><strong className="text-text">Delete imported Apple Health records</strong> permanently removes what the iPhone app uploaded from Apple Health. Your meals, Gemini imports, manual entries and Apple Health itself are not touched.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={!hasConnected} onClick={() => setDiscOpen(true)}>
            <Unplug /> Disconnect all
          </Button>
          <Button variant="danger" disabled={!hasData} onClick={() => { setTyped(""); setOpen(true); }}>
            <Trash2 /> Delete imported records
          </Button>
        </div>
      </CardBody>
      <ConfirmDialog
        open={discOpen}
        onOpenChange={setDiscOpen}
        title="Disconnect Apple Health on every iPhone?"
        description="Uploads stop immediately on the server side. The iPhone app stops its observers the next time it runs. Imported records are kept."
        confirmLabel="Disconnect all"
        busy={busy}
        onConfirm={async () => {
          const r = await run(() => disconnectIntegration(null), "Apple Health disconnected");
          if (r.ok) setDiscOpen(false);
        }}
      />
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Delete all imported Apple Health records?"
        description="This permanently deletes the samples, daily totals and workouts the iPhone app uploaded from Apple Health. It cannot be undone here, but the originals remain in Apple Health."
        confirmLabel="Delete permanently"
        busy={busy}
        disabled={typed.trim().toUpperCase() !== "DELETE"}
        onConfirm={async () => {
          const r = await run(() => deleteImportedHealthData(alsoDisconnect));
          if (r.ok) {
            const v = r.value;
            const { toast } = await import("sonner");
            toast.success(`Deleted ${(v.samples + v.workouts + v.daily_metrics).toLocaleString("en-IN")} imported Apple Health records.`);
            setOpen(false);
          }
        }}
      >
        <label className="mt-1 flex items-start gap-2.5 text-[13px]">
          <input type="checkbox" className="mt-0.5 size-4 accent-[var(--accent)]" checked={alsoDisconnect} onChange={(e) => setAlsoDisconnect(e.target.checked)} />
          <span>
            Also disconnect every iPhone
            <span className="block text-[12px] text-faint">Leave unticked to start a fresh import: the iPhone app will upload your history again on its next run.</span>
          </span>
        </label>
        <label className="mt-3 block text-[13px]">
          Type <strong>DELETE</strong> to confirm
          <input className="mt-1.5 h-10 w-full rounded-[10px] border border-line bg-surface-2 px-3 text-[14px]" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" aria-label="Type DELETE to confirm" />
        </label>
      </ConfirmDialog>
    </Card>
  );
}
