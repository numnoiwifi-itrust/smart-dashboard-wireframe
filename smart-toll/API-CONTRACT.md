# Smart Toll — Integration Contract v2.0

Contract between the **Universal Toll Engine** (Team 2) and Dash X modules / UI (Team 1).
Engine `0.2.0-phase2`. Dashboard shapes: `API_VERSION = "1.0"` (default, Phase 1) and `API_VERSION_V2 = "2.0"`.
Everything returned is plain JSON (safe for `postMessage` and an Android JS bridge).

> Read-only toward providers. No payments, top-ups, schedulers, network calls inside the engine,
> or provider passwords/OTP. Phase 1 methods are unchanged (backward compatible).

## 0. Conventions
| Item | Rule |
|---|---|
| Time | ISO 8601 UTC strings. Inputs without zone = Bangkok (UTC+7). Day/week/month/year buckets in Bangkok time; week = ISO week, Monday start (`2026-W50`). |
| Money | `amountTHB` number, 2 decimals; engine sums in satang. `null` = unknown. |
| Providers | `easypass`, `mpass`, `mflow` (+ any registered later). Display order `priority`; Phase 2 development order `developmentPriority` (Easy Pass 1, M-Pass 2, M-Flow 3). |
| Card numbers | input only; returned as `maskedNumber` `•••• 3333` / `last4`. |
| Plates | normalized `1กข 1234` → `1กข1234`. |
| `source` | `manual` · `statement` · `mock` · `trip-inferred` · `api`. |
| Errors | `TollError { code, message, details? }` / `ProviderError` (+ `transient`, `retryAfterMs`) — §12. |

## 1. Engine initialization
```js
import { createTollEngine, WebStorageAdapter, EncryptedStorage, StorageSecretStore } from './smart-toll/src/index.js';

const engine = await createTollEngine({
  dataMode: 'live',                       // 'live' | 'mock'  (REQUIRED for apps; 'dev' is for tests)
  storage: new EncryptedStorage(new WebStorageAdapter(localStorage), dataKey),
  secretStore,                            // provider sessions only (§13); default in-memory
  notificationCenter: { publish: (n) => {/* §7 */} },
  sleep: null,                            // optional host wait for in-call retries; null = no waiting
  syncPolicy: { maxAttempts: 3, baseDelayMs: 2000, factor: 2, maxDelayMs: 300000 },
});
```
Storage port: `async getItem/setItem/removeItem`. Secret store port: `async get/set/delete/clear`.
Live data is stored under `dashx.smarttoll.state.v1`, mock under `dashx.smarttoll.state.mock.v1` (with `WebStorageAdapter`).

## 2. Provider configuration
| Method | Notes |
|---|---|
| `listProviders()` | Phase 1 shape |
| `listProvidersV2()` | + `developmentPriority`, `enabled`, `connection` (`{kind:'unavailable'|'partner-api'|'mock', isLive, authMethod, available, reason?, alternatives?}`) |
| `setProviderEnabled(provider, bool)` | turns provider sync + notifications on/off |
| `providerManager.registerProvider(adapter, connector?)` | add a provider without core changes |
| `providerManager.setConnector(provider, connector)` | install a partner connector once authorized (rejects write methods; enforces data mode) |

Phase 2 state: all three real providers use the `unavailable` connector (no authorized channel — see PROVIDER-RESEARCH.md).

## 3. Accounts, cards, vehicles
Phase 1 methods: `addAccount`, `listAccounts`, `removeAccount` (PDPA cascade; also deletes session), `addCard`, `updateCard`, `addVehicle`, `linkVehicle({vehicleId, accountId, cardId?})`, `listVehicles`, `findVehicleByPlate`, `vehicleForCard`.
Multi-account × multi-card × multi-vehicle; one vehicle can link to one account per provider.

### Account connection (live connectors only)
```js
const step = await engine.connectAccount(accountId);
// -> { step: 'redirect', url: 'https://<provider>/oauth/authorize?...&code_challenge=...&code_challenge_method=S256', state }
// open step.url in the system browser / Custom Tab; the OWNER signs in and confirms OTP on the provider page
const status = await engine.completeAccountConnection(accountId, { state, code });   // from the redirect
await engine.disconnectAccount(accountId);
```
`completeAccountConnection` rejects any `password`, `otp`, `pin` field (`E_VALIDATION`).
With an `unavailable` connector, `connectAccount` throws `E_PROVIDER_UNAVAILABLE`.

## 4. Balance API
| Method | Returns |
|---|---|
| `engine.manual.recordBalance({ cardId, amountTHB, asOf? })` | `Balance` |
| `getBalance(cardId)` | latest `Balance { id, cardId, provider, accountId, amountTHB, asOf, source, recordedAt }` |
| Dashboard card fields | `balanceTHB, balanceAsOf, balanceSource, lowBalance, lowBalanceThresholdTHB` |

## 5. Transaction API
| Method | Notes |
|---|---|
| `engine.manual.addToll / addTopup` | `UpsertResult { status: 'inserted'|'duplicate'|'merged', transaction }` |
| `importStatement({ accountId, cardId?, content, format?, fileName? })` | `ImportReport` (example below) |
| `listTransactions({ provider?, accountId?, cardId?, plate?, type?, from?, to?, limit? })` | newest first |
| `syncAccount(accountId)` | `SyncOutcome` (§11) |

Duplicate protection: `dedupKey = provider:tx:<id>` or `provider:h:<hash(card|plate, minute, plaza, amount, type)>`; a record without a provider id that matches one with an id (same content) is merged — statement, manual and API copies of one pass stay one record.

```json
// ImportReport
{"importId":"imp_…","provider":"easypass","accountId":"acc_…","fileName":null,"format":"provider-csv",
 "profileId":"easypass-provisional-v0","provisional":true,"totalRows":8,"inserted":8,"duplicates":0,"merged":0,
 "errors":[],"totalsByMonth":{"2026-11":250,"2026-12":105},"balanceUpdated":{…}}
```
```json
// Transaction
{"id":"tx_…","provider":"easypass","accountId":"acc_…","cardId":"card_…","plate":null,"type":"toll",
 "occurredAt":"2026-12-05T12:20:00.000Z","plazaName":"ด่านบางนา","route":"ทางพิเศษบูรพาวิถี","amountTHB":55,
 "providerTxId":null,"balanceAfterTHB":1645,"source":"statement","dedupKey":"easypass:h:8c01e95ec3031ca3",
 "tripId":"trip-77","tripMatch":{"status":"matched","confidence":1}}
```
Canonical CSV: `occurredAt,type,plazaName,route,amountTHB,providerTxId,cardNumber,plate,balanceAfterTHB`.

## 6. Outstanding Payment API (M-Flow)
| Method | Notes |
|---|---|
| `engine.manual.addOutstanding({ provider:'mflow', plate, tripAt, plazaName, amountTHB?, dueDate? })` | due = tripAt + 7 days by default |
| `inferFromTrips(trips)` | `confidence: 'possible'`, `status: 'unknown'`, `amountTHB: null` |
| `listOutstanding({ plate?, provider?, includePaid?, now? })` | items + `effectiveStatus` (`unpaid`/`unknown`/`overdue`/`paid`); `includePaid` = payment history |
| `engine.manual.recordPayment({ outstandingIds, paidAt?, amountTHB?, channel?, reference? })` | records a payment the owner made elsewhere — Dash X never pays |

Paid-by-card M-Flow passes (Easy Pass Plus / M-Pass) are auto-settled: `status:'paid'`, `settledBy:{type:'card-toll', txId}`.

## 7. Alert API
| Method | Notes |
|---|---|
| `evaluateAlerts({ now? })` → new `Notification[]` | call on app open / after import / after sync. Never schedules. |
| `listNotifications()`, `dismissNotification(id)` | Phase 1 |
| `getNotificationHistory({ provider?, ruleId?, from?, to?, unreadOnly?, limit? })`, `markNotificationRead(id)` | history (retention `historyLimit`, default 500) |
| `toPwaNotices(list)` | PWA `enqueueNotice` payloads |

Rules: `low-balance` · `outstanding` · `due-soon` (stages = `dueSoonDays`) · `overdue` · `stale-sync`.
Deduplication: deterministic `id` (rule + target + condition); an id is never sent twice, also after history trimming.
```json
{"id":"low-balance:card_…:2026-12-05T12:20:00.000Z","ruleId":"low-balance","targetType":"card","targetId":"card_…",
 "severity":"warning","title":"ยอดเงิน Easy Pass ต่ำ","body":"บัตร •••• 3333 (Aion V) เหลือ 1645.00 บาท ต่ำกว่าเกณฑ์ 2000.00 บาท",
 "data":{"provider":"easypass","amountTHB":1645,"thresholdTHB":2000,"asOf":"…","isMock":false},"sentAt":"…","readAt":null,"dismissedAt":null}
```
Mock-derived notifications have `title` prefixed `MOCK · ` and `data.isMock: true`.

## 8. Notification Settings API
| Method | Notes |
|---|---|
| `getNotificationSettings()` | object below |
| `updateNotificationSettings(patch)` | validated, merged, auto-saved, emits `settings:changed`; accepts also `lowBalanceTHB`, `dueSoonDays`, `staleSyncDays` (globals) |
| `fromPwaCategories(categories)` / `toPwaCategories(engine.getSettings())` | PWA Rev.439 `dashx-notification-categories-v1` mapping |

```json
{"enabled":true,
 "providers":{"easypass":{"enabled":true,"lowBalanceTHB":100},"mpass":{"enabled":true,"lowBalanceTHB":200},"mflow":{"enabled":true,"dueSoonDays":[3]}},
 "rules":{"low-balance":true,"outstanding":true,"due-soon":true,"overdue":true,"stale-sync":true},
 "historyLimit":500}
```
Threshold precedence: card `lowBalanceTHB` > provider > global (`settings.lowBalanceTHB`, default 200). `null` = inherit.
PWA mapping: `tollLow.value` → Easy Pass + M-Pass `lowBalanceTHB`; `tollDue.value` → M-Flow `dueSoonDays:[value]`; `tollLow.enabled` → rule `low-balance`; `tollDue.enabled` → `due-soon`, `overdue`, `outstanding`. The PWA has one value per category; per-provider values need the engine API (proposal to Team 1: add per-provider fields).

## 9. Expense API
| Method | Notes |
|---|---|
| `getExpenseReport({ period: 'day'|'week'|'month'|'year'|'lifetime', at?, provider?, vehicleId?, trips? })` | report below |
| `getExpenseSeries({ period, from?, to?, provider?, vehicleId? })` | `[{ period, key, totalTHB }]` |
| `exportExpenses({ since? })` / `pushExpenses(port)` | `ExpenseRecord` (Phase 1, idempotent `externalId`) |
| `exportPwaExpenses({ since?, vehicleKeyOf? })` | PWA `recordExpense` payloads (idempotent `tollId`) |

```json
{"period":"month","key":"2026-11","totalTHB":250,"count":5,"byProvider":{"easypass":250},
 "byVehicle":{"veh_…":{"vehicleId":"veh_…","plate":"1กข1234","totalTHB":250,"count":5}},
 "excluded":{"topupTHB":1000,"topupCount":1},
 "costPerKm":{"valueTHBPerKm":null,"reason":"no-verified-distance","distanceKm":0,"tollTHB":0,"trips":0}}
```
```json
// PWA recordExpense payload
{"tollId":"easypass:h:d6657c437402b65f","date":"2026-11-01","kind":"Smart Toll","description":"ค่าผ่านทาง Easy Pass — ด่านดินแดง",
 "amount":50,"currency":"THB","vehicleKey":"…","tripId":null,"provider":"easypass","source":"statement"}
```
Spend = toll usage + M-Flow payments; top-ups excluded; card-paid M-Flow counted once. Cost per km only from trips with `distanceVerified: true`.

## 10. Trip Matching API
| Method | Notes |
|---|---|
| `reconcileTrips(trips, { apply = true })` | `TripMatch[]`; applies only `matched` |
| `confirmTripMatch(txId, tripId|null)` | user decision; survives re-runs |
| `getTripMatches({ status? })`, `tollsForTrip(tripId)` | |
| `matchTrips(trips)` | Phase 1 (time-only) — **deprecated**, use `reconcileTrips` |

`TripRecord = { tripId, startedAt, endedAt, plate?, vehicleId?, distanceKm?, distanceVerified?, tollPlazasPassed?: [{ plazaName, passedAt }] }`
```json
{"txId":"tx_…","occurredAt":"2026-12-05T12:20:00.000Z","provider":"easypass","vehicleId":"veh_…","plate":"1กข1234",
 "tollGate":"ด่านบางนา","amountTHB":55,"tripId":"trip-77","status":"matched","confidence":1,
 "reasons":["time-inside-trip","plate-match","gate-geofence-match"],"candidates":[{"tripId":"trip-77","score":1}]}
```
`status`: `matched` (≥0.8, clear winner) · `confirmed` (user) · `candidate` (0.5–0.8, not applied) · `ambiguous` · `unmatched` (`tripId: null`). The UI must show "Unmatched" rather than guess.

## 11. Sync Status API
| Method | Returns |
|---|---|
| `syncAccount(accountId)` | `SyncOutcome { ok, accountId, attempts, counts?, error?{code,message,transient}, nextRetryAt?, status }` — never throws for provider errors |
| `getSyncStatus(accountId, now?)` / `listSyncStatuses()` | `SyncStatus` below |
| `planAutoSync(now?)` | `{ autoSyncEnabled:false, intervalMinutes, due:[{accountId, provider, reason}] }` (plan only) |
| `getLastSync(provider, accountId)` | Phase 1 `LastSync` |

```json
{"accountId":"acc_…","provider":"easypass","status":"manual-import","isLive":false,"isMock":false,
 "connector":{"kind":"unavailable","isLive":false,"authMethod":"none","available":false,
              "reason":"Easy Pass (กทพ.) ยังไม่มีช่องทางเชื่อมต่อบัญชีที่อนุญาตให้บุคคลภายนอก — …","alternatives":["statement-import","manual-entry","official-link"]},
 "freshness":{"level":"fresh","syncedAt":"2026-12-09T03:00:00.000Z","ageMinutes":0,"method":"statement"},
 "lastError":null,"consecutiveFailures":0,"nextRetryAt":null,"sessionExpiresAt":null,"connectedAt":null}
```
`status ∈ connected | disconnected | syncing | session-expired | stale-data | mock-data | manual-import | provider-unavailable`.

## 12. Error codes
| Code | When | Transient |
|---|---|---|
| `E_VALIDATION` | bad input (amount, plate, settings, password/OTP passed) | no |
| `E_NOT_FOUND` / `E_CONFLICT` | unknown id / duplicate card, vehicle, payment | no |
| `E_PROVIDER_UNSUPPORTED` | provider not registered | no |
| `E_CAPABILITY_UNAVAILABLE` | e.g. statement import for M-Flow; Phase 1 `sync()` | no |
| `E_IMPORT_FORMAT` | statement layout not recognised | no |
| `E_STORAGE` | storage read/write failed, newer snapshot | no |
| `E_AUTH_FAILED` | owner denied / provider rejected login | no |
| `E_SESSION_EXPIRED` | token expired and refresh failed → reconnect | no |
| `E_PROVIDER_UNAVAILABLE` | no authorized channel / provider down | no |
| `E_RATE_LIMITED`, `E_NETWORK`, `E_PROVIDER_ERROR` | retry later (`nextRetryAt`) | yes |
| `E_INVALID_RESPONSE` | provider data failed validation (nothing applied) | no |
| `E_MODE_VIOLATION` | mock ↔ live mixing | no |
| `E_READ_ONLY_VIOLATION` | write method / non-GET to provider API | no |

## 13. Data freshness, mock/live separation, personal data
- Always show `freshness.syncedAt` (or "ยังไม่เคยอัปเดต") and the `status` badge per account; `stale-data` → banner.
- `getDashboard({ apiVersion: '2.0' })` adds `dataMode`, `containsMockData`, per-account `status`, `sync`, `notificationSettings`, `expenses`, `tripMatching`. If `containsMockData` is true the UI must label the screen as simulated.
- Personal data: plates, card numbers (masked), travel times/plazas. Keep on device, encrypt at rest (`EncryptedStorage`), sessions only in the Secret Store, provide delete (`removeAccount`) and erase (`wipe`). Never send engine data to third parties; Dash X never sends payment links.

### Dashboard v1 (default, unchanged from Phase 1)
`{ apiVersion:"1.0", generatedAt, offline:{savedAt, oldestSyncAt, isStale}, providers:[{provider, displayName, displayNameTh, billing, capabilities, officialLinks, totalBalanceTHB, accounts:[{accountId, label, ownerLabel, lastSync, cards:[{cardId, label, maskedNumber, kind, vehiclePlate, balanceTHB, balanceAsOf, balanceSource, lowBalance, lowBalanceThresholdTHB}]}]}], vehicles, outstanding:{count, totalKnownTHB, unknownAmountCount, overdueCount, items}, summary:{today, month, year, lifetime}, recentTransactions, notifications }`

## 14. Events
`account:added|removed`, `card:added`, `vehicle:added|linked`, `balance:recorded`, `transaction:added|merged`, `outstanding:added|settled`, `payment:recorded`, `statement:imported`, `sync:updated`, `sync:completed`, `sync:failed`, `connection:changed`, `notification`, `settings:changed`, `store:wiped`. `engine.on(name, fn)` returns an unsubscribe function; `'*'` receives all.

## 15. Entities
Phase 1 entities unchanged (Account, Card, Vehicle, Balance, Transaction, OutstandingPayment, PaymentRecord, Notification, LastSync). Phase 2 additions:
- Card: `externalRef?` (provider card reference from a connector)
- Transaction: `tripMatch? { status, confidence, candidates, at }`
- OutstandingPayment: `providerBillId?`, `settledBy?`
- Connection (store collection `connections`): `{ accountId, provider, connectorKind, state, connectedAt, sessionExpiresAt, lastError, consecutiveFailures, nextRetryAt, lastSuccessAt, providerUpdatedAt }` — never contains tokens
- Settings: `notifications` (§8)

Versioning: additive changes keep 2.x; breaking changes bump `API_VERSION_V2` and `schemaVersion` with a migration.
