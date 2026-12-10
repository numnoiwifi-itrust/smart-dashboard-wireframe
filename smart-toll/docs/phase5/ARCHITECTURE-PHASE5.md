# Architecture — Phase 5

```
 ช่องทางเข้า (เจ้าของเป็นผู้ให้ข้อมูล)              Smart Statement Engine                    Engine (Phase 1–4)
 ──────────────────────────────────               ───────────────────────                   ─────────────────
 เลือกไฟล์หลายไฟล์ (PWA / Android)  ─┐            1 sniffFormat: pdf/xlsx/eml/csv/html/text
 แชร์จากแอปอื่น (ShareImporter)     ─┤──files──►  2 classifyText: provider + DocType          addTransaction (dedup แถว)
 Smart Inbox (โฟลเดอร์ที่เลือก)      ─┤            3 SHA-256 → duplicate-file ?                recordBalance
 อีเมล .eml (ไฟล์แนบ → วนกลับข้อ 1) ─┘            4 resolve account (เลขบัตร / บัญชีเดียว)    addOutstanding (M-Flow)
                                                    5 dispatch → parser เฉพาะชนิด  ─────────►   importStatement (CSV)
                                                    6 provisional → preview → owner confirm
                                                    7 ledger: history / coverage / failed
 การแจ้งเตือนแอปทางการ ─► NotificationAccessManager (allowlist, OTP drop) ─► Ingestor (review queue) ─► Engine
 มือถือ ─► CompanionOutbox ──(AES-GCM, backoff)──► CompanionHub ─► SmartTollSyncEngine.ingestCompanion ─► Engine
 UI ◄── DataSourceManager (ยอด + asOf + status + isCurrent) ◄── Engine
```

## โมดูลใหม่ (`src/phase5/`)

| ไฟล์ | หน้าที่ |
|---|---|
| `statement-engine.js` | `SmartStatementEngine`, `ImportStatus` |
| `classifier.js` | ตรวจรูปแบบไฟล์/ผู้ให้บริการ/ชนิดเอกสาร, `readDocument` |
| `zip.js`, `xlsx.js` | อ่าน XLSX แบบไม่มี dependency |
| `mail.js` | อ่าน MIME (multipart ซ้อน, base64, QP, RFC 2047) |
| `parsers/provisional.js` | M-Pass / M-Flow แบบชั่วคราว |
| `share.js` | Web Share Target + Android share payload |
| `smart-inbox.js` | โฟลเดอร์ที่ผู้ใช้เลือก (File System Access / SAF) |
| `notification-access.js` | Allowlist + เปิด/ปิด + แยก verified/incomplete |
| `companion-sync.js` | Offline queue, backoff, ack, หลายเครื่อง, relay (ปิด) |
| `data-source-manager.js` | เลือกยอดตามความสด/ความน่าเชื่อถือ/สิทธิ์ พร้อมเวลา |

ลำดับความน่าเชื่อถือ: Official API > Authorized Account > Statement > Email > Notification > Manual > Local Cache
เลือกค่าที่ใหม่ที่สุดก่อน ถ้าห่างกันไม่เกิน 10 นาที ใช้แหล่งที่น่าเชื่อถือกว่า และใช้เฉพาะแหล่งที่เจ้าของเปิดไว้
