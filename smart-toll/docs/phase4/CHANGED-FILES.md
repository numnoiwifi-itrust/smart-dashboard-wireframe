# รายการไฟล์ที่เพิ่มหรือแก้ไข: Phase 4

ทั้งหมดอยู่ใน `smart-toll/` · Branch ในเครื่อง `claude/project-thread-3xleqt` (แยกจาก `feature/smart-toll` ที่ f630146) · **ยังไม่ Commit หรือ Push รอการอนุมัติ**

## เพิ่มใหม่

| ไฟล์ | เนื้อหา |
|---|---|
| `src/phase4/status.js` | ConnectorKind, Verdict, DataStatus, FEASIBILITY, MFLOW_PLAZAS_OFFICIAL, REAL_DATA_EVIDENCE |
| `src/phase4/connectors.js` | Connector 8 ตัว, Registry และ Fallback, `createUniversalRegistry` |
| `src/phase4/ingest.js` | Ingestor (เอกสาร EXAT, Notification, Email และคิวรอตรวจ) |
| `src/phase4/sync-engine.js` | SmartTollSyncEngine |
| `src/phase4/companion.js` | Smartphone Companion (Pairing และ AES-GCM) |
| `src/phase4/parsers/text-utils.js` | ทะเบียน, จำนวนเงิน, วันที่ไทย, ตัวกรองข้อมูลอ่อนไหวและลิงก์, Digest |
| `src/phase4/parsers/exat-card-list.js` | ตัวอ่าน "รายการบัตร" ของ EXAT |
| `src/phase4/parsers/exat-usage-report.js` | ตัวอ่าน "รายงานข้อมูลการใช้บัตร" ของ EXAT |
| `src/phase4/parsers/pdf-text.js` | ตัวอ่านข้อความจาก PDF แบบไม่มี Dependency |
| `src/phase4/parsers/notification-parser.js` | ตัวอ่าน Notification และ SMS |
| `src/phase4/parsers/email-parser.js` | ตัวอ่านอีเมลของผู้ให้บริการ |
| `test/phase4.test.js` | 23 tests |
| `test/pdf-fixture.js` | ตัวสร้าง PDF สมมติสำหรับ Test |
| `fixtures/phase4/*` | ข้อมูลสมมติ (มีเพียง Layout ที่เลียนแบบเอกสารจริง) และ README |
| `starter-kit/README.md`, `ANDROID-HOST.md`, `quickstart.mjs` | Integration Starter Kit สำหรับทีม 1 |
| `docs/phase4/*` | Deliverables ของ Phase 4 |
| `ui-mockup/test/screenshots/*exat-pdf-import-synthetic.png` | ภาพหน้าจอการนำเข้า PDF สมมติ (Light/Dark WebView) |

## แก้ไข

| ไฟล์ | การเปลี่ยนแปลง |
|---|---|
| `src/model.js` | DataSource/SyncMethod เพิ่ม `notification` และ `email`, เพิ่ม `SOURCE_RANK`, `APPROX_TIME_SOURCES`, `NEAR_MATCH_WINDOW_MS` |
| `src/engine.js` | `ENGINE_VERSION` เป็น 0.4.0-phase4, เพิ่ม `#nearMatch` และ `plazaCompatible`, เปลี่ยนการตัดสินช่องทางเมื่อพบรายการซ้ำเป็นแบบใช้ลำดับความน่าเชื่อถือ, โหมด mock ปฏิเสธ notification และ email |
| `src/phase3/sync-orchestrator.js` | `provenanceOf` และ `dataStateOf` รู้จัก notification และ email |
| `src/integrations/dashx-v3.js` | Contract 3.1: `buildConnectionStatus`, Bridge `toll.connection` และ `toll.ingest` |
| `src/index.js` | Export ของ Phase 4 |
| `package.json` | เวอร์ชัน 0.4.0-phase4 |
| `test/phase3.test.js` | แก้ 2 บรรทัดที่ตรวจเลขเวอร์ชัน (Engine 0.4.0 และ Contract จากค่าคงที่) ไม่ได้ลดเงื่อนไขของ Test |
| `ui-mockup/app.js` | Chip สถานะการเชื่อมต่อ (`connChip`), ส่วนทดลองนำเข้า PDF ของ EXAT (`previewExatPdf`) ที่แยก Engine ออกจากข้อมูลจำลอง |
| `ui-mockup/test/ui-e2e.mjs` | เพิ่ม 3 checks และ 1 check (ข้อมูลจริง) ที่รันได้เฉพาะในเครื่อง |
| `ui-mockup/TEST-REPORT-UI.md`, `ui-mockup/test/screenshots/*` | สร้างใหม่ทั้งหมด เพราะการ์ดมี Chip เพิ่ม |

## ไม่ได้แตะ

ไฟล์ทั้งหมดที่อยู่นอก `smart-toll/` (PWA, Hybrid, GAC Engine, Vehicle Cloud, Auth และ Workflows) ไม่ได้เพิ่ม Dependency ใด
