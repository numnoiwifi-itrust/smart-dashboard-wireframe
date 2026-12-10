# Smart Toll UI Mockup — ผลการทดสอบ (Phase 4)

วันที่ 2026-12-10 · Playwright + Chromium 158 (headless) · viewport 1672×941 · ใช้ข้อมูลจำลองและไฟล์สมมติทั้งหมด

**UI E2E: 42 ผ่าน / 0 ไม่ผ่าน** (ข้อ 1–39 มาจาก Phase 3 · ข้อ 40–42 เพิ่มใน Phase 4: Chip สถานะการเชื่อมต่อ และการนำเข้า PDF ของ EXAT ในเบราว์เซอร์และ WebView)

> การทดสอบกับ PDF จริงของเจ้าของบัญชีรันแยกในเครื่องด้วย `REAL_EXAT_PDF=<ไฟล์> node ui-mockup/test/ui-e2e.mjs` ผลคือ **ผ่าน: อ่านได้ 16/16 แถวและการตรวจครบถ้วน** การรันนี้ไม่บันทึกค่าใดและไม่ถ่าย Screenshot ดู docs/phase4/TEST-REPORT-PHASE4.md

| # | รายการ | ผล | รายละเอียด |
|---|---|---|---|
| 1 | layout 1672×941 light/normal | ผ่าน | light/normal: 1672×941, 60/40 (60.0%), cards 274px ×3, official logos loaded |
| 2 | layout 1672×941 light/low-balance | ผ่าน | light/low-balance: 1672×941, 60/40 (60.0%), cards 274px ×3, official logos loaded |
| 3 | layout 1672×941 light/outstanding | ผ่าน | light/outstanding: 1672×941, 60/40 (60.0%), cards 274px ×3, official logos loaded |
| 4 | layout 1672×941 light/due-soon | ผ่าน | light/due-soon: 1672×941, 60/40 (60.0%), cards 274px ×3, official logos loaded |
| 5 | layout 1672×941 light/overdue | ผ่าน | light/overdue: 1672×941, 60/40 (60.0%), cards 274px ×3, official logos loaded |
| 6 | layout 1672×941 light/stale | ผ่าน | light/stale: 1672×941, 60/40 (60.0%), cards 274px ×3, official logos loaded |
| 7 | layout 1672×941 light/all | ผ่าน | light/all: 1672×941, 60/40 (60.0%), cards 274px ×3, official logos loaded |
| 8 | layout 1672×941 dark/normal | ผ่าน | dark/normal: 1672×941, 60/40 (60.0%), cards 274px ×3, official logos loaded |
| 9 | layout 1672×941 dark/low-balance | ผ่าน | dark/low-balance: 1672×941, 60/40 (60.0%), cards 274px ×3, official logos loaded |
| 10 | layout 1672×941 dark/outstanding | ผ่าน | dark/outstanding: 1672×941, 60/40 (60.0%), cards 274px ×3, official logos loaded |
| 11 | layout 1672×941 dark/due-soon | ผ่าน | dark/due-soon: 1672×941, 60/40 (60.0%), cards 274px ×3, official logos loaded |
| 12 | layout 1672×941 dark/overdue | ผ่าน | dark/overdue: 1672×941, 60/40 (60.0%), cards 274px ×3, official logos loaded |
| 13 | layout 1672×941 dark/stale | ผ่าน | dark/stale: 1672×941, 60/40 (60.0%), cards 274px ×3, official logos loaded |
| 14 | layout 1672×941 dark/all | ผ่าน | dark/all: 1672×941, 60/40 (60.0%), cards 274px ×3, official logos loaded |
| 15 | scenario low-balance: Easy Pass & M-Pass flagged low | ผ่าน | EP 85 < 100, MP 150 < 200, EP total 1,325.00 |
| 16 | scenario outstanding: M-Flow 2 items 55.00 not yet due | ผ่าน |  |
| 17 | scenario due-soon: D-1 (hours) and D-3 shown, critical notification | ผ่าน |  |
| 18 | scenario overdue: overdue chip + critical notification | ผ่าน |  |
| 19 | scenario stale: "ข้อมูลไม่อัปเดต" status + stale-sync notification | ผ่าน |  |
| 20 | expense period tabs (day/week/month/year/lifetime) switch totals | ผ่าน | day 0.00, week 160.00, month 760.00, year 4,460.00, lifetime 4,460.00 |
| 21 | notification: click marks read, decrements bell badge, opens drawer | ผ่าน | badge 7 → 6 |
| 22 | notification filter "ยังไม่อ่าน" + "อ่านทั้งหมด" | ผ่าน |  |
| 23 | detail drawer Easy Pass: overview/history/expense/import tabs | ผ่าน | 71 tx, 10 top-ups |
| 24 | statement import (sample, simulated): 3 inserted, re-import = 3 duplicates | ผ่าน |  |
| 25 | M-Flow: mark paid (record only, no payment) clears selected bills | ผ่าน | 5 → 4 → 0 open bills (2 plates) |
| 26 | settings: invalid threshold shows error, nothing saved | ผ่าน |  |
| 27 | settings: raise Easy Pass threshold to 1300 → OBU card 1,240 also becomes low + new notification | ผ่าน | notifications 8 → 9 |
| 28 | settings: disable M-Pass alerts → M-Pass low alert suppressed after rebuild | ผ่าน |  |
| 29 | settings persist across reload (localStorage) and "ค่าเริ่มต้น" restores defaults | ผ่าน |  |
| 30 | Developer Test Panel: opens from toolbar, switches scenario, closes with Escape | ผ่าน |  |
| 31 | logos keep original colours: white plate and no filter in Light and Dark | ผ่าน | light + dark: plate #fff, filter none, no global invert |
| 32 | theme Auto follows the system colour scheme | ผ่าน | system dark → dark, system light → light |
| 33 | theme toggle buttons switch data-appearance (light/dark) | ผ่าน |  |
| 34 | dark mode drawer + settings screenshots | ผ่าน |  |
| 35 | WCAG AA text contrast (ink & muted on solid surface) light + dark | ผ่าน | light: ink 11.4 muted 5.1 accent 5.2 warn 4.5 crit 5.0 / dark: ink 14.5 muted 8.2 accent 8.4 warn 7.1 crit 5.5 |
| 36 | no console errors / no external network requests (ES-module build) | ผ่าน |  |
| 37 | number animation 800 ms ease-out then settles on exact value | ผ่าน | mid-frame 1,325.00 → final 1,325.00 |
| 38 | standalone file:// loads, renders 3 cards, no errors, no network | ผ่าน | 71 history rows |
| 39 | WebView UA + touch, landscape 1672×941: loads standalone, tap interactions work | ผ่าน | webview/due-soon: 1672×941, 60/40 (60.0%), cards 274px ×3, official logos loaded; dueSoonDays saved [5,3,1] |
| 40 | connection chip on all three cards (mock mode: no live channel, provider approval pending) | ผ่าน | easypass, mpass, mflow; phase4/conn: 1672×941, 60/40 (60.0%), cards 274px ×3, official logos loaded |
| 41 | EXAT usage-report PDF import in browser (DecompressionStream): 4/4 rows, checks pass, isolated from mock data | ผ่าน | rows 4/4, balance 1,234.50, mock dashboard unchanged |
| 42 | EXAT PDF import in WebView-like profile (dark) + non-PDF rejected | ผ่าน | synthetic PDF read; invalid file rejected with reason |
