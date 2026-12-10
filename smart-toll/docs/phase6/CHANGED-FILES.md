# Changed files — Phase 6 (ทั้งหมดอยู่ใน `smart-toll/`)

## ใหม่
- `src/phase6/pairing.js` (PairingHub, pairing link), `src/phase6/phone-agent.js` (PhoneAgent), `src/phase6/integration.js` (createSmartTollIntegration)
- `companion-android/` — Android project (settings/build gradle, manifest, 8 Java classes, web UI `assets/web/{index.html,app.js,style.css}`, res, .gitignore)
- `test/phase6.test.js`, `test/browser/companion-web.mjs`
- `starter-kit/DATA-CONTRACT-v3.2.md`, `starter-kit/examples/integration-example.mjs`, `starter-kit/examples/HybridBridgeExample.java`
- `docs/phase6/` — README, COMPANION-APK, REAL-DEVICE-TEST-PLAN, REAL-DEVICE-TEST-REPORT, PROVIDER-CONNECTIVITY-REPORT, AUTOMATED-TEST-REPORT, SECURITY-REPORT-PHASE6, KNOWN-ISSUES-PHASE6, CHANGED-FILES

## แก้ไข
- `src/phase4/companion.js` — `CompanionSender({paired})`
- `src/phase5/companion-sync.js` — Outbox: sender ใน load(), storageKey, pairedAt, sentDigests, handshake
- `src/integrations/dashx-v3.js` — Contract 3.2 (+3 bridge types)
- `src/index.js` — export Phase 6; `src/engine.js` — `0.6.0-phase6`
- `package.json` — version + scripts `smoke:companion`, `build:companion-apk`
- `test/phase3.test.js` (version line), `test/phase4.test.js` (contract 3.x assertion)
- `starter-kit/README.md`, `MIGRATION.md`, `API-PHASE5.md`

## ไม่ได้ commit
- APK (build output) — ส่งผ่าน Project files: `smart-toll-poc/phase6/DashXTollCompanion-0.6.0-test.apk`

## ไม่ได้แตะ
ไฟล์นอก `smart-toll/` ทั้งหมด (PWA, Hybrid/Native, vehicle-cloud, GAC bridge/relay, Firebase)

## r3 fixes (2026-12-10, after emulator run)
- companion-android/app/src/main/assets/web/compat.js (no eval; Chromium/feature checks + load watchdog)
- companion-android/app/src/main/assets/web/app.js (`__dashxStarted` flag, Thai error text)
- companion-android/app/src/main/java/.../MainActivity.java (system-bar insets container)
- companion-android/app/build.gradle (versionCode 3, versionName 0.6.0-phase6-test-r3)
- test/phase6.test.js (+1 test: compat gate needs no eval) -> npm test 131/131
- docs/phase6/REAL-DEVICE-TEST-REPORT.md, KNOWN-ISSUES-PHASE6.md, CHANGED-FILES.md

## r4 fixes (2026-12-10, after emulator r3)
- src/phase6/pairing.js (link v2, ECDH key binding, claim deletes QR secret)
- src/phase6/phone-agent.js (stores bound key not the link, expiry check, same-QR no-op, revoke state, queue carry-over)
- src/phase4/companion.js (authenticate before seq/age)
- companion-android: app.js (revoke text, Thai errors, foreground retry), BoxServer.java (all interfaces, private peers only), build.gradle (r4)
- test/phase6.test.js (copied-QR retry test, new r4 test) -> 132/132
