# API Reference — Phase 5 additions

ทุก API อยู่ใน `smart-toll/src/index.js` · Zero dependency · ไม่มีการเรียกเครือข่าย

## Smart Statement Engine (`src/phase5/statement-engine.js`)

```js
const se = await new SmartStatementEngine({ engine, registry, storage, now? }).load();
await se.importFiles(files, { accountId?, confirm? })
//   files: [{ name?, mime?, bytes?: Uint8Array, text?: string, source? }]
//   -> { files, imported, inserted, duplicates, results: [ImportResult] }
await se.confirmPending(pendingId, { accountId? })  // owner confirmed a provisional preview
se.history({ limit }) · se.pending() · se.failed() · se.coverage()
```

`ImportResult.status` (`ImportStatus`): `imported` · `duplicate-file` · `needs-confirmation` (มี `preview`, `pendingId`) · `needs-account` (มี `candidates`) · `unsupported` · `error`

ชนิดเอกสาร (`DocType`): `exat-usage-report` (ยืนยันกับไฟล์จริงแล้ว) · `exat-card-list` · `statement-csv` (CSV/XLSX) · `email` (นำเข้าไฟล์แนบ + เนื้อหา) · `notification-text` (ข้อความที่ผู้ใช้แชร์) · `mpass-statement`, `mflow-bill`, `exat-receipt` (**ชั่วคราว** ต้องให้เจ้าของยืนยัน preview ก่อนบันทึก)

การกันซ้ำ 2 ชั้น: ไฟล์เดิม (SHA-256) → `duplicate-file`; รายการเดิมในไฟล์ต่างกัน → Engine นับเป็น `duplicates` ไม่เพิ่มค่าใช้จ่าย

## Readers

`readDocument(file)` · `sniffFormat(file)` · `classifyText(text, format)` · `readXlsx(bytes, {sheet})` · `rowsToCsv(rows)` · `excelSerialToIso(n)` · `readZip(bytes)` · `readMailParts(raw)` · `parseMPassStatement(text)` / `parseMFlowBill(text)` (provisional)

## Share / Smart Inbox

```js
webShareTargetManifest()                         // manifest fragment
new ShareImporter({ statementEngine }).fromFormData(formData) | .fromAndroid(payload)
new SmartInbox({ statementEngine, folder: hostFolder(bridge) | fileSystemAccessFolder(dirHandle), storage }).scan()
//   bridge: { list(): [{id,name,size,lastModified,mime}], read(id): base64 }
```

## Notification access

```js
const nm = await new NotificationAccessManager({ registry, storage }).load();
await nm.enable() / nm.disable() / nm.setAppEnabled(pkg, on) / nm.setAppPackage(provider, pkg)
nm.packageFilter()            // ให้ Native ใช้กรองก่อนส่งเข้า WebView
await nm.handle({ packageName, appName, title, text, postedAt })
//   -> { status: 'verified'|'incomplete'|'duplicate'|'ignored'|'dropped', reason?, missing? }  (ไม่มีข้อความดิบ)
```

## Companion sync

```js
// กล่อง
const hub = new CompanionHub({ boxId, syncEngine, storage });
const offer = hub.createOffer({ deviceId, label, vehicles });  // แสดงเป็น QR
await hub.approve(deviceId);  hub.devices();  await hub.revoke(deviceId);
// มือถือ
const ob = await new CompanionOutbox({ offer, deviceId, transport, storage }).load();
await ob.enqueue(records);  await ob.flush();   // เรียกตอนเปิดแอป / เครือข่ายกลับมา
// transport: LoopbackTransport | HostBridgeTransport(bridge) | RelayTransport({enabled:false})  (relay ปิดไว้)
```

## Data source management

```js
const dsm = new DataSourceManager({ engine, permitted?, liveFreshMinutes? });
dsm.balanceOf(cardId)
//   -> { amountTHB, asOf, ageMinutes, source, status: live|cached|imported|manual|unavailable,
//        isCurrent, estimate?, asOfNote?, label: 'ยอด ณ 01/12/2569 09:00 น. · นำเข้าโดยเจ้าของบัญชี', alternatives[] }
dsm.setPermitted(source, on) · dsm.summary(provider)
```

`isCurrent` เป็น true เฉพาะข้อมูลจากช่องทาง Live ที่ยังสด (ค่าเริ่มต้น 30 นาที) ซึ่งตอนนี้ยังไม่มีผู้ให้บริการรายใดอนุญาต จึงเป็น false ทั้งหมด


## Phase 6 additions

```js
const toll = await createSmartTollIntegration({ storage, platform: 'pwa'|'hybrid'|'box'|'node', dataMode?, clock?, androidBridge? });
toll.importFiles(files) · toll.confirmImport(id) · toll.bundle() · toll.balances() · toll.imports() · toll.bridge(type)
// Companion
const hub = await new PairingHub({ boxId, syncEngine, storage, secrets }).load();
await hub.createPairing({ address: '192.168.1.20:47321' })  // -> { deviceId, link, expiresAt }  (QR)
await hub.approve(deviceId) · hub.revoke(deviceId) · hub.list() · hub.receive(envelope) -> ack · hub.purgeExpired()
const phone = await new PhoneAgent({ storage, secrets, bridge: { send(address, envelope) } }).load();
await phone.pair(link) · phone.processNotifications(events) · phone.flush() · phone.status() · phone.packageFilter()
decodePairingLink(link) · encodePairingLink({offer, deviceId, address, boxPub}) (link v2: Box ECDH public key) · createPairKey() · deriveDeviceSecret(privJwk, peerPub, qrSecret) · isPrivateAddress('192.168.1.2:4000')
```
