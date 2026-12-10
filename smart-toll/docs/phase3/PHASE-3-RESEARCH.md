# Phase 3 Research Report — Live Data Integration R&D

วันที่ 10 ธันวาคม 2569 · ทีม 2 (Claude) · ต่อยอดจาก Phase 1 (2026-12-09) และ Phase 2

## สรุปผู้บริหาร

- **ยังไม่มีผู้ให้บริการรายใดเปิดช่องทางให้แอปภายนอกอ่านข้อมูลบัญชีได้อย่างเป็นทางการ** (ณ 10 ธ.ค. 2569) ทั้ง Easy Pass (กทพ.), M-Pass และ M-Flow (กรมทางหลวง)
- ช่องทางที่เจ้าของบัญชีใช้ได้มีแค่แอป/เว็บของผู้ให้บริการเอง และ Call Center ส่วนช่องทางพันธมิตรของ Easy Pass เป็นข้อตกลงส่วนตัวกับธนาคาร
- Open Data ของภาครัฐ (data.go.th / datagov.mot.go.th) มีเพียงตารางค่าผ่านทาง สถิติจราจร และที่ตั้งจุดบริการ **ไม่มีข้อมูลบัญชี บัตร หรือทะเบียนรถ**
- กรมทางหลวงย้ำ (มี.ค. 2569) ว่าช่องทางตรวจยอด M-Flow ที่เป็นทางการคือเว็บ mflowthai.com, แอป M-Flow และ LINE @mflowthai และ **ไม่มีนโยบายส่งลิงก์ทาง SMS** มิจฉาชีพใช้ชื่อ M-Flow หลอกถาม OTP และบัตรเครดิต Dash X จึงต้องไม่ส่งลิงก์ชำระเงินให้ผู้ใช้ และต้องเปิดเฉพาะโดเมนทางการเท่านั้น
- Easy Pass Plus ใช้ชำระช่อง M-Flow ได้ (ตัดจากบัตร Easy Pass) เคสนี้ทำให้รายการเดียวกันโผล่ทั้งใน Easy Pass และ M-Flow ซึ่ง Engine จัดการแล้ว (ดู Dedup)
- ข้อสรุปเหมือน Phase 1/2: ถ้าดึงข้อมูลจริงอัตโนมัติด้วยการ scrape หน้าเว็บสมาชิกหรือกรอก CAPTCHA/OTP แทนผู้ใช้ จะผิดข้อห้ามของ Project Owner และเงื่อนไขของผู้ให้บริการ **Phase 3 จึงสร้างช่องทางจริงให้พร้อมใช้ แต่เปิดได้ก็ต่อเมื่อมีหนังสืออนุญาตจากผู้ให้บริการเท่านั้น**

## สิ่งที่ตรวจสอบ

| หัวข้อ | Easy Pass (กทพ.) | M-Pass (ทล.) | M-Flow (ทล.) |
|---|---|---|---|
| Official public API / SDK | ไม่พบ | ไม่พบ | ไม่พบ |
| โปรแกรมพันธมิตร | มี แต่เป็นข้อตกลงส่วนตัว (ธนาคาร เช่น เติมเงินผ่านแอปธนาคาร) | ไม่พบประกาศ | ไม่พบประกาศ |
| ช่องทางของเจ้าของบัญชี | แอป EXAT Portal, เว็บ thaieasypass.com, 1543 | แอป M-Pass, thaim-pass.com, 1586 | mflowthai.com (ค้นด้วยทะเบียน), แอป M-Flow, LINE @mflowthai, 1586 กด 1 |
| Statement / Export | ผู้ใช้ดาวน์โหลดเองได้ (รูปแบบจริงยังไม่ได้รับตัวอย่าง) | มีในแอป (รูปแบบจริงยังไม่ได้รับตัวอย่าง) | ไม่พบ |
| Open Data | ตารางค่าผ่านทาง, จุดบริการ | ตารางค่าผ่านทาง Motorway | ไม่มีข้อมูลรายทะเบียน |
| เงื่อนไขสำคัญ | Easy Pass Plus จ่ายช่อง M-Flow ได้ | ใช้บัตร/OBU แบบเดียวกับ Easy Pass | ชำระภายใน 7 วัน เกินกำหนดค่าปรับ 10 เท่า + 200 บาท; ยอดอาจขึ้นช้า ~1 วัน; ครอบคลุม M9, M81 และมีแผนขยาย M7/M6 |

## ข้อเสนอการดำเนินการ (ต้องให้เจ้าของโครงการเป็นผู้ติดต่อ)

1. **กทพ. (Easy Pass, Priority 1)**: ขอช่องทางอ่านอย่างเดียวแบบ OAuth2 + PKCE (scope `read`) หรือ export ที่อนุมัติ ข้อเสนอทางเทคนิคพร้อมแล้ว (`PartnerApiConnector` และ `AuthorizedAccountConnector`)
2. **กรมทางหลวง (M-Pass / M-Flow)**: ขอหนังสืออนุญาตใช้ข้อมูลรายทะเบียนแบบอ่านอย่างเดียว และยืนยันรายชื่อด่าน M-Flow ปัจจุบัน (M9, M81 รวมถึงที่จะขยาย)
3. ระหว่างรอ ให้ใช้ Statement Import กับ Manual Entry และขอไฟล์ Statement จริง (ปิดข้อมูลส่วนตัวแล้ว) เพื่อปรับโปรไฟล์ CSV ที่ยังเป็นแบบชั่วคราว
4. ขอสิทธิ์การใช้โลโก้จาก กทพ. และ ทล. ก่อนเผยแพร่สาธารณะ

## แหล่งข้อมูล

- [EXAT Portal — Google Play](https://play.google.com/store/apps/details?id=th.co.exat.android.exatportal)
- [ha-easypass-th (community, scrapes member site — ไม่ใช้)](https://github.com/thititongumpun/ha-easypass-th)
- [M-Pass — App Store](https://apps.apple.com/us/app/m-pass/id1201152421) · [All About M-Pass (FAQ)](https://www.thaim-pass.com/english/faq)
- [กรุงเทพธุรกิจ: ทล. ย้ำไม่มีนโยบายส่งลิงก์ผ่าน SMS เช็คยอด M-Flow (18 มี.ค. 2569)](https://www.bangkokbiznews.com/economics/1225742)
- [ไทยรัฐ: M81 เริ่มเก็บค่าผ่านทาง 16 ม.ค. 2569 ผ่าน M-Flow](https://www.thairath.co.th/news/governmentpolicy/2907098)
- [Thailand Starter Kit: Easy Pass and M-Flow (2026)](https://www.thailandstarterkit.com/transportation/easy-pass-and-m-flow/)
- [data.go.th: fee-motorway](https://data.go.th/en/dataset/fee-motorway) · [datagov.mot.go.th: exat-services-location](https://datagov.mot.go.th/en/dataset/exat-services-location)
- [Thai Toll Roads guide (Thaiger)](https://thethaiger.com/guides/automotive/how-to-use-thailands-toll-roads-easy-pass-m-pass-m-flow-more)
