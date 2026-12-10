# Security & Privacy Report (Phase 3)

| ข้อกำหนดของ Project Owner | การทำงานในโค้ด | หลักฐาน |
|---|---|---|
| Read-only | `ProviderManager.setConnector` ปฏิเสธ connector ที่มีเมธอดจ่ายเงิน/เติมเงิน, `AuthorizedAccountConnector` ปฏิเสธ bridge ที่มีเมธอด pay/topUp/solveCaptcha/fillForm, `PartnerApiConnector` ส่ง API ได้เฉพาะ GET, หนังสืออนุญาตที่มี scope ใช้จ่ายเงินถูกปฏิเสธ | phase3 tests "refuses a bridge…", "createConnector falls back…"; phase2 tests |
| ห้ามเติมเงิน/ชำระอัตโนมัติ | ไม่มีโค้ดชำระเงิน `recordPayment` แค่บันทึกสถานะหลังผู้ใช้จ่ายเองที่ช่องทางทางการ | guardrail test (ห้ามมี `async pay…/topUp…`) |
| ต้องได้รับอนุญาตจากเจ้าของบัญชีและผู้ให้บริการ | ช่องทางข้อมูลจริงทำงานได้เมื่อมี `AuthorizationRegister` ที่ถูกต้อง และเจ้าของบัญชีลงชื่อเข้าใช้เอง | "Without provider authorization every live sync is refused…" |
| เจ้าของกรอก CAPTCHA/OTP เอง ห้ามข้ามระบบรักษาความปลอดภัย | ลงชื่อเข้าใช้บนหน้าของผู้ให้บริการผ่าน AccountBridge Engine ไม่รับ password/otp/pin และไม่มีโค้ดแก้ CAPTCHA หรือ scrape หน้าเว็บ | "Owner cancels sign-in… passwords / OTP are never accepted" |
| ห้ามบันทึก Password/OTP/Token ลง GitHub หรือ Log | session อยู่ใน SecretStore เท่านั้น, `redact()` กรอง error, export ที่มีฟิลด์ credential ถูกปฏิเสธทั้งชุด, `bridgeMessage` ปฏิเสธ credential, หนังสืออนุญาต/config โหลดจาก secure config ไม่ใช่ Git | "Security: session handles live only in the SecretStore…", "Provider export carrying a credential field…" |
| ห้ามสร้างข้อมูลจำลองแล้วแสดงว่าเป็นข้อมูลจริง | `dataMode` แยก store key, live ปฏิเสธ mock, `provenanceOf()` ระบุ mock ว่า "ไม่ใช่ข้อมูลจริง", หัวข้อแจ้งเตือน mock ขึ้นต้นด้วย "MOCK ·" และ UI แสดงป้าย MOCK | "Mode isolation…", UI e2e |
| ห้ามเปิด Firewall / Public Backend | ไม่มี server ไม่มี listener (เซิร์ฟเวอร์ทดสอบ bind 127.0.0.1 ระหว่างเทสต์เท่านั้น) | code review |
| ห้ามเปิด Dispatcher / Scheduled Task | ไม่มี timer ใน `src/` (guardrail test) `planRefresh()` แค่วางแผนแต่ไม่รันอะไรเอง | guardrail tests (phase2 + phase3) |
| ห้ามแก้ GAC / Vehicle Cloud / Google-Firebase Auth / PWA / Hybrid | แก้เฉพาะไฟล์ใน `smart-toll/` โลโก้คัดลอกมาจาก `assets/toll/` ของ main แบบอ่านอย่างเดียว | `git status` (CHANGED-FILES.md) |

## ความเป็นส่วนตัว (PDPA)

- ข้อมูลอยู่ในเครื่องผู้ใช้เท่านั้น (Toll Store) ไม่ส่งไปบุคคลที่สาม และ `engine.wipe()` ลบได้ทั้งหมด
- หมายเลขบัตรเก็บแบบ mask + fingerprint ส่วนทะเบียนรถเก็บเพราะจำเป็นต่อ M-Flow
- Fixture ทั้งหมดเป็นข้อมูลแต่งขึ้น ไม่มีข้อมูลจริง (`fixtures/phase3/README.md`)
- UI ไม่ส่งลิงก์ชำระเงิน และปุ่ม "ช่องทางทางการ" ปิดอยู่ในโหมด mock ตามคำเตือนของกรมทางหลวงเรื่อง SMS ปลอม

## ความเสี่ยงที่เหลือ

1. AccountBridge ฝั่ง native ยังไม่ได้เขียน ทีม Android ต้องทำตามข้อกำหนด (เปิดเฉพาะโดเมนทางการ, ไม่ inject script เข้าหน้าผู้ให้บริการ, ไม่อ่าน cookie)
2. หนังสืออนุญาตตรวจจากข้อมูลที่โหลดมาเท่านั้น ยังไม่มีการตรวจลายเซ็นดิจิทัล
3. ยังไม่มีการตรวจความปลอดภัยของ WebView (CSP, `setAllowFileAccess`) บนเครื่องจริง
