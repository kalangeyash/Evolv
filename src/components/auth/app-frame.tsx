"use client";
import * as React from "react";
import dynamic from "next/dynamic";
import { OfflineSync } from "@/components/v3/offline-sync";
import { usePathname, useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { CloudUpload, FileUp, Sparkles } from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { EvolvWordmark } from "@/components/layout/brand";
import { Button } from "@/components/ui/button";
import { Callout, LoadingBlock } from "@/components/ui/feedback";
import { SyncManager } from "@/components/sync/sync-manager";
import { MigrationWizard } from "@/components/migration/migration-wizard";
import { RestoreFromFile } from "@/components/backup/restore-from-file";
import { useProfile } from "@/hooks/use-data";
import { useAction } from "@/hooks/use-action";
import { startFresh } from "@/lib/account/bootstrap";
import { hasUserData, legacyDatabaseExists, readLegacyDatabase } from "@/lib/migration/legacy-indexeddb";
import { invalidateTables } from "@/lib/sync/query-client";
import { useSyncStatus } from "@/lib/sync/status";
import { deviceTodayISO, setAppTimeZone, todayISO } from "@/lib/utils/dates";
import { useUI } from "@/stores/ui-store";
import { NotConfiguredView } from "./auth-views";
import { signOut, useAuth } from "./auth-provider";
import { BackupNotifier, ThemeSync } from "@/components/providers";

const OfflineDemos = dynamic(() => import("@/components/exercise3d/offline-demos"), { ssr: false });

/** Pages reachable without signing in. Everything else requires a session. */
export const PUBLIC_ROUTES = ["/login", "/signup", "/forgot-password", "/reset-password"];

const isPublic = (p: string) => PUBLIC_ROUTES.some((r) => p === r || p.startsWith(`${r}/`));

function Splash({ label }: { label: string }) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-bg" role="status" aria-label={label}>
      <EvolvWordmark />
      <p className="text-[13px] text-muted">{label}</p>
    </div>
  );
}

export function AppFrame({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || "/";
  const router = useRouter();
  const { status, user } = useAuth();
  const publicRoute = isPublic(pathname);

  React.useEffect(() => {
    if (status === "signedOut" && !publicRoute) {
      const next = pathname !== "/" ? `?next=${encodeURIComponent(pathname)}` : "";
      router.replace(`/login/${next}`);
    }
  }, [status, publicRoute, pathname, router]);

  if (status === "unconfigured") return <NotConfiguredView />;
  if (publicRoute) return <>{children}</>;
  if (status !== "signedIn" || !user) return <Splash label={status === "loading" ? "Opening EVOLV…" : "Redirecting to sign in…"} />;
  return (
    <>
      <SyncManager userId={user.id} />
      <OfflineSync key={user.id} userId={user.id} />
      <AccountGate>
        <ThemeSync />
        <BackupNotifier />
        <AppShell>{children}</AppShell>
      </AccountGate>
    </>
  );
}

/** A signed-in account with no profile yet gets the first-run setup. */
function AccountGate({ children }: { children: React.ReactNode }) {
  const profile = useProfile();
  const loadError = useSyncStatus((s) => s.loadError);
  const online = useSyncStatus((s) => s.online);
  const qc = useQueryClient();
  if (profile === undefined && !online) {
    // Health records are never stored on the device, so after a reload
    // without a connection there is nothing to show. Say so plainly; the
    // data loads by itself when the connection returns.
    return (
      <div className="flex min-h-dvh items-center justify-center p-6">
        <div className="max-w-md space-y-3 text-center">
          <EvolvWordmark />
          <h1 className="font-display text-xl font-semibold">You are offline</h1>
          <p className="text-[13.5px] text-muted">
            EVOLV keeps your data in your private cloud account, not on this device, so it needs an internet connection to load. Your data is safe. EVOLV will continue as soon as you reconnect.
          </p>
          <OfflineDemos />
        </div>
      </div>
    );
  }
  if (profile === undefined) {
    if (loadError) {
      return (
        <div className="flex min-h-dvh items-center justify-center p-6">
          <div className="max-w-md space-y-3">
            <Callout tone="bad" title="EVOLV could not load your data">
              {loadError}
            </Callout>
            <div className="flex gap-2">
              <Button variant="primary" onClick={() => void invalidateTables(qc, "all")}>
                Try again
              </Button>
              <Button variant="ghost" onClick={() => void signOut()}>
                Sign out
              </Button>
            </div>
          </div>
        </div>
      );
    }
    return <Splash label="Loading your data…" />;
  }
  if (profile === null) return <AccountSetup />;
  return <ProfileTimeZone timezone={profile.timezone}>{children}</ProfileTimeZone>;
}

/**
 * Makes the profile's timezone define "today" for every screen (BUG-009). The
 * zone is set before children render, so no view ever computes the browser's
 * day first; the selected date follows if it was still the device's today.
 */
function ProfileTimeZone({ timezone, children }: { timezone: string; children: React.ReactNode }) {
  setAppTimeZone(timezone);
  const selected = useUI((s) => s.selectedDate);
  const setSelected = useUI((s) => s.setSelectedDate);
  React.useEffect(() => {
    const today = todayISO();
    if (selected === deviceTodayISO() && selected !== today) setSelected(today);
    // Only on a zone change; later navigation is the user's choice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timezone]);
  React.useEffect(() => () => void setAppTimeZone(null), []);
  return <>{children}</>;
}

type Choice = "menu" | "migrate" | "restore";

function AccountSetup() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const { run, busy } = useAction();
  const [legacy, setLegacy] = React.useState<boolean | null>(null);
  const [choice, setChoice] = React.useState<Choice>("menu");

  React.useEffect(() => {
    (async () => {
      if (!(await legacyDatabaseExists())) return setLegacy(false);
      const ds = await readLegacyDatabase();
      setLegacy(!!ds && hasUserData(ds));
    })().catch(() => setLegacy(false));
  }, []);

  const done = () => void invalidateTables(qc, "all");

  return (
    <div className="flex min-h-dvh items-start justify-center bg-bg px-4 py-12 sm:items-center">
      <div className="w-full max-w-[560px]">
        <div className="mb-6 flex items-center justify-between">
          <EvolvWordmark />
          <Button variant="ghost" size="sm" onClick={() => void signOut()}>
            Sign out
          </Button>
        </div>
        <div className="rounded-[16px] border border-line bg-surface p-6 sm:p-7">
          <h1 className="font-display text-[22px] font-semibold tracking-tight">Set up your EVOLV account</h1>
          <p className="mt-1.5 text-[13.5px] text-muted">
            Signed in as {user?.email}. This runs once; afterwards every device you sign in on shows the same data.
          </p>
          <div className="mt-5">
            {choice === "menu" ? (
              legacy === null ? (
                <LoadingBlock label="Checking this browser for existing data" />
              ) : (
                <div className="space-y-2.5">
                  {legacy ? (
                    <SetupOption
                      icon={<CloudUpload />}
                      title="Move my data from this browser"
                      body="Recommended. This browser has records from the previous version of EVOLV. They are copied to your account and verified; nothing is deleted unless you ask."
                      onClick={() => setChoice("migrate")}
                      primary
                    />
                  ) : null}
                  <SetupOption icon={<FileUp />} title="Restore from a backup file" body="Use an EVOLV backup (.json) from any version." onClick={() => setChoice("restore")} primary={!legacy} />
                  <SetupOption
                    icon={<Sparkles />}
                    title="Start fresh"
                    body="Default profile, targets and exercise library. You can import data later from Data Management."
                    disabled={busy}
                    onClick={() => void run(() => startFresh(), "Account ready").then((r) => r.ok && done())}
                  />
                </div>
              )
            ) : choice === "migrate" ? (
              <>
                <MigrationWizard onFinished={done} />
                <Button variant="ghost" size="sm" className="mt-4" onClick={() => setChoice("menu")}>
                  Back
                </Button>
              </>
            ) : (
              <>
                <RestoreFromFile onRestored={done} />
                <Button variant="ghost" size="sm" className="mt-4" onClick={() => setChoice("menu")}>
                  Back
                </Button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function SetupOption({ icon, title, body, onClick, primary, disabled }: { icon: React.ReactNode; title: string; body: string; onClick: () => void; primary?: boolean; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`flex w-full items-start gap-3 rounded-[12px] border p-4 text-left transition-colors disabled:opacity-50 ${primary ? "border-accent-text/50 bg-surface-2 hover:bg-surface-3" : "border-line hover:bg-surface-2"}`}
    >
      <span className="mt-0.5 text-accent-text [&_svg]:size-5">{icon}</span>
      <span>
        <span className="block font-medium">{title}</span>
        <span className="mt-0.5 block text-[13px] text-muted">{body}</span>
      </span>
    </button>
  );
}
