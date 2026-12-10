# Real Device Test Report — Phase 6

**สถานะ: ยังไม่ได้ทดสอบบนอุปกรณ์จริง** (10 ธ.ค. 2569)

สภาพแวดล้อมของทีม 2 ไม่มีอุปกรณ์ Android จริงและไม่มี KVM สำหรับ Emulator จึงยังไม่มีผลจากอุปกรณ์จริงในรายงานนี้ ทีม 2 จะไม่รายงานผลอุปกรณ์จริงที่ไม่ได้ทดสอบ

## สิ่งที่ยืนยันแล้วโดยไม่ใช้อุปกรณ์จริง
| รายการ | วิธี | ผล |
|---|---|---|
| Build APK | Gradle 8.14.3 + AGP 8.13.2, compileSdk/targetSdk 35, minSdk 26 | สำเร็จ (debug-signed) |
| Android Lint | `lintDebug` | 0 errors, 6 warnings (ดู KNOWN-ISSUES) |
| Manifest | `aapt2 dump badging` | ไม่มีสิทธิ์ SMS/Contacts/Location; มี LEANBACK launcher สำหรับ Box |
| Web UI + Engine ใน APK | Chromium + mock native host (กล่อง + มือถือ) | 12/12 |
| JS Companion logic | node:test | 8/8 |

## ผลจากอุปกรณ์จริง (เติมเมื่อได้รับรายงานจากเจ้าของ)
| หมวด (ตาม REAL-DEVICE-TEST-PLAN) | มือถือ | Android Box |
|---|---|---|
| 1 บทบาท | — | — |
| 2 Pairing | — | — |
| 3 Notification Listener | — | n/a |
| 4 Share Intent | — | — |
| 5 Offline / Reconnect / Dedup | — | — |
| 6 Restart | — | — |
| Android version / WebView | — | — |

## Emulator run 2026-12-10 (owner PC, Android 16 / WebView 133, APK r2)

Run one emulator at a time with an exclusive lock; Codex was not using an emulator. Full report, 37 screenshots,
in-app JSON and filtered logcat are kept on the owner's machine (`emulator-results/`), not in git.

| Area | Phone | Box 16:9 | Box 16:10 |
|---|---|---|---|
| App start (r2) | FAIL: compat gate | FAIL: compat gate | FAIL: compat gate |
| Notification access settings, grant/revoke | PASS | - | - |
| Allowlist drops non-official + OTP texts (3/3) | PASS | - | - |
| Share Intent text / CSV / multiple files | PASS | - | - |
| Duplicate file / overlapping rows | PASS | - | - |
| Invalid / public-IP pairing link rejected | PASS | - | - |
| Box role, consent, receive on 47321, QR | - | PASS | PASS |
| Layout fits screen | header under status bar | PASS | PASS |
| Forged envelope rejected (unknown-device, rejected) | - | PASS | PASS |
| Close/reopen + reboot keeps data, Box resumes receiving | PASS | PASS | PASS |

Function rows were run with the faulty check bypassed through DevTools on the test build (loopback only); the APK was not modified.

Bug found (r2): `compat.js` probed syntax with `new Function()`, which the page CSP (`script-src 'self'`) forbids,
so the warning showed on every WebView. Fixed in **r3**: no eval; checks Chromium >=103 + `deflate-raw` + WebCrypto,
plus a watchdog (`window.__dashxStarted`) for a module that fails to load. Also in r3: edge-to-edge insets
(header no longer under the status bar on Android 15+) and Thai text for pairing/sync errors.
Verified in Chromium: modern UA starts with no CSP errors; Chrome/66 UA shows the warning.

Not yet tested: Phone<->Box pairing and transfer (needs two emulators at once, not approved yet), notifications
from the official apps (not installed on emulator), real Android TV image / D-pad.

## Emulator run r3 (2026-12-10, owner PC, two emulators at once approved by owner)

Overall: **FAIL (1 security issue)**, everything else PASS. Lock held throughout; both emulators shut down and lock released afterwards; no other emulator appeared.

- Single device (Phone, Box 16:9, Box 16:10): app starts with no bypass, header clear of status bar, regression PASS.
- Phone + Box together (host loopback redirect only, no firewall change): pairing with owner approval, nothing stored before approval, records + latest balance with time, duplicates blocked on both sides, offline -> reconnect delivers all, app restart + reboot on both sides keep the queue, 20 records in ~2.5 s, revoke cuts the phone off: **PASS**.
- **FAIL (security):** a used QR on a second phone was refused at first, but after 1-2 retries (seq overtaking) the Box accepted it as the paired phone and stored a forged toll.
- Other defects: expired link replaced the current pairing and showed "paired"; Box listened on one IP and lost the phone after reboot moved it to wlan0; phone did not retry on its own when the Box came back; phone still showed "paired" after revoke and one queued record was lost on re-pair; "offline" and atob errors not in Thai.
- CPU/RAM (host 31.8 GB): host 20.0-20.6 GB with one emulator, 22.1-24.2 GB with two; each emulator 3.4-4.2 GB; emulator CPU ~15 % boot, 0-1.6 % idle, 0.2-0.8 % sending, up to 8.3 % reconnect.

### Fixed in r4 (APK sha256 0e7ae1bf…d92370), needs an emulator re-run
- Pairing link v2: the QR carries the Box's one-time ECDH P-256 public key; the phone sends its own public key with the hello; the device key = HKDF(ECDH, salt = QR secret). On the first valid hello the Box keeps only the device key and deletes the QR secret and its private key, so a copied QR can neither send nor read. v1 links are refused (test builds must re-pair).
- Receiver authenticates before checking seq/age, so unauthenticated senders always get `rejected` (no seq oracle).
- Phone: expired/garbage link is refused without touching the current pairing; the same QR again is a no-op; revoke shows "กล่องยกเลิกการจับคู่แล้ว"; pending records move to the new pairing; foreground retry every 15 s while the app is open (no OS scheduled job); Thai text for offline/invalid link.
- Box server listens on all interfaces, still accepts only private LAN peers.
- npm test 132/132 (new tests: copied-QR retry x5 rejected; expired link / revoke / queue carry-over), companion web 12/12, phase5 Chromium PASS, lint 0 errors.
- Still open: if the Box's LAN IP changes (new DHCP lease), the phone keeps the old address from the QR -> re-scan the QR.

## Emulator run r4 (2026-12-10, APK 0e7ae1bf…d92370) — **PASS**
- Single device (Phone, Box 16:9, Box 16:10): starts without bypass, header clear, Box listens on all interfaces, restart/reboot keep data, 5 bad-link kinds (no #, public address, no secret, garbage, v1 link from r3) all shown in Thai: PASS.
- Phone + Box together: copied QR from a second phone with its own key, 1 pair + 8 sends, all `rejected`, no new device, no forged record, genuine phone keeps sending: PASS. Garbage/expired/same-QR links keep the pairing: PASS. Box reboot resumes receiving without owner action: PASS. Box offline -> back: phone sent 3 pending items on its own within 13 s: PASS. Revoke: phone shows revoked text, queue survives restart and is delivered after re-pair + approval: PASS. Thai offline text: PASS.
- Regression from r3: pairing + approval (nothing stored before), records + latest balance with time, duplicates, phone reboot with queue, 20 records burst: PASS.
- CPU/RAM: host 19.9-20.4 GB (one emulator), 22.4-24.7 GB (two); each emulator 3.4-4.1 GB; emulator CPU ~15 % boot, 0-0.8 % idle, up to 4 % for a 20-record burst; the 15 s retry timer did not raise idle CPU.
- Screenshot hygiene: 3 screenshots showed an (expired, unused) QR after the retry re-render; they were masked and re-checked; logs/JSON contain no pairing link or secret.
- Lock released 12:52 (UTC+7); no firewall change, Codex and existing AVDs untouched.
