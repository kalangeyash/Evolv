import type { ISODate, ISOTimestamp, WorkoutType } from "@/lib/db/types";

/**
 * Apple Health records as the website reads them (camelCase versions of the
 * health_* tables). They are written only by EVOLV Sync on the iPhone; the
 * website can disconnect an integration or delete the imported records, but
 * never edits them, because Apple Health stays the source of truth.
 */

export type ConnectionStatus = "connected" | "disconnected";
export type RunStatus = "success" | "warning" | "failed" | "no_changes";
export type RunTrigger = "manual" | "background" | "foreground" | "initial" | "backfill" | "retry";

export interface HealthIntegration {
  id: string;
  provider: "apple_health";
  installationId: string;
  deviceName: string | null;
  deviceModel: string | null;
  osVersion: string | null;
  appVersion: string | null;
  connectionStatus: ConnectionStatus;
  connectedAt: ISOTimestamp;
  disconnectedAt: ISOTimestamp | null;
  historyStart: ISODate | null;
  enabledTypes: string[];
  lastSyncAt: ISOTimestamp | null;
  lastAttemptAt: ISOTimestamp | null;
  lastStatus: RunStatus | null;
  lastError: string | null;
  resetGeneration: number;
  createdAt: ISOTimestamp;
  updatedAt: ISOTimestamp;
}

export interface HealthSyncState {
  id: string;
  integrationId: string;
  dataType: string;
  lastSuccessfulSyncAt: ISOTimestamp | null;
  lastAttemptedSyncAt: ISOTimestamp | null;
  syncStatus: "ok" | "failed" | "pending";
  lastError: string | null;
  recordsSynced: number;
  updatedAt: ISOTimestamp;
}

export interface HealthSample {
  id: string;
  integrationId: string | null;
  externalId: string;
  sampleType: string;
  date: ISODate;
  startAt: ISOTimestamp;
  endAt: ISOTimestamp;
  value: number | null;
  unit: string | null;
  categoryValue: string | null;
  sourceName: string | null;
  sourceBundleId: string | null;
  device: Record<string, unknown> | null;
  metadata: Record<string, unknown> | null;
  importedAt: ISOTimestamp;
  deletedAt: ISOTimestamp | null;
  updatedAt: ISOTimestamp;
}

export interface HealthDailyMetric {
  id: string;
  integrationId: string | null;
  date: ISODate;
  metric: string;
  value: number;
  unit: string;
  sources: string[];
  computedAt: ISOTimestamp;
  updatedAt: ISOTimestamp;
}

export interface HealthWorkout {
  id: string;
  integrationId: string | null;
  externalId: string;
  activityType: string;
  workoutType: WorkoutType;
  name: string;
  date: ISODate;
  startAt: ISOTimestamp;
  endAt: ISOTimestamp;
  durationSec: number | null;
  activeEnergyKcal: number | null;
  basalEnergyKcal: number | null;
  totalEnergyKcal: number | null;
  distanceKm: number | null;
  avgHeartRate: number | null;
  maxHeartRate: number | null;
  indoor: boolean | null;
  sourceName: string | null;
  sourceBundleId: string | null;
  device: Record<string, unknown> | null;
  metadata: Record<string, unknown> | null;
  importedAt: ISOTimestamp;
  deletedAt: ISOTimestamp | null;
  updatedAt: ISOTimestamp;
}

export interface HealthSyncRun {
  id: string;
  integrationId: string | null;
  trigger: RunTrigger;
  status: RunStatus;
  startedAt: ISOTimestamp;
  finishedAt: ISOTimestamp;
  durationMs: number;
  inserted: number;
  updated: number;
  deleted: number;
  skipped: number;
  failed: number;
  error: string | null;
  details: { types?: Array<{ dataType: string; status: string; inserted?: number; updated?: number; deleted?: number; skipped?: number; error?: string | null }>; pendingTypes?: string[] } | null;
}

export interface CategoryCount {
  count: number;
  first: ISODate | null;
  last: ISODate | null;
}

export interface HealthSummary {
  samples: Record<string, CategoryCount>;
  metrics: Record<string, CategoryCount>;
  workouts: CategoryCount;
  deleted: number;
  server_time: string;
}
