# Security Report — Phase 6

## Protected GAC Engine: ตรวจก่อนและหลัง
| ตรวจ | ผล |
|---|---|
| ไฟล์ที่เกี่ยวข้อง (ชื่อมี gac/auth/session/token/vehicle/firebase/cloud นอก `smart-toll/`) | 37 ไฟล์ รวม `vehicle-cloud/**` |
| Hash รวมที่ base `fed08b3` (ก่อนเริ่ม) | `aeaf619c…536d6a` |
| Hash รวมใน working tree (หลังเสร็จ) | `aeaf619c…536d6a` — **ตรงกัน** |
| `git diff HEAD -- . ':!smart-toll'` | 0 ไฟล์ |
| ไฟล์ใหม่นอก `smart-toll/` | 0 |

## ข้อห้าม → การปฏิบัติ
| ข้อห้าม | การปฏิบัติ |
|---|---|
| ห้ามแก้ PWA / Hybrid หลักของทีม 1 | Companion เป็นแอปแยก (package `th.dashx.smarttoll.companion.test`) ใน `smart-toll/companion-android/`; ตัวอย่าง Hybrid เป็นเอกสารเท่านั้น |
| ห้ามข้าม CAPTCHA/OTP | ไม่มี Login อัตโนมัติ; OTP ถูกทิ้งทั้งฝั่ง Native และ JS |
| ห้ามเผยแพร่ข้อมูลส่วนบุคคล | Fixture สมมติ; ไฟล์จริงอยู่นอก repo; สแกนค่าจริง = 0; รายงานทดสอบในแอปไม่มีเลขบัตร/ทะเบียน/ชื่อ/ข้อความ |
| ห้ามเปิด Public Backend / Firewall | ไม่มี Backend; Box server ผูก IP ภายในเท่านั้น, รับเฉพาะ peer ภายใน, เปิดเมื่อเจ้าของกด; ไม่มี port forwarding; relay ปิด |
| ห้ามเปิด Dispatcher / Scheduled Task | ไม่มี WorkManager, AlarmManager, Boot receiver, setInterval; ทำงานเมื่อเปิดแอป/เครือข่ายกลับมา |
| ห้ามเติมเงิน/ชำระเงินอัตโนมัติ | ไม่มีโค้ดชำระเงิน |
| ห้าม Merge เข้า Main / Commit Phase 6 โดยไม่อนุมัติ | งานอยู่ใน Local เท่านั้น |

## การออกแบบความปลอดภัยของ Companion
- Pairing: secret 32 ไบต์แบบสุ่ม ต่อมือถือ 1 เครื่อง, HKDF-SHA256 → AES-256-GCM, QR หมดอายุ 10 นาที, ใช้ได้ครั้งเดียว (มือถือเครื่องที่ 2 ได้ `replayed`), เจ้าของต้องอนุมัติบนกล่องก่อนบันทึกข้อมูล, ลบได้ทันที (secret ถูกลบ)
- Replay: sequence ต่อเครื่อง เก็บถาวรทั้งสองฝั่ง; ข้อความเก่ากว่า 24 ชม. ถูกปฏิเสธ
- Secrets: Android Keystore (AES-GCM) — pairing link, storage key, คิวแจ้งเตือน; ข้อมูลแอปไม่ถูก backup ขึ้นคลาวด์ (`allowBackup=false`, data extraction rules)
- Storage: ข้อมูลค่าผ่านทางใน WebView เข้ารหัสด้วย `EncryptedStorage` (กุญแจจาก Keystore)
- WebView: โหลดเฉพาะ assets ของแอป, บล็อก URL ภายนอก, ปิด file/content access, CSP `default-src 'self'`
- สิทธิ์ Android: INTERNET, ACCESS_NETWORK_STATE เท่านั้น + Notification access ที่เจ้าของเปิดเอง
- Cleartext HTTP บน LAN: payload เข้ารหัส end-to-end อยู่แล้ว; โค้ดปฏิเสธที่อยู่สาธารณะ (lint เตือน `InsecureBaseConfiguration` ซึ่งรับทราบ)

## ความเสี่ยงที่เหลือ
- ผู้ที่ถ่ายภาพ QR ได้ภายใน 10 นาทีและสแกนก่อนเจ้าของ จะเข้าสถานะ "รออนุมัติ" ได้ — แต่ข้อมูลไม่ถูกบันทึกจนเจ้าของอนุมัติ และเจ้าของเห็น deviceId บนหน้าจอ
- Debug-signed APK ใช้ทดสอบเท่านั้น

## Finding from emulator r3 (2026-12-10): copied pairing QR could impersonate the paired phone - FIXED in r4
Cause: after the claim, the Box still used the key derived from the QR secret alone, and checked seq before
authentication. Fix: ECDH P-256 key binding (QR carries the Box public key, phone sends its own); Box keeps only
the bound device key and deletes the QR secret + private key at claim; authentication before seq/age checks.
Regression test: `one-time offer` test retries a copied QR 5 times, all `rejected`, nothing stored.
Residual: whoever scans the QR FIRST within its 10 minutes claims it; the owner must check the phone on the
Box approval screen (unchanged).
