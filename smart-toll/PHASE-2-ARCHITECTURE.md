# Phase 2 Architecture — Universal Toll Engine

Engine `0.2.0-phase2`. Standalone ES modules in `smart-toll/`, zero dependencies, no network code,
no timers. Runs in the PWA, an Android WebView (Hybrid) or Node.

## 1. Components

```
Universal Toll Engine (src/engine.js — TollEngine)
├── Core Engine ............ engine.js, model.js, dedup.js, store.js
├── Provider Manager ....... core/provider-manager.js      adapters + connectors + enable/disable + dev priority
├── Easy Pass Adapter ...... providers/easypass.js         rules, statement profile, official links
├── M-Pass Adapter ......... providers/mpass.js
├── M-Flow Adapter ......... providers/mflow.js            plate-postpaid, +7-day due rule, plaza list (config)
├── Manual Provider ........ providers/manual.js           engine.manual.*
├── Mock Provider .......... providers/mock.js + sync/connectors.js (MockConnector)
├── Statement Importer ..... importer/*                    canonical CSV/JSON + provisional provider profiles
├── Account Manager ........ engine: accounts / cards / upsertExternalCard
├── Vehicle Mapping ........ engine: vehicles, linkVehicle, vehicleForCard
├── Secure Storage ......... storage/encrypted.js (AES-GCM at rest), sync/secret-store.js (sessions only)
├── Sync Manager ........... sync/sync-manager.js          connect, manual sync, retry/backoff, status, freshness, auto-sync plan
├── Connectors ............. sync/connectors.js            Unavailable / PartnerApi (OAuth2+PKCE, read-only) / Mock
├── Alert Engine ........... alerts/alert-engine.js + notifications/settings.js
└── Integration API ........ getDashboard v1/v2, expenses/*, trips/*, integrations/* (PWA compat)
```

Adding a provider = `engine.providerManager.registerProvider(adapter, connector?)`. The core
validates providers against the registry, not a fixed list (tested with a new provider).

## 2. Data modes (mock / live separation)

| dataMode | Storage key | Mock data | Provider (api) data | Use |
|---|---|---|---|---|
| `live` | `state.v1` | refused (`E_MODE_VIOLATION`) | allowed | production |
| `mock` | `state.mock.v1` | allowed, every notification titled `MOCK · …`, PWA expense descriptions end with `· MOCK` | refused | demo / UI development |
| `dev` (default, Phase 1 compatible) | `state.v1` | allowed but tagged `source: 'mock'` | allowed | tests only — hosts must pass `live` or `mock` |

Mock and live never share a storage key, so a mock session can never appear as real data.
Live connectors cannot be installed in mock mode and mock connectors cannot be installed in live mode.

## 3. Connection & sync

```
            beginConnect()                      completeConnect({state, code})
 disconnected ───────────► connecting ──(owner signs in + OTP on PROVIDER page)──► connected
      ▲                                                                              │ syncAccount()
      │ disconnect() / AUTH_FAILED                                                   ▼
      └──────────────────────────────── session-expired ◄── refresh failed ── syncing ──► connected
                                                                transient error ──► provider-unavailable (nextRetryAt)
```

Status shown to the UI (`getSyncStatus(accountId).status`):

| Status | Meaning | Typical UI |
|---|---|---|
| `connected` | live connector, last sync OK and fresh | show data + time |
| `disconnected` | live connector available but not connected / auth failed | "เชื่อมต่อบัญชี" |
| `syncing` | sync in progress | spinner |
| `session-expired` | token expired and refresh failed; token wiped | "เชื่อมต่อใหม่" |
| `stale-data` | last successful update older than `staleSyncDays` | warning banner |
| `mock-data` | mock mode / mock connector | "ข้อมูลจำลอง" badge |
| `manual-import` | no authorized channel; data from statement/manual entry | "นำเข้า Statement / บันทึกเอง" |
| `provider-unavailable` | no authorized channel and no data yet, or transient provider/network failure | explanation + alternatives |

Freshness (`status.freshness.level`): `fresh` (< 24 h), `aging`, `stale` (≥ `staleSyncDays`, default 7), `never`.

**Retry with backoff**: delay = min(maxDelay, 2 s × 2^(attempt−1)); Retry-After wins if larger.
In-call retries happen only if the host passes `sleep(ms)`. Without it, the engine returns
`nextRetryAt` and stops — the engine itself never waits or schedules.

**Auto Sync Architecture**: `planAutoSync(now)` lists accounts a scheduler *would* sync
(interval / retry / never-synced). `autoSyncEnabled` is forced to `false` in Phase 2 and cannot be
turned on by configuration. A future scheduler (Android WorkManager / PWA periodic sync) needs owner approval.

**Session expiration**: token `expiresAt` checked before each sync → refresh once; a 401 during
fetch → refresh once; refresh failure → `session-expired`, token deleted from the Secret Store,
cached data stays available offline.

**Provider error handling**: `E_AUTH_FAILED`, `E_SESSION_EXPIRED`, `E_PROVIDER_UNAVAILABLE`,
`E_RATE_LIMITED`†, `E_NETWORK`†, `E_PROVIDER_ERROR`†, `E_INVALID_RESPONSE`, `E_MODE_VIOLATION`,
`E_READ_ONLY_VIOLATION` (†transient). Provider snapshots are validated as a whole before anything
is written (no partial apply).

## 4. Security design (summary — see SECURITY-REPORT.md)
- Read-only: connector methods matching pay/topup/transfer/charge/… are rejected; only GET to the provider API.
- The owner authenticates on the provider's page (OAuth2 Authorization Code + PKCE S256). `completeConnect` refuses `password`/`otp`/`pin` fields.
- Tokens only in the Secret Store port (host: Android Keystore / non-extractable WebCrypto key). Never in the Toll Store, exports, logs or Git.
- Errors are redacted (bearer, tokens, password, otp, pin, code, JWT).
- Toll Store can be AES-GCM encrypted at rest. PDPA: `removeAccount`, `wipe` (also clears sessions).

## 5. Expense & trip design
- Spend = prepaid toll usage + M-Flow payments. Top-ups excluded. M-Flow passes paid by an Easy Pass Plus / M-Pass card settle the M-Flow item (`settledBy: card-toll`) so the pass is counted once.
- Cost per km only from trips with `distanceVerified: true` and at least one matched toll.
- Trip matching: score = time (0.5 inside / 0.3 grace) + plate (0.3) + gate geofence (0.2). `matched` ≥ 0.8 and a 0.2 margin over the runner-up; `candidate` ≥ 0.5 (not applied); `ambiguous` when two trips tie; else `unmatched`. A different plate is never matched. User confirmation (`confirmTripMatch`) wins over re-runs.

## 6. Proposed partner API (for EXAT / DOH partnership requests)
PartnerApiConnector expects (read-only, `scope=read`):

| Endpoint | Response |
|---|---|
| `GET authorizeUrl?response_type=code&client_id&redirect_uri&scope&state&code_challenge&code_challenge_method=S256` | provider login + OTP page; redirects with `code`, `state` |
| `POST tokenUrl` (`authorization_code` / `refresh_token`) | `{ access_token, refresh_token, expires_in, account_ref }` |
| `GET v1/cards` | `{ cards: [{ cardRef, maskedNumber, kind, plate?, balanceTHB, balanceAsOf }], providerUpdatedAt }` |
| `GET v1/transactions?since=` | `{ transactions: [{ txId, cardRef?, plate?, type, occurredAt, plazaName, route?, amountTHB, balanceAfterTHB? }] }` |
| `GET v1/outstanding` (M-Flow) | `{ items: [{ billId, plate, tripAt, plazaName, amountTHB, dueDate, status }] }` |
| `GET v1/payments` (M-Flow) | `{ payments: [{ paymentId, billIds[], paidAt, amountTHB, channel }] }` |

Endpoints and client credentials are provided by the host at runtime and are never committed.

## 7. What is intentionally NOT built
Payment / top-up, any scheduler or background job, any scraping or use of internal provider endpoints,
password/OTP handling, a public backend, firewall changes, UI.
