"use client";
import * as React from "react";
import { CloudOff, RefreshCw } from "lucide-react";
import { create } from "zustand";
import { OfflineQueue, offlineEnabled, offlinePrefKey, offlineSupported } from "@/lib/offline/offline-queue";
import type { OutboxEntry } from "@/lib/offline/outbox";
import { useAuth } from "@/components/auth/auth-provider";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Callout } from "@/components/ui/feedback";

interface OfflineState {
  queue: OfflineQueue | null;
  entries: OutboxEntry[];
  enabled: boolean;
  set: (p: Partial<Omit<OfflineState, "set">>) => void;
}
const useOffline = create<OfflineState>()((set) => ({ queue: null, entries: [], enabled: false, set: (p) => set(p) }));

/** Mounted once for the signed-in account. Attaches the outbox when the account opted in. */
export function OfflineSync({ userId }: { userId: string }) {
  const enabled = useOffline((s) => s.enabled);
  const set = useOffline((s) => s.set);

  React.useEffect(() => {
    set({ enabled: offlineEnabled(userId) });
  }, [userId, set]);

  React.useEffect(() => {
    if (!enabled) return;
    const q = new OfflineQueue(userId);
    q.attach();
    const refresh = () => void q.entries().then((entries) => set({ entries }));
    const unsub = q.subscribe(refresh);
    const flush = () => void q.flush().catch(() => undefined);
    set({ queue: q });
    refresh();
    flush();
    window.addEventListener("online", flush);
    const t = setInterval(() => { if (navigator.onLine) flush(); }, 30_000);
    return () => {
      q.detach();
      unsub();
      window.removeEventListener("online", flush);
      clearInterval(t);
      set({ queue: null, entries: [] });
    };
  }, [enabled, userId, set]);

  return <OfflinePill />;
}

function OfflinePill() {
  const entries = useOffline((s) => s.entries);
  const queue = useOffline((s) => s.queue);
  const [open, setOpen] = React.useState(false);
  if (!queue || !entries.length) return null;
  const stuck = entries.filter((e) => e.status !== "pending").length;
  return (
    <>
      <button onClick={() => setOpen(true)} aria-live="polite"
        className={`fixed bottom-[calc(env(safe-area-inset-bottom)+5rem)] left-3 z-30 flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12.5px] shadow-sm lg:bottom-4 ${stuck ? "border-warn bg-warn-bg text-text" : "border-line bg-surface text-muted"}`}>
        <CloudOff className="size-3.5" />
        {stuck ? `${stuck} change${stuck === 1 ? "" : "s"} need${stuck === 1 ? "s" : ""} attention` : `${entries.length} change${entries.length === 1 ? "" : "s"} waiting to sync`}
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title="Changes saved on this device" description="They are sent in the order you made them as soon as there is a connection. Nothing is applied twice.">
          <OutboxList entries={entries} queue={queue} />
        </DialogContent>
      </Dialog>
    </>
  );
}

function OutboxList({ entries, queue }: { entries: OutboxEntry[]; queue: OfflineQueue }) {
  const [busy, setBusy] = React.useState(false);
  const act = (f: () => Promise<unknown>) => { setBusy(true); void f().finally(() => setBusy(false)); };
  return (
    <div className="space-y-2 text-[13px]">
      <ul className="divide-y divide-line/60">
        {entries.map((e) => (
          <li key={e.requestId} className="space-y-1 py-2">
            <p><span className="font-medium">{e.label}</span> <span className="text-muted">· {new Date(e.createdAt).toLocaleString()}</span></p>
            {e.lastError ? <p className="text-muted">{e.lastError}</p> : null}
            {e.status === "conflict" ? (
              <div className="flex flex-wrap gap-1.5">
                <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => queue.resolve(e.requestId, "keep-mine"))}>Keep this device&apos;s version</Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(() => queue.resolve(e.requestId, "discard"))}>Keep the other version</Button>
              </div>
            ) : e.status === "failed" ? (
              <div className="flex flex-wrap gap-1.5">
                <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => queue.resolve(e.requestId, "retry"))}>Try again</Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(() => queue.resolve(e.requestId, "discard"))}>Discard</Button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      <Button size="sm" variant="primary" disabled={busy} onClick={() => act(() => queue.flush())}><RefreshCw />Sync now</Button>
    </div>
  );
}

/** Settings card: opt in or out, see and clear what is waiting. */
export function OfflineSettingsCard() {
  const { user } = useAuth();
  const enabled = useOffline((s) => s.enabled);
  const entries = useOffline((s) => s.entries);
  const queue = useOffline((s) => s.queue);
  const set = useOffline((s) => s.set);
  const [confirmClear, setConfirmClear] = React.useState(false);
  if (!user) return null;
  const supported = offlineSupported();
  const toggle = (on: boolean) => {
    if (on) localStorage.setItem(offlinePrefKey(user.id), "1");
    else localStorage.removeItem(offlinePrefKey(user.id));
    set({ enabled: on });
  };
  return (
    <Card>
      <CardHeader title="Saving without a connection" description="When on, changes you make while the connection drops (a finished workout, habit check-ins, edits) are kept on this device and sent when you're back online. Off by default." />
      <CardBody className="space-y-3 text-[13.5px]">
        {!supported ? <Callout tone="warn">This browser does not offer the storage this needs (IndexedDB), so changes need a connection.</Callout> : (
          <label className="flex items-center gap-2"><input type="checkbox" checked={enabled} onChange={(e) => toggle(e.target.checked)} />Keep changes on this device while offline</label>
        )}
        <ul className="list-disc space-y-0.5 pl-5 text-muted">
          <li>Only this account&apos;s changes are kept, and they are removed when you sign out.</li>
          <li>Screens that need to read from the cloud first (imports, adding to a day&apos;s journal) still need a connection.</li>
          <li>If the same record was changed on another device meanwhile, you choose which version to keep.</li>
          <li>Queued changes do not appear in charts until they have synced.</li>
        </ul>
        {enabled && queue ? (
          <div className="flex flex-wrap items-center gap-2">
            <span>{entries.length ? `${entries.length} change${entries.length === 1 ? "" : "s"} waiting` : "Nothing waiting to sync."}</span>
            {entries.length ? (
              confirmClear ? (
                <>
                  <Button size="sm" variant="danger" onClick={async () => { await queue.outbox.purge(user.id); set({ entries: [] }); setConfirmClear(false); }}>Discard them</Button>
                  <Button size="sm" variant="ghost" onClick={() => setConfirmClear(false)}>Cancel</Button>
                </>
              ) : <Button size="sm" variant="outline" onClick={() => setConfirmClear(true)}>Discard waiting changes…</Button>
            ) : null}
          </div>
        ) : null}
      </CardBody>
    </Card>
  );
}
