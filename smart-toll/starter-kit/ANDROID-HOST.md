# Android Host / Smartphone Companion: สิ่งที่ฝั่ง Native ต้องทำ

เอกสารนี้เป็นสเปกสำหรับทีม 1 ทีม 2 **ไม่ได้แก้ไข Native Android Core** โค้ด Kotlin ด้านล่างเป็นโครงร่างเพื่ออธิบายสเปกเท่านั้น และยังไม่ได้ Build หรือทดสอบบนอุปกรณ์จริง

## 1. รับไฟล์ PDF หรือข้อความที่ผู้ใช้แชร์เข้ามา (ใช้งานได้ทันที ไม่ต้องขอสิทธิ์พิเศษ)

- เพิ่ม Intent filter สำหรับ `ACTION_SEND` ชนิด `application/pdf` และ `text/plain` เพื่อให้ผู้ใช้กด "แชร์ไปที่ Dash X" จาก EXAT E-Service, แอปไฟล์ หรือ SMS ได้
- อ่านไบต์ของไฟล์แล้วส่งเข้า WebView ทาง Bridge จากนั้นเรียก `importExatUsageReport({ accountId, pdf })` ภายในหน้าเว็บ
- ไม่ต้องอัปโหลดไฟล์ไปที่ใด เพราะ Engine อ่าน PDF ได้ในเครื่อง (ต้องใช้ WebView 111 ขึ้นไปซึ่งรองรับ `DecompressionStream`)

## 2. Notification Listener (ต้องได้รับความยินยอมอย่างชัดเจน)

ขั้นตอน
1. แสดงหน้าคำอธิบายว่าจะอ่านเฉพาะการแจ้งเตือนจากแอปผู้ให้บริการทางพิเศษ แล้วพาผู้ใช้ไปเปิดสิทธิ์ที่ `Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS`
2. เมื่อผู้ใช้เปิดสิทธิ์แล้ว ส่ง `notificationConsent = { grantedAt, scope: 'toll-provider-notifications' }` เข้า Engine
3. กรองที่ฝั่ง Native **ก่อน** ส่งเข้า WebView ให้ส่งเฉพาะแพ็กเกจที่อยู่ใน Allowlist ส่วนการแจ้งเตือนอื่นห้ามอ่าน เก็บ หรือส่งต่อ

| Provider | Package | สถานะ |
|---|---|---|
| Easy Pass (EXAT Portal) | `th.co.exat.android.exatportal` | ยืนยันจาก URL ของ Google Play แล้ว |
| M-Pass | ยังไม่ทราบ | ต้องตรวจบนเครื่องจริงแล้วเพิ่มผ่าน `extraSources` |
| M-Flow (MFlowThai) | ยังไม่ทราบ | เช่นเดียวกัน |
| LINE @mflowthai | `jp.naver.line.android` | อ่านเฉพาะแชตที่ชื่อ OA ตรงกับ M-Flow หากทำไม่ได้ให้ปิดช่องทางนี้ |

```kotlin
// โครงร่างเท่านั้น: ยังไม่ได้ Build หรือทดสอบ
class TollNotificationListener : NotificationListenerService() {
  private val allow = setOf("th.co.exat.android.exatportal" /* + ค่าที่ยืนยันแล้ว */)
  override fun onNotificationPosted(sbn: StatusBarNotification) {
    if (sbn.packageName !in allow) return                       // ไม่อ่านแอปอื่นเลย
    val ex = sbn.notification.extras
    val payload = JSONObject(mapOf(
      "packageName" to sbn.packageName,
      "channel" to "app",
      "title" to ex.getCharSequence(Notification.EXTRA_TITLE)?.toString(),
      "text" to ex.getCharSequence(Notification.EXTRA_TEXT)?.toString(),
      "postedAt" to Instant.ofEpochMilli(sbn.postTime).toString()))
    TollBridge.deliverNotification(payload)                    // -> WebView -> NotificationConnector.ingest([...])
  }
}
```

- ห้ามใช้ Accessibility Service อ่านหน้าจอแอปผู้ให้บริการ
- ห้ามอ่าน SMS ด้วย `READ_SMS` หรือ `RECEIVE_SMS` ให้ใช้วิธีแชร์ข้อความตามข้อ 1 แทน
- Engine จะทิ้งข้อความที่มี OTP หรือรหัสผ่านทันที และไม่เก็บข้อความดิบ แต่ฝั่ง Native ไม่ควรส่งข้อความเหล่านั้นเข้ามาตั้งแต่แรก
- ห้ามเขียนข้อความ Notification ลง Logcat

## 3. Smartphone Companion → Android Box

1. กล่องเรียก `createPairingOffer({ boxId })` แล้วแสดงเป็น QR ซึ่งหมดอายุใน 10 นาที
2. มือถือสแกน QR แล้วสร้าง `new CompanionSender({ offer, deviceId })`
3. ผู้ใช้กดยืนยันบนกล่อง แล้วเรียก `receiver.approveDevice(deviceId)`
4. มือถือ Parse Notification ในเครื่อง แล้วเรียก `sender.seal(records)` จากนั้นส่งผ่านลิงก์ในเครือข่ายท้องถิ่น (Wi-Fi Direct, LAN หรือ Bluetooth) ตามที่ทีม 1 เลือก
5. กล่องเรียก `receiver.open(envelope)` แล้วส่งต่อให้ `sync.ingestCompanion(opened)`

- เข้ารหัสด้วย AES-256-GCM โดยใช้กุญแจจาก HKDF ปฏิเสธข้อความซ้ำ (seq), ข้อความเกิน 24 ชั่วโมง, อุปกรณ์ที่ไม่ได้จับคู่ และ Payload ที่มีข้อความดิบหรือ Credential
- ไม่มี Server กลาง ห้ามเปิด Port สาธารณะหรือแก้ไข Firewall

## 4. Secure Storage

- Session ของช่องทาง Authorized Web (ถ้าในอนาคตได้รับอนุญาต) ต้องเก็บใน Android Keystore หรือ EncryptedSharedPreferences ผ่าน SecretStore ของ Engine
- Pairing secret ของ Companion ก็ต้องเก็บใน Keystore เช่นเดียวกัน
