"use client";
import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getSupabase } from "@/lib/supabase/client";
import { CLIENT_ID, onTablesChanged } from "@/lib/cloud/events";
import { tableFromSql, type CacheTable } from "@/lib/cloud/tables";
import { invalidateTables } from "@/lib/sync/query-client";
import { useSyncStatus } from "@/lib/sync/status";

/**
 * Keeps every device showing the same data.
 *
 * - After this device saves: refetch exactly the tables the save touched.
 * - When another device saves: the database bumps this account's sync_state
 *   row (revision + which tables changed). Realtime pushes that one row to us
 *   and we refetch those tables. No health data travels over Realtime.
 * - Realtime is a bonus, never relied on: on focus, on reconnect, and every
 *   few minutes while Realtime is down, we read sync_state (one tiny request)
 *   and refetch if the revision moved.
 */

interface SyncRow {
  revision: number;
  changed_tables: string[] | null;
  origin: string | null;
}

const FOCUS_THROTTLE_MS = 10_000;
const FALLBACK_POLL_MS = 5 * 60_000;

export function SyncManager({ userId }: { userId: string }) {
  const qc = useQueryClient();
  const { setOnline, setRealtime, markSynced } = useSyncStatus.getState();
  const lastRevision = React.useRef<number | null>(null);
  const pending = React.useRef<Set<CacheTable> | "all" | null>(null);
  const flushTimer = React.useRef<number | null>(null);

  const flush = React.useCallback(() => {
    flushTimer.current = null;
    const p = pending.current;
    pending.current = null;
    if (!p) return;
    void invalidateTables(qc, p === "all" ? "all" : Array.from(p)).then(() => markSynced());
  }, [qc, markSynced]);

  const queue = React.useCallback(
    (tables: CacheTable[] | "all") => {
      if (tables === "all" || pending.current === "all") pending.current = "all";
      else {
        pending.current ??= new Set();
        for (const t of tables) (pending.current as Set<CacheTable>).add(t);
      }
      if (flushTimer.current === null) flushTimer.current = window.setTimeout(flush, 250);
    },
    [flush],
  );

  /** Apply a sync_state row we learned about (Realtime or a check). */
  const applyRow = React.useCallback(
    (row: SyncRow) => {
      const prev = lastRevision.current;
      lastRevision.current = row.revision;
      if (prev === null || row.revision === prev) return;
      if (row.origin === CLIENT_ID && row.revision === prev + 1) return; // our own save, already refreshed
      const tables = (row.changed_tables ?? []).map(tableFromSql).filter(Boolean) as CacheTable[];
      // A gap means we missed events: refresh everything that is on screen.
      queue(row.revision === prev + 1 && tables.length ? tables : "all");
    },
    [queue],
  );

  const check = React.useCallback(async () => {
    if (!navigator.onLine) return;
    const { data, error } = await getSupabase().from("sync_state").select("revision,changed_tables,origin").maybeSingle();
    if (error) return;
    if (!data) {
      if (lastRevision.current === null) lastRevision.current = 0;
      markSynced();
      return;
    }
    applyRow(data as SyncRow);
    if (!pending.current) markSynced();
  }, [applyRow, markSynced]);

  // Local writes.
  React.useEffect(() => onTablesChanged((tables) => queue(tables)), [queue]);

  // Realtime subscription to this account's sync_state row.
  React.useEffect(() => {
    const sb = getSupabase();
    setRealtime("connecting");
    void check();
    const channel = sb
      .channel(`evolv-sync-${userId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "sync_state", filter: `user_id=eq.${userId}` }, (payload) => {
        const row = payload.new as SyncRow | undefined;
        if (row && typeof row.revision === "number") applyRow(row);
      })
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          setRealtime("live");
          void check(); // catch anything that happened while connecting
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") setRealtime("error");
        else if (status === "CLOSED") setRealtime("off");
      });
    return () => {
      void sb.removeChannel(channel);
      setRealtime("off");
    };
  }, [userId, applyRow, check, setRealtime]);

  // Focus, visibility and connectivity.
  React.useEffect(() => {
    let lastCheck = 0;
    const onFocus = () => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - lastCheck < FOCUS_THROTTLE_MS) return;
      lastCheck = Date.now();
      void check();
    };
    const onOnline = () => {
      setOnline(true);
      void check();
    };
    const onOffline = () => setOnline(false);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    setOnline(navigator.onLine);
    const poll = window.setInterval(() => {
      if (document.visibilityState === "visible" && useSyncStatus.getState().realtime !== "live") void check();
    }, FALLBACK_POLL_MS);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.clearInterval(poll);
    };
  }, [check, setOnline]);

  return null;
}
