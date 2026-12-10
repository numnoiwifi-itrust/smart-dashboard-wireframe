# Android Compatibility Report (Phase 3)

## สิ่งที่ทดสอบได้จริง

| การทดสอบ | สภาพแวดล้อม | ผล |
|---|---|---|
| Standalone HTML ผ่าน `file://` | Chromium 158 (Playwright, headless) | ผ่าน ไม่มี error และไม่มี request ออกภายนอก |
| โปรไฟล์ WebView: UA `; wv`, touch, isMobile, 1672×941 | Chromium 158 จำลองโปรไฟล์ | ผ่าน: layout 60/40, tap ตั้งค่าแจ้งเตือนแล้วบันทึกได้, เปิด drawer ได้ |
| Light / Dark / Auto (`prefers-color-scheme`) | Chromium 158 | ผ่าน |
| Engine (Node 22) | 79 unit tests | ผ่าน |

## สิ่งที่ยังไม่ได้ทดสอบ (ไม่รายงานว่าผ่าน)

- **Android Emulator และเครื่อง Android จริง** เพราะสภาพแวดล้อมนี้ไม่มี Android SDK หรือ emulator ให้ใช้
- Android System WebView รุ่นเก่า ไม่มีการทดสอบกับ Chromium รุ่นอื่นนอกจาก 158
- JS bridge จริงฝั่ง Kotlin (`addJavascriptInterface` / `WebMessageListener`) ทดสอบเฉพาะซองข้อความฝั่ง JS
- SecretStore ฝั่ง native (Keystore)

## ความต้องการขั้นต่ำของ WebView (จากฟีเจอร์ที่ใช้)

| ฟีเจอร์ | ใช้ที่ | Chromium ขั้นต่ำ | ถ้าไม่รองรับ |
|---|---|---|---|
| CSS `color-mix()` | styles.css (20 จุด) | 111 | สีพื้นบางส่วนหาย แต่ข้อมูลและปุ่มยังใช้งานได้ |
| `structuredClone` | engine | 98 | engine ใช้ไม่ได้ → **ต้องใช้ WebView ≥ 98** |
| `??=`, private methods `#x()` | engine | 85 / 84 | engine ใช้ไม่ได้ |
| `backdrop-filter` | glass | 76 | มี `@supports` fallback เป็นพื้นทึบ |
| `Map.groupBy` | mockup | 117 | มี fallback ในโค้ด |
| `crypto.subtle` | PKCE (official-api) | secure context เท่านั้น | ต้องโหลดผ่าน `https://appassets.androidplatform.net` (WebViewAssetLoader) ไม่ใช่ `file://` |

**คำแนะนำ:** กำหนด Android System WebView ขั้นต่ำ **111** (ตรวจด้วย `WebViewCompat.getCurrentWebViewPackage()`)

## วิธีทดสอบบน Android Emulator (สำหรับทีมที่มี Android Studio)

1. คัดลอก `ui-mockup/dist/smart-toll-mockup.html` ไปไว้ที่ `app/src/main/assets/`
2. ใช้ `WebViewAssetLoader` โหลด `https://appassets.androidplatform.net/assets/smart-toll-mockup.html?scenario=all&theme=auto`
3. เปิด `javaScriptEnabled` และ `domStorageEnabled`
4. ทดสอบอัตโนมัติผ่าน `evaluateJavascript("SmartTollMockup.loadScenario('due-soon')")`
5. ตั้งหน้าจอ emulator 1672×941 แนวนอน แล้วเทียบภาพกับ `ui-mockup/test/screenshots/`
