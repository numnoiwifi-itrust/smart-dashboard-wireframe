# สถานะ Phase 2 — Universal Toll Engine (DX-T2-SMART-TOLL-PHASE-2)

วันที่: 9 ธ.ค. 2569 · Branch: `feature/smart-toll` (local, ยังไม่ commit) · Baseline: `49e244e` (Draft PR #3)

## สรุป
- สร้างสถาปัตยกรรม Phase 2 ครบทุกส่วนตามที่กำหนด (Provider Manager, Account Connection, Sync Manager, Secure Storage, Notification Settings, Expense, Trip Matching, Integration API) โดยแก้เฉพาะ `smart-toll/`
- **ยังเชื่อมต่อบัญชีจริงไม่ได้ทั้ง 3 ราย** เพราะไม่มีช่องทางที่ผู้ให้บริการอนุญาต — ระบบจึงแสดงสถานะ `provider-unavailable` / `manual-import` และใช้ Statement Import + บันทึกเองแทน ไม่มีการหลบเลี่ยงระบบความปลอดภัย
- เตรียม Partner Connector (OAuth 2.0 + PKCE, read-only) ไว้พร้อมใช้ทันทีเมื่อ กทพ./กรมทางหลวง ออก endpoint และ client ให้ ทดสอบกับ server จำลองแล้ว
- ทดสอบ 53/53 ผ่าน (Phase 1 เดิม 29 รายการผ่านทั้งหมดโดยไม่แก้ test) + Chromium smoke test ผ่าน · Android WebView ยังไม่ได้ทดสอบ

## สถานะรายผู้ให้บริการ

| | Easy Pass (1) | M-Pass (2) | M-Flow (3) |
|---|---|---|---|
| เชื่อมต่อบัญชีจริง | ไม่ได้ — ไม่มีช่องทางอนุญาต | ไม่ได้ | ไม่ได้ |
| หลายบัญชี / หลายบัตร / ผูกรถ | พร้อม | พร้อม | หลายคัน + ผูกทะเบียนกับบัญชี พร้อม |
| ยอดคงเหลือ / ประวัติ / เติมเงิน | ผ่าน Statement / บันทึกเอง | ผ่าน Statement / บันทึกเอง | — (postpaid) |
| ยอดค้าง / ครบกำหนด / ประวัติชำระ | — | — | บันทึกเอง + อนุมานจากทริป + บันทึกการชำระที่ผู้ใช้ทำเอง |
| แจ้งเตือน | ยอดต่ำ (ตั้งได้) | ยอดต่ำ (ตั้งได้) | ก่อนครบกำหนด (ตั้งวันได้) + เกินกำหนด |
| Last Sync / สถานะข้อมูล | พร้อม | พร้อม | พร้อม |
| กันข้อมูลซ้ำ | พร้อม | พร้อม | พร้อม (รวม Easy Pass Plus ไม่นับซ้ำ) |
| พร้อมส่งมอบทีม 1 | พร้อม (manual/statement) | พร้อม (manual/statement) | พร้อม (alert mode) |

## สิ่งที่ต้องการจากเจ้าของโครงการ
1. ไฟล์ Statement จริงของ Easy Pass และ M-Pass (ปิดบังข้อมูลส่วนตัว) เพื่อปรับ parser
2. ตัดสินใจยื่นขอความร่วมมือ Partner API ต่อ กทพ. และกรมทางหลวง (ใช้ข้อเสนอ API ใน PHASE-2-ARCHITECTURE.md §6)
3. รายชื่อด่าน M-Flow ล่าสุด (รวม M81)
4. ผู้ทดสอบที่มีบัญชีจริงและยินยอม + การตรวจ PDPA/Privacy Notice
5. อนุมัติ commit/push งาน Phase 2 เข้า Draft PR #3

## งานที่ส่งต่อทีม 1 (ไม่ได้แก้ PWA)
- `API-CONTRACT.md` v2.0 และ `INTEGRATION-GUIDE.md` (ตัวอย่าง PWA + Hybrid)
- Mapping กับ PWA Rev.439: `dashx-notification-categories-v1` (tollLow/tollDue), `enqueueNotice`, `recordExpense` (tollId)
- ข้อเสนอ: เพิ่มค่าตั้งแยก Easy Pass / M-Pass ใน Notification Settings ของ PWA (ตอนนี้ PWA มีค่าเดียว)

## ข้อจำกัด
ดู TEST-REPORT.md §4 และ SECURITY-REPORT.md §4
