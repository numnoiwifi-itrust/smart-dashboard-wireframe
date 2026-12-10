# Security & Privacy — Phase 5

| ข้อกำหนด | การปฏิบัติ |
|---|---|
| ห้ามแก้ Protected GAC Engine, GAC Login/Auth/Session/Token, Vehicle Cloud, Google/Firebase Auth | ไม่แตะไฟล์ใดนอก `smart-toll/` (ตรวจด้วย `git status`) |
| ห้ามแก้ PWA / Hybrid หลัก | Share Target และ Android เป็นตัวอย่างใน `starter-kit/` เท่านั้น |
| ห้ามข้าม CAPTCHA / OTP | ไม่มีโค้ด Login อัตโนมัติ เจ้าของ Login เองแล้วนำไฟล์เข้ามา |
| ห้ามเข้าถึงบัญชีที่ไม่ได้รับอนุญาต | Engine ไม่เรียกเครือข่าย (guardrail test); อ่านเฉพาะไฟล์/การแจ้งเตือนที่เจ้าของให้ |
| ห้ามเผยแพร่ Statement จริง / PII ขึ้น GitHub | ไฟล์จริงอยู่ใน `/mnt/user-data/uploads` (นอก repo); Fixture เป็นข้อมูลสมมติ; สแกนรูปแบบค่าจริงก่อนส่งงาน = 0 |
| ห้ามเปิด Firewall / Public Backend | `RelayTransport` ปิดโดยค่าเริ่มต้น ต้องมี host `post()` + https และไม่มี backend |
| ห้ามเปิด Dispatcher / Scheduled Task | ไม่มี `setInterval`/`setTimeout`/WorkManager (guardrail test); Smart Inbox สแกนเมื่อเปิดแอปเท่านั้น |
| ห้ามเติมเงิน / ชำระเงินอัตโนมัติ | ไม่มี API ชำระเงิน M-Flow แสดงยอดและกำหนดชำระเท่านั้น |
| ห้าม Merge / Commit / Push Phase 5 โดยไม่อนุมัติ | งานอยู่ใน Local workspace เท่านั้น |

## การจัดการข้อมูล

- **Import Ledger** เก็บ SHA-256 ของไฟล์, ชนิด, จำนวนแถว, ช่วงวันที่ และชื่อไฟล์ ไม่เก็บเนื้อหาไฟล์
- **Notification**: ไม่อยู่ใน Allowlist = ทิ้งก่อนอ่านข้อความ; OTP/รหัสผ่าน = ทิ้งเสมอ; ไม่เก็บข้อความดิบ (เก็บเฉพาะ field ที่ Parse และ digest ทางเดียว)
- **Companion**: AES-GCM + HKDF ต่อเครื่อง, owner approve บนกล่อง, ป้องกัน replay ด้วย sequence ที่เก็บข้ามการรีสตาร์ต, กุญแจของเครื่องหนึ่งใช้แทนอีกเครื่องไม่ได้ (มี test)
- **Share / Smart Inbox**: อ่านเฉพาะไฟล์ที่ผู้ใช้แชร์หรือโฟลเดอร์ที่ผู้ใช้เลือก แบบอ่านอย่างเดียว จำกัด 20 ไฟล์ / 20 MB ไม่ลบหรือย้ายไฟล์
- **ยอดเงิน**: `DataSourceManager` แสดงเวลาเสมอ ข้อมูลที่นำเข้าไม่ถูกเรียกว่า "ปัจจุบัน" (`isCurrent:false`) และมี `asOfNote` บอกว่าเวลาคือเวลานำเข้าเอกสาร
