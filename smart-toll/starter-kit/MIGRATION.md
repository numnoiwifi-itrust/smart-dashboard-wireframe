# Migration Guide — Phase 4 → Phase 5

**ไม่มี breaking change** Contract ยังเป็น `3.1` ฟังก์ชันของ Phase 1–4 ทำงานเหมือนเดิมทุกตัว (regression 102/102 ผ่าน)

| เดิม (Phase 4) | ใหม่ (Phase 5) แนะนำ | หมายเหตุ |
|---|---|---|
| เลือกชนิดเอกสารเองแล้วเรียก `importExatUsageReport` / `importExatCardList` / `importStatement` | `statements.importFiles(files)` | ตรวจรูปแบบไฟล์ ผู้ให้บริการ และบัญชีให้อัตโนมัติ รับหลายไฟล์พร้อมกัน |
| ต้องรู้ `accountId` ก่อนนำเข้า | ไม่ต้องส่ง | จับคู่ด้วยเลขบัตร ถ้ามีบัญชีเดียวใช้บัญชีนั้น ถ้ายังไม่มีจะสร้างให้ ถ้ากำกวมจะคืน `needs-account` พร้อมรายการให้ผู้ใช้เลือก |
| ไม่มีประวัติการนำเข้า | `statements.history()`, `coverage()`, `failed()`, `pending()` | Ledger เก็บแค่ metadata (hash, ชนิด, จำนวน, ช่วงวันที่) |
| `registry.get(p,'notification').ingest()` + consent เอง | `NotificationAccessManager` | Allowlist, เปิด/ปิดรายแอป, ทิ้ง OTP, แยก verified / incomplete |
| `CompanionSender` / `CompanionReceiver` | `CompanionOutbox` / `CompanionHub` | Offline queue, backoff, ack, หลายเครื่อง; ของเดิมยังใช้ได้ |
| `engine.getBalance(cardId)` | `new DataSourceManager({engine}).balanceOf(cardId)` | คืนยอดพร้อม `asOf`, `status`, `isCurrent`, ป้ายภาษาไทยที่มีเวลาเสมอ |

## Storage key ใหม่ (localStorage / Storage adapter)

- `dashx.smarttoll.import-ledger.v1` — ประวัติการนำเข้า (metadata เท่านั้น)
- `dashx.smarttoll.smart-inbox.v1` — ไฟล์ที่ Smart Inbox อ่านแล้ว (ชื่อ, ขนาด, เวลา)
- `dashx.smarttoll.notification-access.v1` — การตั้งค่าเปิด/ปิด
- `dashx.smarttoll.companion-outbox.v1` / `companion-hub.v1` — คิวและรายชื่อเครื่อง (ไม่มีกุญแจลับ)

## สิ่งที่ UI ต้องปรับ (ทีม 1 ตัดสินใจเอง)

1. ปุ่ม "นำเข้า" รับได้หลายไฟล์ (`<input type=file multiple accept=".pdf,.csv,.xlsx,.eml,.txt">`)
2. แสดงผลแยกตาม `status`: imported / duplicate-file / needs-confirmation (แสดง preview ให้ยืนยัน) / needs-account / unsupported / error
3. ยอดเงินใช้ `label` ของ `DataSourceManager` ห้ามแสดงตัวเลขยอดโดยไม่มีเวลา
4. Smart Expenses / Smart Trip / Notification Center ใช้ Contract 3.1 เดิม (`buildSmartExpenses`, `reconcileTollsWithTrips`, `toPwaNotice`) ข้อมูลจากช่องทางใหม่ไหลเข้าโดยอัตโนมัติเพราะลง Engine เดียวกัน


---

# Migration Guide — Phase 5 → Phase 6

**ไม่มี breaking change** Contract `3.1 → 3.2` เพิ่มอย่างเดียว (regression Phase 1–5 ผ่านทั้งหมด)

| เดิม (Phase 5) | ใหม่ (Phase 6) แนะนำ |
|---|---|
| สร้าง engine, registry, statements, sync, notifications, DataSourceManager เอง | `const toll = await createSmartTollIntegration({ storage, platform })` |
| เรียก `buildHomeWidget`, `buildSmartExpenses`, ... ทีละตัว | `toll.bundle()` ได้ทุกโมดูลในครั้งเดียว หรือ `toll.bridge('toll.bundle')` |
| `CompanionHub` (กุญแจในหน่วยความจำ) | `PairingHub` (กุญแจใน secret store, ผ่านการรีสตาร์ต, อนุมัติบนกล่อง, ใช้ QR ได้ครั้งเดียว) |
| `CompanionOutbox` ใช้ตรง | `PhoneAgent` (จับคู่จาก deep link, Parse แจ้งเตือนบนมือถือ, คิว, กันซ้ำ) |

เปลี่ยนเล็กน้อย:
- `CompanionSender` รับ `paired:true` (offer หมดอายุจำกัดแค่การจับคู่ครั้งแรก)
- `CompanionOutbox` สร้าง sender ใน `load()`; รองรับ `storageKey`; จำ digest ที่ส่งแล้ว 1,000 รายการ
- `parseBridgeMessage` รับ 3.x ได้ตามเดิม (ตรวจแค่ major)
