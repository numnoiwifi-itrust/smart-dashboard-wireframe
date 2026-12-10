# Integration Handover — Universal Toll Engine → ทีม 1 (PWA / Hybrid Android)

วันที่ 10 ธ.ค. 2569 · จาก ทีม 2 (Claude) · Engine `0.3.0-phase3` · Integration Contract `3.0`
Branch `feature/smart-toll` · Draft PR #3 (ยังไม่ Merge เข้า `main`)

> เอกสารนี้เป็น **คู่มือส่งมอบ** เท่านั้น ทีม 2 ไม่ได้แก้ไขไฟล์ใดของ PWA, Hybrid Application หรือ Protected GAC Engine
> โค้ดทั้งหมดอยู่ในโฟลเดอร์ `smart-toll/` และไม่มี Dependency ภายนอก (Vanilla JS ES Modules)
> การนำไปเชื่อมกับแอปหลักเป็นการตัดสินใจและงานของทีม 1 หลังเจ้าของโครงการอนุมัติ

## 1. สถานะที่ส่งมอบ

| รายการ | สถานะ |
|---|---|
| Engine + Provider Adapters (Easy Pass, M-Pass, M-Flow) | พร้อมใช้ในโหมด Statement Import / Manual Entry / Mock |
| ข้อมูลจริงจากผู้ให้บริการ | **ยังไม่มีช่องทางที่ได้รับอนุญาต** (Official API / Authorized Account ถูกปิดไว้จนกว่าจะมีหนังสืออนุญาต) |
| Integration Contract v3 | `src/integrations/dashx-v3.js` · สเปก [INTEGRATION-CONTRACT-v3.md](INTEGRATION-CONTRACT-v3.md) |
| Tests | Engine 79/79 · UI E2E 39/39 · Chromium smoke ผ่าน (10 ธ.ค. 2569) |
| Android WebView | ทดสอบแบบ Emulate (Chromium + WebView UA) เท่านั้น ยังไม่ได้ทดสอบบนเครื่องจริง/Emulator |

## 2. ไฟล์ที่ทีม 1 ควรอ่าน (ตามลำดับ)

1. ไฟล์นี้
2. [INTEGRATION-CONTRACT-v3.md](INTEGRATION-CONTRACT-v3.md) — รูปแบบข้อมูลทุก Builder และ Bridge
3. [ANDROID-COMPATIBILITY.md](ANDROID-COMPATIBILITY.md) — ข้อกำหนด WebView (ขั้นต่ำ Chromium/WebView 111)
4. [SECURITY-PRIVACY-PHASE3.md](SECURITY-PRIVACY-PHASE3.md) — สิ่งที่ห้ามเก็บ/ห้ามส่ง
5. [KNOWN-ISSUES.md](KNOWN-ISSUES.md) — ข้อจำกัดที่ยังเหลือ
6. ตัวอย่างการใช้งานจริงใน `ui-mockup/app.js` (Mockup ใช้ Contract v3 แบบเดียวกับที่แนะนำด้านล่าง)

## 3. การสร้าง Engine (PWA)

```js
import {
  createTollEngine, WebStorageAdapter, fromPwaCategories, PWA_CATEGORY_KEY,
  buildHomeWidget, buildSmartTollView, buildSmartExpenses, buildNotificationFeed,
} from './smart-toll/src/index.js';

// dataMode: 'dev' (ข้อมูลผู้ใช้กรอก/นำเข้า) | 'mock' (สาธิต, แยก Storage key) | 'live' (ใช้เมื่อมีช่องทางที่ได้รับอนุญาตเท่านั้น)
const engine = await createTollEngine({
  dataMode: 'dev',
  storage: new WebStorageAdapter(localStorage), // prefix เริ่มต้น 'dashx.smarttoll.'
});

// อ่านค่าการแจ้งเตือนจาก PWA (Rev.439) แบบอ่านอย่างเดียว — Engine ไม่เขียนกลับไปที่ key ของทีม 1
const pwaPrefs = JSON.parse(localStorage.getItem(PWA_CATEGORY_KEY) || '{}'); // 'dashx-notification-categories-v1'
await engine.updateNotificationSettings(fromPwaCategories(pwaPrefs));        // tollLow THB, tollDue days
await engine.evaluateAlerts();
```

ข้อควรระวัง: prefix เริ่มต้น `dashx.smarttoll.` ไม่ชนกับ key ของ PWA (เปลี่ยนได้ด้วย `{ prefix }`)

## 4. จุดเชื่อมแต่ละโมดูลของ DASH X

| โมดูล DASH X | เรียกจาก Engine | ส่งเข้าแอปทีม 1 |
|---|---|---|
| Home Dashboard | `buildHomeWidget(engine)` → `{ top, providers[], monthSpendTHB, unreadNotifications }` | แสดงการ์ดสรุป ใช้ `severity` (ok/warning/critical) และ `dataState` |
| Smart Toll (หน้าเต็ม) | `buildSmartTollView(engine)` → `{ providers, outstanding, containsMockData, ... }` | แสดงยอดคงเหลือ บัตร/OBU ทะเบียน M-Flow ค้างชำระ |
| Smart Expenses | `buildSmartExpenses(engine, { since })` → รายการรูปแบบ `recordExpense` | `recordExpense(e)` — ตรวจซ้ำด้วย `tollId` (idempotent) |
| Smart Notification Center | `buildNotificationFeed(engine)` → `{ key, category, title, body, ... }` | `enqueueNotice({ key, category, title, body })` — `key` ขึ้นต้น `smarttoll:` |
| Smart Trip | `buildSmartTripTolls(engine)` / `engine.reconcileTrips(trips)` | ผูก `tripId` เฉพาะรายการที่สถานะ matched/confirmed |

กฎสำคัญ
- **ค่าเติมเงิน (Top-up) ไม่ใช่ค่าใช้จ่าย** `buildSmartExpenses` ตัด Top-up ออกแล้ว ห้ามนำ Top-up ไปบวกซ้ำ
- Easy Pass Plus ที่จ่ายช่อง M-Flow ถูก Dedup ไว้แล้ว (นับครั้งเดียว)
- ทุกรายการมี `isMock` / `containsMockData` — **ต้องแสดงป้าย "ข้อมูลตัวอย่าง" เมื่อเป็น true** และห้ามแสดงเหมือนข้อมูลจริง
- `dataState` มีค่า `live | stale | offline-cache | user-provided | mock | no-data` — เมื่อ `stale`/`offline-cache` ให้แสดงเวลาซิงก์ล่าสุด

## 5. Bridge PWA ⇄ Hybrid Android / Smartphone

```js
import { bridgeMessage, parseBridgeMessage } from './smart-toll/src/index.js';
const json = bridgeMessage('toll.home', buildHomeWidget(engine)); // schema 'dashx.smarttoll', version '3.0'
// ฝั่งรับ
const msg = parseBridgeMessage(json); // ตรวจ schema + major version + type
```

- ประเภทข้อความ: `toll.snapshot`, `toll.home`, `toll.expenses`, `toll.trip-tolls`, `toll.notifications`, `toll.status`
- จำกัดขนาด 512 KB และ **ปฏิเสธข้อความที่มี password / OTP / token / session handle / cookie**
- ความรับผิดชอบของแต่ละแพลตฟอร์มอยู่ใน `PLATFORM_PROFILES` (`pwa`, `hybrid-android`, `smartphone`)
  - PWA: ไม่ถือ Session ของผู้ให้บริการ ใช้ Statement Import / Manual Entry เท่านั้น
  - Hybrid Android: หากอนาคตได้รับอนุญาต SecretStore ต้องอยู่ฝั่ง Native (Android Keystore / EncryptedSharedPreferences) และ AccountBridge เปิดหน้าเว็บทางการให้เจ้าของบัญชีกรอก CAPTCHA/OTP เอง
  - WebView ต้องเปิด JavaScript + DOM Storage, ขั้นต่ำ WebView 111, โหลด asset ผ่าน `WebViewAssetLoader`

## 6. ขั้นตอนที่ทีม 1 ต้องทำ (เมื่อเจ้าของโครงการอนุมัติ)

1. รีวิว Draft PR #3 (โฟลเดอร์ `smart-toll/` เท่านั้น)
2. ตัดสินใจวิธีนำเข้า: copy `smart-toll/src/` เข้า build ของ PWA หรืออ้างอิงเป็น module
3. สร้าง Engine ตามข้อ 3 และใช้ Storage prefix แยกจากข้อมูลแอปหลัก
4. ต่อ Builder เข้า `recordExpense` / `enqueueNotice` / Home Dashboard ตามข้อ 4
5. เพิ่มหน้า Statement Import (CSV/JSON) และ Manual Entry ใน UI ของทีม 1 ตามมาตรฐาน UI ของทีม 1
6. แสดงป้าย Mock / Stale ตาม `isMock` และ `dataState`
7. Hybrid Android: ทดสอบบน WebView จริง (ยังไม่ได้ทดสอบ) และใช้ `bridgeMessage` เมื่อส่งข้อมูลข้ามชั้น
8. รัน `npm test` ใน `smart-toll/` (79 tests) หลังนำเข้าเพื่อยืนยัน Regression

## 7. สิ่งที่ Engine จะไม่ทำ (ตามข้อกำหนดเจ้าของโครงการ)

- ไม่แตะ GAC Engine, GAC Login/Auth/Session/Token, Vehicle Cloud Engine, Google/Firebase Authentication
- ไม่เติมเงินหรือชำระเงินอัตโนมัติ (scope `write` ถูกปฏิเสธเสมอ)
- ไม่ Scrape / ไม่ข้าม CAPTCHA/OTP / ไม่ Login ซ้ำเงียบๆ
- ไม่บันทึก Password, OTP หรือ Token ลง Storage, Log หรือ GitHub
- ไม่เปิด Backend สาธารณะ ไม่สร้าง Scheduled Task (`planRefresh` วางแผนเท่านั้น ไม่รันเอง)

## 8. ข้อจำกัดที่ยังเหลือ

- ยังไม่มี API หรือช่องทางที่ได้รับอนุญาตจาก กทพ. (Easy Pass) และ ทล. (M-Pass / M-Flow) → ยังดึงข้อมูลจริงอัตโนมัติไม่ได้
- รูปแบบ Statement CSV ของ Easy Pass / M-Pass เป็นแบบชั่วคราว ต้องใช้ตัวอย่างจริง (ปิดข้อมูลส่วนตัว) มาปรับ
- รายชื่อด่าน M-Flow ต้องยืนยันกับ ทล.
- ยังไม่ทดสอบบน Android Emulator / เครื่องจริง และยังไม่ทดสอบกับบัญชีจริง
- โลโก้ผู้ให้บริการนำมาจาก `assets/toll/` ของทีม 1 (Rev.441) ต้องตรวจสิทธิ์การใช้งานก่อนเผยแพร่

## 9. ติดต่อ / สถานะทีม 2

การพัฒนา Universal Toll Engine **หยุดชั่วคราว** ตามคำสั่งเจ้าของโครงการ (10 ธ.ค. 2569)
คำถามเรื่อง Contract ให้เปิด GitHub Issue อ้างอิง PR #3 แล้วทีม 2 จะตอบเมื่อได้รับมอบหมายงานต่อ
