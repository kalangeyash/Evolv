# EVOLV V3: Offline saving and sync

## What works offline

| | Without a connection |
|---|---|
| App shell, every route | Yes. The service worker precaches the static export (`scripts/generate-sw.mjs`). |
| Viewing data already loaded in this session | Yes, from the TanStack Query memory cache. Nothing is persisted between sessions. |
| Live workout in progress | Yes. It is a pure reducer, and the draft is auto-saved to account-scoped `localStorage`. |
| **Saving changes**: finished workouts, habit check-ins, food entries, measurements, edits | **Only with "Saving without a connection" turned on** (Settings, off by default). With it off, saving fails with an offline message and nothing is written. |
| Restores and V1→V2 migrations | No. They use `preserveTimestamps` batches, which are never queued. |
| Reading data never loaded before | No. Supabase is the source of truth, and there is no full local replica. |

A full offline replica (IndexedDB mirror of all tables plus delta sync) was evaluated and **deferred**:

- It would duplicate RLS-protected health data at rest on the device.
- It would need a schema-upgrade path in the browser.
- It roughly doubles the sync surface.

The opt-in write queue covers the main case: a dropped connection in the gym.

## Design

```mermaid
sequenceDiagram
  participant UI
  participant Tx as Tx.commit (cloud/tx.ts)
  participant Q as Outbox (IndexedDB "evolv-offline", per account)
  participant S as Supabase evolv_apply
  UI->>Tx: commit(ops, requestId)
  alt online
    Tx->>S: evolv_apply(ops, requestId)
    S-->>Tx: ok / EV409 / error
    Note over Tx: network failure after retries → queue (if enabled)
  else offline and enabled
    Tx->>Q: put {userId, requestId, ops, label}
    Tx-->>UI: "Saved on this device, will sync"
  end
  Note over Q: "online" event / app start / Sync now
  loop oldest first
    Q->>S: evolv_apply(ops, same requestId)
    alt applied or already applied (idempotent)
      S-->>Q: ok → delete entry
    else EV409 conflict
      S-->>Q: stop, mark "conflict", ask the user
    else offline / 5xx
      S-->>Q: stop, backoff 2 s × 2^(n−1), max 5 min
    else 401 session expired
      S-->>Q: stop, "sign in again"; entries kept for this account
    end
  end
```

### Guarantees and how each is met

| Requirement | Mechanism |
|---|---|
| **Idempotent** replay and no duplicate operations | Each batch keeps the `request_id` it was created with. `evolv_apply` records applied ids and returns the first result for a repeat. The outbox uses `requestId` as its key, so a batch can't be queued twice. |
| **Ordering** and out-of-order updates | FIFO by creation time. A flush stops at the first entry that can't be sent, so a later edit never overtakes an earlier one. |
| **Conflict detection** | Updates carry `expect_updated_at`. If another device changed the row, the server raises `EV409`. |
| **Conflict resolution** | The user chooses. **Keep this device's version** resends without the version check. **Keep the other version** discards the queued batch. Nothing is merged silently. |
| **Deletes** | Queued like any other operation. A delete of a row already deleted elsewhere is a no-op. |
| **Partial failure** | A batch is one database transaction, so it applies entirely or not at all. |
| **Multiple devices** | The server is authoritative. Other devices see changes through the V2 Realtime and `sync_state` path once the batch lands. |
| **Expired session** | The flush stops on 401, and entries stay queued for the same account until it signs in again. |
| **Account partitioning** | Every entry carries `userId`. `list` and `flush` filter by the signed-in user. `OfflineSync` is mounted with `key=user.id`, so switching accounts tears down the old queue. |
| **Account switch and sign-out cleanup** | `clearLocalAccountData(uid)` runs **before** `supabase.auth.signOut()`. It deletes every `evolv:<uid>…` key in `localStorage` (workout draft, offline preference) and purges that user's outbox entries. |
| **Schema upgrades** | The outbox stores evolv_apply operations, which are the server's own versioned API. The IndexedDB database has a version number, and an entry the server rejects as invalid is marked failed and shown, never retried forever. |
| **Storage eviction** | The browser may clear IndexedDB under storage pressure. The settings card shows the number of waiting changes, and the docs tell users to reconnect before clearing site data. `navigator.storage.persist()` is not requested. |
| **Retention controls** | Settings → "Saving without a connection": turn it on or off, see waiting changes, **Sync now**, and **Discard waiting changes…** (with confirmation). |

### Idempotency window

The server keeps `applied_requests` for **2 days** (pruned in `evolv_apply`). After that, replaying a batch whose first send succeeded but whose reply was lost still causes no duplicates:

- Inserts carry client-generated ids, so a row that already exists is skipped.
- Updates carry `expect_updated_at`, so a replay after the row changed surfaces as a conflict for the user to resolve. It is never applied silently twice.

The replay is no longer *recognised* as already applied, so the user may see a conflict that is really their own earlier write.

### iOS

The iPhone app uses the same core (`evolv-core.js`, which includes `tx.ts`) through JavaScriptCore. It does **not** have the V3 web outbox. The Apple Health sync engine has its own durability model: HealthKit anchors advance only after the server confirms a batch. App edits need a connection, as in V2. See APPLE_HEALTH.md.

## Tests

- `src/lib/offline/outbox.test.ts`:
  - FIFO order and stopping at the first failure
  - idempotent replay when the reply to a successful send was lost
  - a conflict stops the flush until the user resolves it
  - backoff, and the backoff cap
  - validation failures are marked and can be discarded
  - account partitioning (another user's entries are never listed or sent)
  - purge
  - `Tx` queues offline only when a sink is attached, and never queues `preserveTimestamps` batches
- `src/lib/v3-support.test.ts`: `accountKeys` selects only the signed-in account's keys.
- `e2e/v3.spec.ts`:
  - "offline saving: a check-in made without a connection syncs when it returns" (`context.setOffline`)
  - "signing out removes this account's workout draft from the device"
- The V2 cloud test `sync.cloud.test.ts` covers two clients, Realtime delivery and EV409 against the local Supabase stack.
