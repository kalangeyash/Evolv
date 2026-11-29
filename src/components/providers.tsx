"use client";
import * as React from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster, toast } from "sonner";
import { useBackupStatus } from "@/components/backup-banner";
import { AuthProvider } from "@/components/auth/auth-provider";
import { updateSettings } from "@/lib/db/repos";
import { notificationsSupported } from "@/lib/utils/platform";
import { createQueryClient } from "@/lib/sync/query-client";
import { useSettings } from "@/hooks/use-data";

export const THEME_KEY = "evolv-theme";
const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

/** Inline script run before paint so the stored theme applies without a flash. */
export const themeBootScript = `(function(){try{var t=localStorage.getItem("${THEME_KEY}")||"dark";var d=t==="dark"||(t==="system"&&matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.classList.toggle("dark",d);}catch(e){document.documentElement.classList.add("dark");}})();`;

export function applyTheme(theme: "dark" | "light" | "system") {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    /* storage may be blocked; theme still applies for this session */
  }
  const dark = theme === "dark" || (theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#0b0c0b" : "#f3f4ef");
}

/** Applies the theme saved in the account (signed-in only). */
export function ThemeSync() {
  const settings = useSettings();
  React.useEffect(() => {
    if (settings?.theme) applyTheme(settings.theme);
  }, [settings?.theme]);
  return null;
}

/**
 * Optional system notification when a backup is due. Opt-in from Settings,
 * at most once every 20 hours, and only while EVOLV is open: without a
 * server, a static web app cannot wake itself up to notify.
 */
export function BackupNotifier() {
  const s = useBackupStatus();
  React.useEffect(() => {
    if (!s?.status.due || !s.settings.backupNotifications) return;
    if (!notificationsSupported() || Notification.permission !== "granted") return;
    const last = s.settings.lastBackupNotifiedAt ? Date.parse(s.settings.lastBackupNotifiedAt) : 0;
    if (Date.now() - last < 20 * 3600_000) return;
    const body = s.status.daysSince === null ? "You have not backed up EVOLV yet." : `Your last backup was ${s.status.daysSince} days ago.`;
    const show = async () => {
      const reg = await navigator.serviceWorker?.getRegistration?.(`${BASE}/`);
      if (reg) await reg.showNotification("EVOLV backup due", { body, icon: `${BASE}/icons/icon-192.png`, tag: "evolv-backup" });
      else new Notification("EVOLV backup due", { body, icon: `${BASE}/icons/icon-192.png`, tag: "evolv-backup" });
      await updateSettings({ lastBackupNotifiedAt: new Date().toISOString() });
    };
    void show().catch(() => undefined);
  }, [s]);
  return null;
}

function ServiceWorker() {
  React.useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register(`${BASE}/sw.js`, { scope: `${BASE}/` }).then((reg) => {
      reg.addEventListener("updatefound", () => {
        const w = reg.installing;
        w?.addEventListener("statechange", () => {
          if (w.state === "installed" && navigator.serviceWorker.controller) {
            toast("A new version of EVOLV is ready", {
              action: { label: "Reload", onClick: () => window.location.reload() },
              duration: 20000,
            });
          }
        });
      });
    }).catch(() => {
      /* offline support unavailable; the app still works online */
    });
  }, []);
  return null;
}

export function Providers({ children }: { children: React.ReactNode }) {
  // One cache per page load, in memory only.
  const [queryClient] = React.useState(createQueryClient);
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <ServiceWorker />
        {children}
        <Toaster
          position="top-center"
          toastOptions={{
            classNames: {
              toast: "!bg-surface !border-line !text-text !rounded-[12px] !shadow-xl",
              description: "!text-muted",
              actionButton: "!bg-accent !text-accent-ink !font-semibold",
            },
          }}
        />
      </AuthProvider>
    </QueryClientProvider>
  );
}
