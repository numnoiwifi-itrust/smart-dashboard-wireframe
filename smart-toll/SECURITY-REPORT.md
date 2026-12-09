# Security Report — Smart Toll Phase 2

Scope: `smart-toll/` only. Date: 2026-12-09. Reviewer: Team 2 (Claude).

## 1. Requirement checklist

| # | Requirement | Status | How | Evidence |
|---|---|---|---|---|
| 1 | Read-only integration only | Met | No payment/top-up code; Provider Manager rejects connectors with `pay*/topup*/transfer*/charge*/withdraw*/debit*/refund*/purchase*/autoPay*/autoTopup*` methods; PartnerApiConnector refuses any non-GET request to the provider API before sending | tests: *read-only: connectors with money-moving methods are rejected…* |
| 2 | Owner enters login and confirms OTP themselves | Met (design) | OAuth 2.0 Authorization Code + PKCE (S256): the owner signs in on the provider's page; Dash X only receives `code`/`state`. `completeAccountConnection` rejects `password`, `otp`, `pin` | *account connection: OAuth2 PKCE…* |
| 3 | Only authorized authentication channels | Met | Real providers use `UnavailableConnector` (no authorized channel exists). The community scraping method (password + internal endpoints) is documented and **not** used | PROVIDER-RESEARCH.md |
| 4 | No bypass of CAPTCHA / OTP / security | Met | No scraping, no automation of provider pages, no request to provider hosts at all | guardrail test (no fetch/XHR/WebSocket in `src/`), `fetch` stub counted 0 calls |
| 5 | No password / OTP / token / session in GitHub | Met | Tokens only in the Secret Store port; Toll Store snapshot contains none; repository scan (below) | *security regression: secrets never persisted or leaked* |
| 6 | Platform-appropriate secure storage | Met (ports) / host work pending | `EncryptedStorage` (AES-GCM 256, random IV) for data at rest; `SecretStore` port for sessions. Host must supply the key: Android Keystore (Hybrid), non-extractable WebCrypto key (PWA) | *offline storage… encrypted at rest*, Chromium smoke |
| 7 | No firewall changes | Met | None made | — |
| 8 | No public backend | Met | No server code in `smart-toll/` | file list |
| 9 | No personal data to third parties | Met | No network code; partner connector only talks to the configured provider (https only) | guardrail + https test |
| 10 | Mock or masked data for testing | Met | `fixtures/` fictional; simulated partner in `test/partner-sim.js` (`*.example.test` hosts) | fixtures/README.md |
| 11 | No real top-up / payment | Met | `recordPayment` only records a payment the owner made elsewhere | — |
| 12 | No background scheduler | Met | No timers in `src/` (guardrail test); `planAutoSync` returns a plan only, `autoSyncEnabled` forced `false` | *auto-sync policy cannot be switched on* |

## 2. Threats considered

| Threat | Mitigation |
|---|---|
| Token leak via logs/errors | `redact()` strips bearer tokens, `access/refresh/id_token`, `password`, `otp`, `pin`, `code`, `code_verifier`, `client_secret`, JWTs from every ProviderError and stored `lastError` |
| Token leak via export/backup | Sessions never in the Toll Store; `MemorySecretStore.toJSON()` returns a placeholder |
| Stolen auth code | PKCE S256 (verifier 48 random bytes, kept in memory only), single-use `state` (replay rejected) |
| Downgrade to http | PartnerApiConnector refuses non-https endpoints |
| Malicious/garbled provider data | Snapshot validated as a whole; invalid → `E_INVALID_RESPONSE`, nothing written |
| Mock data shown as real | Separate data modes and storage keys; `E_MODE_VIOLATION`; `MOCK ·` labels; `containsMockData` flag |
| Expired session retried forever | One refresh; then `session-expired`, token deleted, owner must reconnect |
| Hammering a provider | Exponential backoff + Retry-After; no in-call retry unless host provides `sleep`; no scheduler |
| Plate lookup of someone else's car (M-Flow) | Not implemented (no lookup automation); UI should only add owned vehicles |
| SMS phishing (M-Flow) | Engine never creates payment links; only official links in adapters |
| PDPA erase | `removeAccount` cascades incl. session; `wipe()` clears store + secret store |

## 3. Repository scan (before reporting)
Command (run on `smart-toll/`):
```
grep -rniE "api[_-]?key|secret|token|password|bearer|BEGIN .*KEY|@gmail|ghp_|sk-[a-z0-9]" smart-toll
```
Findings: only code identifiers, documentation, redaction patterns and **fake** test values
(`sim-access-N-SECRET`, `hunter2`, `123456` in `test/` to prove they are redacted). Card numbers in fixtures are
sequential placeholders (`0000-1111-2222-3333`). No real credentials, endpoints or personal data.

## 4. Residual risks / owner decisions
1. Card fingerprint uses FNV-1a (matching only, not a secure hash) → rely on encryption at rest; consider HMAC with a device key in the host.
2. Key management for `EncryptedStorage` / Secret Store is the host's job and not yet implemented in the PWA or Hybrid app.
3. PDPA privacy notice, consent text and legal review of provider terms are still required before any live connection.
4. The partner connector is a proposal; its real security properties depend on the provider's OAuth implementation.
