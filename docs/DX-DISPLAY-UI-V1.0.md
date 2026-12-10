# DX-DISPLAY-UI-V1.0 — มาตรฐานแม่บทการแสดงผล Dash X

**Version 1.0 | 6 ธันวาคม 2569 (2026) | Master geometry Rev.345 · Unified Navigation Rev.346**  
สถานะ: เจ้าของโครงการอนุมัติให้รวมมาตรฐานเป็นเอกสารแม่บทสำหรับ Theme และ Native APK; ยังไม่ใช่การรับรองผลตรวจรับภาพจริง

## 1. Master UI และ Geometry lock
- ใช้ Standard Minimal ของ Rev.345 เป็น Master UI สำหรับทั้ง 8 Theme และ Theme ใหม่ โดยเปลี่ยนเฉพาะการตกแต่ง ไม่เปลี่ยน Geometry หรือฟังก์ชัน
- Top Bar, Main Content, Bottom Bar, การ์ด, ไอคอน, ตัวอักษร, โลโก้, ระยะห่าง, พื้นที่กด และลำดับเมนูอ้างอิง Master UI; คงตำแหน่งเมื่อสลับ Theme หรือหน้าที่มีโครงสร้างเดียวกัน
- OEM Control Bar และ bezel เป็นส่วนจำลอง ไม่รวมใน Theme artwork หรือ APK
- Wallpaper ห้ามฝังตัวเลข ข้อความ แผนที่ รูปรถ ปุ่ม หรือ UI ที่เป็นข้อมูลจริง
- การเปลี่ยน Geometry หรือฟังก์ชันต้องปรับ Master UI โดยตรงและทดสอบทุก Theme

| รายการ | ค่าอ้างอิง / สถานะ |
|---|---|
| หน้าจอจำลอง | 1920 × 976 CSS px |
| Theme master เดิม (Rev.329) | 1920 × 919 px; ตัด OEM strip 57 px |
| Top Bar เดิม | 70 px; ต้องวัดใหม่จาก Rev.345 |
| Bottom Bar ปัจจุบัน | 50 CSS px ใน Car; เอกสาร Rev.329 เดิมระบุ 53 px |
| Home inset / splitter | 5 px ตามเอกสารเดิม; ตรวจวัด runtime |
| Adaptive panel gap | 6 px ตาม CSS Rev.340 |
| Font / icon | ตาม Master UI และขนาดข้อความที่ผู้ใช้กำหนด |

ขนาดอ้างอิงไม่ใช่ผลวัด runtime; ต้องวัด bounding boxes จริงก่อนล็อกพิกเซล APK. Wallpaper รุ่นเดิม 1672 × 941 ไม่ใช่พิกัด UI ตรง. ให้ใช้ข้อกำหนดล่าสุดเมื่อเอกสารเก่าขัดกัน.

## 2. Layout / Responsive
- Manual: 30:70, 30:45:25, 40:60 และสัดส่วนที่ระบบรองรับ; คิดพื้นที่หลังหักช่องว่างและตัวแบ่ง.
- Auto Adaptive (Rev.340): อัตราส่วนพื้นที่แอปต่ำกว่า 2.25:1 ใช้ Layout ปกติ; ตั้งแต่ 2.25:1 ถึงต่ำกว่า 3.2:1 ใช้ 3 แผง 30:45:25; ตั้งแต่ 3.2:1 ใช้ 4 แผง 20:20:40:20.
- รองรับ 16:9, 21:9, 24:9, 32:9, fullscreen; ไม่ย่อ UI รถไปใส่ Smartphone แต่ใช้ responsive layout เฉพาะ.
- สวิตช์ที่ Settings > Display / Layout (Rev.344), เปิดเป็นค่าเริ่มต้นและจำค่าในเครื่อง; ปิดแล้วใช้สัดส่วน Manual และตัวลากเดิม. Theme ไม่ควบคุม Layout.

## 3. Transparency / rendering layers
1. Wallpaper: สีพื้นหรือภาพแยกจาก UI, แผนที่อ่านง่าย.
2. Theme Graphics: สีการ์ด ขอบ แสง เงา วัสดุ ตาม Theme.
3. Base UI: Top Bar, Main Content, cards, sidebar โปร่งใส 100% ก่อนตกแต่ง Theme; รูปรถไม่มีพื้นหลังติดมากับภาพ.
4. Content: ตัวอักษร ตัวเลข ไอคอน และข้อมูลหลักทึบ 100%.
Popup / dialog และ controls ที่ต้องอ่านง่ายมีพื้นหลังเหมาะสม; คงสีสถานะ, กราฟ, ปุ่ม และแผนที่จริง.

### DX-NAV-UI-V1.0
- ใช้ชั้น UI โปร่งใสบนชั้นพื้นหลังทึบแยกที่ Theme เป็นเจ้าของ; ห้าม Wallpaper หลักทะลุเข้าบาร์ล่าง.
- รูปลักษณ์บาร์คงที่ทุกหน้าเมื่อ theme, appearance, viewport เหมือนกัน; ยกเว้นสถานะเมนูที่เลือก. คงขนาด ไอคอน hit area และข้อความเดิม.
- ใช้ --dx343-nav-base, --dx343-nav-art, --dx343-nav-shadow; ห้ามสร้าง nav background เฉพาะ Home.
- ใช้หน้า non-Home ของ Sport เป็นตัวอย่างความชัดเจน. Luxury Gold ใช้กราฟิก SVG แถบล่างเดิมและชั้นพื้นหลังร่วม.
- กราฟิกไม่บดบังข้อความหรือไอคอน; Top Bar และ Main Wallpaper ไม่เปลี่ยนจากมาตรฐาน nav.

### Unified Navigation Bar — อนุมัติ 6 ธันวาคม 2569 / Rev.346
- Bottom Navigation Bar เป็นชิ้นเดียวต่อเนื่องทุก Theme รวมถึง Luxury Gold และ Theme ใหม่. Nav Item คือปุ่มเมนูแต่ละช่อง; Navigation Icon และ Navigation Label คือไอคอนและชื่อเมนู.
- Nav Item ทุกสถานะมีพื้นหลังโปร่งใส 100%, ไม่มีกรอบที่มองเห็น ไม่มีเส้นคั่น ไม่มีเงากล่อง. คงพื้นที่กด ความกว้าง ความสูง ระยะห่าง ตำแหน่งและขนาดไอคอน/ข้อความเดิม.
- Active Item ใช้สี Accent ของ Theme ทั้งไอคอนและข้อความ พร้อมเส้นเน้นใต้เมนู (2 CSS px ใน Wireframe); ไม่ใช้พื้นหลังเป็นกล่อง. Inactive Item ใช้สีข้อความปกติของ Theme.
- Hover/pressed ใช้สีเน้น; keyboard focus ยังคงมี outline เพื่อการเข้าถึง โดยไม่เปลี่ยนขนาด UI.
- ใช้ชั้นพื้นหลังร่วมจาก Rev.343; คงกราฟิกทองเดิมและ Dark-only lock ของ Luxury Gold. ใช้กับ Car, Smartphone และ Tablet preview; ไม่รวม Admin.
- ตรวจรับ: ไม่เห็นช่องแยกในทุกหน้าและทุก Theme, สี/เส้นเน้นแสดงเมนูที่เลือกถูกต้อง, พื้นที่กดและการนำทางเหมือนเดิม. ต้องตรวจความชัดเจนบนจอจริง.

## 4. Theme appearance
| Theme | เอกลักษณ์ | Mode |
|---|---|---|
| Standard Minimal | เรียบง่าย เน้นข้อมูล | Light / Dark / Auto |
| Sport | ดำ / กราไฟต์ / แดง | Light / Dark / Auto |
| Liquid Glass | กระจก มีมิติ | Light / Dark / Auto |
| Luxury | วัสดุหรูหรา สุขุม | Light / Dark / Auto |
| Carbon | พื้นผิวคาร์บอน | Light / Dark / Auto |
| Luxury Gold | โลหะสีทอง แสงสะท้อน | Dark เท่านั้น |
| Cyber Neon | เทคโนโลยี แสงนีออน | Light / Dark / Auto |
| Arctic White | สะอาด สว่าง ทันสมัย | Light / Dark / Auto |

Luxury Gold คง Dark-only lock จาก Rev.339 และมาตรฐาน Bottom Bar จาก Rev.343; ข้อกำหนดนี้แทนข้อความเก่าเกี่ยวกับ Light variant.

### DX-THEME-UI-V1.0
- Light และ Dark ใช้ Geometry และพิกัด artwork เดียวกัน; Theme ใหม่ใช้ palette/token แยก ไม่พึ่งการ invert ทั้งหน้าจอ.
- วัสดุสมจริง แสงสะท้อน เงา และขอบนูนพอดี; ปลายกราฟิกเรียวแหลมและค่อย ๆ จางหาย.
- คงรูปทรงและสัดส่วนโลโก้ ไอคอน สีแบรนด์ภายนอก และสีสถานะสำคัญ.
- ปุ่มมีสถานะ normal, selected, pressed, focus, disabled; ไม่เปลี่ยน Geometry.
- กราฟเพิ่มมิติได้แต่ไม่บิดเบือนข้อมูล หน่วย หรือสเกล.
- สี, gradient, texture, stroke color, shadow, artwork เปลี่ยนได้; ขนาด/ตำแหน่ง/ระยะห่าง/ฟังก์ชัน/hit area เปลี่ยนไม่ได้.
- รักษาความหมายสีเขียว = ปกติ/สำเร็จ, เหลืองหรือส้ม = เตือน, แดง = ผิดปกติ/ฉุกเฉิน, ฟ้า = ข้อมูล/นำทาง. ใช้ข้อความหรือสัญลักษณ์ประกอบ ไม่พึ่งสีอย่างเดียว; เป้าหมาย WCAG AA ในส่วนที่ใช้ได้. ตรวจกลางวัน/กลางคืน.


### Rev.347 — AI Assistant Status Icon (Top Bar)
- ใช้ Top Bar ด้านขวาและขนาด/พื้นที่กดเดียวกับไอคอนมาตรฐานทุก Theme รวมถึง Luxury Gold (Dark only); ไม่เปลี่ยน Geometry ของส่วนอื่น
- แสดงไอคอนแต่ละผู้ให้บริการที่เชื่อมต่อ (ChatGPT, Gemini, Grok, Claude) พร้อมจุดสถานะสีเขียวเมื่อพร้อมใช้งาน หรือสีแดงเมื่อการเชื่อมต่อที่ตั้งไว้ขัดข้อง; ไม่แสดงเมื่อยังไม่ได้เชื่อมหรือผู้ใช้ยกเลิกการเชื่อมต่อ
- Settings → Display → Top Bar: สวิตช์ “แสดงไอคอน AI Assistant บน Top Bar” ค่าเริ่มต้นเปิด บันทึกอัตโนมัติแยกตามจอรถ/มือถือ; ปิดแล้วซ่อนทุกไอคอนโดยไม่ยกเลิกบัญชีหรือสิทธิ์
- แตะไอคอนเปิด Popup ชื่อผู้ให้บริการ สถานะ และทางเข้า Settings → Assistant; แสดงทุกหน้าของจอรถและมือถือเมื่อเงื่อนไขครบ
- Wireframe ใช้สถานะ Demo จาก AI Gateway เดิมและมีตัวเลือกจำลองการขัดข้อง/คืนการเชื่อมต่อ; ไม่ใช่ OAuth/API จริง. APK ต้องตรวจสอบสถานะจริงและไม่แสดงสถานะพร้อมใช้งานเมื่อขาดการเชื่อมต่อ
- ตรวจรับ: ไม่เชื่อมต่อ, เชื่อมรายเดียว/หลายราย, ขัดข้อง/คืนสถานะ, ตัดการเชื่อมต่อ, ซ่อน/แสดงและโหลดใหม่, Popup, ทุก Theme และขนาดจอ; ตรวจความชัดเจนและไม่ซ้อนทับ
- Artwork: ใช้สัญลักษณ์ monochrome จาก Simple Icons สำหรับ OpenAI/Gemini/Claude; Grok ใช้ตัว G ชั่วคราวจนกว่าจะมี asset ที่เหมาะสม. สีสถานะไม่เปลี่ยนตาม Theme.


### Rev.348 — Top Bar Icon Standard
- ไอคอนสถานะบน Top Bar รวมถึง Weather, PM2.5, Notification, AI Assistant และ Settings ใช้ขนาดสัญลักษณ์ SVG กลางร่วมกัน: จอรถยนต์ปกติ 20 × 20 CSS px; จอรถยนต์เมื่อ container กว้างไม่เกิน 700 px ใช้ 17 × 17 CSS px; Smartphone 18 × 18 CSS px.
- จัดแนวกึ่งกลางแนวตั้งเหมือนเดิม ขนาดข้อความอุณหภูมิ ค่า PM2.5 หน่วย พื้นที่กด และตำแหน่งกลุ่มไอคอนคงเดิม; ไม่เปลี่ยนรูปทรงปุ่มเลือกสัดส่วน Layout และกราฟิกแบรนด์รถ.
- ใช้ทุกหน้า ทุก Theme รวมถึง Luxury Gold (Dark only) และทุกตำแหน่งของ Weather/PM2.5; APK ใช้ขนาดตาม density/constraints ที่เทียบเท่า ไม่ล็อก physical pixels.
- ตรวจรับด้วยการวัด computed size และตรวจภาพจริงที่ขนาดจออ้างอิงและจอเล็ก รวมถึง Smartphone; source/syntax validation ไม่ทดแทน visual QA.

## 5. Global UI Standard — Smooth Animation
| Metric | Duration |
|---|---|
| SOC / ring | 1000 ms |
| Range / battery temperature | 800 ms |
| Charging cost / cumulative kWh | 800 ms |
| Charging power / ODO / Today / 12V | 500 ms |
| Speed (Demo only) | 150–250 ms |
| Other noncritical metrics | 500–800 ms |

- Ease-out, monotonic, no overshoot, retarget from displayed value, no old-reading queue, no flicker or layout shift.
- Tabular numerals, fixed precision and locale units; SOC ring synchronized with text.
- HH:MM:SS timer uses elapsed time, never interpolated. Records and calculations use actual values.
- Initial load/reset/stale/disconnected/critical alert/charge complete and reduced motion update immediately. Actual vehicle speed must not be delayed or misleading; never fabricate disconnected readings.

## 6. Native APK implementation
- Shared components and geometry/typography/spacing separate from theme tokens; independently defined color, background, card, border, icon, accent, status, shadow, bar artwork and Light/Dark tokens.
- Use real device constraints and density; CSS reference px are not fixed native px. Adapt to fullscreen, phone, and ultra-wide car views.
- Use authorized telemetry; clearly distinguish Demo, stale and disconnected states.
- Preserve navigation paths, touch targets, locale, user text scaling and accessible focus; test reduced motion, contrast and screen reader support where applicable.
- Separate assets for wallpaper, bar graphics, vehicle art, logo, icons; use scalable art where appropriate.
- This is an implementation specification, not a claim that production APK or real hardware integration is complete.

## 7. Acceptance and change control
- Measure geometry/bounding boxes versus Master in equivalent viewport, appearance, locale, template and data. Test 16:9/21:9/24:9/32:9, fullscreen and smartphone.
- Test all eight themes, supported Light/Dark/Auto (Luxury Gold Dark only), and all pages/popups: Home, Trip, Battery, Charging, Expense, Service/Renewal, Media, Apps, Settings.
- Check nav consistency, contrast, icon/text overflow, overlap, values/units, animation, reduced motion and status colors.
- Verify real in-car screen in daytime and nighttime. Review theme visual examples before implementation; owner approval before commit.
- Separate source/syntax test, browser visual QA, real-device test and deployment status. Do not mark as passed without evidence.
- Owner approval of this document does not assert that the visual acceptance checklist has passed. Unified Navigation paint-only implementation is recorded in Rev.346; other master geometry and functionality remain unchanged.

## 8. Smart Routine / Smart Daily Briefing และแหล่งข้อมูล — Rev.362

ข้อกำหนดการทำงานเพิ่มเติม (ไม่เปลี่ยน Geometry ของ DX-UI-POP-001 หรือ Theme)

- Settings → ทั่วไป → Smart Routine: เปิด/ปิด Routine, เลือก Simulation หรือ Live GPS, อนุญาตเรียนรู้ GPS และกำหนดบ้าน/ออฟฟิศ. โหมดเริ่มต้น Simulation; ไม่ใช้ข้อมูลตั้งต้นในการเรียนรู้ GPS.
- Live GPS ใช้สิทธิ์ตำแหน่งของเบราว์เซอร์บน HTTPS. เรียนรู้เมื่อหน้าเว็บเปิดและมองเห็นได้เท่านั้น; หยุดเมื่อปิดหน้า/ซ่อนหน้า/ปิด Routine หรือยกเลิกการเรียนรู้. ค่าความแม่นยำไม่เกิน 100 m; บันทึกจุดที่หยุดอย่างน้อย 3 นาทีภายในรัศมี 100 m. เก็บประวัติในเบราว์เซอร์ย้อนหลังไม่เกิน 90 วันและ 500 รายการ.
- แนะนำสถานที่จากวันในสัปดาห์ตรงกันและช่วงเวลา ±2 ชั่วโมง โดยจัดกลุ่มรัศมี 150 m และต้องพบอย่างน้อยสองวันต่างกัน; หากข้อมูลไม่พอ ใช้บ้าน/ออฟฟิศที่ตั้งไว้ตามช่วงเวลา. ไม่ใช่ AI วิเคราะห์การจราจร.
- Smart Daily Briefing อ่านจุดหมายจาก Smart Routine เมื่อแสดง Popup; เปิด Google Maps ด้วยจุดหมายที่เลือกหลังผู้ใช้ยืนยันใน Live GPS; Simulation ไม่เปิดการนำทางจริง. ไม่คำนวณ ETA การจราจรหรือ SOC เมื่อถึงจุดหมายโดยไม่มีข้อมูลจริง.
- ข้อมูลย้อนหลัง 24 เดือนเป็นข้อมูลตั้งต้นที่สร้างขึ้น ใช้คำนวณสถิติและกราฟใน Wireframe; ไม่แสดงเป็นผลตรวจวัดจริง. ใช้คำว่า “ข้อมูลตั้งต้น” ในรายละเอียด/แหล่งข้อมูลแทนป้าย Demo ซ้ำในหน้าทั่วไป. ข้อมูล GPS จริง ข้อมูลผู้ใช้บันทึก และ Simulator แยกประเภท; ห้ามนำข้อมูลตั้งต้นมาใช้เป็นหลักฐานสุขภาพรถจริงหรือฝึก Routine.
- Settings → ทั่วไป → เสียงและระบบ/ระบบและข้อมูล: แสดงแหล่งข้อมูลและปุ่มล้างเฉพาะข้อมูลตั้งต้น. หลังยืนยันจะปิดชุดข้อมูลย้อนหลังที่ฝังใน Wireframe และโหลดหน้าใหม่; เก็บรายการที่ผู้ใช้บันทึกและประวัติ GPS. ข้อมูลรายวันเดิมที่เคยบันทึกลงเครื่องแล้วคงไว้เพื่อหลีกเลี่ยงการลบข้อมูลผู้ใช้โดยผิดพลาด; จึงอาจยังมีค่าตั้งต้นเดิมที่ปะปนในรายการนั้น. ไม่ใช่การลบข้อมูลทั้งหมดหรือการลบจาก Cloud.
- ข้อมูล GPS เก็บในเครื่อง; การส่งจุดหมายไป Google Maps เป็นการส่งข้อมูลไปบริการภายนอกหลังยืนยัน. ยังไม่มี OBD/BMS หรือ Cloud จริง. การเชื่อมต่อเหล่านั้นเป็นขอบเขตพัฒนาภายหลัง.
- ตรวจรับ: ทดสอบสิทธิ์ GPS อนุญาต/ปฏิเสธ, การหยุดและกลับมาเมื่อซ่อนหน้า, การบันทึกบ้าน/ออฟฟิศ, การเรียนรู้จากสองวัน, เส้นทางสำรอง, การเปิด Maps หลังยืนยัน, การล้างข้อมูลตั้งต้นโดยไม่ลบรายการผู้ใช้, หน้าไม่มีประวัติ SOH, ทุก Theme และขนาดจอ.
- สถานะตรวจสอบ: Commit โค้ด Rev.362 บน main สำเร็จ; syntax JavaScript ผ่าน; ทดสอบฟังก์ชันแบบแยกด้วยข้อมูลทดสอบผ่านสำหรับเส้นทางสำรอง, การแนะนำจากประวัติ, การสร้าง URL Google Maps (สภาพแวดล้อมจำลอง), และกรณีไม่มีประวัติ. ยังไม่ใช่ผลทดสอบเบราว์เซอร์ครบระบบ, GPS จริง, การนำทางจริง, การล้างข้อมูลจริง หรือ visual QA ทั้ง 8 Theme.

[Rev.362 source commit](https://github.com/numnoiwifi-itrust/smart-dashboard-wireframe/commit/3c7879e54e07c9f03b4e8c1079bb4ef0d83759ff)

## 9. Google Calendar / Calendar-aware Smart Routine — Rev.363

- Google Identity Services OAuth 2.0 token model; scope `https://www.googleapis.com/auth/calendar.events.readonly`; Google Calendar API v3, primary calendar only. No client secret in browser or repository.
- Cloud setup required: project DASH X; Calendar API enabled; Google Auth Platform branding, audience/test users, data access; Web application OAuth client with authorized JavaScript origin `https://numnoiwifi-itrust.github.io`. Google production verification and domain requirements apply as applicable. The OAuth client has not been created or configured by this commit.
- Settings → Account & Cloud → Calendar Integration: configure public OAuth Client ID; connect Google account; refresh; disconnect. Client ID stored locally; token and events retained only in page memory; reconnect after page reload or token expiry. Actual calendar connection requires consent from each user.
- Smart Daily Briefing requests today's primary-calendar events when connected. Calendar appointment takes precedence over learned GPS and time-of-day home/office. Candidate: earliest timed default event within next 3 hours or previous 15 minutes, not ended; cancelled and declined excluded. All-day events not used as navigation candidates. Online or missing-location candidate shows no route; no invented address. This time window is a heuristic, not a route ETA.
- User must confirm opening Google Maps; no automatic navigation. No Routes API, traffic, or arrival SOC calculation yet. Existing UI geometry and simulation controls remain.
- Source syntax and isolated tests passed for physical location, missing location, online location, outside time window and all-day event. Actual OAuth authorization, calendar retrieval and browser/Android Box acceptance remain untested.
- Source commit: [Rev.363](https://github.com/numnoiwifi-itrust/smart-dashboard-wireframe/commit/9dc7ade7677657ed0e7724122a73c84cbdf82101).

## 10. Google Account Integration — Rev.364

- Settings → บัญชีและ Cloud: ปุ่ม “+ เพิ่มบัญชี Google” เป็นจุดเริ่มต้นเดียวสำหรับเชื่อมบัญชีบริการ Google ใน Wireframe; เลือกบัญชีผ่าน Google Identity Services และอ่านข้อมูลบัญชีด้วย OpenID Connect userinfo. ไม่ใช่ระบบล็อกอิน Cloud/สมาชิกจริง ซึ่งยังต้องมี backend ยืนยันตัวตนและจัดการ session.
- ขอสิทธิ์ข้อมูลบัญชี (openid, email) ก่อน; Google Calendar อ่านอย่างเดียวเป็นสวิตช์แยก ขอสิทธิ์เมื่อเปิด และตรวจ sub จาก userinfo ให้ตรงกับบัญชีที่เพิ่มก่อนอ่านปฏิทิน. ปิดสวิตช์จะหยุดใช้ Calendar ใน DASH X และล้างข้อมูลนัดหมายในหน่วยความจำ; การเพิกถอนสิทธิ์ที่ Google ทำเมื่อยกเลิกบัญชี (หรือผ่านการตั้งค่าบัญชี Google). ไม่อ้างว่าปิดสวิตช์เพิกถอนสิทธิ์ที่ Google แล้ว.
- Google Drive แสดงเป็นฟังก์ชันอนาคต (disabled); ไม่ขอสิทธิ์ Drive และยังไม่มี backup จริง. บัญชีเดิม/Cloud Sync แบบจำลองแยกจาก Google Account Integration.
- ใช้ OAuth Client ID กลาง `DX_GOOGLE_CLIENT_ID` ใน index.html เพียงค่าเดียวสำหรับผู้ใช้ทุกคน; ไม่มี Client Secret ในเว็บ. ยังไม่มี Client ID จริง ณ Rev.364. ช่องตั้งค่าทดสอบแสดงเฉพาะเมื่อ URL มี `?dx-google-test=1` และใช้ในเบราว์เซอร์นั้นเท่านั้นเมื่อไม่มีค่ากลาง; ไม่ใช่การควบคุมสิทธิ์ผู้ดูแลหรือ production authentication.
- โปรไฟล์บัญชี โทเค็น และข้อมูลนัดหมายอยู่ในหน่วยความจำระหว่างเปิดหน้าเว็บ ไม่เขียนลง GitHub หรือ Local Storage; ต้องเชื่อมใหม่เมื่อโหลดหน้า และ Calendar ต้องขอสิทธิ์ใหม่เมื่อหมดอายุ. เมื่อปิด Calendar ไม่ใช้ข้อมูลนัดหมายในการแนะนำเส้นทาง; เมื่อเชื่อมสำเร็จยังใช้ลำดับ Calendar → GPS Routine → บ้าน/ออฟฟิศ ตาม Rev.363.
- สถานะ: Commit โค้ด Rev.364 สำเร็จ ตรวจไวยากรณ์ JavaScript ผ่าน; ยังไม่ทดสอบ OAuth จริง การเลือกบัญชี สิทธิ์ Calendar การยกเลิกบัญชี หรือ visual QA ทุก Theme. ขั้นตอนถัดไปคือสร้าง Google Cloud OAuth Client ID แล้วตั้งค่ากลางและทดสอบในเบราว์เซอร์/Android Box จริง.

[Rev.364 source commit](https://github.com/numnoiwifi-itrust/smart-dashboard-wireframe/commit/3f5a462f0325a576ab83d5b3bf56b090b772fdf9)

## Source documents
- [DX-HOME-UI-V1.0](home-theme-geometry-v1.md)
- [DX-THEME-UI-V1.0](theme-graphic-design-v1.md)
- [DX-NAV-UI-V1.0](bottom-navigation-standard-v1.md)
- [Global UI Standard — Smooth Animation](global-ui-standard-smooth-animation.md)
- [Rev.345 source commit](https://github.com/numnoiwifi-itrust/smart-dashboard-wireframe/commit/31e73da730b138a5594d9238d6db8525ac847fff)

This Markdown is the repository reference version. The previously issued printable Thai PDF DX-DISPLAY-UI-V1.0.pdf predates the Rev.346 Unified Navigation amendment; this repository reference includes the current amendment.

## ลำดับ Settings และ Adaptive Numeric Input

- ใช้ลำดับเมนู Settings จากฟังก์ชันกลางเดียวกันสำหรับจอรถ Smartphone และ Tablet เฉพาะเมนูที่อุปกรณ์รองรับ รายการใหม่ต้องอยู่ก่อน About เสมอ ป้ายแสดงผลใช้ภาษาปัจจุบัน และคง Route เดิม
- ใช้ `adaptive-number-field` สำหรับช่องตัวเลขขนาดกะทัดรัดที่ต้องขยายตามค่าจริง วัดจากฟอนต์ของช่องกรอก ใช้ Noto Sans Thai ตามมาตรฐาน รองรับเครื่องหมายลบและทศนิยมตามกฎเดิม วางหน่วยด้านขวา และจำกัดความกว้างตามพื้นที่ของการ์ด
- คงช่องกรอกแบบเต็มความกว้างที่มีพื้นที่เพียงพอ รวมถึงความสูงของช่องกรอก กฎ Min/Max/Step, Validation และ Auto Save ของแต่ละหน้า

## มาตรฐาน Localization

- ลงทะเบียนข้อความ UI ในระบบแปลกลางของ PWA ครอบคลุมเมนู การ์ด ป้ายกราฟ ตาราง Popup Tooltip, ARIA และ Validation เก็บ route ID และค่าในฟอร์มเดิมเมื่อเปลี่ยนป้ายแสดงผล
- แยกชื่อผลิตภัณฑ์ทั้งแปด เช่น Crystal Glass และ Luxury Gold ชื่อแบรนด์ ข้อมูลที่ผู้ใช้กรอก และตัวย่อหรือหน่วยมาตรฐานออกจากข้อความที่ต้องแปล ให้ใช้คำทับศัพท์ที่เหมาะสมกับภาษานั้น
- เปลี่ยนภาษาจาก Settings แล้วอัปเดตหน้าและข้อความที่สร้างภายหลังทันที รักษาค่าภาษาในพื้นที่จัดเก็บเดิม ตรวจภาษาและทิศทางของเอกสารหลังเปิดใหม่
- ใช้คำแปลเดียวต่อป้ายและทดสอบข้อความยาว ตัวเลข หน่วย ตาราง และกราฟ ทั้งจอรถและ Smartphone ให้ภาษาไทยตัดคำตามธรรมชาติ และเลื่อนเฉพาะเนื้อหาของ Popup เมื่อพื้นที่ไม่พอ
- ระบุชัดว่า locale ใดมีคำแปลครบ มีเฉพาะคำแปลหลัก หรือใช้ English fallback บันทึกป้ายและเส้นทางที่ยังขาดพร้อมชุดทดสอบจริงก่อนส่งให้ตรวจรับ

### Localization Backlog หลัง Rev.456

- [ ] เติมคำแปลอังกฤษในหน้าผู้ดูแล ตัวแก้ไขรถ หน้าต่างสภาพอากาศ และป้ายช่วยการเข้าถึง แล้วตรวจคำยืนยันเดิมแยกตามขอบเขตโค้ดที่ได้รับอนุมัติ
- [ ] เติมข้อความสถานะภาษาไทยที่ยังแสดงภาษาอังกฤษ และทดสอบซ้ำในหน้าที่ใช้สถานะร่วมกัน
- [ ] ทบทวนความครอบคลุมของ 16 ภาษาที่มีคำแปลบางส่วนและ 57 ภาษาที่ใช้ English fallback คงตัวเลือกเดิมจนนโยบายภาษาได้รับการยืนยัน
