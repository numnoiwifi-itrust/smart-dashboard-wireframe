# Smart Toll — Interactive UI Mockup (ข้อมูลจำลองทั้งหมด)

UI ทดสอบ Universal Toll Engine (Phase 3, Integration Contract v3) ตามมาตรฐาน Dash X Theme Liquid Glass · จอแนวนอน 1672 × 941 · Light / Dark / Auto

> ทุกตัวเลขเป็นข้อมูลจำลอง (Engine `dataMode: 'mock'`) — ไม่มีการเชื่อมต่อบัญชีจริง ไม่มีการเติมเงินหรือชำระเงินจริง ไม่มี network request
> โลโก้ Easy Pass / M-Pass / M-Flow เป็นไฟล์ทางการ (คัดลอกจาก `assets/toll/` ของ PWA ที่ทีม 1 นำมาจากเว็บผู้ให้บริการ ดู `assets/logos/SOURCES.md`) แสดงบนพื้นขาวเพื่อคงสีต้นฉบับ ต้องขอสิทธิ์จาก กทพ./ทล. ก่อนเผยแพร่สาธารณะ

## เปิดทดสอบ

| วิธี | คำสั่ง / ไฟล์ |
|---|---|
| ไฟล์เดียว (ดับเบิลคลิกเปิดได้เลย, file://) | `node ui-mockup/build-standalone.mjs` → เปิด `ui-mockup/dist/smart-toll-mockup.html` |
| ES modules (ต้องมี web server) | จากโฟลเดอร์ `smart-toll/`: `python3 -m http.server 8080 --bind 127.0.0.1` → `http://127.0.0.1:8080/ui-mockup/index.html` |

พารามิเตอร์ URL: `?scenario=all|normal|low-balance|outstanding|due-soon|overdue|stale` และ `&theme=light|dark|auto`

## ฟังก์ชันที่ทดสอบได้

- Layout ซ้าย 60% (การ์ด Easy Pass / M-Pass / M-Flow เรียงแนวตั้ง ขนาดเท่ากัน) / ขวา 40% (ค่าใช้จ่าย+กราฟด้านบน, ประวัติแจ้งเตือนด้านล่าง)
- การ์ดแต่ละใบ (โลโก้ซ้าย): ยอดคงเหลือ, บัตร/OBU ที่ยอดต่ำ, ยอดค้างชำระ, ครบกำหนดถัดไป, รายการล่าสุด
- ปุ่ม **รายละเอียด** → Drawer: ภาพรวม · ประวัติรายการ (กรองประเภท) · ค่าใช้จ่าย · ยอดค้างชำระ (M-Flow) · นำเข้า Statement (Easy Pass/M-Pass)
- ปุ่ม **ตั้งค่าแจ้งเตือน** → เกณฑ์ยอดต่ำต่อผู้ให้บริการ, วันแจ้งก่อนครบกำหนด M-Flow, เปิด/ปิดรายผู้ให้บริการและรายประเภท (บันทึกผ่าน `updateNotificationSettings` แล้ว `evaluateAlerts` ทันที)
- แผงค่าใช้จ่าย วัน/สัปดาห์/เดือน/ปี/สะสม (ไม่รวมยอดเติมเงิน) และประวัติการแจ้งเตือน (อ่านแล้ว/ยังไม่อ่าน)
- **Developer Test Panel** (ปุ่มรูปประแจบนแถบด้านบน — ใช้ทดสอบเท่านั้น): สถานการณ์จำลอง ปกติ · ยอดเงินต่ำ · ยอดค้างชำระ · ใกล้ครบกำหนด (D-3, <24 ชม.) · เกินกำหนด · ข้อมูลไม่อัปเดต (9 วัน) · รวมทุกกรณี
- "บันทึกว่าชำระแล้ว" ของ M-Flow แค่บันทึกสถานะ (`recordPayment`) — ไม่ตัดเงิน

## Integration Contract

UI เรียกเฉพาะ Public API ของ Engine (API-CONTRACT.md v2.0): `getDashboard({apiVersion:'2.0'})`, `getExpenseReport`, `getExpenseSeries`,
`listTransactions`, `listOutstanding`, `getNotificationSettings`, `updateNotificationSettings`, `evaluateAlerts`, `getNotificationHistory`,
`markNotificationRead`, `importStatement`, `recordPayment`, `wipe`. ข้อมูลจำลองสร้างผ่าน `addAccount/addCard/addVehicle/linkVehicle/syncMock/recordBalance/addOutstanding` ใน `scenarios.js`

## Android Emulator / WebView

- ใช้ไฟล์ `dist/smart-toll-mockup.html` (ไฟล์เดียว ไม่ต้องมี server) วางใน `assets/` แล้วโหลดผ่าน `WebViewAssetLoader`
  (`https://appassets.androidplatform.net/assets/smart-toll-mockup.html`) หรือ `loadUrl("file:///android_asset/…")`
- ต้องเปิด `settings.javaScriptEnabled = true` และ `settings.domStorageEnabled = true` (ถ้าปิด DOM storage หน้ายังทำงาน แต่จำการตั้งค่าไม่ได้)
- Hook สำหรับทดสอบอัตโนมัติ: `window.SmartTollMockup` (`loadScenario`, `setTheme`, `getDashboard`) เรียกผ่าน `evaluateJavascript`
- สถานะ: ทดสอบด้วย Chromium + โปรไฟล์ WebView UA/touch แบบจำลองแล้ว **ยังไม่ได้ทดสอบบน Android Emulator หรือเครื่องจริง**

## ทดสอบอัตโนมัติ

```
node ui-mockup/build-standalone.mjs
node ui-mockup/test/ui-e2e.mjs      # Playwright Chromium, ภาพหน้าจอใน ui-mockup/test/screenshots/
```
