"use client";
import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Check, CloudOff, Database, Ellipsis, KeyRound, LogOut, PanelLeftClose, PanelLeftOpen, Plus, RefreshCw, Search, Settings, UserRound } from "lucide-react";
import { useUI } from "@/stores/ui-store";
import { useOverlays } from "@/stores/overlay-store";
import { useDayCounts } from "@/hooks/use-data";
import { useSyncStatus } from "@/lib/sync/status";
import { invalidateTables } from "@/lib/sync/query-client";
import { signOut, useAuth } from "@/components/auth/auth-provider";
import { cn } from "@/lib/utils/cn";
import { Menu, MenuItem, MenuLabel, MenuSeparator, Kbd } from "@/components/ui/popover";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { NAV_GROUPS, MOBILE_PRIMARY, MOBILE_SECONDARY, currentNav, isActive, navItem, type NavItem } from "./nav";
import { EvolvMark, EvolvWordmark } from "./brand";
import { DateSwitcher } from "./date-switcher";
import { CommandPalette, useGlobalShortcuts } from "./command-palette";
import { QuickAddHost, QuickAddSheet, QUICK_ACTIONS, useRunQuickAction } from "./quick-add";

/* ------------------------------------------------------------------ nav */

function NavLink({ item, collapsed, onNavigate }: { item: NavItem; collapsed?: boolean; onNavigate?: () => void }) {
  const pathname = usePathname();
  const active = isActive(pathname, item.href);
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      title={collapsed ? item.label : undefined}
      className={cn(
        "group relative flex h-9 items-center gap-3 rounded-[9px] px-2.5 text-[13.5px] font-medium transition-colors duration-[var(--dur-fast)]",
        active ? "bg-surface-3 text-text" : "text-muted hover:bg-surface-2 hover:text-text",
        collapsed && "justify-center px-0",
      )}
    >
      {active ? <span className="absolute -left-3 top-2 h-5 w-[3px] rounded-r-full bg-accent" aria-hidden /> : null}
      <Icon className={cn("size-[18px] shrink-0", active ? "text-accent-text" : "text-faint group-hover:text-muted")} aria-hidden />
      {!collapsed ? <span className="truncate">{item.label}</span> : <span className="sr-only">{item.label}</span>}
    </Link>
  );
}

/* --------------------------------------------------------------- status */

/** Logging status for the selected day: food, activity, weight, workouts. */
function DayStatus() {
  const date = useUI((s) => s.selectedDate);
  const status = useDayCounts(date);
  if (!status) return null;
  const chip = (on: boolean, label: string) => (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-caption font-medium",
        on ? "bg-accent-wash text-accent-text" : "bg-surface-3 text-faint",
      )}
    >
      {on ? <Check className="size-3" aria-hidden /> : null}
      {label}
      <span className="sr-only">{on ? " recorded" : " not recorded"}</span>
    </span>
  );
  return (
    <div className="hidden items-center gap-1.5 xl:flex" aria-label="Logging status for the selected day">
      {chip(status.food > 0, status.food ? `${status.food} food` : "Food")}
      {chip(status.activity > 0, "Activity")}
      {chip(status.weight > 0, "Weight")}
      {status.workouts > 0 ? chip(true, `${status.workouts} workout${status.workouts > 1 ? "s" : ""}`) : null}
    </div>
  );
}

/** Cloud connection: live (Realtime), connected, offline, or unreachable. */
function ConnectionStatus() {
  const online = useSyncStatus((s) => s.online);
  const realtime = useSyncStatus((s) => s.realtime);
  const loadError = useSyncStatus((s) => s.loadError);
  const lastSyncedAt = useSyncStatus((s) => s.lastSyncedAt);
  const synced = lastSyncedAt ? ` Last confirmed up to date at ${new Date(lastSyncedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.` : "";
  const [label, tone, title] = !online
    ? ["Offline", "warn", "No connection. Showing data loaded earlier; nothing can be saved until you reconnect."]
    : loadError
      ? ["Cloud unreachable", "bad", loadError]
      : realtime === "live"
        ? ["Synced", "good", `Connected. Changes from your other devices appear automatically.${synced}`]
        : ["Connected", "info", `Connected. Changes from other devices appear when EVOLV regains focus.${synced}`];
  return (
    <span
      role="status"
      title={title}
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-caption font-medium",
        (tone === "good" || tone === "info") && "text-muted",
        tone === "warn" && "bg-warn-bg text-warn",
        tone === "bad" && "bg-bad-bg text-bad",
      )}
    >
      {online ? (
        <span aria-hidden className={cn("size-1.5 rounded-full", tone === "good" ? "bg-good" : tone === "bad" ? "bg-bad" : "bg-faint")} />
      ) : (
        <CloudOff className="size-3.5" aria-hidden />
      )}
      <span className={cn(tone === "good" || tone === "info" ? "sr-only md:not-sr-only" : "")}>{label}</span>
    </span>
  );
}

/** Explains offline and load failures instead of showing endless skeletons. */
function ConnectionBanner() {
  const online = useSyncStatus((s) => s.online);
  const loadError = useSyncStatus((s) => s.loadError);
  const qc = useQueryClient();
  if (online && !loadError) return null;
  return (
    <div role="alert" className="no-print mb-5 flex flex-col gap-2 rounded-[var(--radius-lg)] border border-warn/40 bg-warn-bg px-4 py-3 text-[13.5px] sm:flex-row sm:items-center sm:justify-between">
      <p>
        {!online ? (
          <>
            <strong className="font-semibold">You are offline.</strong> EVOLV keeps its data in your cloud account, so you are seeing what was loaded earlier in this session. Changes cannot be saved until you reconnect; EVOLV refreshes automatically when you do.
          </>
        ) : (
          <>
            <strong className="font-semibold">EVOLV could not load some data.</strong> {loadError}
          </>
        )}
      </p>
      {online ? (
        <button type="button" onClick={() => void invalidateTables(qc, "all")} className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[9px] bg-surface px-3 text-[13px] font-medium">
          <RefreshCw className="size-3.5" aria-hidden /> Retry
        </button>
      ) : null}
    </div>
  );
}

/* --------------------------------------------------------- account menu */

function initials(email: string | null | undefined) {
  if (!email) return "?";
  return email.slice(0, 1).toUpperCase();
}

function AccountMenu({ collapsed, align = "start" }: { collapsed?: boolean; align?: "start" | "end" }) {
  const { user } = useAuth();
  const email = user?.email ?? null;
  return (
    <Menu
      label="Account"
      align={align}
      className={align === "start" ? "bottom-full top-auto mb-1.5" : undefined}
      trigger={(p) => (
        <button
          {...p}
          type="button"
          aria-label="Account menu"
          className={cn(
            "flex h-10 w-full min-w-0 items-center gap-2.5 rounded-[9px] px-1.5 text-left hover:bg-surface-2",
            collapsed && "justify-center px-0",
          )}
        >
          <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-surface-3 text-small font-semibold text-text" aria-hidden>
            {initials(email)}
          </span>
          {!collapsed ? <span className="min-w-0 truncate text-small text-muted">{email ?? "Account"}</span> : null}
        </button>
      )}
    >
      {email ? <MenuLabel>Signed in as {email}</MenuLabel> : null}
      <MenuItem href="/profile/">
        <UserRound aria-hidden /> Profile
      </MenuItem>
      <MenuItem href="/account/">
        <KeyRound aria-hidden /> Account & security
      </MenuItem>
      <MenuItem href="/settings/">
        <Settings aria-hidden /> Settings
      </MenuItem>
      <MenuItem href="/data/">
        <Database aria-hidden /> Data management
      </MenuItem>
      <MenuSeparator />
      <MenuItem onSelect={() => void signOut("local")}>
        <LogOut aria-hidden /> Sign out on this device
      </MenuItem>
    </Menu>
  );
}

/* ---------------------------------------------------------------- shell */

export function AppShell({ children }: { children: React.ReactNode }) {
  const collapsed = useUI((s) => s.sidebarCollapsed);
  const toggle = useUI((s) => s.toggleSidebar);
  const setPalette = useOverlays((s) => s.setPaletteOpen);
  const setQuickMenu = useOverlays((s) => s.setQuickAddMenuOpen);
  const runQuick = useRunQuickAction();
  const [moreOpen, setMoreOpen] = React.useState(false);
  const pathname = usePathname();
  const isPrint = pathname.startsWith("/reports");
  const here = currentNav(pathname);
  useGlobalShortcuts();

  const mobileIn = [...MOBILE_PRIMARY, ...MOBILE_SECONDARY];
  const moreActive = !!here && !mobileIn.includes(here.href);

  return (
    <div className="min-h-dvh bg-bg">
      <a href="#main" className="sr-only z-[var(--z-toast)] rounded-md bg-accent px-3 py-2 text-accent-ink focus:not-sr-only focus:fixed focus:left-3 focus:top-3">
        Skip to content
      </a>

      {/* Desktop sidebar */}
      <aside
        className={cn(
          "no-print fixed inset-y-0 left-0 z-[var(--z-nav)] hidden flex-col border-r border-line bg-surface pt-[env(safe-area-inset-top)] transition-[width] duration-[var(--dur-base)] ease-[var(--ease-out)] lg:flex",
          collapsed ? "w-[var(--sidebar-w-collapsed)]" : "w-[var(--sidebar-w)]",
        )}
        aria-label="Main navigation"
      >
        <div className={cn("flex h-16 shrink-0 items-center", collapsed ? "justify-center" : "px-4")}>
          <Link href="/" aria-label="EVOLV overview">
            <EvolvWordmark collapsed={collapsed} />
          </Link>
        </div>

        <div className={cn("flex shrink-0 gap-1.5 px-3 pb-3", collapsed && "flex-col items-center")}>
          <button
            type="button"
            onClick={() => setPalette(true)}
            className={cn(
              "flex h-9 min-w-0 items-center gap-2 rounded-[9px] border border-line bg-surface-2 text-small text-muted hover:border-line-strong hover:text-text",
              collapsed ? "w-9 justify-center" : "flex-1 px-2.5",
            )}
            aria-label="Search"
            aria-keyshortcuts="Meta+K Control+K /"
          >
            <Search className="size-4 shrink-0" aria-hidden />
            {!collapsed ? (
              <>
                <span className="flex-1 truncate text-left">Search</span>
                <Kbd>⌘K</Kbd>
              </>
            ) : null}
          </button>
          <Menu
            label="Quick add"
            align="start"
            trigger={(p) => (
              <button {...p} type="button" aria-label="Quick add" className="flex size-9 shrink-0 items-center justify-center rounded-[9px] bg-accent text-accent-ink hover:bg-accent-strong">
                <Plus className="size-[18px]" aria-hidden />
              </button>
            )}
          >
            <MenuLabel>Add for the selected day</MenuLabel>
            {QUICK_ACTIONS.map((a) => (
              <MenuItem key={a.id} onSelect={() => runQuick(a.id)}>
                <a.icon aria-hidden /> {a.label}
              </MenuItem>
            ))}
          </Menu>
        </div>

        <nav className="scrollbar-thin flex-1 overflow-y-auto px-3 pb-3">
          {NAV_GROUPS.map((g, gi) => (
            <div key={g.id} className={cn(gi > 0 && "mt-5")}>
              {!collapsed ? <p className="eyebrow mb-1.5 px-2.5">{g.label}</p> : gi > 0 ? <div className="mx-2 mb-3 border-t border-line" /> : null}
              <ul className="space-y-0.5">
                {g.items.map((item) => (
                  <li key={item.href}>
                    <NavLink item={item} collapsed={collapsed} />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>

        <div className="shrink-0 space-y-1 border-t border-line p-3">
          <AccountMenu collapsed={collapsed} />
          <button
            type="button"
            onClick={toggle}
            className={cn("flex h-9 w-full items-center gap-3 rounded-[9px] px-2.5 text-small text-muted hover:bg-surface-2 hover:text-text", collapsed && "justify-center px-0")}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-expanded={!collapsed}
          >
            {collapsed ? <PanelLeftOpen className="size-[18px]" aria-hidden /> : <PanelLeftClose className="size-[18px]" aria-hidden />}
            {!collapsed ? "Collapse" : null}
          </button>
        </div>
      </aside>

      <div className={cn("transition-[padding] duration-[var(--dur-base)] ease-[var(--ease-out)]", collapsed ? "lg:pl-[var(--sidebar-w-collapsed)]" : "lg:pl-[var(--sidebar-w)]")}>
        {/* Header */}
        <header
          className="no-print sticky top-0 z-[var(--z-header)] border-b border-line bg-[color-mix(in_oklab,var(--bg)_86%,transparent)] backdrop-blur-md"
          style={{ paddingTop: "env(safe-area-inset-top)" }}
        >
          <div className="mx-auto flex h-14 max-w-[var(--content-max)] items-center gap-2 pl-[max(1rem,env(safe-area-inset-left))] pr-[max(0.5rem,env(safe-area-inset-right))] sm:px-6 lg:h-16 lg:px-8">
            <Link href="/" className="shrink-0 lg:hidden" aria-label="EVOLV overview">
              <EvolvMark className="size-7" />
            </Link>
            {!isPrint ? <DateSwitcher className="min-w-0 lg:-ml-2" compact /> : <span className="flex-1" />}
            <div className="ml-auto flex shrink-0 items-center gap-1.5">
              <DayStatus />
              <ConnectionStatus />
              <button
                type="button"
                onClick={() => setPalette(true)}
                className="flex size-10 items-center justify-center rounded-[9px] text-muted hover:bg-surface-2 hover:text-text lg:hidden"
                aria-label="Search"
              >
                <Search className="size-5" aria-hidden />
              </button>
            </div>
          </div>
        </header>

        <main
          id="main"
          className="mx-auto max-w-[var(--content-max)] animate-rise pb-[calc(var(--mobile-nav-h)+env(safe-area-inset-bottom)+2rem)] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pt-5 sm:pl-[max(1.5rem,env(safe-area-inset-left))] sm:pr-[max(1.5rem,env(safe-area-inset-right))] lg:px-8 lg:pb-12 lg:pt-8"
          key={pathname}
        >
          <ConnectionBanner />
          {children}
        </main>
      </div>

      {/* Mobile bottom navigation: two destinations, quick add, one destination, More. */}
      <nav className="no-print fixed inset-x-0 bottom-0 z-[var(--z-nav)] border-t border-line bg-[color-mix(in_oklab,var(--surface)_94%,transparent)] backdrop-blur-md safe-bottom lg:hidden" aria-label="Primary">
        <ul className="mx-auto grid h-[var(--mobile-nav-h)] max-w-lg grid-cols-5 items-center">
          {MOBILE_PRIMARY.map((href) => (
            <MobileTab key={href} item={navItem(href)} />
          ))}
          <li className="flex justify-center">
            <button
              type="button"
              onClick={() => setQuickMenu(true)}
              aria-label="Quick add"
              className="flex size-12 items-center justify-center rounded-full bg-accent text-accent-ink shadow-[0_6px_20px_-6px_var(--accent)] active:scale-95 transition-transform"
            >
              <Plus className="size-6" aria-hidden />
            </button>
          </li>
          {MOBILE_SECONDARY.map((href) => (
            <MobileTab key={href} item={navItem(href)} />
          ))}
          <li>
            <button
              type="button"
              onClick={() => setMoreOpen(true)}
              aria-haspopup="dialog"
              className={cn("flex h-[var(--mobile-nav-h)] w-full flex-col items-center justify-center gap-1 text-[10.5px] font-medium", moreActive ? "text-accent-text" : "text-muted")}
            >
              <Ellipsis className="size-5" aria-hidden />
              {moreActive && here ? (here.short ?? here.label) : "More"}
            </button>
          </li>
        </ul>
      </nav>

      <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
        <SheetContent title="All sections">
          {NAV_GROUPS.map((g) => (
            <section key={g.id} className="mb-4 last:mb-0">
              <h3 className="eyebrow mb-1.5">{g.label}</h3>
              <ul className="grid grid-cols-2 gap-1.5">
                {g.items.map((item) => (
                  <li key={item.href}>
                    <MoreTile item={item} onNavigate={() => setMoreOpen(false)} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
          <button
            type="button"
            onClick={() => {
              setMoreOpen(false);
              void signOut("local");
            }}
            className="mt-4 flex h-11 w-full items-center justify-center gap-2 rounded-[var(--radius-md)] border border-line text-body text-muted"
          >
            <LogOut className="size-4" aria-hidden /> Sign out on this device
          </button>
        </SheetContent>
      </Sheet>

      <CommandPalette />
      <QuickAddSheet />
      <QuickAddHost />
    </div>
  );
}

function MobileTab({ item }: { item: NavItem }) {
  const pathname = usePathname();
  const active = isActive(pathname, item.href);
  const Icon = item.icon;
  return (
    <li>
      <Link
        href={item.href}
        aria-current={active ? "page" : undefined}
        className={cn("flex h-[var(--mobile-nav-h)] flex-col items-center justify-center gap-1 text-[10.5px] font-medium", active ? "text-accent-text" : "text-muted")}
      >
        <Icon className="size-5" aria-hidden />
        <span className="max-w-full truncate px-1">{item.short ?? item.label}</span>
      </Link>
    </li>
  );
}

function MoreTile({ item, onNavigate }: { item: NavItem; onNavigate: () => void }) {
  const pathname = usePathname();
  const active = isActive(pathname, item.href);
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex min-h-12 items-center gap-2.5 rounded-[var(--radius-md)] border px-3 text-body font-medium",
        active ? "border-accent-text/40 bg-accent-wash text-text" : "border-line bg-surface-2 text-text active:bg-surface-3",
      )}
    >
      <Icon className={cn("size-[18px] shrink-0", active ? "text-accent-text" : "text-muted")} aria-hidden />
      <span className="truncate">{item.label}</span>
    </Link>
  );
}
