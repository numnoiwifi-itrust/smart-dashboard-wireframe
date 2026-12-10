# Smart Toll Data Contract 3.2 (Phase 6)

เพิ่มจาก 3.1 แบบไม่กระทบของเดิม: bridge types `toll.bundle`, `toll.balances`, `toll.imports` และ facade `createSmartTollIntegration()`
Bridge envelope เดิม: `{ schema:'dashx.smarttoll', version:'3.2', type, sentAt, payload }` (JSON, จำกัดขนาด, ปฏิเสธ credential)

## `toll.bundle` payload
| Field | ใช้ที่โมดูล | ที่มา | หมายเหตุ |
|---|---|---|---|
| `home` | Home Dashboard | `buildHomeWidget` | `{ monthSpendTHB, unreadNotifications, top, providers[] }` |
| `smartToll` | Smart Toll | `buildSmartTollView` | การ์ดผู้ให้บริการ/บัญชี/บัตร (เลขบัตรแบบ masked) |
| `expenses` | Smart Expenses | `buildSmartExpenses` | idempotent ด้วย `tollId`; ค่าเติมเงินไม่ใช่ค่าใช้จ่าย |
| `tripTolls` | Smart Trip | `buildSmartTripTolls` | ผลจับคู่ค่าผ่านทางกับทริป |
| `notifications` | Smart Notification Center | `buildNotificationFeed` | รูปแบบ `enqueueNotice` ของ PWA + สถานะอ่าน |
| `connection` | ชิปสถานะ | `buildConnectionStatus` | `dataStatus`: live/cached/imported/manual/mock/unavailable |
| `balances` | Smart Toll / Home | `DataSourceManager` | **ใหม่** `{cards:[{provider, cardId, maskedNumber, amountTHB, asOf, status, isCurrent, label, asOfNote, estimate}]}` |
| `imports` | หน้านำเข้า | `SmartStatementEngine` | **ใหม่** `{history[], pending[], failed, coverage[]}` (metadata เท่านั้น) |

## กฎการแสดงผล (บังคับ)
1. ยอดเงินต้องแสดงพร้อม `label` (มีเวลา) เสมอ ห้ามแสดงตัวเลขอย่างเดียว
2. `isCurrent:false` ห้ามใช้คำว่า "ยอดปัจจุบัน"
3. `connection.providers[].dataStatus === 'mock'` ต้องมีป้าย "ข้อมูลจำลอง"
4. ห้ามส่งเลขบัตรเต็ม, OBU, เลขประจำตัว หรือข้อความแจ้งเตือนดิบผ่าน bridge (bundle ไม่มีข้อมูลเหล่านี้)

## Platform
| Platform | storage | การนำเข้า | หมายเหตุ |
|---|---|---|---|
| `pwa` | `EncryptedStorage(WebStorageAdapter(localStorage), key)` | `<input multiple>`, Web Share Target (`share-target-sw.js`) | |
| `hybrid` | เหมือน PWA (ใน WebView) | Android share → `share.fromAndroid()` | `HybridBridgeExample.java` |
| `box` | เหมือน PWA | Companion APK (`PairingHub`) | |
| `node` | `MemoryStorage` | ทดสอบ/เครื่องมือ | |
