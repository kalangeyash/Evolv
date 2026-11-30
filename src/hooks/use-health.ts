"use client";
import type { ISODate } from "@/lib/db/types";
import { getHealthSummary, listDailyMetrics, listIntegrations, listSamples, listSyncRuns, listSyncStates, listWorkouts } from "@/lib/health/read";
import { isISODate } from "@/lib/utils/dates";
import { useCloud, useProfile } from "./use-data";

/**
 * Apple Health queries. The data is written by EVOLV Sync on the iPhone;
 * these hooks refresh automatically when it arrives (Realtime on sync_state,
 * then the health tables are refetched), and on focus and reconnect.
 */

const valid = (start: ISODate, end: ISODate) => isISODate(start) && isISODate(end) && start <= end;

export const useHealthIntegrations = () => useCloud(["healthIntegrations"], ["healthIntegrations"], listIntegrations);
export const useHealthSyncStates = () => useCloud(["healthSyncState"], ["healthSyncState"], listSyncStates);
export const useHealthRuns = (limit = 50) => useCloud(["healthSyncRuns", limit], ["healthSyncRuns"], () => listSyncRuns(limit));
export const useHealthSummary = () =>
  useCloud(["healthSummary"], ["healthSamples", "healthDailyMetrics", "healthWorkouts"], getHealthSummary);

export const useHealthMetrics = (start: ISODate, end: ISODate, metrics?: readonly string[]) =>
  useCloud(["healthDailyMetrics", start, end, metrics?.join(",") ?? "*"], ["healthDailyMetrics"], () =>
    valid(start, end) ? listDailyMetrics(start, end, metrics) : Promise.resolve([]),
  );

export const useHealthSamples = (types: readonly string[], start?: ISODate, end?: ISODate) =>
  useCloud(["healthSamples", types.join(","), start ?? "", end ?? ""], ["healthSamples"], () => listSamples(types, start, end));

export const useHealthWorkouts = (start?: ISODate, end?: ISODate) =>
  useCloud(["healthWorkouts", start ?? "", end ?? ""], ["healthWorkouts"], () => listWorkouts(start, end));

/** The profile's timezone (EVOLV days are local days there). */
export function useTimeZone(): string | undefined {
  const profile = useProfile();
  return profile === undefined ? undefined : (profile?.timezone ?? "Asia/Kolkata");
}
