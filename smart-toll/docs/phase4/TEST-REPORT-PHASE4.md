# Automated Test Report: Phase 4

วันที่ 10 ธ.ค. 2569 · Node 22.23.5 (`node:test`) · Playwright + Chromium 158 · ไม่มี Dependency ภายนอก

## สรุป (แยกตามประเภทข้อมูล)

| ชุด | ประเภทข้อมูล | ผล |
|---|---|---|
| Regression Phase 1–3 (`test/engine`, `phase2`, `phase3`, …) | Mock / Fixture | **79/79 ผ่าน** |
| Phase 4 (`test/phase4.test.js`) | Fixture (สมมติ) + Mock | **23/23 ผ่าน** |
| รวม `npm test` | | **102/102 ผ่าน** |
| UI E2E (`ui-mockup/test/ui-e2e.mjs`) | Mock + PDF สมมติ | **42/42 ผ่าน** |
| Chromium smoke (`test/browser/smoke.mjs`) | Mock | ผ่าน และไม่มี Request ออกภายนอก |
| Integration Starter Kit (`starter-kit/quickstart.mjs`) | Fixture | รันจบ ไม่มี Error |
| **ข้อมูลจริง: Easy Pass (EXAT E-Service)** | **Live Data (เอกสารจริง ทดสอบในเครื่องเท่านั้น)** | **ผ่าน** ดู [REAL-DATA-POC.md](REAL-DATA-POC.md) |

ในรายงานนี้ "Live Data" หมายถึงข้อมูลจริงที่เจ้าของบัญชีดาวน์โหลดจากผู้ให้บริการ ไม่ได้หมายถึงการดึงข้อมูลอัตโนมัติ ส่วนการดึงอัตโนมัติจากผู้ให้บริการ (API หรือ Web Session) **ยังไม่ได้ทดสอบ เพราะยังไม่ได้รับอนุญาต**

## รายการทดสอบที่กำหนด → ผล

| หัวข้อ | ทดสอบอะไร | ข้อมูล | ผล |
|---|---|---|---|
| Regression Phase 1–3 | ทุก Test เดิม (แก้ 2 บรรทัดที่ตรวจเลขเวอร์ชัน ให้ตรงกับ 0.4.0 และ Contract 3.1) | Mock/Fixture | ผ่าน |
| Provider Connectivity | Matrix ห้ามมีช่องทางใด VERIFIED โดยไม่มีหลักฐาน, Plan หรือ Refresh เมื่อยังไม่ได้รับอนุญาต | Fixture | ผ่าน |
| Real Data Validation | PDF จริง 16/16, ยอดเงินตรงกันข้ามเอกสาร, ผลตรงกับ pdftotext, อ่านใน Chromium ได้ 16/16 | **Live (เอกสารจริง)** | ผ่าน |
| Authentication | ไม่มีการ Login ใน Dash X เพราะเจ้าของบัญชี Login เองที่ E-Service ส่วนเกณฑ์ของ Authorized Web ทดสอบไว้ใน Phase 3 | Mock | ผ่าน (Phase 3) |
| Session Recovery | Phase 3: Session หมดอายุ → ต้อง Reconnect ไม่มีการ Login ซ้ำเงียบๆ | Mock | ผ่าน (Phase 3) |
| Connector Fallback | ช่องทางหลักล้มเหลว (transient) → ใช้ช่องทางถัดไป; ไม่ถอยไปใช้ Mock; เปิดปิด Connector แยกกันได้ | Mock | ผ่าน |
| Notification Parser | ผ่านทาง, เติมเงิน, ยอดต่ำ, M-Flow ค้างชำระหรือครบกำหนด, ทิ้ง OTP, ทิ้ง SMS ที่มีลิงก์, ทิ้งข้อความไม่เกี่ยวข้อง, ไม่คืนข้อความดิบ | Fixture | ผ่าน |
| Transaction Dedup | ข้อความซ้ำ, Notification กับ Statement (เวลาต่างกัน 10 วินาที และชื่อด่านสะกดต่างกัน) ทั้งสองลำดับ, สองด่านในวินาทีเดียวกันยังเป็นสองรายการ, นำเข้าซ้ำ | Fixture + Live | ผ่าน |
| Offline Recovery | ปิดแล้วเปิด Engine ใหม่บน Storage เดิม ข้อมูลครบ | Fixture + Live | ผ่าน |
| Multi-account | Easy Pass 2 บัญชี บัตรไม่ปนกัน และบัตรที่อยู่บัญชีอื่นถูกปฏิเสธ | Fixture | ผ่าน |
| Multi-vehicle | M-Flow 2 ทะเบียน แยกสรุปยอดค้าง, รายการบัตร 3 ทะเบียน | Fixture | ผ่าน |
| Android Compatibility | โปรไฟล์ WebView แบบจำลอง (UA + touch) ใน Chromium อ่าน PDF ด้วย `DecompressionStream` ได้ | Mock + PDF สมมติ | ผ่าน (จำลอง) **ยังไม่ได้ทดสอบบนเครื่องจริงหรือ Emulator** |
| PWA Compatibility | ES Module build และไฟล์เดี่ยวผ่าน file://, ไม่มี Request ภายนอก, Light/Dark/Auto | Mock | ผ่าน |
| Security & Privacy | Bridge ที่มีเมธอดอ่านแอปอื่นหรือจ่ายเงินถูกปฏิเสธ, Companion (ข้อความซ้ำ, แก้ไข, ไม่จับคู่, หมดอายุ, ข้อความดิบ), Storage ไม่มีข้อมูลส่วนบุคคล (ทั้งข้อมูลสมมติและข้อมูลจริง), Email ที่ DKIM ไม่ผ่านต้องให้ผู้ใช้ตรวจ | Fixture + Mock + Live | ผ่าน |

## สิ่งที่ยังไม่ได้ทดสอบ

- ข้อความ Notification จริงจาก EXAT Portal, M-Pass และ MFlowThai (Parser ยังเป็นแบบชั่วคราว)
- รายการเติมเงินในรายงาน EXAT จริง
- Statement จริงของ M-Pass และข้อมูลจริงของ M-Flow
- Android WebView บนเครื่องจริงหรือ Emulator และ Notification Listener บนอุปกรณ์
- Companion บนลิงก์จริง (Wi-Fi Direct, LAN หรือ Bluetooth)

## วิธีรัน

```bash
cd smart-toll
npm test                                   # 102 tests
node test/browser/smoke.mjs                # Chromium smoke
node ui-mockup/build-standalone.mjs && node ui-mockup/test/ui-e2e.mjs   # 42 checks
REAL_EXAT_PDF=/path/real.pdf node ui-mockup/test/ui-e2e.mjs            # (ในเครื่องเท่านั้น) +1 check กับไฟล์จริง
node starter-kit/quickstart.mjs
```
