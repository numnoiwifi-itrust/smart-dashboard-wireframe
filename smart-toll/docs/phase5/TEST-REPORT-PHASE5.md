# Test Report — Phase 5

วันที่ 10 ธ.ค. 2569 · Node 22 · Chromium (Playwright, Pixel 7 profile) · ไม่มีการเชื่อมต่อเครือข่ายภายนอก

## สรุป

| ชุดทดสอบ | ผล | ชนิดข้อมูล |
|---|---|---|
| Regression Phase 1–4 (`npm test` ไม่รวม phase5) | **102/102** | Mock + Fixture |
| Phase 5 unit (`test/phase5.test.js`) | **20/20** | Fixture 13 · Mock 7 |
| รวม `npm test` | **122/122** | |
| UI E2E mockup (`ui-mockup/test/ui-e2e.mjs`) | **42/42** (+1 ข้อมูลจริง = 43/43) | Fixture / Real (local) |
| Chromium smoke Phase 1–2 | PASS | Mock |
| Chromium Phase 5 (Android profile) | PASS | Fixture |
| ข้อมูลจริง EXAT ผ่าน Smart Statement Engine | **PASS** | **Real (local only)** |

## ข้อมูลจริง (รันในเครื่องเท่านั้น ไม่ commit ไฟล์ และไม่บันทึกค่า)

| กรณี | ผล |
|---|---|
| PDF "รายงานข้อมูลการใช้บัตร" ไฟล์จริง ผ่าน `importFiles` โดยไม่ระบุบัญชี | ตรวจเป็น `exat-usage-report` อัตโนมัติ สร้างบัญชีให้ นำเข้า 16/16 รายการ checks ทั้งหมดผ่าน |
| นำเข้าไฟล์เดิมซ้ำ (ชื่อไฟล์ต่าง) | `duplicate-file` เพิ่ม 0 รายการ |
| ไฟล์เดิมแนบในอีเมล (.eml) | ไฟล์แนบเป็น `duplicate-file` เพิ่ม 0 |
| ไบต์ต่าง เนื้อหาเดิม | นำเข้าได้ แต่ทั้ง 16 รายการเป็น duplicates เพิ่ม 0 จับคู่บัญชีด้วยเลขบัตร |
| รวมทั้งหมดหลังนำเข้า 4 ครั้ง | 16 รายการ (ไม่นับซ้ำ) |
| ตรวจ PII ใน Import Ledger | 0 รายการตรงกับค่าจริง (Ledger เก็บแค่ hash, ชนิด, จำนวน, ช่วงวันที่) |
| UI mockup + PDF จริง (`REAL_EXAT_PDF`) | ผ่าน |

ข้อสังเกต: สถานะ Engine ในเครื่อง (ไม่ใช่ Ledger) เก็บทะเบียนรถของเจ้าของและชื่อด่านสาธารณะ ซึ่งจำเป็นต่อการทำงาน และถูกเข้ารหัสเมื่อใช้ `EncryptedStorage` (Phase 2)

## ครอบคลุมตามข้อ 10 ของสเปก

| หัวข้อ | Test |
|---|---|
| Real Statement Import | Real (ตารางด้านบน) |
| Multiple Statements / หลายเดือน | `[fixture] multi-file import`, `multiple months: coverage + gap` |
| Duplicate | `duplicate file and same rows…`, `e-mail with PDF attachment…`, `Excel and CSV…overlap dedup` |
| Notification Parser / Connector | `notification access…`, `notification vs statement…` |
| Android Share Intent | `[mock] Android share`, `Web Share Target FormData`, Chromium Android profile |
| Smartphone Sync / Offline Recovery | `[mock] companion: offline queue, backoff, reconnect…` |
| Account Session | Phase 3–4 regression (`AuthorizedAccountConnector`, session expiry) — ไม่มี Session จริงเพราะไม่มีช่องทางที่อนุญาต |
| Multiple Vehicles | companion หลายเครื่อง/หลายคัน, card list 3 บัตร, ambiguous account |
| Security & Privacy | ledger no-PII, OTP dropped, allowlist gate, relay disabled, guardrail no-network |
| Android Compatibility | Chromium Pixel 7 profile (DecompressionStream, WebCrypto, FormData/File) — **ยังไม่ได้ทดสอบบน Android WebView จริง** |

## ไม่ได้ทดสอบ

- อุปกรณ์ Android จริง / Android Box (ไม่มี Emulator ในสภาพแวดล้อมนี้)
- ข้อความแจ้งเตือนจริงจาก EXAT Portal, M-Pass, MFlowThai
- เอกสารจริงของ M-Pass และ M-Flow, อีเมลจริงจาก E-Service, CSV นิติบุคคลจริง

## รันซ้ำ

```bash
cd smart-toll
npm test
node test/browser/smoke.mjs && node test/browser/phase5-browser.mjs
node ui-mockup/test/ui-e2e.mjs
```
