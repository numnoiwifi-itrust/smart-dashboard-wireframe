# Smart Toll — API Contract v1.0 (Phase 1 PoC)

Contract between the **Universal Toll Engine** (Team 2) and the **Smart Toll UI / other Dash X modules** (Team 1).
Engine version `0.1.0-poc`, `API_VERSION = "1.0"`. All shapes are plain JSON (safe for `postMessage` and a native bridge).

> Phase 1 is read-only toward providers: no provider log-in, no payments, no top-ups, no network calls, no schedulers.

## 1. Conventions

| Item | Rule |
|---|---|
| Time | ISO 8601 UTC strings (`2026-12-09T03:00:00.000Z`). Inputs without zone are read as Bangkok time (UTC+7). Day/month/year buckets use Bangkok time. |
| Money | `amountTHB` number with 2 decimals. Engine sums in satang internally. `null` = unknown. |
| Providers | `easypass`, `mflow`, `mpass` (display order = priority: Easy Pass > M-Flow > M-Pass). |
| Card numbers | Accepted on input only. Stored/returned as `maskedNumber` (`•••• 3333`) + `last4`. Never returned in full. |
| Plates | Normalized: spaces/dashes removed (`1กข 1234` → `1กข1234`). |
| Source | `manual` · `statement` · `mock` · `trip-inferred` · `api` (reserved). UI should label `mock` and `trip-inferred` data. |
| Errors | `TollError { code, message, details? }` — codes in §7. |

## 2. Bootstrapping

```js
import { createTollEngine, WebStorageAdapter, EncryptedStorage } from './smart-toll/src/index.js';

const engine = await createTollEngine({
  storage: new EncryptedStorage(new WebStorageAdapter(window.localStorage), cryptoKey), // or MemoryStorage
  notificationCenter: { publish: (n) => smartNotificationCenter.push(n) },              // optional
});
```

Storage port: any object with `async getItem(key)`, `async setItem(key, value)`, `async removeItem(key)`.
Native Android can implement the same 3 methods (e.g. EncryptedSharedPreferences/Room) behind a JS bridge.

## 3. Engine methods

### Providers
| Method | Returns |
|---|---|
| `listProviders()` | `ProviderInfo[]` — `{ id, displayName, displayNameTh, operator, priority, capabilities, officialLinks, notes }` |

`capabilities = { manualEntry, statementImport, officialLink, tripInference, liveSync, billing: 'prepaid-card'|'plate-postpaid' }`.
`officialLinks` are for the user to open (deep link / browser). The engine never fetches them.

### Accounts, cards, vehicles (many accounts × many cards × many plates)
| Method | Notes |
|---|---|
| `addAccount({ provider, ownerLabel?, label? })` → `Account` | |
| `listAccounts({ provider? })` → `Account & { cards, vehicles, lastSync }[]` | |
| `removeAccount(accountId)` | PDPA delete; cascades cards, balances, transactions, outstanding, payments, links, lastSync |
| `addCard({ accountId, cardNumber, label?, kind?: 'smartcard'|'obu', lowBalanceTHB? })` → `Card` | prepaid providers only; `E_CONFLICT` if already registered |
| `updateCard(cardId, { label?, lowBalanceTHB?, archived? })` | |
| `addVehicle({ plate, province?, label? })` → `Vehicle` | |
| `linkVehicle({ vehicleId, accountId, cardId? })` | a plate can link to one account per provider; M-Flow links have no card |
| `listVehicles()`, `findVehicleByPlate(plate)`, `vehicleForCard(cardId)` | |

### Manual Provider — `engine.manual`
| Method | Notes |
|---|---|
| `recordBalance({ cardId, amountTHB, asOf? })` | balance the user saw in the app / at the plaza |
| `addToll({ cardId \| (accountId+plate), occurredAt, plazaName, route?, amountTHB, note? })` → `UpsertResult` | |
| `addTopup({ cardId, occurredAt, amountTHB })` → `UpsertResult` | record only, Dash X does not top up |
| `addOutstanding({ provider:'mflow', plate, tripAt, plazaName, amountTHB?, dueDate?, accountId? })` | dueDate defaults to tripAt + 7 days |
| `recordPayment({ outstandingIds[], paidAt?, amountTHB?, channel?, reference? })` → `PaymentRecord` | user already paid via an official channel |

`UpsertResult = { status: 'inserted' | 'duplicate' | 'merged', transaction }`.

### Statement import
```js
const report = await engine.importStatement({ accountId, cardId?, content, format?: 'auto'|'dashx-csv'|'dashx-json'|'provider-csv', fileName? });
```
`ImportReport = { importId, provider, accountId, fileName, format, profileId, provisional, totalRows, inserted, duplicates, merged, errors: [{line, message}], balanceUpdated, totalsByMonth }`

- `totalsByMonth` = toll totals of the rows in this file (Bangkok month) — show it so the user can compare with the statement.
- `provisional: true` → the provider header layout is a guess until real samples are confirmed; UI should ask the user to review the result.
- Card per row: `cardNumber` column → matched by fingerprint (or unique last 4); else `cardId` argument; else the account's only card.
- Easy Pass and M-Pass support import; M-Flow does not (`E_CAPABILITY_UNAVAILABLE`).

**Canonical Dash X CSV** (stable, recommended for any converter):
`occurredAt,type,plazaName,route,amountTHB,providerTxId,cardNumber,plate,balanceAfterTHB` —
`type ∈ toll|topup|payment|adjustment`. Dates: ISO, `dd/mm/yyyy hh:mm` (พ.ศ. or ค.ศ.), or `5 ธ.ค. 2569 14:05`.

### Duplicate protection
- `dedupKey = provider:tx:<providerTxId>` when the provider gives an id, else `provider:h:<FNV-1a64(provider | card fingerprint or plate | minute | plaza | satang | type)>`.
- Every write is an upsert. A manual record and a statement row for the same pass are **merged** (statement wins as source).
- Outstanding items: key = provider + plate + minute + plaza (amount may be unknown at first and filled later).

### M-Flow (alert mode)
| Method | Notes |
|---|---|
| `inferFromTrips(trips)` → `{ inserted, duplicates, merged, skipped, items }` | trips that passed a configured M-Flow plaza become `confidence:'possible'`, `status:'unknown'`, `amountTHB:null`, `dueDate = passedAt + 7d` |
| `listOutstanding({ plate?, provider?, includePaid?, now? })` | each item has `effectiveStatus` (`unpaid`/`unknown`/`overdue`/`paid`) |

### Sync
| Method | Phase 1 behaviour |
|---|---|
| `sync({ accountId })` | always rejects `E_CAPABILITY_UNAVAILABLE` for real providers; records the attempt (`result:'error'`) without overwriting the last successful time |
| `syncMock({ accountId, days? })` | development/testing only; deterministic mock data, `source:'mock'` |
| `getLastSync(provider, accountId)`, `listLastSync()` | `LastSync` (§5) |

### Alerts — no timers inside the engine
| Method | Notes |
|---|---|
| `evaluateAlerts({ now? })` → `Notification[]` (only new ones) | call on app open, after import/manual entry, or from a host-approved background job. New items are also sent to `notificationCenter.publish` and the `notification` event |
| `listNotifications({ includeDismissed? })`, `dismissNotification(id)` | |
| `updateSettings({ lowBalanceTHB?, dueSoonDays?, staleSyncDays? })`, `getSettings()` | defaults: 200 THB, `[3, 1]` (D-3, D-1), 7 days |

Rules: `low-balance` (per card, card threshold overrides global) · `outstanding` (per plate summary) · `due-soon` (D-3, D-1) · `overdue` · `stale-sync`. Notification ids are deterministic, so the same condition is never sent twice.

### Dashboard & summaries
| Method | Returns |
|---|---|
| `getDashboard({ now? })` | `DashboardModel` (§4) |
| `getSummary({ period: 'day'|'month'|'year'|'lifetime', at?, provider?, vehicleId?, cardId? })` | `{ period, key, tollTHB, topupTHB, paymentTHB, spendTHB, tollCount, byProvider }` — `spendTHB` = prepaid tolls + postpaid (M-Flow) payments; top-ups are not spend |
| `listTransactions({ provider?, accountId?, cardId?, plate?, type?, from?, to?, limit? })` | newest first |

### Integrations
| Module | Port / method |
|---|---|
| Smart Trip | `matchTrips(trips: TripRecord[])` sets `transaction.tripId`; `tollsForTrip(tripId)`; `inferFromTrips(trips)` for M-Flow. `TripRecord = { tripId, startedAt, endedAt, plate?, tollPlazasPassed?: [{ plazaName, passedAt }] }` |
| Expenses | `exportExpenses({ since? })` → `ExpenseRecord[]`; `pushExpenses(port)` calls `port.upsertExpense(e)`. `externalId` = dedupKey → idempotent |
| Smart Notification Center | constructor option `notificationCenter: { publish(notification) }` |
| Smart Toll Dashboard | `getDashboard()` + events |

Events (`engine.on(name, fn)` returns an unsubscribe function; `'*'` receives all):
`account:added`, `account:removed`, `card:added`, `vehicle:added`, `vehicle:linked`, `balance:recorded`, `transaction:added`, `transaction:merged`, `outstanding:added`, `payment:recorded`, `statement:imported`, `sync:updated`, `notification`, `store:wiped`.

### Offline / data control
`load()`, `save()` (autosave on by default), `exportSnapshot()`, `importSnapshot(snapshot)`, `wipe()` (PDPA erase).

## 4. DashboardModel
```jsonc
{
  "apiVersion": "1.0",
  "generatedAt": "ISO",
  "offline": { "savedAt": "ISO|null", "oldestSyncAt": "ISO|null", "isStale": false },
  "providers": [{
    "provider": "easypass", "displayName": "Easy Pass", "displayNameTh": "อีซี่พาส (กทพ.)",
    "billing": "prepaid-card", "capabilities": {...}, "officialLinks": {...},
    "totalBalanceTHB": 1645.0,               // null for M-Flow or when no balance known
    "accounts": [{
      "accountId": "acc_…", "label": "", "ownerLabel": "บัญชีส่วนตัว",
      "lastSync": { "syncedAt": "ISO|null", "method": "statement", "result": "ok", "lastAttemptAt": "ISO", "lastAttemptMethod": "statement", "counts": {...} },
      "cards": [{ "cardId": "card_…", "label": "Aion V", "maskedNumber": "•••• 3333", "kind": "smartcard",
                  "vehiclePlate": "1กข1234", "balanceTHB": 1645.0, "balanceAsOf": "ISO", "balanceSource": "statement",
                  "lowBalance": false, "lowBalanceThresholdTHB": 200 }]
    }]
  }],
  "vehicles": [{ "vehicleId": "veh_…", "plate": "1กข1234", "province": "กรุงเทพมหานคร", "label": "Aion V", "links": [{ "provider": "easypass", "accountId": "acc_…", "cardId": "card_…" }] }],
  "outstanding": { "count": 2, "totalKnownTHB": 30.0, "unknownAmountCount": 1, "overdueCount": 0, "items": [OutstandingPayment & { "effectiveStatus": "unpaid" }] },
  "summary": { "today": Summary, "month": Summary, "year": Summary, "lifetime": Summary },
  "recentTransactions": [Transaction],  // 20 newest
  "notifications": [Notification]       // 20 newest, not dismissed
}
```
UI must always show `lastSync.syncedAt` (or "ยังไม่เคยอัปเดต") next to each account, and the `offline.isStale` banner.

## 5. Entities (stored shapes)

| Entity | Fields |
|---|---|
| Account | `accountId, provider, ownerLabel, label, createdAt, updatedAt` |
| Card | `cardId, provider, accountId, kind, maskedNumber, last4, fingerprint, label, lowBalanceTHB, archived, createdAt` |
| Vehicle | `vehicleId, plate, province, label, links[{provider, accountId, cardId}], createdAt` |
| Balance | `id, cardId, provider, accountId, amountTHB, asOf, source, recordedAt` |
| Transaction | `id, provider, accountId, cardId, plate, type, occurredAt, plazaName, route, amountTHB, providerTxId, balanceAfterTHB, note, source, dedupKey, contentKey, importId, tripId, createdAt, updatedAt?` |
| OutstandingPayment | `id, provider, accountId, plate, tripAt, plazaName, route, amountTHB, dueDate, status, confidence ('possible'|'confirmed'), source, tripId, dedupKey, paymentId?, createdAt` |
| PaymentRecord | `paymentId, provider, accountId, plate, outstandingIds[], paidAt, amountTHB, channel, reference` |
| Notification | `id, ruleId, targetType, targetId, severity ('info'|'warning'|'critical'), title, body (Thai), data, scheduledAt, sentAt, readAt, dismissedAt` |
| LastSync | `provider, accountId, syncedAt, method, result ('ok'|'partial'|'error'), lastAttemptAt, lastAttemptMethod, counts` |

Snapshot: `{ schemaVersion: 1, savedAt, settings, accounts, cards, vehicles, balances, transactions, outstanding, payments, notifications, lastSync }` (maps keyed by id). Older snapshots are migrated on load; newer ones are refused.

## 6. Provider adapter contract (for future partner APIs)
```js
new ProviderAdapter({ id, displayName, displayNameTh, operator, priority, capabilities, officialLinks, statementProfile, notes,
                      fetchRemote?(ctx), dueDateFor?(tripAtIso) })
```
Register with `new ProviderRegistry([...])` and pass `registry` to the engine. The core does not change when an adapter changes (tested).

## 7. Error codes
`E_VALIDATION` · `E_NOT_FOUND` · `E_CONFLICT` · `E_PROVIDER_UNSUPPORTED` · `E_CAPABILITY_UNAVAILABLE` · `E_IMPORT_FORMAT` · `E_STORAGE`

## 8. Versioning
Additive changes keep `1.x`. Removing/renaming a field or changing a meaning bumps `API_VERSION` major and `schemaVersion` with a migration.
