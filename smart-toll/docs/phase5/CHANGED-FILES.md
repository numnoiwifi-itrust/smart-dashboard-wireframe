# Changed files — Phase 5 (ทั้งหมดอยู่ใน `smart-toll/`)

## ใหม่
- `src/phase5/` — statement-engine.js, classifier.js, zip.js, xlsx.js, mail.js, parsers/provisional.js, share.js, smart-inbox.js, notification-access.js, companion-sync.js, data-source-manager.js
- `test/phase5.test.js`, `test/office-fixture.js`, `test/browser/phase5-browser.mjs`
- `fixtures/phase5/` — mpass-statement.synthetic.txt, mflow-bill.synthetic.txt, README.md (ข้อมูลสมมติ)
- `starter-kit/` — API-PHASE5.md, INSTALL.md, MIGRATION.md, quickstart-phase5.mjs, share-target-sw.js
- `docs/phase5/` — README, RESEARCH-PHASE5, ARCHITECTURE-PHASE5, TEST-REPORT-PHASE5, SECURITY-PRIVACY-PHASE5, KNOWN-ISSUES-PHASE5, CHANGED-FILES

## แก้ไข
- `src/index.js` — export Phase 5
- `src/engine.js` — `ENGINE_VERSION = '0.5.0-phase5'` (บรรทัดเดียว)
- `package.json` — version, description, script `smoke:phase5`
- `test/phase3.test.js` — บรรทัดตรวจเวอร์ชัน
- `starter-kit/README.md`, `starter-kit/ANDROID-HOST.md` — เพิ่มส่วน Phase 5

## ไม่ได้แตะ
PWA (ไฟล์นอก `smart-toll/`), Hybrid/Native Android, Protected GAC Engine, GAC Login/Auth/Session/Token, Vehicle Cloud, Google/Firebase Auth, UI mockup
