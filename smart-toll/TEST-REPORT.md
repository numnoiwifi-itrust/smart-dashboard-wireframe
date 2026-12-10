# Test Report — Universal Toll Engine (Phase 1 + Phase 2)

- วันที่ทดสอบ: 9 ธ.ค. 2569 (2026-12-09) · ผู้ทดสอบ: Team 2 (Claude)
- สภาพแวดล้อม: Node.js v22.23.5 (`node:test`), Chromium headless (Playwright) · ไม่มี dependency ภายนอก
- ข้อมูลที่ใช้: **ข้อมูลจำลองทั้งหมด** — fixtures สมมติ, MockProvider, และ "Partner API จำลอง" (`test/partner-sim.js`, โดเมน `*.example.test`) **ไม่มีการทดสอบกับบัญชีหรือระบบจริงของผู้ให้บริการ**

| ชุดทดสอบ | คำสั่ง | ผล |
|---|---|---|
| Unit/Integration ทั้งหมด | `npm test` | **53 / 53 ผ่าน** (~0.2 วินาที) |
| — Phase 1 (ไม่แก้ไข test เดิม) | `test/model, importer, engine, contract` | **29 / 29 ผ่าน** |
| — Phase 2 | `test/phase2-sync, phase2-features` | **24 / 24 ผ่าน** |
| Chromium smoke test | `npm run smoke:browser` | **ผ่าน** (13 ค่าที่ตรวจ, 0 page error, 0 request ออกนอก localhost) |
| Demo | `npm run demo` | รันได้ |
| Android WebView | — | **ยังไม่ได้ทดสอบ** (ไม่มี emulator/อุปกรณ์ในสภาพแวดล้อมนี้) |
| บัญชีจริง Easy Pass / M-Pass / M-Flow | — | **ยังไม่ได้ทดสอบ** (ไม่มีช่องทางที่ได้รับอนุญาต) |

## 1. ครอบคลุมตามหัวข้อ QA ที่กำหนด

| หัวข้อ | ผล | Test |
|---|---|---|
| Provider Adapter | ผ่าน | Provider Manager priority; new provider without core change; swappable adapters (P1) |
| Multi-account | ผ่าน | multi-account model (P1); 2 บัญชี Easy Pass ใน seed |
| Multi-vehicle | ผ่าน | expense by vehicle; trip matching (ต่างทะเบียนไม่จับคู่); partner sync vehicle mapping |
| Multi-card | ผ่าน | partner sync 2 บัตร → 2 คัน; เลือกบัตรจากเลขบัตรใน Statement (P1) |
| Authentication Failure | ผ่าน (จำลอง) | เจ้าของบัญชีปฏิเสธ consent; token endpoint 400; state ซ้ำ |
| Session Expiration | ผ่าน (จำลอง) | หมดอายุ → refresh สำเร็จ; refresh ถูกปฏิเสธ → `session-expired`, ลบ token, ข้อมูล offline ยังอยู่; 401 กลาง sync → refresh 1 ครั้ง |
| Duplicate Prevention | ผ่าน | นำเข้าซ้ำ (P1); manual→statement merge (P1); รายการ API กับ Statement เดียวกัน = 0 inserted; sync ซ้ำ = duplicates |
| Statement Import | ผ่าน (รูปแบบ provisional) | importer ×7 (P1) และการนำเข้าหลายผู้ให้บริการ |
| Data Validation | ผ่าน | ข้อมูลผู้ให้บริการผิด (วันที่/ยอดติดลบ) → `E_INVALID_RESPONSE` ไม่มีการเขียนบางส่วน; ตรวจค่าตั้ง |
| Notification Threshold | ผ่าน | Easy Pass < 100, M-Pass < 200, M-Flow ภายใน 3 วัน (ตัวอย่างของเจ้าของโครงการ); ลำดับ บัตร > ผู้ให้บริการ > ค่ารวม |
| Notification Deduplication | ผ่าน | ไม่ส่งซ้ำ 3 รอบ; หลังตัด history (limit 10) ก็ไม่ส่งซ้ำ |
| Notification on/off + History | ผ่าน | ปิดราย provider / ราย rule / ทั้งหมด; filter history, mark read; บันทึกอัตโนมัติและโหลดกลับ |
| Expense Calculation | ผ่าน | วัน/สัปดาห์ (ISO)/เดือน/ปี/Lifetime; แยกผู้ให้บริการ/รถ; ไม่นับเติมเงิน (ตัด 1,500 บาทออก); M-Flow ที่ตัดผ่านบัตร Easy Pass นับครั้งเดียว (30 ไม่ใช่ 60); บาท/กม. เฉพาะระยะทางที่ verified |
| Trip Matching | ผ่าน | matched (1.0), candidate (ไม่ผูก), ambiguous, unmatched, ต่างทะเบียน; ผู้ใช้ยืนยันแล้วไม่ถูกแทนที่ |
| Offline Storage | ผ่าน | โหลดจาก localStorage + dashboard v2 แสดงสถานะ/เวลาล่าสุด; เข้ารหัสขณะจัดเก็บ (P1 + Chromium) |
| Sync Failure | ผ่าน (จำลอง) | 503/network retry with backoff [2s, 4s]; 429 Retry-After 30s; ไม่มี sleep → ไม่ retry และคืน `nextRetryAt`; cache คงอยู่ |
| Mock / Live Isolation | ผ่าน | live ปฏิเสธ mock; mock ปฏิเสธ live connector; key แยก; `MOCK ·` ใน notification และ expense; `containsMockData` |
| Security Regression | ผ่าน | token/password/OTP ไม่อยู่ใน storage/snapshot/status/error; redact; wipe ลบ session; https เท่านั้น; ไม่มี write method; fetch ถูกเรียก 0 ครั้ง; ไม่มี timer/network ใน `src/` |
| Chromium Smoke Test | ผ่าน | ดูข้อ 3 |
| Android WebView Compatibility | **ไม่ได้ทดสอบ** | ไม่มีสภาพแวดล้อม — โค้ดใช้เฉพาะ Web API มาตรฐาน (ES modules, WebCrypto, TextEncoder, structuredClone); ต้องใช้ Android System WebView ≥ 98 สำหรับ `structuredClone` |

## 2. รายการ test Phase 2 (24)
phase2-sync (16): Provider Manager priority · เพิ่ม provider ใหม่โดยไม่แก้ core · read-only · real providers unavailable → manual-import → stale-data · OAuth2 PKCE / ไม่รับ password-OTP · authentication failure · partner sync หลายบัตร/หลายคัน/ไม่ซ้ำ · session expiration · 401 กลาง sync · retry with backoff + Retry-After · ไม่มี sleep → nextRetryAt · เปิด auto-sync ไม่ได้ · data validation · M-Flow bills/payments + Easy Pass Plus นับครั้งเดียว · mock/live isolation · security regression

phase2-features (8): เกณฑ์แยกผู้ให้บริการ (100/200/3 วัน) · เปิด-ปิด + บันทึกอัตโนมัติ · dedup + history · ความเข้ากันได้กับ PWA Rev.439 · expense ตามช่วงเวลา/รถ/ผู้ให้บริการ · บาทต่อกิโลเมตร · trip matching v2 · dashboard v2 + สถานะ offline

## 3. Chromium smoke test (ผลจริง)
```
inserted 8 · duplicates 8 · reloaded 8 · encryptedAtRest true · status manual-import
syncUnavailable E_PROVIDER_UNAVAILABLE · pkceLen 43 · lowAlerts 0 · week 105
mockSync mock-data · mockKeySeparate true · liveStillClean true · v2.containsMockData true
pageErrors [] · externalRequests []  →  PASS
```

## 4. สิ่งที่ยังไม่ได้ทดสอบ (ไม่รายงานว่าผ่าน)
1. การเชื่อมต่อบัญชีจริงของ Easy Pass / M-Pass / M-Flow — ไม่มี API ที่ได้รับอนุญาต
2. Statement จริงของ Easy Pass / M-Pass — ยังไม่ได้รับไฟล์ตัวอย่าง (profile ยังเป็น provisional)
3. Android WebView / Hybrid app — ไม่มีสภาพแวดล้อมทดสอบ
4. การผูกเข้ากับ PWA จริง (index.html) — ห้ามแก้ไขตามขอบเขตงาน
5. PartnerApiConnector กับ OAuth server จริง — ทดสอบกับ server จำลองเท่านั้น
6. รายชื่อด่าน M-Flow ล่าสุด (M81) — ต้องได้ข้อมูลจากกรมทางหลวง
