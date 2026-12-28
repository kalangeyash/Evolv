"use client";
import * as React from "react";
import Link from "next/link";
import { HeartPulse, Monitor, Moon, Sun } from "lucide-react";
import { useSettings, useUsage } from "@/hooks/use-data";
import { useAction } from "@/hooks/use-action";
import { updateSettings, ValidationError } from "@/lib/db/repos";
import { CLOUD_SCHEMA_VERSION } from "@/lib/backup/backup";
import { supabaseConfig } from "@/lib/supabase/client";
import { useSyncStatus } from "@/lib/sync/status";
import { PARSER_VERSION } from "@/lib/parser";
import { applyTheme } from "@/components/providers";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { LoadingBlock } from "@/components/ui/feedback";
import { Field, Input, parseInputNumber } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { cn } from "@/lib/utils/cn";
import { InstallGuide } from "@/components/install-guide";
import { isIOS, isStandalone, notificationsSupported } from "@/lib/utils/platform";
import { OfflineSettingsCard } from "@/components/v3/offline-sync";
import { Exercise3DSettings } from "@/components/exercise3d/settings-3d";

export function SettingsView() {
  const settings = useSettings();
  const { run } = useAction();
  const [tol, setTol] = React.useState("");
  const [remind, setRemind] = React.useState("");
  React.useEffect(() => {
    if (settings) {
      setTol(String(settings.calorieTolerancePct));
      setRemind(String(settings.backupReminderDays));
    }
  }, [settings]);
  if (!settings) return <LoadingBlock />;

  const themes = [
    { v: "dark", label: "Dark", icon: Moon },
    { v: "light", label: "Light", icon: Sun },
    { v: "system", label: "System", icon: Monitor },
  ] as const;

  return (
    <div>
      <PageHeader title="Settings" />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Appearance" />
          <CardBody>
            <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Theme">
              {themes.map((t) => (
                <button
                  key={t.v}
                  type="button"
                  role="radio"
                  aria-checked={settings.theme === t.v}
                  onClick={() => {
                    applyTheme(t.v);
                    void run(() => updateSettings({ theme: t.v }));
                  }}
                  className={cn("flex flex-col items-center gap-2 rounded-[12px] border p-4 text-[13px] font-medium", settings.theme === t.v ? "border-accent-text bg-surface-2" : "border-line hover:bg-surface-2")}
                >
                  <t.icon className="size-5" />
                  {t.label}
                </button>
              ))}
            </div>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Analytics" />
          <CardBody className="space-y-4">
            <form
              className="flex items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const n = parseInputNumber(tol);
                if (n === null || !Number.isFinite(n) || n < 1 || n > 25) return void run(() => Promise.reject(new ValidationError("Tolerance must be between 1% and 25%.")));
                void run(() => updateSettings({ calorieTolerancePct: n }), "Calorie range saved");
              }}
            >
              <Field label="Calorie “within target” range (± %)" htmlFor="s-tol" hint="Used for calorie target checks across EVOLV" className="flex-1">
                <Input id="s-tol" inputMode="decimal" value={tol} onChange={(e) => setTol(e.target.value)} />
              </Field>
              <button type="submit" className="h-10 rounded-[10px] bg-surface-3 px-4 text-sm font-medium hover:bg-line">
                Save
              </button>
            </form>
            <div>
              <p className="mb-1.5 text-[13px] font-medium text-muted">Default Overview range</p>
              <Segmented label="Overview range" value={settings.dashboardRangeDays} onChange={(v) => void run(() => updateSettings({ dashboardRangeDays: v }))} options={[{ value: 7, label: "7 days" }, { value: 14, label: "14 days" }, { value: 30, label: "30 days" }]} />
            </div>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Backups" />
          <CardBody>
            <form
              className="flex items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const n = parseInputNumber(remind);
                if (n === null || !Number.isFinite(n) || n < 0 || n > 90) return void run(() => Promise.reject(new ValidationError("Enter 0–90 days.")));
                void run(() => updateSettings({ backupReminderDays: Math.round(n) }), "Reminder saved");
              }}
            >
              <Field label="Remind me to back up every (days)" htmlFor="s-remind" hint="0 turns reminders off" className="flex-1">
                <Input id="s-remind" inputMode="numeric" value={remind} onChange={(e) => setRemind(e.target.value)} />
              </Field>
              <button type="submit" className="h-10 rounded-[10px] bg-surface-3 px-4 text-sm font-medium hover:bg-line">
                Save
              </button>
            </form>
            <p className="mt-3 text-[12.5px] text-muted">When a backup is due, a banner appears on the Overview and Data pages until you back up or snooze it. Reminders only appear when something changed since your last backup.</p>
            <NotificationOptIn enabled={!!settings.backupNotifications} />
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Integrations" description="Connect Apple Health through the EVOLV iPhone app" />
          <CardBody className="space-y-3 text-[13.5px]">
            <p className="text-muted">Steps, workouts, sleep, weight and heart data from Apple Health appear across EVOLV once Apple Health is connected in the EVOLV iPhone app. Browsers cannot read Apple Health themselves.</p>
            <Link href="/integrations/" className="inline-flex h-10 items-center gap-2 rounded-[10px] bg-surface-3 px-4 text-sm font-medium hover:bg-line">
              <HeartPulse className="size-4" aria-hidden /> Apple Health and Sync Center
            </Link>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Install on this device" />
          <CardBody>
            <InstallGuide />
          </CardBody>
        </Card>
        <CloudCard />
        <OfflineSettingsCard />
        <Exercise3DSettings />
      </div>
    </div>
  );
}

const FREE_PLAN_DB_BYTES = 500 * 1024 * 1024;
const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;

/** Connection status, application-level usage and Free Plan limits. */
function CloudCard() {
  const usage = useUsage();
  const online = useSyncStatus((s) => s.online);
  const realtime = useSyncStatus((s) => s.realtime);
  const lastSyncedAt = useSyncStatus((s) => s.lastSyncedAt);
  const loadError = useSyncStatus((s) => s.loadError);
  const host = (() => {
    try {
      return new URL(supabaseConfig()?.url ?? "").host;
    } catch {
      return "not configured";
    }
  })();
  const records = usage ? Object.values(usage.counts).reduce((a, b) => a + b, 0) : null;
  const status = !online ? "Offline" : loadError ? "Cannot reach the database" : "Connected";
  return (
    <Card className="lg:col-span-2">
      <CardHeader title="Cloud database and sync" description="EVOLV keeps your records in a Supabase PostgreSQL database on the Free Plan." />
      <CardBody className="grid gap-6 text-[13.5px] md:grid-cols-2">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[13px]">
          <dt className="text-muted">Status</dt>
          <dd className={cn(!online || loadError ? "text-warn" : "text-good")}>{status}</dd>
          <dt className="text-muted">Live updates</dt>
          <dd>{realtime === "live" ? "On (changes from other devices appear automatically)" : realtime === "connecting" ? "Connecting…" : "Off (refreshes when EVOLV regains focus)"}</dd>
          <dt className="text-muted">Last checked</dt>
          <dd className="tabular">{lastSyncedAt ? new Date(lastSyncedAt).toLocaleTimeString("en-IN", { timeStyle: "short" }) : "—"}</dd>
          <dt className="text-muted">Database</dt>
          <dd className="break-all">{host}</dd>
          <dt className="text-muted">Your records</dt>
          <dd className="tabular">{records === null ? "…" : records.toLocaleString("en-IN")}</dd>
          <dt className="text-muted">Original report text</dt>
          <dd className="tabular">{usage ? mb(usage.raw_report_bytes) : "…"}</dd>
          <dt className="text-muted">Database size</dt>
          <dd className="tabular">
            {usage ? `${mb(usage.database_bytes)} of 500 MB (${Math.round((usage.database_bytes / FREE_PLAN_DB_BYTES) * 100)}%)` : "…"}
          </dd>
          <dt className="text-muted">App version</dt>
          <dd className="tabular">{process.env.NEXT_PUBLIC_APP_VERSION}</dd>
          <dt className="text-muted">Database schema</dt>
          <dd className="tabular">v{CLOUD_SCHEMA_VERSION}</dd>
          <dt className="text-muted">Report parser</dt>
          <dd className="tabular">v{PARSER_VERSION}</dd>
        </dl>
        <div className="space-y-2 text-[12.5px] text-muted">
          <p className="font-medium text-text">Free Plan: what to know</p>
          <ul className="list-disc space-y-1 pl-4">
            <li>Viewing and saving data needs an internet connection. Offline, EVOLV shows what it loaded earlier in the session and saves nothing.</li>
            <li>Free projects are paused after about a week with no activity. Opening EVOLV regularly keeps it active; a paused project is restored from the Supabase dashboard.</li>
            <li>The database limit is 500 MB. Years of daily logging use a small fraction of that; the size shown above is the whole database.</li>
            <li>The Free Plan includes no restorable backups. Use Data Management → Download backup regularly.</li>
            <li>No analytics, trackers or AI services. Requests go only to this site and your Supabase project.</li>
          </ul>
        </div>
      </CardBody>
    </Card>
  );
}

/** Optional, permission-gated system notification for due backups. */
function NotificationOptIn({ enabled }: { enabled: boolean }) {
  const { run } = useAction();
  const [perm, setPerm] = React.useState<NotificationPermission | "unsupported">("default");
  const [iosBrowser, setIosBrowser] = React.useState(false);
  React.useEffect(() => {
    setPerm(notificationsSupported() ? Notification.permission : "unsupported");
    setIosBrowser(isIOS() && !isStandalone());
  }, []);
  if (perm === "unsupported") {
    return (
      <p className="mt-3 text-[12.5px] text-faint">
        {iosBrowser ? "System notifications on iPhone and iPad need EVOLV added to the Home Screen (iOS 16.4 or later). The in-app banner still works." : "This browser does not support notifications. The in-app banner still works."}
      </p>
    );
  }
  return (
    <label className="mt-3 flex items-start gap-2.5 text-[13px]">
      <input
        type="checkbox"
        className="mt-0.5 size-4 accent-[var(--accent)]"
        checked={enabled && perm === "granted"}
        disabled={perm === "denied"}
        onChange={async (e) => {
          if (!e.target.checked) return void run(() => updateSettings({ backupNotifications: false }), "Backup notifications off");
          const p = perm === "granted" ? "granted" : await Notification.requestPermission();
          setPerm(p);
          if (p === "granted") await run(() => updateSettings({ backupNotifications: true }), "Backup notifications on");
        }}
      />
      <span>
        Also show a system notification when a backup is due
        <span className="block text-[12px] text-faint">
          {perm === "denied" ? "Notifications are blocked for this site in your browser settings." : "Optional. Shown at most once a day, and only while EVOLV is open; EVOLV has no server that could notify you otherwise."}
        </span>
      </span>
    </label>
  );
}
