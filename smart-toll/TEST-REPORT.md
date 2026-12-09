# Test Report — Smart Toll Universal Toll Engine, Phase 1 PoC

- วันที่ทดสอบ: 9 ธ.ค. 2569 (2026-12-09)
- ผู้ทดสอบ: Team 2 (Claude)
- สภาพแวดล้อม: Node.js v22.23.5, `node:test`, ไม่มี dependency ภายนอก
- คำสั่ง: `cd smart-toll && node --test test/*.test.js`
- ข้อมูล: **ข้อมูลจำลองทั้งหมด** (`fixtures/`, MockProvider) — ไม่มีการเชื่อมต่อบัญชีผู้ให้บริการจริง ไม่มีการชำระเงิน
- ผลรวม: **29 / 29 ผ่าน**, 0 ล้มเหลว, ใช้เวลา ~0.1 วินาที

## 1. เกณฑ์ผ่าน PoC (จากรายงาน Phase 1 หัวข้อ 8)

| เกณฑ์ | ผล | หลักฐาน (test) |
|---|---|---|
| นำเข้า Statement เดิมซ้ำแล้วไม่เกิดรายการซ้ำ | ผ่าน | นำเข้าซ้ำ: inserted 0, duplicates 8 — *Statement import + duplicate protection* |
| ยอดรวมรายเดือนตรงกับ Statement | ผ่าน | Easy Pass พ.ย. 250 / ธ.ค. 105 บาท, M-Pass พ.ย. 125 / ธ.ค. 30 บาท ตรงกับไฟล์ |
| แสดงผล Offline ได้พร้อมเวลาอัปเดต | ผ่าน | โหลดใหม่จาก storage แล้ว dashboard แสดง `lastSync.syncedAt`, `offline.savedAt` — *offline storage* |
| สลับ Provider ได้โดยไม่แก้แกนกลาง | ผ่าน | แทน Easy Pass ด้วย adapter แบบ partner API stub และเปลี่ยนรายชื่อด่าน M-Flow — *provider adapters are swappable* |

## 2. ผลตามขอบเขตงาน 11 ข้อ

| # | ขอบเขต | ผล | Test ที่ครอบคลุม |
|---|---|---|---|
| 1 | Workspace + branch `feature/smart-toll` | เสร็จ (local, ยังไม่ commit) | — |
| 2 | Universal Toll Engine + Common Data Model | เสร็จ | ทุก test |
| 3 | Easy Pass / M-Pass / M-Flow ผ่าน Provider Adapter | เสร็จ | swappable adapters, dashboard contract |
| 4 | หลายบัญชี หลายบัตร หลายทะเบียน | เสร็จ (2 บัญชี Easy Pass, 4 บัตร, 2 ทะเบียน, 1 บัญชี M-Flow ครอบ 2 ทะเบียน) | multi-account model |
| 5 | Manual Provider + Mock Provider | เสร็จ | Manual Provider, Mock Provider (deterministic + idempotent) |
| 6 | Statement Importer + กันธุรกรรมซ้ำ | เสร็จ (รูปแบบผู้ให้บริการยังเป็น provisional) | importer tests ×7, dedup, manual→statement merge |
| 7 | แจ้งเตือนยอดต่ำ / ค้างชำระ / ใกล้ครบกำหนด | เสร็จ + เลยกำหนด + ข้อมูลไม่อัปเดต | alerts |
| 8 | Interface Smart Trip / Expenses / Notification Center / Dashboard | เสร็จ (ports + methods) | integrations, dashboard contract |
| 9 | Offline Storage + Last Sync | เสร็จ (+ เข้ารหัส AES-GCM) | offline storage, sync refused |
| 10 | API Contract สำหรับทีม 1 | เสร็จ — `API-CONTRACT.md` | dashboard contract test |
| 11 | ทดสอบด้วยข้อมูลจำลอง + Test Report | เสร็จ — เอกสารนี้ | — |

## 3. รายการทดสอบ

| Test | สิ่งที่ตรวจ |
|---|---|
| plate normalization | ทะเบียนไทย `1กข 1234` → `1กข1234`, ค่าผิดถูกปฏิเสธ |
| card numbers are masked | เก็บเฉพาะ `•••• 3333` + fingerprint, snapshot ไม่มีเลขบัตรเต็ม |
| money in satang | 0.1+0.2 ไม่คลาดเคลื่อน, รับ `1,000.50`, `฿55` |
| period keys (UTC+7) | 30 พ.ย. 23:59 อยู่เดือน พ.ย., 1 ธ.ค. 00:01 อยู่เดือน ธ.ค. |
| dedup key | คงที่, ไม่สนใจวินาที/ช่องว่าง, เปลี่ยนเมื่อยอด/นาที/บัตรเปลี่ยน, ใช้ txId เมื่อมี |
| CSV parser | quote, `""`, CRLF, BOM, `,` `;` tab |
| date parsing | พ.ศ., `5 ธ.ค. 2569`, ISO, ปี 2 หลัก, วันที่ผิดถูกปฏิเสธ |
| Easy Pass profile | หัวคอลัมน์ไทย, มีบรรทัดหัวเรื่อง, จำนวนเงินมี comma, ยอดคงเหลือ |
| M-Pass profile | หัวคอลัมน์อังกฤษ, ยอดในวงเล็บ, เลขอ้างอิง |
| canonical CSV / JSON | รูปแบบกลาง Dash X |
| bad rows | แจ้งเลขบรรทัดที่ผิด เก็บแถวที่ถูก |
| unknown layout | `E_IMPORT_FORMAT` |
| multi-account model | ความสัมพันธ์ Account→Card, Vehicle↔Account/Card, ข้อผิดพลาด conflict/validation |
| Manual Provider | บันทึกยอด/ผ่านทาง/เติมเงิน, กรอกซ้ำไม่เพิ่มรายการ, LastSync = manual |
| Statement import + dedup | ตามเกณฑ์ PoC ข้อ 1–2, ยอดคงเหลือจากแถวล่าสุด, จับคู่บัตรจากเลขบัตร |
| manual → statement merge | รายการที่กรอกเองแล้วมีใน Statement ถูกรวม ไม่ซ้ำ |
| M-Pass boundary | ตัดเดือนตามเวลาไทย |
| statement errors | partial / error ใน LastSync, บัตรของบัญชีอื่นถูกปฏิเสธ, M-Flow ไม่รองรับ import |
| M-Flow | อนุมานจากทริป (+7 วัน), idempotent, ผู้ใช้ยืนยันยอดแล้ว merge, บันทึกการชำระที่ผู้ใช้ทำเอง |
| alerts | ยอดต่ำ (เกณฑ์รวม 200 และเกณฑ์รายบัตร), ค้างชำระ, D-3, D-1, เลยกำหนด, ข้อมูลเก่า >7 วัน, ไม่ส่งซ้ำ, ส่งเข้า Notification Center |
| offline storage | localStorage, โหลดใหม่, dedup index คงอยู่, เข้ารหัส: ทะเบียนอ่านไม่ได้ขณะจัดเก็บ, key ผิดเปิดไม่ได้ |
| sync refused | ทั้ง 3 ราย ปฏิเสธ live sync, ไม่ลบเวลา sync สำเร็จล่าสุด, **fetch ถูกเรียก 0 ครั้ง** |
| Mock Provider | ข้อมูลเหมือนเดิมทุกครั้ง, sync ซ้ำไม่เพิ่มรายการ, ติดป้าย mock |
| swappable adapters | ตามเกณฑ์ PoC ข้อ 4 |
| integrations | จับคู่ค่าผ่านทางกับทริป (เวลา + ทะเบียน), ส่ง Expenses ซ้ำไม่เพิ่ม, event bus |
| PDPA | ลบบัญชีแล้วข้อมูลที่เกี่ยวข้องหายหมด, wipe ลบข้อมูลบนเครื่อง |
| dashboard contract | โครงสร้าง `getDashboard()` ตรงกับ API-CONTRACT.md, ลำดับ Easy Pass > M-Flow > M-Pass |
| guardrails | โค้ดใน `src/` ไม่มี fetch/XHR/WebSocket, ไม่มี setInterval/setTimeout, ไม่ import นอก `smart-toll/` |

## 4. ผล demo (`node demo/demo.mjs`, ข้อมูลจำลอง, เวลาอ้างอิง 9 ธ.ค. 2569 10:00)
```
import Easy Pass: inserted 8, duplicates 0, totals { 2026-11: 250, 2026-12: 105 }
re-import Easy Pass: inserted 0, duplicates 8
import M-Pass: inserted 5, totals { 2026-11: 125, 2026-12: 30 }
M-Flow from Smart Trip: 2 possible bills
🔔 [warning] ยอดเงิน Easy Pass ต่ำ — บัตร •••• 3333 (Aion V) เหลือ 150.00 บาท ต่ำกว่าเกณฑ์ 200.00 บาท
🔔 [critical] M-Flow เลยกำหนดชำระ — ทะเบียน 1กข1234 อาจมียอดค้างจากการผ่านทับช้าง 1 ที่เลยกำหนด 7 วันแล้ว ...
🔔 [info] มียอด M-Flow ค้างชำระ — ทะเบียน 1กข1234 มี 2 รายการ (2 รายการยังไม่ทราบยอด)
```

## 5. ข้อจำกัดที่ทราบ
1. **รูปแบบ Statement ของ Easy Pass / M-Pass เป็นการคาดการณ์** (`provisional: true`) ยังไม่ได้ทดสอบกับไฟล์จริง ต้องได้ตัวอย่างจริง (ปิดบังข้อมูล) เพื่อปรับ profile; รองรับเฉพาะ CSV/JSON — ยังไม่รองรับ PDF/ภาพหน้าจอ (OCR)
2. **ไม่มีการเชื่อมต่อผู้ให้บริการจริง** — `sync()` ปฏิเสธเสมอจนกว่าจะได้ความร่วมมือ/API ทางการ
3. **M-Flow แบบอนุมาน**: ไม่ทราบยอดเงิน (ต้องให้ผู้ใช้ยืนยัน) และรายชื่อด่าน M-Flow ค่าเริ่มต้น (ทับช้าง 1–2, ธัญบุรี 1–2) ต้องตรวจสอบกับกรมทางหลวงก่อนใช้งานจริง; ต้องอาศัย Smart Trip ส่ง `tollPlazasPassed` (ยังไม่มี geofence ด่านในโมดูลนี้)
4. **Fingerprint บัตรใช้ FNV-1a** — เพียงพอสำหรับจับคู่ แต่ไม่ใช่ hash เชิงความปลอดภัย จึงต้องพึ่งการเข้ารหัส storage (EncryptedStorage) ในการใช้งานจริง; การจัดการ key (Android Keystore / non-extractable CryptoKey) เป็นหน้าที่ของแอปหลัก
5. **ไม่มี UI** — ตามข้อห้าม ส่วนแสดงผลเป็นงานทีม 1 ผ่าน `getDashboard()`
6. **การแจ้งเตือนไม่ทำงานเบื้องหลังเอง** — ต้องให้แอปเรียก `evaluateAlerts()` (ไม่มี scheduler ตามข้อห้าม)
7. Storage เป็น snapshot JSON ก้อนเดียว เหมาะกับข้อมูลระดับหลักพันรายการ; ถ้าข้อมูลมากควรย้ายเป็น IndexedDB/Room ผ่าน storage port เดิม
8. Dedup แบบไม่มี txId อาศัย (บัตร/ทะเบียน + นาที + ด่าน + ยอด + ประเภท) — การผ่านด่านเดียวกันยอดเท่ากันสองครั้งในนาทีเดียวจะถูกนับเป็นรายการเดียว
9. ทดสอบในเบราว์เซอร์ Chromium (headless) เพิ่มแบบ smoke test: import ES module, นำเข้า Statement 8 รายการ, นำเข้าซ้ำ = 8 duplicates, โหลดใหม่จาก localStorage แบบเข้ารหัสได้ 8 รายการ ยอด 1,645 บาท, ไม่มี error — แต่ยังไม่ได้รันใน PWA / Android WebView ของ Dash X จริง
