# Provider Connectivity Report — Phase 6 (10 ธ.ค. 2569)

| Provider | ช่องทาง | สถานะ | หลักฐาน / ต้องการ |
|---|---|---|---|
| Easy Pass | EXAT E-Service PDF (รายงานการใช้บัตร, รายการบัตร) | **VERIFIED WORKING** (ข้อมูลจริง 16/16 ตั้งแต่ Phase 4–5) | — |
| Easy Pass | Share intent / Smart Inbox / อีเมลแนบไฟล์ | SUPPORTED (APK พร้อม, รอทดสอบเครื่องจริง) | Test plan หมวด 4 |
| Easy Pass | EXAT Portal notification | SUPPORTED BUT NOT TESTED | ข้อความจริงจากเครื่องเจ้าของ (Test plan 3.2) |
| Easy Pass | Official / Partner API | REQUIRES PROVIDER APPROVAL | ไม่มี API สาธารณะ; Open data ของ กทพ. บน data.go.th / datagov.mot.go.th เป็นข้อมูลทางพิเศษ/สถานที่ ไม่ใช่ข้อมูลบัญชี |
| M-Pass | PDF รายงานการใช้ทาง / Statement (thaim-pass.com, แอป M-Pass) | PROVISIONAL (ต้องยืนยัน preview) | **ต้องการ PDF จริง 1 ไฟล์** |
| M-Pass | Notification | UNKNOWN | ยังไม่พบหลักฐานว่ามีแจ้งเตือนรายการ; package ยังไม่ยืนยัน |
| M-Flow | ใบแจ้งหนี้ / E-Bill PDF, หน้ารายการค้างชำระ | PROVISIONAL | **ต้องการใบแจ้งหนี้หรือภาพหน้าจอจริง** |
| M-Flow | Notification แอป MFlowThai | SUPPORTED BUT NOT TESTED | package `th.go.doh.mflow` ยังไม่ยืนยันบนเครื่อง |
| M-Flow | ค้นหาด้วยทะเบียนบนเว็บ | REQUIRES PROVIDER APPROVAL (สำหรับอัตโนมัติ) | ไม่ทำ scraping |
| ทุกราย | Authorized Web Session | REQUIRES PROVIDER APPROVAL | ห้ามข้าม CAPTCHA/OTP |

## ข้อมูลใหม่ที่ค้นพบใน Phase 6
- กทพ. เผยแพร่ Open Data (CSV) เช่น "ข้อมูลทางพิเศษ" และตำแหน่งบริการบน datagov.mot.go.th / data.go.th ใช้ประกอบชื่อด่าน/สายทางได้ แต่ไม่มีข้อมูลรายการของบัญชีผู้ใช้
- M-Flow: เริ่ม 15 ก.พ. 2565 บน M9 (ทับช้าง 1–2, ธัญบุรี 1–2), ชำระภายใน 7 วัน, ค่าปรับ 10 เท่า; แผนขยาย M7, M6, M81, M82 (เดลินิวส์ 17 ต.ค. 2566) — Engine รองรับกฎ 7 วันอยู่แล้ว
- ยังไม่มีผู้ให้บริการรายใดเปิดช่องทางอัปเดตข้อมูลแบบอนุญาตสำหรับบุคคลที่สาม

## การลดขั้นตอนนำเข้าด้วยตนเอง
Easy Pass: Login+OTP (เจ้าของ) → ดาวน์โหลด → แชร์ไป Companion ครั้งเดียว (หลายไฟล์ได้) → ตรวจชนิด/บัญชี/ซ้ำอัตโนมัติ

## การตรวจความถูกต้องเทียบผู้ให้บริการ
- Easy Pass: ตรวจ footer จำนวนรายการ, ลำดับต่อเนื่อง, ยอดคงเหลือตรงกับรายการบัตร (Phase 4–5, ข้อมูลจริงผ่าน)
- M-Pass / M-Flow: รอเอกสารจริง จึงยังยืนยันไม่ได้

## แหล่งข้อมูล
- https://datagov.mot.go.th/en/dataset/expw · https://data.go.th/en/dataset/gdpublish-expw · https://datagov.mot.go.th/en/dataset/exat-services-location
- https://www.dailynews.co.th/articles/2812719/
- https://apps.apple.com/th/app/mflowthai/id1540897549
- แหล่ง Phase 4–5: `../phase4/PHASE-4-RESEARCH.md`, `../phase5/RESEARCH-PHASE5.md`
