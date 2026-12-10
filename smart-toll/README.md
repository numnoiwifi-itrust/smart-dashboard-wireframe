# Dash X Universal Toll Engine — Phase 4

> **Phase 4 (10 ธ.ค. 2569):** Universal Toll Data Connector (8 connectors + fallback), อ่าน PDF "รายงานข้อมูลการใช้บัตร" ของ EXAT E-Service ในเครื่อง (ทดสอบกับข้อมูลจริงแล้ว), Notification/Email parser, Smartphone Companion, Sync Engine (live/cached/imported/manual/mock/unavailable), Contract 3.1 และ [Integration Starter Kit](starter-kit/README.md) · เอกสาร [`docs/phase4/`](docs/phase4/README.md)

Task: Universal Toll Engine Phase 3 — Live Data Integration R&D · Team 2 (Claude) · Engine 0.3.0-phase3 · Integration Contract v3.0

> **Phase 3:** Provider classes (`EasyPassProvider`, `MPassProvider`, `MFlowProvider`), 5 ช่องทางข้อมูล (official API, authorized account, statement, manual, mock),
> Account & Session, Sync Orchestrator (แยกอิสระต่อ Provider + circuit breaker + offline cache), Integration Contract v3 และ UI Mockup ใหม่
> เอกสารทั้งหมดอยู่ใน [`docs/phase3/`](docs/phase3/README.md) — **ข้อมูลจริงยังเชื่อมต่อไม่ได้จนกว่าผู้ให้บริการจะอนุญาต**

Phase 2: DX-T2-SMART-TOLL-PHASE-2 · Branch `feature/smart-toll`
อ้างอิง: รายงาน Phase 1 Research & Feasibility (DX-T2-SMART-TOLL-001)

โมดูลแยกเดี่ยว (standalone) ไม่มี dependency ภายนอก ใช้ได้ทั้งใน PWA (ES Modules) และ Node ≥ 20
**ไม่แก้ไขไฟล์อื่นใน repo** และไม่ import อะไรนอกโฟลเดอร์ `smart-toll/`

## หลักการ (Phase 1–2)
- ใช้ข้อมูลที่ผู้ใช้นำเข้าเองเท่านั้น: บันทึกด้วยมือ (Manual Provider), นำเข้า Statement, ข้อมูลจำลอง (Mock Provider), อนุมาน M-Flow จาก Smart Trip
- Read-only: ไม่ล็อกอินบัญชีผู้ให้บริการ ไม่เก็บรหัสผ่าน/OTP/Session ไม่ชำระเงิน ไม่เติมเงิน ไม่เรียก network
- ไม่มี Dispatcher / Scheduled Task / timer — การแจ้งเตือนคำนวณเมื่อแอปเรียก `evaluateAlerts()`
- ลำดับการพัฒนา Phase 2: Easy Pass > M-Pass > M-Flow
- ยังไม่มีช่องทางเชื่อมต่อบัญชีที่ผู้ให้บริการอนุญาต: real providers = `provider-unavailable` / `manual-import`; Partner Connector (OAuth2 + PKCE, read-only) พร้อมใช้เมื่อได้รับอนุญาต
- แยก `dataMode: 'live' | 'mock'` ชัดเจน ข้อมูลจำลองไม่ปนกับข้อมูลจริง

## โครงสร้าง
```
smart-toll/
  src/
    index.js                 public entry
    engine.js                Universal Toll Engine (core)
    model.js                 Common Data Model, enums, validation, money/time helpers
    dedup.js                 dedupKey (กันธุรกรรมซ้ำ)
    store.js                 Toll Store (offline snapshot, schemaVersion, migration)
    storage/                 MemoryStorage, WebStorageAdapter (localStorage), EncryptedStorage (AES-GCM)
    providers/               ProviderAdapter + Registry, Easy Pass, M-Pass, M-Flow, ManualProvider, MockProvider
    importer/                CSV parser, Statement Importer (canonical + provisional provider profiles)
    alerts/                  low balance / outstanding / D-3, D-1 / overdue / stale data
    integrations/            ports: Smart Trip, Expenses, Smart Notification Center, Dashboard, PWA Rev.439 compat
    core/                    Provider Manager
    sync/                    Sync Manager, connectors (Unavailable / PartnerApi / Mock), Secret Store, errors
    notifications/           Notification Settings (per provider / per rule / history)
    expenses/                Expense reports (day/week/month/year/lifetime, by vehicle/provider, THB/km)
    trips/                   Trip matching v2 (confidence, unmatched)
  test/                      node:test (53 tests) + browser/smoke.mjs (Chromium)
  fixtures/                  ข้อมูลจำลองทั้งหมด
  demo/demo.mjs              ตัวอย่างการใช้งานด้วยข้อมูลจำลอง
  PROVIDER-RESEARCH.md       ผลศึกษาผู้ให้บริการแยกราย
  PHASE-2-ARCHITECTURE.md    สถาปัตยกรรม Phase 2
  API-CONTRACT.md            สัญญา API v2.0 สำหรับทีม 1
  SECURITY-REPORT.md         รายงานความปลอดภัย
  TEST-REPORT.md             รายงานผลทดสอบ
  INTEGRATION-GUIDE.md       ตัวอย่างการเชื่อม PWA / Hybrid
  PHASE-2-STATUS.md          สถานะ Phase 2
```

## ใช้งาน
```bash
cd smart-toll
npm test          # หรือ node --test test/*.test.js
npm run demo      # หรือ node demo/demo.mjs
npm run smoke:browser   # Chromium smoke test (ต้องมี Playwright)
```

```js
import { createTollEngine, Provider } from './smart-toll/src/index.js';
const engine = await createTollEngine({ dataMode: 'live' });
const acc = await engine.addAccount({ provider: Provider.EASY_PASS });
const card = await engine.addCard({ accountId: acc.accountId, cardNumber: '0000-1111-2222-3333' });
await engine.importStatement({ accountId: acc.accountId, content: csvText });
const alerts = await engine.evaluateAlerts();
const view = engine.getDashboard();
```
รายละเอียดทั้งหมดอยู่ใน [API-CONTRACT.md](API-CONTRACT.md)
