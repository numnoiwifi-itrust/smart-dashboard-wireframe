# Universal Toll Engine — Phase 3 Architecture

Engine `0.3.0-phase3` · ไม่มี dependency · ไม่มี network และไม่มี timer ภายใน Engine · Phase 1/2 API เดิมยังใช้ได้ทั้งหมด

```
                         Dash X host (PWA / Hybrid Android / Smartphone)
        ┌──────────────────────────────────────────────────────────────────────────┐
        │ Integration Contract v3 (src/integrations/dashx-v3.js)                    │
        │  Smart Toll · Smart Expenses · Smart Trip · Notification Center · Home    │
        │  bridgeMessage() ⇄ Android / smartphone JS bridge                          │
        └───────────────▲──────────────────────────────────────────────────────────┘
                        │ read-only view models
┌───────────────────────┴───────────────────────────────────────────────────────────┐
│ TollEngine (Phase 1/2 core: store, dedup, alerts, expenses, trips, notifications)  │
│   SyncManager (connect / session / retry / status)                                 │
│   SyncOrchestrator (Phase 3: isolation, circuit breaker, refresh plan, data state) │
└──────▲──────────────────────────▲──────────────────────────▲──────────────────────┘
       │                          │                          │
 EasyPassProvider           MPassProvider              MFlowProvider        (src/phase3/providers.js)
       │ createConnector(channel, authorizations, bridge/transport)
       ├─ official-api ........ PartnerApiConnector (OAuth2 + PKCE, GET only)        ← needs provider authorization
       ├─ authorized-account .. AuthorizedAccountConnector + host AccountBridge      ← needs provider authorization
       ├─ statement-import .... engine.importStatement (per-provider CSV profile)
       ├─ manual-entry ........ engine.manual / addOutstanding / recordBalance
       └─ mock ................ MockConnector (mock mode only)
       anything not authorized → UnavailableConnector (never breaks the other providers)
```

## องค์ประกอบใหม่ใน Phase 3

| โมดูล | หน้าที่ |
|---|---|
| `phase3/channels.js` | `Channel`, `ChannelState`, `AuthorizationRegister` และ `checkAuthorization()` หนังสืออนุญาตต้องระบุผู้ให้บริการ ช่องทาง ผู้อนุมัติ เลขอ้างอิง และ scope `read` ถ้ามี scope ที่ใช้จ่ายเงินจะถูกปฏิเสธเสมอ และหมดอายุตามวันที่กำหนด |
| `phase3/providers.js` | `EasyPassProvider`, `MPassProvider`, `MFlowProvider` กำหนดชนิดข้อมูล สถานะของช่องทาง `normalizeSnapshot()` (แปลง export → Provider Snapshot v1) `createConnector()` และ `refreshPolicy` |
| `phase3/authorized-account.js` | `AuthorizedAccountConnector` ให้เจ้าของล็อกอิน กรอก CAPTCHA และ OTP เองบนหน้าผู้ให้บริการผ่าน AccountBridge ของแพลตฟอร์ม Engine ได้เพียง session handle แบบทึบ ถ้า session หมดอายุต้องล็อกอินใหม่ (ไม่มีการล็อกอินเงียบ) bridge ที่มีเมธอดจ่ายเงินหรือกรอกฟอร์มอัตโนมัติจะถูกปฏิเสธ export ที่มีฟิลด์รหัสผ่าน/OTP/token/cookie จะถูกปฏิเสธทั้งชุด |
| `phase3/sync-orchestrator.js` | sync แต่ละ Provider แยกกันแบบขนาน (`Promise.allSettled`) แม้ connector มี bug ก็ถูกจำกัดอยู่ใน Provider นั้น มี circuit breaker (ล้ม 3 ครั้ง → พัก 30 นาที) `planRefresh()` วางแผนตาม min interval และ max ต่อวัน โดยไม่รันอะไรเอง `providerView()` บอก data state (live / stale / offline-cache / user-provided / mock / no-data) และ `provenanceOf()` บอกที่มาของข้อมูล |
| `integrations/dashx-v3.js` | Integration Contract v3 (ดู INTEGRATION-CONTRACT-v3.md) |

## Account & Session

- ผูกได้หลายบัญชีต่อ Provider หลายบัตร/OBU ต่อบัญชี และหลายทะเบียนต่อบัญชี M-Flow (ใช้ `linkVehicle` เดิม)
- Session (handle หรือ token) เก็บใน `SecretStore` เท่านั้น ไม่อยู่ใน Toll Store, snapshot, log หรือ error (มีเทสต์ยืนยัน)
- SecretStore ตามแพลตฟอร์ม: Android Keystore / EncryptedSharedPreferences, iOS Keychain ส่วน PWA ไม่เก็บ session
- สถานะ session: `connected` → หมดอายุ → `session-expired` (ข้อมูลเดิมยังแสดง) → เจ้าของล็อกอินใหม่ → `connected`

## Data Synchronization

- Manual: `orchestrator.syncProvider(id)` หรือ `syncAll()`
- Auto refresh: มีแค่แผน (`planRefresh`) Easy Pass/M-Pass ทุก 6 ชม. สูงสุด 4 ครั้ง/วัน ส่วน M-Flow ทุก 12 ชม. สูงสุด 2 ครั้ง/วัน การตั้งเวลาจริงต้องรอเจ้าของโครงการอนุมัติ (ข้อห้าม: ห้ามสร้าง Scheduled Task)
- Last Sync Time: `getLastSync` / `freshness`
- Offline cache: Toll Store เก็บข้อมูลล่าสุดในเครื่อง ถ้าเชื่อมต่อไม่ได้จะแสดงข้อมูลเดิมพร้อมสถานะ `offline-cache` และถ้าเก่าเกิน `staleSyncDays` จะเป็น `stale` และส่งแจ้งเตือน
- Dedup: ใช้ `providerTxId` ก่อน ถ้าไม่มีใช้ content key ส่วน M-Flow ใช้ทะเบียน+ด่าน+เวลา และ billId กรณี Easy Pass Plus จ่ายช่อง M-Flow รายการ M-Flow จะถูกปิดด้วยรายการบัตร (นับครั้งเดียว)
- แยกที่มาของข้อมูลทุกรายการ (`source`: api / statement / manual / mock / trip-inferred) โหมด live ปฏิเสธข้อมูล mock และโหมด mock ปฏิเสธ connector จริง
