# Universal Toll Data Connector + Synchronization Engine: สถาปัตยกรรม

```
                 ┌───────────── UniversalConnectorRegistry (ต่อ Provider) ─────────────┐
 Pull (Live)     │ OfficialAPIConnector → AuthorizedWebConnector → AndroidAppConnector │  เปิดเมื่อมีหนังสืออนุญาต
 Owner inputs    │ StatementConnector · EmailConnector · NotificationConnector · Manual│  ข้อมูลจริงจากเจ้าของบัญชี
 Dev only        │ MockConnector4 (ไม่ใช่ Fallback ของข้อมูลจริง)                       │
                 └───────────────┬─────────────────────────────────────────────────────┘
                                 │ parsers (PDF / รายการบัตร / Notification / Email) → Ingestor
                                 ▼
             TollEngine (Phase 1–3): dedup (+ near-match ข้ามช่องทาง), balances, outstanding, alerts
                                 │
          SmartTollSyncEngine: manualRefresh · refreshAll · autoRefreshPlan (วางแผนเท่านั้น) · statusOf · ingestCompanion
                                 │
           Contract 3.1: buildConnectionStatus · buildHomeWidget · buildSmartExpenses · buildNotificationFeed · bridge
```

## Connector

| Connector | ประเภท | เปิดใช้เมื่อ | ทำงานกับ |
|---|---|---|---|
| OfficialAPIConnector | Pull | `AuthorizationRegister` มีหนังสืออนุญาต scope read และติดตั้ง Partner config แล้ว | Phase 2 `PartnerApiConnector` (OAuth2 + PKCE) |
| AuthorizedWebConnector | Pull | มีหนังสืออนุญาต และ Host มี AccountBridge | Phase 3 `AuthorizedAccountConnector` (เจ้าของบัญชีกรอก CAPTCHA/OTP เอง) |
| AndroidAppConnector | Pull | แอปผู้ให้บริการเปิด Contract ให้ (ปัจจุบันไม่มี) | ทำได้เพียง `openOfficialApp()` และปฏิเสธ Bridge ที่มีเมธอดอ่านข้อมูลแอปอื่น |
| StatementConnector | Push | ไม่อยู่ในโหมด mock | `importStatement` (CSV/JSON), `importExatCardList`, `importExatUsageReport` (PDF หรือข้อความ) |
| NotificationConnector | Push | ผู้ใช้ให้ความยินยอม (`notificationConsent`) | `ingest(notifications)` |
| EmailConnector | Push | ไม่อยู่ในโหมด mock | `ingest(rawMessages)` |
| ManualConnector | Push | เปิดอยู่เสมอ | `addTransaction`, `recordBalance`, `addOutstanding` |
| MockConnector4 | Dev | ไม่อยู่ในโหมด live | `refresh()` สร้างข้อมูลที่มีป้ายจำลอง |

- เปิดหรือปิดแยกได้ทีละตัวด้วย `registry.setEnabled(provider, kind, bool)`
- `registry.plan(provider)` คืนค่า `{ primary, fallbacks, ownerInputs, unavailable[] }`
- `registry.refresh(provider)` ลองช่องทาง Pull ตามลำดับ หยุดเมื่อสำเร็จ และไม่ถอยไปใช้ Mock ถ้าล้มเหลวทั้งหมดจะคืน `needsOwnerInput`

## Synchronization Engine

| ความต้องการ | ที่อยู่ในโค้ด |
|---|---|
| Manual Refresh | `SmartTollSyncEngine.manualRefresh` / `refreshAll` (แยกกันทีละ Provider) |
| Auto Refresh | `autoRefreshPlan()` วางแผนเท่านั้น: Easy Pass และ M-Pass ทุก 6 ชั่วโมง สูงสุด 4 ครั้งต่อวัน, M-Flow ทุก 12 ชั่วโมง สูงสุด 2 ครั้งต่อวัน ไม่สร้าง Timer หรือ Scheduled Task |
| Last Sync Time / Freshness | `statusOf().lastSyncAt`, `ageMinutes`, `stale` |
| Session Management | Phase 2 SyncManager (ต่ออายุ Session, ไม่ Login ซ้ำเงียบๆ) |
| Secure Storage | SecretStore (Keystore บน Android) และ Storage แบบเข้ารหัส (Phase 1) |
| Offline Cache | Toll Store บันทึกลง Storage ทุกครั้งที่ Commit และสถานะ `cached` |
| Retry & Recovery | Backoff ของ Phase 2 และ Circuit Breaker ของ Phase 3 |
| Deduplication | `dedupKey`/`contentKey` + `#nearMatch` (Phase 4) + Digest ของข้อความ |
| Multi Account / OBU / Vehicle | บัญชี → บัตร (S/N, OBU 4 ตัวท้าย) → ทะเบียน |
| Data Source Identification | `source` ของทุก Record และ `provenanceOf()` |
| Data Status | live, cached, imported, manual, mock, unavailable |

## การเปลี่ยนแปลงใน Engine เดิม (เข้ากันได้กับของเดิม)

- `DataSource` เพิ่ม `notification` และ `email` ส่วน `SyncMethod` เพิ่มสองค่าเดียวกัน
- `SOURCE_RANK`: ใช้ตัดสินว่าช่องทางใดได้ใช้ข้อมูลของตัวเองเมื่อพบรายการซ้ำ (เดิมให้ Statement ชนะ Manual และ Mock อย่างเดียว)
- `#nearMatch`: เทียบรายการซ้ำแบบยืดหยุ่นเฉพาะเมื่อมีช่องทางที่เวลาไม่แม่นยำเข้ามาเกี่ยวข้อง (Notification, Email, Manual) รายการ Statement กับ Statement ยังเทียบแบบตรงทุกค่าเหมือนเดิม
- ในโหมด mock ปฏิเสธข้อมูลจาก `notification` และ `email` เช่นเดียวกับ `api`
- `ENGINE_VERSION` เป็น `0.4.0-phase4` และ `CONTRACT_VERSION` เป็น `3.1`
