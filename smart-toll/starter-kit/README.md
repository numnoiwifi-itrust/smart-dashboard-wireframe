# Smart Toll Integration Starter Kit สำหรับทีม 1 (Phase 6)

Engine `0.6.0-phase6` · Integration Contract `3.2` (เพิ่มจาก 3.1 แบบไม่กระทบของเดิม) · Zero dependency

> **Phase 6 ใหม่:** เริ่มที่ `createSmartTollIntegration()` (facade เดียวสำหรับ PWA / Hybrid / Box) · [DATA-CONTRACT-v3.2.md](DATA-CONTRACT-v3.2.md) · `examples/integration-example.mjs` (Home, Smart Toll, Expenses, Trip, Notification Center) · `examples/HybridBridgeExample.java` · Migration 5→6 ใน [MIGRATION.md](MIGRATION.md) · Companion APK ดู `../docs/phase6/COMPANION-APK.md`

> **Phase 5 ใหม่:** ดู [INSTALL.md](INSTALL.md) (ติดตั้ง), [MIGRATION.md](MIGRATION.md) (ย้ายจาก Phase 4), [API-PHASE5.md](API-PHASE5.md) (API ใหม่ทั้งหมด), `quickstart-phase5.mjs` (ตัวอย่างที่รันได้) และ `share-target-sw.js` (Service Worker สำหรับ Web Share Target)

> ชุดนี้เป็นตัวอย่างและเอกสารสำหรับเชื่อมต่อเท่านั้น ทีม 2 ไม่ได้แก้ไขโค้ดของ PWA, Hybrid Android หรือ Protected GAC Engine

## 1. เริ่มใน 1 นาที

```bash
cd smart-toll
node starter-kit/quickstart.mjs   # ใช้ข้อมูลสมมติจาก fixtures/phase4 เท่านั้น
```

ไฟล์ `quickstart.mjs` เดินครบทั้งเส้นทาง: สร้าง Engine → Connector 8 ตัว → นำเข้าเอกสาร EXAT และ Notification → สถานะข้อมูล → Home, Expenses, Notification Center → Bridge

## 2. สิ่งที่เพิ่มใน Phase 4

| ส่วน | API | ใช้ที่ |
|---|---|---|
| Connector Registry | `createUniversalRegistry({ engine, phase3Providers, notificationConsent, androidBridge })` | ทุกแพลตฟอร์ม |
| นำเข้า PDF รายงาน EXAT | `registry.get('easypass','statement').importExatUsageReport({ accountId, pdf })` | PWA (input file), Android (ไฟล์ที่ผู้ใช้แชร์เข้ามา) |
| นำเข้ารายการบัตร EXAT | `...importExatCardList({ accountId, text })` | PWA / Android |
| Notification | `registry.get(p,'notification').ingest([{ packageName, appName, channel, title, text, postedAt }])` | Android host / Companion |
| Email | `registry.get(p,'email').ingest([rawRfc822])` | เมื่อผู้ใช้ส่งต่อหรือแชร์อีเมล |
| Sync Engine | `new SmartTollSyncEngine({ engine, registry })` → `manualRefresh`, `statusOf`, `autoRefreshPlan` | ทุกแพลตฟอร์ม |
| สถานะการเชื่อมต่อ | `buildConnectionStatus(sync)` → `{ providers: [{ dataStatus, lastSyncAt, isRealData, liveChannel, ownerInputs, connectors[] }] }` | Chip บนการ์ด Smart Toll |
| Companion | `createPairingOffer` (กล่อง) · `CompanionSender` (มือถือ) · `CompanionReceiver` + `sync.ingestCompanion` (กล่อง) | Smartphone Companion → Android Box |
| Bridge ใหม่ | `toll.connection`, `toll.ingest` | PWA ⇄ Hybrid |

## 3. สถานะข้อมูลที่ UI ต้องแสดง (`dataStatus`)

| ค่า | ความหมาย | แนะนำการแสดงผล |
|---|---|---|
| `live` | ได้จากช่องทางที่ผู้ให้บริการอนุญาต และยังสดอยู่ | Chip สีเขียว |
| `cached` | เคยได้จากช่องทางจริง แต่ตอนนี้ดึงไม่ได้หรือข้อมูลเก่า | Chip สีเหลือง พร้อมเวลาล่าสุด |
| `imported` | เจ้าของบัญชีนำเข้าเอง (PDF, Statement, Notification, Email) | Chip สีฟ้า "นำเข้าแล้ว" พร้อมเวลา |
| `manual` | กรอกเอง | Chip สีฟ้า |
| `mock` | ข้อมูลจำลอง | **ต้องแสดงป้าย "ข้อมูลจำลอง" เสมอ** |
| `unavailable` | ยังไม่มีข้อมูลและยังไม่มีช่องทาง | ปุ่ม "นำเข้าข้อมูล" |

`isRealData` ใช้แยกข้อมูลจริงออกจากข้อมูลจำลองหรือข้อมูลคาดการณ์ ส่วน `providerVerified` จะเป็น true เฉพาะข้อมูลที่ได้จาก API ที่ผู้ให้บริการอนุญาตเท่านั้น

## 4. กฎที่ต้องรักษา

- ค่าเติมเงินไม่ใช่ค่าใช้จ่าย `buildSmartExpenses` ตัดออกให้แล้ว
- รายการเดียวกันที่มาจาก Notification และ Statement นับครั้งเดียว Engine รวมให้อัตโนมัติ ภายในช่วงเวลา 5 นาที โดยรองรับกรณีที่สองช่องทางสะกดชื่อด่านต่างกัน
- ห้ามส่งข้อความ Notification ดิบเข้า Engine จาก Companion ให้ Parse บนมือถือก่อน แล้วส่งเฉพาะ Record ที่ได้
- ห้ามขอสิทธิ์ `READ_SMS` หรือ `RECEIVE_SMS` เพราะ Google Play อนุญาตเฉพาะแอป SMS หลักของเครื่อง ถ้าต้องการใช้ SMS ให้ผู้ใช้แชร์ข้อความเข้ามาเอง
- Mock ไม่ใช่ Fallback ของข้อมูลจริง ถ้า `manualRefresh` ไม่สำเร็จ ให้แสดง `needsOwnerInput` ว่าผู้ใช้นำเข้าข้อมูลได้จากช่องทางใดบ้าง

## 5. ไฟล์ในชุดนี้

- `quickstart.mjs`: ตัวอย่างที่รันได้จริง
- `ANDROID-HOST.md`: สิ่งที่ Hybrid Android หรือ Companion ต้องทำ ได้แก่ Notification Listener, การแชร์ไฟล์ PDF และ Bridge
- `../docs/phase4/`: เอกสาร Deliverables ของ Phase 4
- `../ui-mockup/app.js` (`previewExatPdf`, `connChip`): ตัวอย่างการนำเข้า PDF และการแสดงสถานะในหน้าเว็บ
