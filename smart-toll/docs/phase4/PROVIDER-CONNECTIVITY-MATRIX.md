# Provider Connectivity Matrix (Phase 4)

ข้อมูล ณ 10 ธ.ค. 2569 · ตารางนี้ตรงกับ `FEASIBILITY` และ `REAL_DATA_EVIDENCE` ใน `src/phase4/status.js` และมี Test คุมไม่ให้ช่องทางใดได้สถานะ VERIFIED โดยไม่มีหลักฐานการทดสอบจริง

| Connector | Easy Pass (P1) | M-Pass (P2) | M-Flow (P3) |
|---|---|---|---|
| OfficialAPIConnector | REQUIRES PROVIDER APPROVAL | REQUIRES PROVIDER APPROVAL | REQUIRES PROVIDER APPROVAL |
| AuthorizedWebConnector | REQUIRES PROVIDER APPROVAL | REQUIRES PROVIDER APPROVAL | REQUIRES PROVIDER APPROVAL |
| AndroidAppConnector | NOT SUPPORTED (เปิดแอปทางการได้เท่านั้น) | NOT SUPPORTED | NOT SUPPORTED |
| StatementConnector | **VERIFIED WORKING** (PDF จาก E-Service + รายการบัตร, ข้อมูลจริง 10 ธ.ค. 2569) | SUPPORTED BUT NOT TESTED (แอปมีเมนู Statement แต่ยังไม่เห็นไฟล์) | UNKNOWN |
| NotificationConnector | SUPPORTED BUT NOT TESTED (EXAT Portal แจ้งเตือนจริง แต่ยังไม่เห็นข้อความ) | UNKNOWN | SUPPORTED BUT NOT TESTED (แอป/LINE OA) |
| EmailConnector | UNKNOWN | UNKNOWN | UNKNOWN |
| ManualConnector | VERIFIED WORKING (ไม่ผ่านผู้ให้บริการ) | VERIFIED WORKING | VERIFIED WORKING |
| MockConnector | ใช้สำหรับพัฒนาเท่านั้น และแสดงป้ายจำลองเสมอ | ← | ← |

## ข้อมูลที่ได้จริงต่อช่องทาง (Easy Pass, Statement)

| ข้อมูลเป้าหมาย | ได้หรือไม่ | จากเอกสาร |
|---|---|---|
| ยอดเงินคงเหลือ | ได้ | รายการบัตร (ทุกบัตร) และรายงานการใช้บัตร (บัตรเดียว) |
| รายการบัตรและ OBU | ได้ | รายการบัตร: ชื่อบัตร, OBU, S/N, ทะเบียน |
| ประวัติการผ่านทาง | ได้ | รายงานการใช้บัตร |
| ชื่อด่านและวันเวลา | ได้ (ละเอียดถึงวินาที) | รายงานการใช้บัตร |
| ค่าผ่านทาง | ได้ | รายงานการใช้บัตร |
| ประวัติการเติมเงิน | ยังไม่ยืนยัน (ในช่วงวันที่ได้รับไม่มีรายการเติมเงิน) | รายงานการใช้บัตร |
| Last Update | ใช้เวลานำเข้า เพราะเอกสารไม่ได้ระบุเวลาของยอดคงเหลือ | — |

## Final Status ต่อ Provider

| | Easy Pass | M-Pass | M-Flow |
|---|---|---|---|
| ได้รับข้อมูลจริงแล้ว | **ได้** ผ่านเอกสารที่เจ้าของบัญชีดาวน์โหลดจาก EXAT E-Service | ยังไม่ได้ | ยังไม่ได้ |
| อัปเดตอัตโนมัติ (Live) | ยังไม่ได้ เพราะต้องได้รับอนุญาตจาก กทพ. | ยังไม่ได้ | ยังไม่ได้ |
| ช่องทางถัดไปที่เร็วที่สุด | Notification จาก EXAT Portal (ขอข้อความตัวอย่างจริง) | ไฟล์ "รายงาน Statement" จากแอป M-Pass | หน้ายอดค้างหรือประวัติชำระใน MFlowThai และข้อความ LINE OA |
| ต้องการจากเจ้าของบัญชี | ภาพหรือข้อความแจ้งเตือนจริง และรายงานที่มีรายการเติมเงิน | ไฟล์ Statement 1 ชุด | ภาพหน้าจอยอดค้าง, ประวัติชำระ และข้อความแจ้งเตือน |
| ต้องการจากผู้ให้บริการ | หนังสืออนุญาตให้อ่านข้อมูลแบบ Read-only (Partner API) | เช่นเดียวกัน (กรมทางหลวง / กรุงไทย) | เช่นเดียวกัน (กรมทางหลวง) |
