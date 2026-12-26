/**
 * Everything EVOLV V3 keeps on the device for an account, and how to remove
 * it. Keys are partitioned by user id so one account's data is never read
 * by another; sign-out and account switching call clearLocalAccountData.
 */
import { draftKey } from "@/lib/training/live";
import { IndexedDbOutboxStore } from "./outbox";

export const LOCAL_PREFIX = "evolv:";

/** localStorage keys that belong to this user. */
export function accountKeys(userId: string, storage: Pick<Storage, "length" | "key">): string[] {
  const out: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (k && k.startsWith(LOCAL_PREFIX) && k.endsWith(`:${userId}`)) out.push(k);
  }
  return out;
}

export async function clearLocalAccountData(userId: string): Promise<{ keys: number; queued: number }> {
  let keys = 0;
  let queued = 0;
  if (typeof localStorage !== "undefined") {
    const ks = new Set([...accountKeys(userId, localStorage), draftKey(userId)]);
    for (const k of ks) if (localStorage.getItem(k) !== null) { localStorage.removeItem(k); keys++; }
  }
  if (IndexedDbOutboxStore.supported()) {
    try {
      queued = await new IndexedDbOutboxStore().clearUser(userId);
    } catch {
      // Storage unavailable (private mode): nothing was stored there.
    }
  }
  return { keys, queued };
}
