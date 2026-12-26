"use client";
import * as React from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CircleCheck, CircleSlash, Clock, RefreshCw, Smartphone, TriangleAlert } from "lucide-react";
import type { HealthIntegration, HealthSyncRun } from "@/lib/health/types";
import { invalidateTables } from "@/lib/sync/query-client";
import { HEALTH_TABLES, type HealthTableName } from "@/lib/cloud/tables";
import { canOpenCompanion, openCompanion } from "@/lib/health/companion";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/feedback";
import { Dialog, DialogContent } from "@/components/ui/dialog";

const HEALTH: HealthTableName[] = Object.keys(HEALTH_TABLES) as HealthTableName[];

export function relativeTime(iso: string | null | undefined): string {
  if (!iso) return "Never";
  const diff = Date.now() - Date.parse(iso);
  const min = Math.round(diff / 60_000);
  if (min < 1) return "Just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? "Yesterday" : `${d} days ago`;
}

export function absoluteTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
}

/** The newest successful sync across connected iPhones. */
export function latestSync(integrations: HealthIntegration[]): { at: string | null; attempt: string | null; status: HealthIntegration["lastStatus"]; error: string | null } {
  let at: string | null = null;
  let attempt: string | null = null;
  let status: HealthIntegration["lastStatus"] = null;
  let error: string | null = null;
  for (const i of integrations) {
    if (i.lastSyncAt && (!at || i.lastSyncAt > at)) at = i.lastSyncAt;
    if (i.lastAttemptAt && (!attempt || i.lastAttemptAt > attempt)) {
      attempt = i.lastAttemptAt;
      status = i.lastStatus;
      error = i.lastError;
    }
  }
  return { at, attempt, status, error };
}

const STATUS: Record<NonNullable<HealthSyncRun["status"]>, { label: string; tone: "good" | "warn" | "bad" | "neutral"; Icon: typeof CircleCheck }> = {
  success: { label: "Completed", tone: "good", Icon: CircleCheck },
  no_changes: { label: "No new data", tone: "good", Icon: CircleCheck },
  warning: { label: "Completed with warnings", tone: "warn", Icon: TriangleAlert },
  failed: { label: "Failed", tone: "bad", Icon: CircleSlash },
};

export function RunStatusBadge({ status }: { status: HealthSyncRun["status"] | null }) {
  if (!status) return <Badge tone="neutral">No syncs yet</Badge>;
  const s = STATUS[status];
  return (
    <Badge tone={s.tone}>
      <s.Icon aria-hidden />
      {s.label}
    </Badge>
  );
}

export function ConnectionBadge({ integrations }: { integrations: HealthIntegration[] | undefined }) {
  if (!integrations) return null;
  const connected = integrations.filter((i) => i.connectionStatus === "connected");
  if (connected.length) {
    return (
      <Badge tone="good">
        <CircleCheck aria-hidden />
        Connected{connected.length > 1 ? ` (${connected.length} iPhones)` : ""}
      </Badge>
    );
  }
  return integrations.length ? (
    <Badge tone="warn">
      <CircleSlash aria-hidden />
      Disconnected
    </Badge>
  ) : (
    <Badge tone="neutral">Not set up</Badge>
  );
}

/**
 * The website's "Sync Now". A browser cannot read Apple Health, so this
 * refreshes everything the EVOLV iPhone app has already uploaded and, on an
 * iPhone, asks the app to run. It never claims Apple Health was queried.
 */
export function useHealthSyncNow(integrations: HealthIntegration[] | undefined) {
  const qc = useQueryClient();
  const [busy, setBusy] = React.useState(false);
  const [installHelp, setInstallHelp] = React.useState(false);

  const refresh = React.useCallback(async () => {
    setBusy(true);
    try {
      await invalidateTables(qc, HEALTH);
      const fresh = qc.getQueryData<HealthIntegration[]>(["healthIntegrations"]) ?? integrations ?? [];
      const last = latestSync(fresh).at;
      toast.success(last ? `Refreshed. The EVOLV iPhone app last uploaded Apple Health data ${relativeTime(last).toLowerCase()}.` : "Refreshed. No Apple Health data has been uploaded yet.");
    } finally {
      setBusy(false);
    }
  }, [qc, integrations]);

  const openApp = React.useCallback(async () => {
    const r = await openCompanion();
    if (r !== "opened") setInstallHelp(true);
  }, []);

  /** Refresh cloud data, then (on iPhone) open the EVOLV iPhone app to fetch new Apple Health data. */
  const syncNow = React.useCallback(async () => {
    await refresh();
    if (canOpenCompanion()) await openApp();
  }, [refresh, openApp]);

  return { busy, refresh, openApp, syncNow, installHelp, setInstallHelp };
}

export function SyncNowButtons({ integrations, compact }: { integrations: HealthIntegration[] | undefined; compact?: boolean }) {
  const s = useHealthSyncNow(integrations);
  const [onIPhone, setOnIPhone] = React.useState(false);
  React.useEffect(() => setOnIPhone(canOpenCompanion()), []);
  return (
    <>
      <Button variant="primary" size={compact ? "sm" : "md"} onClick={() => void s.syncNow()} disabled={s.busy}>
        <RefreshCw className={s.busy ? "animate-spin" : undefined} /> Sync Now
      </Button>
      <Button variant="outline" size={compact ? "sm" : "md"} onClick={() => (onIPhone ? void s.openApp() : s.setInstallHelp(true))}>
        <Smartphone /> Open EVOLV on iPhone
      </Button>
      <InstallHelpDialog open={s.installHelp} onOpenChange={s.setInstallHelp} onIPhone={onIPhone} />
    </>
  );
}

export function InstallHelpDialog({ open, onOpenChange, onIPhone }: { open: boolean; onOpenChange: (o: boolean) => void; onIPhone: boolean }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={onIPhone ? "EVOLV did not open" : "Open EVOLV on your iPhone"}
        description={onIPhone ? "It is probably not installed on this iPhone yet." : "Apple Health can only be read by an app on the iPhone itself. Browsers, including Safari and the installed EVOLV web app, cannot access it."}
      >
        <ol className="list-decimal space-y-2 pl-5 text-[13.5px]">
          <li>Install the EVOLV app on your iPhone (from TestFlight, or built from the <code>ios/</code> folder with Xcode; see the setup guide).</li>
          <li>Sign in with the same email and password you use for EVOLV.</li>
          <li>Open <strong>More → Apple Health</strong>, choose which data to share and how much history to import.</li>
          <li>Tap <strong>Sync Now</strong> there. New data then also syncs in the background when iOS allows it.</li>
        </ol>
        <Callout className="mt-4" tone="info">
          Already installed? Open EVOLV from your Home Screen (More → Apple Health → Sync Now), then come back here: new records appear automatically.
        </Callout>
        <p className="mt-3 text-[12.5px] text-muted">
          Setup guide: <Link className="text-accent-text hover:underline" href="/integrations/#setup">Integrations → Set up Apple Health on iPhone</Link>
        </p>
      </DialogContent>
    </Dialog>
  );
}

export function LastSyncLine({ integrations }: { integrations: HealthIntegration[] }) {
  const l = latestSync(integrations);
  return (
    <span className="inline-flex items-center gap-1.5 text-[12.5px] text-muted">
      <Clock className="size-3.5" aria-hidden />
      Last synced from iPhone: <span className="text-text" title={absoluteTime(l.at)}>{relativeTime(l.at)}</span>
    </span>
  );
}
