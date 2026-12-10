# Known Issues & Limitations — Phase 6

1. **ยังไม่ได้ทดสอบบนอุปกรณ์จริง** (มือถือ / Android Box) — ไม่มีฮาร์ดแวร์และไม่มี KVM สำหรับ Emulator; ส่วน Native Java (Keystore, NotificationListenerService, LAN socket, Share intent, Deep link) ผ่านการ Compile + Lint เท่านั้น
2. **ข้อความแจ้งเตือนจริง** ของ EXAT Portal / M-Pass / MFlowThai ยังไม่เคยเห็น Template ยังเป็นแบบชั่วคราว
3. **Package ของ M-Pass และ MFlowThai** ยังไม่ยืนยันบนเครื่อง
4. **M-Pass / M-Flow ข้อมูลจริง** ยังไม่ได้รับ — Parser ยังเป็นแบบชั่วคราว
5. แจ้งเตือนที่มาตอนแอปปิด จะถูกประมวลผลเมื่อเปิดแอปครั้งถัดไป (ตั้งใจ: ไม่ใช้ Background job ตามข้อห้าม)
6. กล่องต้องเปิดแอปค้างไว้ (หน้าจอกล่อง) จึงจะรับข้อมูลได้; หลัง Restart ต้องเปิดแอปเอง (ไม่มี Boot receiver)
7. มือถือกับกล่องต้องอยู่เครือข่ายเดียวกัน (Wi-Fi / Hotspot); บางเครือข่ายเปิด client isolation จะเชื่อมต่อไม่ได้
8. ถ้าเจ้าของ "Clear data" แอป กุญแจ Keystore ยังอยู่แต่ข้อมูลหาย → ต้องจับคู่ใหม่
9. Lint warnings ที่เหลือ: targetSdk 35 (ไม่ใช่ 36), compileSdk 35, zxing 3.5.4 ใหม่กว่า, cleartext base config (จำเป็นสำหรับ LAN), commit() ใน SecretStore (ตั้งใจให้เขียนทันที)
10. APK เป็น debug-signed สำหรับทดสอบเท่านั้น ยังไม่ใช่ release

## Update 2026-12-10 (emulator run)
- Requires Android System WebView / Chromium 103+. Older WebViews get a Thai "update WebView" screen.
- r2 compat gate blocked every device (eval under CSP). Fixed in r3; r3 must be re-run on the emulator.
- Pairing Phone<->Box over LAN still untested end-to-end on Android (needs two emulators or two devices).
- r4: pairing link v2 only; phones paired with r2/r3 must scan a new QR.
- If the Box's LAN IP changes, the phone needs a new QR (address is taken from the QR).
- Official-app notifications still untested on Android (apps not on the emulator); tested with synthetic events.
- r4 observations (non-blocking): expired unscanned QR stays in the Box "waiting" list until the app reopens; balances that came from phone notifications still carry the label "นำเข้าโดยเจ้าของบัญชี"; Box screen shows the wlan0 address after reboot (new QRs use it).
