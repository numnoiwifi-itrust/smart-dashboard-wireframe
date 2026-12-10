# Smartphone Companion APK (prototype, test build)

แหล่งโค้ด: `smart-toll/companion-android/` (Java, ไม่มี Kotlin/AndroidX) · Engine JS เดียวกับ `smart-toll/src` คัดลอกเข้า assets ตอน Build
Build: `cd smart-toll/companion-android && gradle assembleDebug` (ต้องมี Android SDK platform 35 + build-tools 35) → `app/build/outputs/apk/debug/app-debug.apk`
Dependency ภายนอก 1 ตัว: `com.google.zxing:core` (วาด QR บนกล่อง, pure Java)

## โครงสร้าง
| ส่วน | ไฟล์ | หน้าที่ |
|---|---|---|
| WebView host | `MainActivity.java` | เสิร์ฟ UI จาก assets ที่ `https://appassets.androidplatform.net` (secure context, บล็อกการโหลดภายนอก), JS bridge `DashXHost`, Deep link จับคู่, Share intent, Network callback |
| Notification gate 1 | `TollNotificationListener.java` | กรอง package ในเครื่องก่อนอ่านเนื้อหา, ทิ้ง OTP, เก็บคิวเข้ารหัส (สูงสุด 200) จนเปิดแอป |
| Secrets | `SecretStore.java` | AES-256-GCM ด้วยกุญแจใน Android Keystore (pairing secret, storage key, คิวแจ้งเตือน) |
| LAN | `BoxServer.java`, `BoxClient.java`, `Lan.java` | กล่องรับ `POST /companion` เฉพาะ IP ภายใน, ≤300 KB; มือถือส่งเฉพาะ IPv4 ภายใน |
| QR | `Qr.java` | SVG QR ของลิงก์ `dashxcompanion://pair#…` |
| UI + logic | `assets/web/app.js` | บทบาทมือถือ/กล่อง, `PhoneAgent`, `PairingHub`, Smart Statement Engine, รายงานทดสอบ |

## ลำดับการทำงาน
1. กล่องสร้าง offer (secret 32 ไบต์, deviceId, ที่อยู่ LAN, หมดอายุ 10 นาที) → QR
2. มือถือสแกน → Deep link → เก็บลิงก์ใน Keystore → ส่ง hello ที่เข้ารหัส
3. กล่องถอดรหัสได้ = มือถือเห็น QR จริง → "รออนุมัติ" → เจ้าของกดอนุมัติบนกล่อง
4. แจ้งเตือนแอปทางการ → คิวเข้ารหัส → เปิดแอป → Parse บนมือถือ → คิวส่ง (offline-safe) → กล่อง → Engine (dedup)

## สิ่งที่ตั้งใจไม่ทำ
- ไม่มี Backend/Cloud, ไม่เปิดพอร์ตสู่อินเทอร์เน็ต, ไม่แก้ Firewall (Server ของกล่องเปิดเฉพาะตอนเจ้าของกด "เริ่มรับข้อมูล" และผูกกับ IP ภายในเท่านั้น)
- ไม่มี Boot receiver / WorkManager / Scheduled task: ทำงานเมื่อเปิดแอปหรือเมื่อเครือข่ายกลับมาขณะแอปเปิดอยู่
- ไม่ขอ READ_SMS / RECEIVE_SMS / Location / Contacts
- ไม่มีการเติมเงินหรือชำระเงิน
