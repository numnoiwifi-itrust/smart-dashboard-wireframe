# Automated Test Report — Phase 6 (10 ธ.ค. 2569)

Node 22 · Chromium (Playwright) · Gradle 8.14.3 / AGP 8.13.2 · ไม่มีการเชื่อมต่อภายนอกระหว่างทดสอบ

| ชุด | ผล | ชนิดข้อมูล |
|---|---|---|
| `npm test` ทั้งหมด | **130/130** | |
| ├ Regression Phase 1–4 | 102/102 | Mock + Fixture |
| ├ Phase 5 | 20/20 | Fixture + Mock |
| └ Phase 6 (`test/phase6.test.js`) | 8/8 | Mock + Fixture |
| UI mockup E2E | 42/42 (+1 Real local = 43/43) | Fixture / Real |
| Chromium smoke (Phase 1–2) | PASS | Mock |
| Chromium Phase 5 (Pixel 7 profile) | PASS | Fixture |
| **Companion web E2E** (`test/browser/companion-web.mjs`, Box + Phone pages, mock native host) | **12/12** | Mock + Fixture |
| Android Lint (`lintDebug`) | 0 errors, 6 warnings | — |
| APK build (`assembleDebug`) | สำเร็จ | — |
| ข้อมูลจริง EXAT ผ่าน Smart Statement Engine (local) | 16/16, นำเข้าซ้ำ = duplicate-file, ledger PII 0 | **Real (local only)** |
| Quickstart Phase 4 / Phase 5 / integration example | รันได้ | Fixture |

## ครอบคลุมตามข้อ 5 ของสเปก
| หัวข้อ | ผล |
|---|---|
| Regression Phase 1–5 | ✓ 122/122 + UI + Chromium |
| Real Device Test | **ยังไม่ได้ทำ** — ต้องใช้อุปกรณ์ของเจ้าของ (REAL-DEVICE-TEST-PLAN.md) |
| Android Compatibility | Lint + manifest + Chromium Android profile; **ไม่ใช่ WebView จริง** |
| Smartphone Synchronization | ✓ pairing/approval, records flow, multi-restart (node + Chromium mock) |
| Offline Recovery | ✓ queue ข้ามการรีสตาร์ต, backoff, reconnect, lost-ack resend ไม่ซ้ำ |
| Security & Privacy | ✓ QR ใช้ได้ครั้งเดียว, offer หมดอายุ, revoke, IP ภายในเท่านั้น, OTP drop, report ไม่มี PII |
| Protected GAC Engine ก่อน/หลัง | ✓ ไม่เปลี่ยน (SECURITY-REPORT-PHASE6.md) |

## Phase 6 test cases
1. pairing link: private LAN address only
2. secure pairing: QR claim → owner approval → records; nothing ingested before approval
3. one-time offer; expired offer refused
4. app close / device restart both sides: pairing, queue, replay protection survive
5. no duplicate sends: re-posted notification, lost ack resend, box dedup
6. phone drops non-allowlisted + OTP; no message text kept
7. revoke on Box cuts phone off
8. integration facade bundle (contract 3.2) for all modules

## รันซ้ำ
```bash
cd smart-toll && npm test && npm run smoke:browser && npm run smoke:phase5 && npm run smoke:companion
node ui-mockup/test/ui-e2e.mjs
cd companion-android && gradle assembleDebug lintDebug   # ต้องมี Android SDK
```
