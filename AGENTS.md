# DASH X — ข้อตกลงใน PWA

- ใช้ [มาตรฐาน QA](docs/QA-STANDARD.md) วิเคราะห์ Git Diff และเลือกระดับ Quick Test, Impact Test หรือ Full Regression ก่อนเริ่มงานทุก Revision
- รักษา Protected GAC Engine ทั้ง 7 ช่วง, Authentication, Session และ Token, Vehicle Cloud, Backend และงาน Team 2 ตามขอบเขตที่ Project Owner อนุมัติ และตรวจ Anchors, SHA-256 และ byte-for-byte ก่อนส่งมอบ
- ใช้มาตรฐาน UI เดิม รวมถึง [Home](docs/home-theme-geometry-v1.md), [Theme](docs/theme-graphic-design-v1.md), [Navigation](docs/bottom-navigation-standard-v1.md), [Smooth Animation](docs/global-ui-standard-smooth-animation.md) และ [Settings / Numeric Input](docs/DX-DISPLAY-UI-V1.0.md)
- เก็บงานค้างของแต่ละทีมไว้ และดำเนินการ Commit, Push, Merge หรือ Deploy เมื่อ Project Owner อนุมัติ
- ใช้ [มาตรฐาน Localization](docs/DX-DISPLAY-UI-V1.0.md#มาตรฐาน-localization) กับข้อความที่ผู้ใช้เห็นและข้อความช่วยการเข้าถึง ทดสอบภาษาจากหน้าจอจริงก่อนระบุว่ารองรับครบ
