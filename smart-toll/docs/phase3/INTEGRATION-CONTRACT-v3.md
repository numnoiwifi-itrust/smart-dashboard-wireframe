# Integration Contract v3.0 — Universal Toll Engine ⇄ Dash X

ใน Phase 3 ส่งมอบเฉพาะ Adapter และ Contract **ไม่ได้แก้ PWA หรือ Hybrid Android ของทีม 1** แอปหลักเรียก builder ด้านล่างเองแล้วจัดเก็บหรือแสดงผลตามระบบของตน
v3 เป็นส่วนเพิ่มจาก v2.0 ไม่ได้ลบอะไร (`getDashboard({apiVersion:'2.0'})` และ API เดิมยังใช้ได้ทั้งหมด)

## Builders (`src/integrations/dashx-v3.js`)

| ระบบ Dash X | ฟังก์ชัน | ผลลัพธ์ |
|---|---|---|
| Smart Toll | `buildSmartTollView(engine, { providers, orchestrator })` | dashboard v2 + `dataState` ราย Provider + `channels` (5 ช่องทาง) + `provenance` รายบัตรและรายยอดค้าง |
| Smart Expenses | `buildSmartExpenses(engine, { since, vehicleKeyOf })` | รูปแบบ PWA `recordExpense` (tollId, date, kind:'Smart Toll', amount, currency, vehicleKey, provider, source, isMock) **ไม่รวมยอดเติมเงิน** และ idempotent ด้วย `tollId` |
| Smart Trip | `buildSmartTripTolls(engine, { status })` | รายการผ่านทาง + สถานะจับคู่ทริป (matched/candidate/confirmed/unmatched) + confidence |
| Notification Center | `buildNotificationFeed(engine, { unreadOnly, limit })` | รูปแบบ PWA `enqueueNotice` (key `smarttoll:<id>`, category tollLow/tollDue, title, body, severity, isMock) + readAt |
| Home Dashboard | `buildHomeWidget(engine)` | หนึ่งแถวต่อ Provider (ยอดคงเหลือ, บัตรยอดต่ำ, ยอดค้าง, เกินกำหนด, ครบกำหนดถัดไป, severity, dataState, isMock) + `top` (รายการด่วนสุด) + ค่าใช้จ่ายเดือนนี้ + จำนวนที่ยังไม่อ่าน |
| PWA / Hybrid Android / Smartphone | `bridgeMessage(type, payload)` / `parseBridgeMessage(json)` | ซองข้อความ `{schema:'dashx.smarttoll', version:'3.0', type, sentAt, payload}` |

ชนิดข้อความ bridge: `toll.snapshot`, `toll.home`, `toll.expenses`, `toll.trip-tolls`, `toll.notifications`, `toll.status`
- จำกัดขนาด 512 KB และปฏิเสธข้อความที่มีรหัสผ่าน OTP token หรือ session handle
- รับเฉพาะ major version ที่ตรงกัน (3.x)

## การกันนับค่าใช้จ่ายซ้ำ

- ค่าใช้จ่าย = ค่าผ่านทางที่ตัดจากบัตร (Easy Pass/M-Pass) + ยอดที่ชำระ M-Flow
- ยอดเติมเงินไม่ใช่ค่าใช้จ่าย จึงไม่ส่งไป Smart Expenses (`excluded.topupTHB` แสดงยอดให้เห็นแยก)
- Easy Pass Plus ที่จ่ายช่อง M-Flow: นับจากรายการบัตรเพียงครั้งเดียว และรายการ M-Flow ถูกปิดด้วย `settledBy: card-toll`
- `tollId` คงที่ ส่งซ้ำได้โดยไม่เพิ่มรายการซ้ำ

## หน้าที่ของแต่ละแพลตฟอร์ม (`PLATFORM_PROFILES`)

| แพลตฟอร์ม | Storage | Secret | ช่องทางข้อมูลจริง |
|---|---|---|---|
| PWA | `WebStorageAdapter(localStorage)` | ไม่เก็บ session ของผู้ให้บริการ | ไม่มี (Statement/Manual หรือส่งต่อให้ native) |
| Hybrid Android | WebView localStorage หรือ Room adapter | Android Keystore / EncryptedSharedPreferences ผ่าน JS bridge | official-api, authorized-account (Custom Tab / WebView บนหน้าผู้ให้บริการ) |
| Smartphone app | app database adapter | iOS Keychain / Android Keystore | official-api, authorized-account |

## สิ่งที่ทีม 1 ต้องทำเมื่ออนุมัติให้ Integrate (ยังไม่ทำใน Phase 3)

1. สร้าง engine: `createTollEngine({ storage: new WebStorageAdapter(localStorage), dataMode: 'live' })`
2. อ่านการตั้งค่าแจ้งเตือนจาก `dashx-notification-categories-v1` ด้วย `fromPwaCategories()`
3. เรียก `buildHomeWidget` / `buildSmartTollView` เพื่อแสดงผล และส่ง `buildSmartExpenses` เข้า `recordExpense` กับ `buildNotificationFeed` เข้า `enqueueNotice`
4. ฝั่ง Android ต้องมี SecretStore ฝั่ง native และ AccountBridge (ใช้ได้หลังผู้ให้บริการอนุญาตเท่านั้น)
