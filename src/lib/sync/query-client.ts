"use client";
import { QueryCache, QueryClient, type Query } from "@tanstack/react-query";
import { AuthRequiredError, describeCloudError, isNetworkError } from "@/lib/cloud/errors";
import type { CacheTable } from "@/lib/cloud/tables";
import { useSyncStatus } from "./status";

/**
 * In-memory cache of cloud query results. Nothing here is written to disk.
 *
 * Freshness is driven by SyncManager (Realtime + revision checks + local
 * writes), so queries do not refetch on every focus or mount — that keeps
 * request counts low on the Free Plan.
 */
export function createQueryClient() {
  const client: QueryClient = new QueryClient({
    queryCache: new QueryCache({
      onError: (err) => useSyncStatus.getState().setLoadError(describeCloudError(err).replace("Nothing was saved. ", "")),
      onSuccess: () => {
        if (useSyncStatus.getState().loadError) useSyncStatus.getState().setLoadError(null);
      },
    }),
    defaultOptions: {
      queries: {
        staleTime: 5 * 60_000,
        gcTime: 30 * 60_000,
        refetchOnWindowFocus: false,
        refetchOnReconnect: true,
        networkMode: "online",
        retry: (failures, err) => !(err instanceof AuthRequiredError) && isNetworkError(err) && failures < 3,
        retryDelay: (n) => Math.min(1000 * 2 ** n, 8000),
      },
    },
  });
  return client;
}

const tablesOf = (q: Query) => ((q.meta?.tables as CacheTable[] | undefined) ?? []);

/** Refetch active queries that read any of these tables; mark the rest stale. */
export function invalidateTables(client: QueryClient, tables: CacheTable[] | "all") {
  if (tables === "all") return client.invalidateQueries();
  const set = new Set(tables);
  return client.invalidateQueries({ predicate: (q) => tablesOf(q).some((t) => set.has(t)) });
}
