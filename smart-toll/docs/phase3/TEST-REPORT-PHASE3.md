# Automated Test Report — Phase 3

วันที่ 2026-12-10 · Node v22.23.5 `node --test` · Playwright + Chromium 158 · **ข้อมูลผู้ให้บริการทั้งหมดเป็นข้อมูลจำลอง (fixture)** ยังไม่ได้ทดสอบกับบัญชีจริง

| ชุดทดสอบ | คำสั่ง | ผล |
|---|---|---|
| Engine (Regression Phase 1+2: 53, Phase 3: 26) | `npm test` | **79/79 ผ่าน** |
| Chromium smoke (engine ใน browser) | `npm run smoke:browser` | **ผ่าน** |
| UI E2E (Light/Dark/Auto, 7 สถานการณ์, WebView profile) | `node ui-mockup/build-standalone.mjs && node ui-mockup/test/ui-e2e.mjs` | **39/39 ผ่าน** ([รายละเอียด](../../ui-mockup/TEST-REPORT-UI.md)) |

## ครอบคลุมตามข้อกำหนด

| ข้อกำหนด | เทสต์ |
|---|---|
| Regression Phase 1/2 | engine/model/importer/contract/phase2-* (53) |
| Provider Adapter | Provider classes, Channels, createConnector, normalizeSnapshot ×2 |
| Account & Session | Authorized account, Session expired, Owner cancels sign-in, credential field rejected |
| Multiple Vehicles | M-Flow multiple plates; Easy Pass 2 บัตร/OBU 2 ทะเบียน |
| Transaction Deduplication | Dedup re-sync + statement, Easy Pass Plus ↔ M-Flow, Smart Expenses |
| Offline / Online Recovery | Offline → online, Stale data, Circuit breaker |
| Notification | M-Flow due-soon/overdue, stale-sync, UI notification tests |
| Statement Import | Statement import per provider (phase3) + importer tests |
| Android WebView Compatibility | UI E2E: WebView UA + touch profile (จำลอง) |
| Chromium Compatibility | smoke test + UI E2E ทั้งหมด |
| Light / Dark Theme | UI E2E 14 layout + contrast + Auto + logo colours |
| Security & Privacy | Security handles, bridge messages, mode isolation, guardrail, no-auth refused |

## รายการเทสต์ Engine ทั้งหมด

✓ dashboard view model matches API-CONTRACT.md v1.0 shape
✓ guardrails: engine source has no network, timers, payments or imports outside smart-toll/
✓ multi-account, multi-card, multi-vehicle model
✓ Manual Provider: balance, toll, top-up; LastSync = manual
✓ Statement import + duplicate protection (PoC pass criterion 1 & 2)
✓ manual entry later confirmed by statement is merged, not duplicated
✓ M-Pass statement: single-card account, period boundary at Bangkok midnight
✓ statement errors: partial result and account/card checks
✓ M-Flow: trip inference (+7 days), manual confirmation merges, payment recorded by user
✓ alerts: low balance, outstanding, D-3, D-1, overdue, stale data; no repeats
✓ offline storage: persist, reload, last sync shown; encrypted at rest
✓ real provider sync is refused in Phase 1; failure recorded without losing last success
✓ Mock Provider: deterministic, idempotent, tagged as mock
✓ provider adapters are swappable without touching the core (PoC pass criterion 4)
✓ integrations: Smart Trip matching, Expenses export idempotent keys, event bus
✓ PDPA: remove account cascades; wipe erases device data
✓ CSV parser: quotes, escaped quotes, CRLF, BOM, delimiters
✓ date parsing: Buddhist Era, Thai month names, ISO, 2-digit years
✓ Easy Pass provisional profile: Thai headers, title line, BE years, amounts with commas
✓ M-Pass provisional profile: English headers, (negative) amounts, references
✓ canonical Dash X CSV and JSON
✓ bad rows are reported with line numbers, good rows kept
✓ unknown file layout -> E_IMPORT_FORMAT
✓ plate normalization (Thai plates)
✓ card numbers are masked, never stored raw
✓ money is summed in satang (no float drift)
✓ period keys use Thailand time (UTC+7)
✓ zone-less strings are read as Bangkok local time
✓ dedup key is deterministic and sensitive to each field
✓ notification thresholds per provider (owner examples: EP < 100, MP < 200, M-Flow due within 3 days)
✓ notification on/off per provider and per rule; settings validated and saved automatically
✓ notification de-duplication and history (read, filter, retention without re-sending)
✓ Team 1 PWA compatibility: categories <-> settings, notices, expenses
✓ expense API: day/week/month/year/lifetime, per vehicle/provider, top-ups excluded
✓ expense: toll cost per km only with verified trip distance
✓ trip matching v2: matched / candidate / ambiguous / unmatched with confidence; never invents links
✓ dashboard v2 contract + offline cache with connection status
✓ Provider Manager: Phase 2 priority, real providers have no authorized connector
✓ Provider Adapter: a new provider is added without changing the core
✓ read-only: connectors with money-moving methods are rejected; POST to provider API is blocked
✓ real providers: manual sync reports provider-unavailable; statement import => manual-import => stale-data
✓ account connection: OAuth2 PKCE, owner authenticates on provider page, Dash X never takes password/OTP
✓ authentication failure: owner denies consent / token endpoint rejects
✓ sync (simulated partner): multi-card, balances, history, top-ups, vehicle mapping, no duplicates
✓ session expiration: refresh succeeds; refresh rejected => session-expired and token wiped
✓ session rejected mid-sync (401 on API) triggers one refresh then succeeds
✓ retry with backoff (host-provided sleep), rate limit Retry-After, sync failure keeps cached data
✓ no host sleep => no in-call retry, nextRetryAt returned (no timers in engine)
✓ auto-sync policy cannot be switched on in Phase 2
✓ data validation: malformed provider data is rejected as a whole
✓ M-Flow via (simulated) partner: bills, due date, payment history; card-paid M-Flow counted once
✓ mock / live isolation
✓ security regression: secrets never persisted or leaked in errors
✓ engine version is Phase 3
✓ Provider classes: data types per provider
✓ Channels without provider authorization: live channels need permission; statement/manual available
✓ createConnector falls back to UnavailableConnector unless authorized (no auth / write scope / expired / no bridge)
✓ AuthorizedAccountConnector refuses a bridge that exposes payment / form-automation methods
✓ normalizeSnapshot: Easy Pass cards + OBU, toll / top-up types, Thai amounts
✓ normalizeSnapshot: M-Flow multi-plate, default due date = pass + 7 days, payments
✓ Authorized account: owner signs in on provider page, snapshot applied read-only for all 3 providers
✓ Session expired -> status session-expired, session removed, owner re-login restores sync
✓ Owner cancels sign-in -> AUTH_FAILED; passwords / OTP are never accepted by the engine
✓ Provider export carrying a credential field is rejected and nothing is stored
✓ M-Flow multiple plates: outstanding per plate, payments, due-soon + overdue alerts
✓ Dedup: re-sync of the same export adds nothing; statement import after API sync does not double count
✓ Smart Expenses: top-ups excluded; Easy Pass Plus paying an M-Flow lane is counted once
✓ Provider isolation: one connector crashing (non-provider error) does not affect the others
✓ Circuit breaker: provider skipped after 3 failed runs, retried after cooldown
✓ Offline -> online: last data shown as offline cache, recovery without duplicates
✓ Stale data: no successful sync for 8 days -> stale state + stale-sync alert
✓ Refresh plan respects provider limits and executes nothing
✓ Without provider authorization every live sync is refused and labelled provider-unavailable
✓ Mode isolation: authorized connector refused in mock mode; mock data refused in live mode
✓ Statement import still works per provider (Easy Pass TH + M-Pass EN) in Phase 3
✓ Integration contract v3: Smart Toll view, Home widget, Notification feed, Smart Trip
✓ Bridge messages: round trip, version check, credentials and session handles refused
✓ Security: session handles live only in the SecretStore, never in the Toll Store snapshot or errors
✓ Guardrail: Phase 3 sources contain no network calls, timers, storage of passwords or payment code

## ยืนยันกับระบบจริงไม่ได้ (ไม่รายงานว่าผ่าน)

- การเชื่อมต่อบัญชีจริงของ Easy Pass / M-Pass / M-Flow ทุกช่องทาง (ยังไม่มีหนังสืออนุญาตและบัญชีทดสอบ)
- รูปแบบ export / API จริงของผู้ให้บริการ (fixture เป็นรูปแบบที่สมมติขึ้น)
- รูปแบบ Statement จริง (โปรไฟล์ CSV ยังเป็นแบบชั่วคราว)
- Android Emulator / เครื่องจริง, JS bridge ฝั่ง Kotlin, Keystore
