# Phase 5 — Smart Data Acquisition (Local, ยังไม่ Commit)

Engine `0.5.0-phase5` · Contract `3.1` (ไม่เปลี่ยน) · Zero dependency · ไม่มีการเรียกเครือข่าย

## ผลตามเกณฑ์ยอมรับ (ข้อ 11)

| เกณฑ์ | ผล |
|---|---|
| ลดขั้นตอนนำเข้า Easy Pass | 6 → 2–3 ขั้น (ตรวจชนิด/บัญชี/ซ้ำอัตโนมัติ, แชร์หลายไฟล์, Smart Inbox) ยังต้อง Login + OTP เอง |
| นำเข้าหลายไฟล์ | ✓ PDF/CSV/XLSX/EML/TXT พร้อมกัน, ทดสอบกับ PDF จริง |
| ไม่มีค่าผ่านทางซ้ำ | ✓ กันซ้ำระดับไฟล์ (SHA-256) + ระดับรายการ + ข้ามช่องทาง (Notification/Statement/Companion) |
| Notification Integration | ✓ Prototype + allowlist + ทิ้ง OTP · ยังไม่เห็นข้อความจริง |
| Companion Prototype | ✓ Offline queue, reconnect, หลายเครื่อง, E2E, relay ปิด |
| ข้อสรุปข้อมูลจริง M-Pass / M-Flow | ✓ ดู [RESEARCH-PHASE5.md](RESEARCH-PHASE5.md) ข้อ 2–3 (ต้องการเอกสารจริง) |
| Starter Kit | ✓ `starter-kit/` INSTALL, MIGRATION, API-PHASE5, quickstart-phase5, share-target-sw |
| Regression | ✓ 102/102 + Phase 5 20/20, UI 42/42, Chromium 2 ชุด |
| Protected GAC Engine | ไม่ถูกแก้ไข (ไม่มีไฟล์นอก `smart-toll/`) |
| รายงานข้อจำกัดตามจริง | [KNOWN-ISSUES-PHASE5.md](KNOWN-ISSUES-PHASE5.md) |

## เอกสาร

- [RESEARCH-PHASE5.md](RESEARCH-PHASE5.md) — ช่องทางอัตโนมัติ Easy Pass, ข้อสรุป M-Pass/M-Flow, แหล่งข้อมูล
- [ARCHITECTURE-PHASE5.md](ARCHITECTURE-PHASE5.md) — โครงสร้างและโมดูลใหม่
- [TEST-REPORT-PHASE5.md](TEST-REPORT-PHASE5.md) — แยก Mock / Fixture / Real
- [SECURITY-PRIVACY-PHASE5.md](SECURITY-PRIVACY-PHASE5.md)
- [KNOWN-ISSUES-PHASE5.md](KNOWN-ISSUES-PHASE5.md)
- [CHANGED-FILES.md](CHANGED-FILES.md)
- Starter Kit: `../../starter-kit/API-PHASE5.md`, `INSTALL.md`, `MIGRATION.md`, `ANDROID-HOST.md` (ส่วน Phase 5)

## สิ่งที่ต้องการจากเจ้าของบัญชี (เพื่อยกระดับเป็น VERIFIED)

1. PDF "รายงานการใช้ทาง" ของ M-Pass 1 ไฟล์
2. ใบแจ้งหนี้ / ภาพหน้าจอรายการค้างชำระ M-Flow
3. อีเมลรายเดือนจาก EXAT E-Service (.eml) หรือ e-Receipt การเติมเงิน
4. ข้อความแจ้งเตือนจริงจาก EXAT Portal (ภาพหน้าจอ ปิดเลขบัตรได้)
