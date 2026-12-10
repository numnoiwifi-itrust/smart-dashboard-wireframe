# Phase 5 Research: ลดขั้นตอนการได้ข้อมูล Easy Pass + ข้อมูลจริง M-Pass / M-Flow

วันที่ 10 ธ.ค. 2569 · ทีม 2 (Claude) · แหล่งสาธารณะ + เอกสารจริงของเจ้าของบัญชี (เก็บในเครื่องเท่านั้น)

## 1. Easy Pass: ช่องทางรับข้อมูลอัตโนมัติ (Priority 1)

| ช่องทาง | ผลการศึกษา | สถานะใน Phase 5 | Verdict |
|---|---|---|---|
| Official / Partner API | ไม่มี API สาธารณะ ธนาคารเป็นพันธมิตรแบบปิด | `PartnerApiConnector` พร้อม แต่ปิดไว้ | REQUIRES PROVIDER APPROVAL |
| Authorized Web Session (ผู้ใช้ Login เอง) | E-Service ใช้ OTP + ยืนยันอีเมล การอ่านหน้าเว็บอัตโนมัติต้องได้รับอนุญาตจาก กทพ. ห้ามข้าม CAPTCHA/OTP | ไม่ได้ทำ (ไม่มีหนังสืออนุญาต) | REQUIRES PROVIDER APPROVAL |
| จดจำบัญชีอย่างปลอดภัย | เก็บรหัสผ่านของผู้ใช้ไว้ใน Dash X **ไม่ทำ** เพราะต้องใช้ OTP ทุกครั้งอยู่แล้ว และเสี่ยงต่อข้อห้ามเรื่อง Credential ทางที่ปลอดภัยกว่าคือให้ Password Manager ของ Android/Chrome กรอกให้ | ไม่ทำ | NOT SUPPORTED (by design) |
| ดาวน์โหลด Statement ผ่านช่องทางที่อนุญาต | E-Service มีรายงานการใช้บัตร (PDF) ค้นได้ครั้งละ 31 วัน ย้อนหลัง 1 ปี บัญชีนิติบุคคลหลายบัตร export CSV สรุปได้ (beartai, 2564) | **Smart Statement Engine** รับหลายไฟล์/หลายเดือนในครั้งเดียว ตรวจซ้ำ และแสดงช่วงวันที่ที่ขาด | **VERIFIED WORKING** (PDF จริง 16/16) |
| Email Statement Import | E-Service ส่ง e-Receipt / e-Tax ทางอีเมลทุกเดือนได้ (beartai, 2564) EXAT Portal ขอ e-Tax/e-Receipt เป็น PDF ได้ครั้งละ 1 เดือน ย้อนหลัง 1 ปี (สยามรัฐ, 16 ต.ค. 2569) | นำเข้า `.eml` พร้อมไฟล์แนบ (PDF/CSV/XLSX) ได้ ใบเสร็จเติมเงินยังเป็นแบบชั่วคราว | SUPPORTED BUT NOT TESTED (รอตัวอย่างอีเมลจริง) |
| Android Share Intent | ผู้ใช้กด "แชร์" PDF/อีเมล/ข้อความ มาที่ Dash X ได้ ไม่ต้องขอสิทธิ์พิเศษ PWA ใช้ Web Share Target (ต้องติดตั้ง PWA, Chrome Android 76+) | `ShareImporter` + `share-target-sw.js` | SUPPORTED (ทดสอบใน Chromium Android profile) |
| Smart Inbox (โฟลเดอร์ดาวน์โหลด) | ผู้ใช้เลือกโฟลเดอร์ครั้งเดียว ไฟล์ใหม่ที่ดาวน์โหลดจาก E-Service ถูกนำเข้าเมื่อเปิดแอป | `SmartInbox` + SAF bridge | SUPPORTED (mock host) |
| Android Notification Listener | EXAT Portal แจ้งเตือนรายการผ่านทาง/เติมเงิน (Google Play) ผู้ใช้ต้องเปิด Notification Access เอง Google Play อนุญาต | `NotificationAccessManager` | SUPPORTED BUT NOT TESTED (ยังไม่เห็นข้อความจริง) |
| Smartphone Companion | มือถือ (มีแอป EXAT Portal) ส่งข้อมูลที่ Parse แล้วไปที่กล่อง Android ในรถ | `CompanionOutbox` / `CompanionHub` | PROTOTYPE (mock transport) |
| SMS | `READ_SMS`/`RECEIVE_SMS` ใช้ได้เฉพาะแอป SMS หลัก (Google Play policy) | ผู้ใช้แชร์ข้อความ SMS เข้ามาเองแทน | NOT SUPPORTED (อ่านอัตโนมัติ) |

### ขั้นตอนนำเข้า Easy Pass ที่ลดลง

| | Phase 4 | Phase 5 |
|---|---|---|
| 1 | Login E-Service (ผู้ใช้ + OTP) | Login E-Service (ผู้ใช้ + OTP) — **ยังจำเป็น** |
| 2 | ดาวน์โหลด PDF ทีละเดือน/ทีละบัตร | ดาวน์โหลด PDF (เก็บลงโฟลเดอร์เดิม) |
| 3 | เปิด Dash X → เลือกชนิดเอกสาร | — (ตรวจชนิดเอกสารอัตโนมัติ) |
| 4 | เลือกบัญชี | — (จับคู่บัญชีจากเลขบัตรอัตโนมัติ) |
| 5 | เลือกไฟล์ทีละไฟล์ | กด "แชร์ไป Dash X" ครั้งเดียวหลายไฟล์ **หรือ** ไม่ต้องทำอะไร (Smart Inbox อ่านเมื่อเปิดแอป) |
| 6 | ตรวจเองว่านำเข้าซ้ำหรือไม่ | — (ระบบบอกไฟล์ซ้ำ/รายการซ้ำ และช่วงวันที่ที่ยังขาด) |

จาก 6 ขั้นเหลือ 2–3 ขั้น ส่วนที่ยังลดไม่ได้คือการ Login + OTP ซึ่งต้องเป็นเจ้าของบัญชีทำเอง จนกว่า กทพ. จะอนุญาต API

## 2. M-Pass: ข้อมูลจริง

| หัวข้อ | ผลการศึกษา |
|---|---|
| เว็บ thaim-pass.com | Login ด้วย Username/Password มี "รายงานการใช้ทาง" (PDF ต่อบัตรต่อเดือน) และ "พิมพ์ Statement" (PDF สรุป) ตามคู่มือลูกค้า ไม่พบ CSV หรือการส่งอีเมล |
| แอป M-Pass (v6.1.1) | มีเมนู "รายงาน Statement" ตรวจยอดและประวัติ ไม่พบข้อมูลการแจ้งเตือนใน Store listing |
| ธนาคารพันธมิตร | กรุงไทยรับสมัคร/เติมเงิน ไม่มีช่องทางให้บุคคลที่สามอ่านข้อมูล |
| Email / SMS / Notification | ไม่พบหลักฐานว่าแจ้งทุกรายการ |
| API | ไม่มี |
| Package Android | `th.co.smarttraffic.mpass` (จากเว็บดัชนีแอปภายนอก ต้องยืนยันบนเครื่อง) |

**สรุป M-Pass:** ช่องทางที่ทำได้จริงคือ PDF จากเว็บ/แอปที่เจ้าของดาวน์โหลดเอง Parser แบบชั่วคราวพร้อมแล้ว แต่ต้องให้เจ้าของยืนยัน preview ก่อนบันทึก **ต้องการ PDF "รายงานการใช้ทาง" จริง 1 ไฟล์** เพื่อทำ Parser แบบตรงรูปแบบ (เหมือน EXAT ใน Phase 4)

## 3. M-Flow: ข้อมูลจริง

| หัวข้อ | ผลการศึกษา |
|---|---|
| ตรวจตามทะเบียน | mflowthai.com มีหน้าค้นหาด้วยทะเบียนแบบสาธารณะ การดึงอัตโนมัติต้องได้รับอนุญาตจาก กรมทางหลวง |
| ยอดค้าง / จำนวนรายการ / วันเวลาผ่าน / ด่าน / กำหนดชำระ | แสดงในเว็บ/แอปเมื่อ Login และในใบแจ้งหนี้ (E-Bill, PDF) |
| แจ้งเตือนก่อนครบกำหนด | สมาชิกได้รับแจ้งเตือน 1 วันก่อนครบกำหนดทางแอป SMS หรืออีเมล กรมทางหลวงยืนยันว่า **ไม่ส่ง SMS ที่มีลิงก์** |
| ด่านทางการ | M9: ทับช้าง 1, ทับช้าง 2, ธัญบุรี 1, ธัญบุรี 2 · M81: 8 ด่าน (บันทึกใน `MFLOW_PLAZAS_OFFICIAL`) |
| หลายทะเบียน | บัญชีสมาชิกผูกได้หลายทะเบียน Engine รองรับหลายทะเบียนตั้งแต่ Phase 1 |
| ชำระเงิน | **ไม่ทำอัตโนมัติ** (ข้อห้าม) แสดงยอดและกำหนดชำระเท่านั้น |
| Package Android | `th.go.doh.mflow` (จากเว็บดัชนีแอปภายนอก ต้องยืนยันบนเครื่อง) |

**สรุป M-Flow:** ใบแจ้งหนี้ PDF + การแจ้งเตือนของแอป เป็นช่องทางที่เป็นไปได้ Parser ชั่วคราวพร้อมแล้ว การแจ้งเตือนก่อนครบกำหนดของ Dash X ทำงานจากข้อมูลที่นำเข้า (Phase 1 alert rules) **ต้องการภาพหน้าจอหรือ PDF ใบแจ้งหนี้จริง** เพื่อยืนยันรูปแบบ

## 4. แหล่งข้อมูล

- EXAT Portal (Google Play): https://play.google.com/store/apps/details?id=th.co.exat.android.exatportal&hl=en_US
- M-Pass (App Store): https://apps.apple.com/th/app/m-pass/id1201152421 · M-Pass FAQ: https://thaim-pass.com/english/faq
- MFlowThai (App Store): https://apps.apple.com/th/app/mflowthai/id1540897549 · package index: https://appgoblin.info/apps/th.go.doh.mflow
- M-Pass package index: https://www.androidout.com/th/item/android-apps/978386/th-co-smarttraffic-mpass/apk/download/
- Google Play SMS/Call Log policy: https://support.google.com/googleplay/android-developer/answer/9888170
- Web Share Target: https://developer.chrome.com/docs/capabilities/web-apis/web-share-target
- beartai (2564) — EXAT E-Service: อีเมล e-Receipt/e-Tax รายเดือน, CSV นิติบุคคล, ค้นครั้งละ 31 วัน ย้อนหลัง 1 ปี
- สยามรัฐ (16 ต.ค. 2569) — EXAT Portal: e-Tax/e-Receipt PDF ครั้งละ 1 เดือน ย้อนหลัง 1 ปี
- คู่มือลูกค้า thaim-pass.com (PDF) — รายงานการใช้ทาง / พิมพ์ Statement
- แหล่ง Phase 4 (กรมทางหลวง, motorway.go.th, ประชาชาติธุรกิจ ฯลฯ) ดู `../phase4/PHASE-4-RESEARCH.md`
