# Installation Guide — Smart Toll Engine (Phase 5)

ทีม 2 ไม่ได้แก้ไข PWA, Hybrid Android, Native Android Core หรือ Protected GAC Engine เอกสารนี้อธิบายวิธีที่ทีม 1 นำ Engine ไปใช้เอง

## 1. สิ่งที่ต้องมี

| แพลตฟอร์ม | ขั้นต่ำ | เหตุผล |
|---|---|---|
| Chrome / Android WebView | 103 ขึ้นไป | `DecompressionStream('deflate-raw')` สำหรับ XLSX, `'deflate'` สำหรับ PDF |
| Node (ทดสอบ / เครื่องมือ) | 20 ขึ้นไป | `node:test`, WebCrypto |
| Web Share Target | PWA ที่ติดตั้งแล้ว, Chrome Android 76+ | รับไฟล์จากเมนูแชร์ |
| File System Access (Smart Inbox บนเว็บ) | Chrome/Edge Desktop | Android ใช้ SAF ผ่าน Host แทน |

ไม่มี dependency ภายนอก ไม่มีการเรียกเครือข่ายจาก Engine (มี test guardrail ตรวจไว้)

## 2. ติดตั้ง

1. คัดลอกโฟลเดอร์ `smart-toll/src/` ไปไว้ในโปรเจกต์ (หรืออ้างอิงจาก branch `feature/smart-toll` หลังได้รับอนุมัติ)
2. Import แบบ ES module: `import { createTollEngine, SmartStatementEngine, ... } from './smart-toll/src/index.js'`
3. สร้าง Engine ด้วย Storage ที่เข้ารหัส (`EncryptedStorage` + `WebStorageAdapter`) ตาม Phase 2
4. สร้าง Registry และ Smart Statement Engine:

```js
const engine = await createTollEngine({ storage, dataMode: 'live' });
const registry = createUniversalRegistry({ engine, phase3Providers: createPhase3Providers(), notificationConsent: null });
const statements = await new SmartStatementEngine({ engine, registry, storage }).load();
const result = await statements.importFiles(filesFromInput); // PDF, CSV, XLSX, EML, TXT ได้หลายไฟล์พร้อมกัน
```

5. (ไม่บังคับ) เปิดช่องทางลดขั้นตอน:
   - **PWA แชร์ไฟล์:** รวม `webShareTargetManifest()` เข้า manifest และเพิ่ม `share-target-sw.js` ใน Service Worker
   - **Android แชร์ไฟล์:** Intent filter `ACTION_SEND` / `ACTION_SEND_MULTIPLE` แล้วส่ง `{files:[{name,mime,base64}], text}` เข้า `ShareImporter.fromAndroid()`
   - **Smart Inbox:** ให้ผู้ใช้เลือกโฟลเดอร์ครั้งเดียว (SAF `ACTION_OPEN_DOCUMENT_TREE` + persistable read permission) แล้วเรียก `inbox.scan()` ตอนเปิดแอป
   - **Notification:** ดู `ANDROID-HOST.md` ข้อ 2 และ `NotificationAccessManager`
   - **Companion:** `CompanionHub` บนกล่อง และ `CompanionOutbox` บนมือถือ

## 3. ตรวจว่าติดตั้งถูก

```bash
cd smart-toll
npm test                     # 122 tests
node starter-kit/quickstart-phase5.mjs
node test/browser/phase5-browser.mjs   # ต้องมี Playwright
```
