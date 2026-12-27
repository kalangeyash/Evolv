# EVOLV V3: Apple Health

The full V2 integration is documented in the root [APPLE_HEALTH.md](../../APPLE_HEALTH.md): the data model, the sync engine, reconciliation, provenance, privacy, supported types and limitations. V3 **audited it and builds on it**. It does not replace it.

## Audit against the V3 requirements

| Requirement | Status in V2 (verified by reading the code and running the Swift checks) |
|---|---|
| Steps, active and resting energy, walking and running distance, exercise minutes, stand hours | Synced as daily statistics |
| Heart rate, resting HR, HRV, respiratory rate, cardio fitness (VO2 max) | Synced as samples or daily metrics |
| Sleep duration and stages | Synced as samples. Overlap-safe summary in `src/lib/health/sleep.ts` |
| Workouts | Synced; matched to EVOLV sessions, so each is counted once |
| Body weight, body fat | Synced. EVOLV entries take precedence, and values are never averaged |
| Incremental sync | `HKAnchoredObjectQuery` with anchors stored per type |
| Initial historical import | The same engine, from a nil anchor, paged |
| Deduplication | Unique HealthKit UUIDs; idempotent `evolv_health_ingest` |
| Source prioritisation and attribution | HealthKit's source-merged totals; source names stored and shown |
| Manual corrections | EVOLV values override Health values for each field |
| Deleted samples | Soft-delete of the matching `health_*` row, plus a recompute of the affected statistics |
| Interrupted-sync recovery | The anchor advances only after the server confirms the batch |
| Retry handling | Exponential backoff from 1 min to 6 h with jitter, at most 8 attempts |
| Progress, last successful sync | Run summaries (last 100), the Sync Center on the website |
| Permission status, partial permission | Shown as far as iOS allows. Apple does not reveal read denials |
| Timezone | Daily buckets use the profile timezone. There is a known hour offset on DST days when the phone is in another zone |

**Conclusion.** The integration already met the V3 list. No new HealthKit type was needed for the V3 features (recovery uses sleep, resting HR, HRV and workouts; the simulator and patterns use steps and weight).

## What V3 changed

- **Recovery and sleep.** New consumers of existing health data: `recovery/recovery.ts` and `recovery/sleep-insights.ts`. Health data is read-only in EVOLV, and manual entries override it per night.
- **iOS core.** `evolv-core.js` was rebuilt from the V3 `src/lib`. `CoreChecks.swift`:
  - calls `engine.setUserID` the way `AppModel.enterApp` does
  - expects the neutral 2000 kcal placeholder for new accounts (BUG-011)
- **Swift checks.** `swift run evolv-sync-checks` passes 45/45 on macOS with the Command Line Tools.

## Not done (deferred)

- **No V3 screens in the iPhone app.** Today, Trainer, Foods, Insights, Assistant, Simulator, Habits and Recovery are web-only. The iPhone app keeps its V2 feature set, which includes Health sync. The shared core already contains the V3 domain logic, so native screens can call it later without duplicating it.
- No new HealthKit write types.
- **Not verified on a physical iPhone or in the iOS Simulator.** This environment has Xcode Command Line Tools only, so the app target, signing, the real permission flow and background delivery are untested here. What was verified: the SwiftPM package builds, and the core and sync checks run against fakes.

## Sync flow

```mermaid
sequenceDiagram
  participant HK as HealthKit
  participant E as SyncEngine (iOS)
  participant S as Supabase
  participant W as Website
  E->>S: connection still valid for this account?
  loop each enabled type
    E->>HK: HKAnchoredObjectQuery(anchor)
    HK-->>E: samples + deletions (page)
    E->>S: evolv_health_ingest(page, anchor, request_id)
    S-->>E: ok (data + anchor stored in one transaction)
    E->>E: save anchor locally only now
  end
  S-->>W: Realtime / sync_state bump
  W->>W: reconcile.ts (EVOLV > Apple Health > Gemini, per field)
```
