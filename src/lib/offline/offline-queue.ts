/**
 * Web wiring for the offline outbox (opt-in, per account). Enabling it
 * points Tx.commit's offline sink at this account's IndexedDB outbox;
 * disabling it, signing out or switching accounts detaches it. The
 * preference itself is an account-scoped localStorage key, so sign-out
 * cleanup (local-data.ts) removes it with the rest.
 */
import { sendQueued, setOfflineSink } from "@/lib/cloud/tx";
import { TABLE_LABEL } from "@/lib/cloud/labels";
import { IndexedDbOutboxStore, Outbox, type FlushResult, type OutboxEntry } from "./outbox";

export const offlinePrefKey = (userId: string) => `evolv:offline-enabled:${userId}`;

export function offlineSupported(): boolean {
  return IndexedDbOutboxStore.supported() && typeof localStorage !== "undefined";
}

export function offlineEnabled(userId: string): boolean {
  return offlineSupported() && localStorage.getItem(offlinePrefKey(userId)) === "1";
}

type Listener = () => void;

export class OfflineQueue {
  readonly outbox = new Outbox(new IndexedDbOutboxStore(), sendQueued);
  private listeners = new Set<Listener>();
  constructor(readonly userId: string) {}

  attach() {
    setOfflineSink(async (batch) => {
      const label = [...new Set(batch.tables.map((t) => TABLE_LABEL[t] ?? t))].join(", ");
      await this.outbox.enqueue(this.userId, batch, label, Date.now());
      this.emit();
    });
  }

  detach() {
    setOfflineSink(null);
  }

  subscribe(l: Listener) {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  private emit() {
    for (const l of this.listeners) l();
  }

  entries(): Promise<OutboxEntry[]> {
    return this.outbox.pending(this.userId);
  }

  async flush(): Promise<FlushResult> {
    const r = await this.outbox.flush(this.userId, Date.now());
    this.emit();
    return r;
  }

  async resolve(requestId: string, choice: "keep-mine" | "retry" | "discard") {
    await this.outbox.resolve(this.userId, requestId, choice, Date.now());
    this.emit();
    if (choice !== "discard") await this.flush();
  }
}
