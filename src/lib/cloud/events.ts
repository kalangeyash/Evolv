import type { CacheTable } from "./tables";

/**
 * A tiny in-memory bus: repositories announce which tables a successful write
 * touched, and the data cache invalidates exactly those queries. Keeps the
 * repository layer free of React.
 */
type Listener = (tables: CacheTable[]) => void;
const listeners = new Set<Listener>();

export function onTablesChanged(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function emitTablesChanged(tables: Iterable<CacheTable>) {
  const list = Array.from(new Set(tables));
  if (!list.length) return;
  for (const fn of listeners) fn(list);
}

/** Identifies this browser tab in sync events, so it can ignore its own echoes. */
export const CLIENT_ID: string =
  typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
