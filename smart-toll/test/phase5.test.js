// Phase 5 tests. Data class of every test: FIXTURE (synthetic files) or MOCK (in-memory transports /
// fake host bridges). Real-data validation is run locally only and recorded in
// docs/phase5/TEST-REPORT-PHASE5.md (real owner files are never committed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  createTollEngine, MemoryStorage, createUniversalRegistry, createPhase3Providers, SmartTollSyncEngine, parseCsv,
  SmartStatementEngine, ImportStatus, DocType, sniffFormat, readDocument, readXlsx, readMailParts, rowsToCsv, excelSerialToIso,
  ShareImporter, webShareTargetManifest, fromAndroidShare, SmartInbox, hostFolder,
  NotificationAccessManager, DropReason, CompanionOutbox, CompanionHub, LoopbackTransport, RelayTransport, backoffMs,
  DataSourceManager, DataStatus, parseNotification,
} from '../src/index.js';
import { buildSyntheticPdf } from './pdf-fixture.js';
import { buildXlsx, buildEml, buildZip } from './office-fixture.js';

const fx = (f) => readFileSync(new URL(`../fixtures/${f}`, import.meta.url), 'utf8');
const NOW = '2026-12-10T03:00:00.000Z';
const usageText = fx('phase4/exat-usage-report.synthetic.txt');
const usagePdf = (t = usageText) => buildSyntheticPdf([t.split('\n').filter((l) => l.trim()).join('\n')]);
const novemberReport = () => usageText.replace(/\/12\/2026/g, '/10/2026').replace('01/10/2026 - 10/10/2026', '01/10/2026 - 10/10/2026');

async function setup({ storage = new MemoryStorage(), clock = () => NOW } = {}) {
  const engine = await createTollEngine({ dataMode: 'dev', storage, clock });
  const registry = createUniversalRegistry({ engine, phase3Providers: createPhase3Providers(), notificationConsent: null });
  const statements = new SmartStatementEngine({ engine, registry, storage });
  return { engine, registry, statements, storage };
}

// ---------------- detection ----------------
test('[fixture] format + provider + document-type detection', async () => {
  assert.equal(sniffFormat({ bytes: usagePdf() }), 'pdf');
  assert.equal(sniffFormat({ name: 'a.xlsx', bytes: buildXlsx([['a']]) }), 'xlsx');
  assert.equal(sniffFormat({ name: 'a.zip', bytes: buildZip({ 'x.txt': 'x' }) }), 'zip');
  assert.equal(sniffFormat({ text: buildEml({}) }), 'eml');
  assert.equal(sniffFormat({ name: 's.csv', text: 'a,b' }), 'csv');
  const pdf = await readDocument({ bytes: usagePdf() });
  assert.equal(pdf.docType, DocType.EXAT_USAGE_REPORT);
  assert.equal(pdf.provider, 'easypass');
  assert.equal((await readDocument({ text: fx('phase4/exat-card-list.synthetic.txt') })).docType, DocType.EXAT_CARD_LIST);
  assert.equal((await readDocument({ text: fx('phase5/mpass-statement.synthetic.txt') })).docType, DocType.MPASS_STATEMENT);
  assert.equal((await readDocument({ text: fx('phase5/mflow-bill.synthetic.txt') })).docType, DocType.MFLOW_BILL);
  const csv = await readDocument({ name: 's.csv', text: fx('easypass-statement-th.csv') });
  assert.deepEqual([csv.docType, csv.provider], [DocType.STATEMENT_CSV, 'easypass']);
  assert.equal((await readDocument({ text: 'hello world' })).docType, DocType.UNKNOWN);
  assert.match((await readDocument({ name: 'a.zip', bytes: buildZip({ 'x.txt': 'x' }) })).error, /zip/);
});

test('[fixture] XLSX reader: shared strings, numbers, sparse cells; Excel serial dates', async () => {
  const x = await readXlsx(buildXlsx([['วันที่', 'ด่าน', 'จำนวนเงิน'], ['01/11/2569 08:15', 'ด่าน "A", ทดสอบ', 50], ['', '', 7]]));
  assert.deepEqual(x.sheets, ['Sheet1']);
  assert.deepEqual(x.rows[1], ['01/11/2569 08:15', 'ด่าน "A", ทดสอบ', '50']);
  assert.deepEqual(x.rows[2], ['', '', '7']);
  assert.match(rowsToCsv(x.rows), /"ด่าน ""A"", ทดสอบ"/);
  assert.equal(excelSerialToIso(46357.5), '2026-12-01T05:00:00.000Z'); // 01/12/2026 12:00 Bangkok
});

test('[fixture] e-mail reader: RFC 2047 subject, base64 text, base64 PDF attachment', () => {
  const pdf = usagePdf();
  const m = readMailParts(buildEml({ subject: 'รายงาน Easy Pass', text: 'เอกสารแนบ', attachments: [{ filename: 'report.pdf', contentType: 'application/pdf', bytes: pdf }] }));
  assert.equal(m.headers.subject, 'รายงาน Easy Pass');
  assert.match(m.text, /เอกสารแนบ/);
  assert.equal(m.attachments.length, 1);
  assert.equal(m.attachments[0].filename, 'report.pdf');
  assert.deepEqual([...m.attachments[0].bytes], [...pdf]);
});

// ---------------- Smart Statement Engine ----------------
test('[fixture] multi-file import: card list + PDF in one step, auto account + card match', async () => {
  const { engine, statements } = await setup();
  const r = await statements.importFiles([{ name: 'cards.txt', text: fx('phase4/exat-card-list.synthetic.txt') }, { name: 'report.pdf', bytes: usagePdf() }]);
  assert.equal(r.files, 2);
  assert.equal(r.imported, 2);
  assert.deepEqual(r.results.map((x) => x.account), ['created', 'card-match']);
  assert.equal(engine.listAccounts({ provider: 'easypass' }).length, 1, 'no second account');
  assert.equal(engine.listTransactions({ provider: 'easypass' }).length, 4);
  assert.equal(r.results[1].cardLast4, '0001');
});

test('[fixture] duplicate file and same rows in a different file never double-count expenses', async () => {
  const { engine, statements } = await setup();
  await statements.importFiles([{ name: 'r.pdf', bytes: usagePdf() }]);
  const again = await statements.importFiles([{ name: 'r-copy.pdf', bytes: usagePdf() }]);
  assert.equal(again.results[0].status, ImportStatus.DUPLICATE_FILE);
  const asText = await statements.importFiles([{ name: 'r.txt', text: usageText }]); // same rows, other bytes
  assert.equal(asText.results[0].status, ImportStatus.IMPORTED);
  assert.equal(asText.inserted, 0);
  assert.equal(asText.duplicates, 4);
  assert.equal(engine.listTransactions({}).length, 4);
});

test('[fixture] multiple months: coverage ranges + gap detection, import history', async () => {
  const { statements } = await setup();
  const oct = novemberReport();
  await statements.importFiles([{ name: 'dec.pdf', bytes: usagePdf() }, { name: 'oct.txt', text: oct }]);
  const cov = statements.coverage();
  assert.equal(cov.length, 1);
  assert.equal(cov[0].ranges.length, 2);
  assert.deepEqual(cov[0].gaps, [{ from: '2026-10-11', to: '2026-11-30' }]);
  const h = statements.history();
  assert.equal(h.length, 2);
  assert.ok(h.every((e) => e.status === 'imported' && /^[0-9a-f]{12}$/.test(e.hash)));
});

test('[fixture] Excel and CSV statements: provider detection, cards created from the owner file, overlap dedup', async () => {
  const { engine, statements } = await setup();
  const rows = parseCsv(fx('easypass-statement-th.csv'));
  const x = await statements.importFiles([{ name: 'statement.xlsx', bytes: buildXlsx(rows) }]);
  assert.equal(x.results[0].docType, DocType.STATEMENT_CSV);
  assert.equal(x.results[0].cardsCreated, 1);
  assert.equal(x.inserted, 8);
  const c = await statements.importFiles([{ name: 'statement.csv', text: fx('easypass-statement-th.csv') }]);
  assert.equal(c.results[0].account, 'card-match');
  assert.equal(c.inserted, 0);
  assert.equal(c.duplicates, 8);
  assert.equal(engine.listTransactions({}).length, 8);
});

test('[fixture] e-mail with PDF attachment: attachment imported; same PDF later is a duplicate file', async () => {
  const { engine, statements } = await setup();
  const eml = buildEml({ attachments: [{ filename: 'report.pdf', contentType: 'application/pdf', bytes: usagePdf() }] });
  const r = await statements.importFiles([{ name: 'exat.eml', text: eml }]);
  assert.equal(r.results[0].docType, DocType.EMAIL);
  assert.equal(r.results[0].attachments[0].status, ImportStatus.IMPORTED);
  assert.equal(r.inserted, 4);
  const again = await statements.importFiles([{ name: 'report.pdf', bytes: usagePdf() }]);
  assert.equal(again.results[0].status, ImportStatus.DUPLICATE_FILE);
  assert.equal(engine.listTransactions({}).length, 4);
});

test('[fixture] provisional M-Pass / M-Flow layouts need owner confirmation before anything is written', async () => {
  const { engine, statements } = await setup();
  const r = await statements.importFiles([{ name: 'mpass.txt', text: fx('phase5/mpass-statement.synthetic.txt') }, { name: 'mflow.txt', text: fx('phase5/mflow-bill.synthetic.txt') }]);
  assert.deepEqual(r.results.map((x) => x.status), [ImportStatus.NEEDS_CONFIRMATION, ImportStatus.NEEDS_CONFIRMATION]);
  assert.equal(engine.listTransactions({}).length, 0, 'nothing written before confirmation');
  assert.equal(r.results[0].preview.rows, 3);
  assert.equal(r.results[1].preview.plate, '1กข1234');
  assert.equal(r.results[1].preview.totalTHB, 105);
  for (const p of statements.pending()) assert.equal((await statements.confirmPending(p.id)).status, ImportStatus.IMPORTED);
  const mp = engine.listTransactions({ provider: 'mpass' });
  assert.equal(mp.length, 3);
  assert.equal(mp.filter((t) => t.type === 'topup').length, 1);
  const out = engine.listOutstanding({ provider: 'mflow' });
  assert.equal(out.length, 2);
  assert.ok(out.every((o) => o.dueDate.startsWith('2026-12-1')));
  assert.equal(statements.pending().length, 0);
});

test('[fixture] error recovery: broken file is recorded, other files still import, retry after fix', async () => {
  const { statements } = await setup();
  const bad = new TextEncoder().encode('%PDF-1.4 broken');
  const r = await statements.importFiles([{ name: 'bad.pdf', bytes: bad }, { name: 'ok.pdf', bytes: usagePdf() }, { name: 'note.txt', text: 'hello' }]);
  assert.deepEqual(r.results.map((x) => x.status), [ImportStatus.ERROR, ImportStatus.IMPORTED, ImportStatus.UNSUPPORTED]);
  assert.equal(statements.failed().length, 1);
  const retry = await statements.importFiles([{ name: 'bad.pdf', bytes: bad }]);
  assert.equal(retry.results[0].status, ImportStatus.ERROR, 'failed files are not marked as duplicates; retry is allowed');
  assert.equal(statements.history().find((e) => e.name === 'bad.pdf').attempts, 2);
});

test('[fixture] ledger survives restart and holds metadata only (no file content / identifiers)', async () => {
  const storage = new MemoryStorage();
  const a = await setup({ storage });
  await a.statements.importFiles([{ name: 'r.pdf', bytes: usagePdf() }, { name: 'cards.txt', text: fx('phase4/exat-card-list.synthetic.txt') }]);
  const b = await setup({ storage });
  const again = await b.statements.importFiles([{ name: 'r.pdf', bytes: usagePdf() }]);
  assert.equal(again.results[0].status, ImportStatus.DUPLICATE_FILE);
  const ledger = storage.map.get('dashx.smarttoll.import-ledger.v1');
  for (const pii of ['ทดสอบสมมติ', '99/9', '0000000000000', 'Z0000000001', '9999000000000001111', '0700000001', 'ด่านสมมติ']) assert.ok(!ledger.includes(pii), `ledger holds ${pii}`);
});

test('[fixture] ambiguous account: two Easy Pass accounts and unknown card -> asks owner, no guess', async () => {
  const { engine, statements } = await setup();
  await engine.addAccount({ provider: 'easypass', label: 'A' });
  await engine.addAccount({ provider: 'easypass', label: 'B' });
  const r = await statements.importFiles([{ name: 'r.pdf', bytes: usagePdf() }]);
  assert.equal(r.results[0].status, ImportStatus.NEEDS_ACCOUNT);
  assert.equal(r.results[0].candidates.length, 2);
  const chosen = await statements.importFiles([{ name: 'r.pdf', bytes: usagePdf() }], { accountId: r.results[0].candidates[1].accountId });
  assert.equal(chosen.inserted, 4);
});

// ---------------- Share / Smart Inbox ----------------
test('[mock] Android share (ACTION_SEND_MULTIPLE payload) and Web Share Target manifest', async () => {
  const { engine, statements } = await setup();
  const share = new ShareImporter({ statementEngine: statements });
  const payload = { files: [{ name: 'r.pdf', mime: 'application/pdf', base64: Buffer.from(usagePdf()).toString('base64') }, { name: 'x.exe', mime: 'application/octet-stream', base64: 'AA==' }] };
  const r = await share.fromAndroid(JSON.stringify(payload));
  assert.equal(r.inserted, 4);
  assert.deepEqual(r.rejected.map((x) => x.reason), ['file type not supported']);
  assert.equal(engine.listTransactions({}).length, 4);
  const m = webShareTargetManifest();
  assert.equal(m.share_target.method, 'POST');
  assert.equal(m.share_target.enctype, 'multipart/form-data');
  assert.ok(m.share_target.params.files[0].accept.includes('application/pdf'));
  assert.equal(fromAndroidShare({ text: 'ข้อความ' }).files[0].text, 'ข้อความ');
});

test('[mock] Web Share Target FormData -> import (service-worker path)', async () => {
  const { statements } = await setup();
  const fd = new FormData();
  fd.append('files', new File([usagePdf()], 'r.pdf', { type: 'application/pdf' }));
  fd.append('files', new File([fx('phase4/exat-card-list.synthetic.txt')], 'cards.txt', { type: 'text/plain' }));
  const r = await new ShareImporter({ statementEngine: statements }).fromFormData(fd);
  assert.equal(r.imported, 2);
});

test('[mock] Smart Inbox: imports only new / changed files, survives read errors, can be switched off', async () => {
  const { engine, statements, storage } = await setup();
  const files = [{ id: '1', name: 'r.pdf', size: 10, lastModified: 1, data: Buffer.from(usagePdf()).toString('base64') }, { id: '2', name: 'photo.jpg', size: 5, lastModified: 1, data: '' }];
  let failRead = true;
  const bridge = { list: async () => files.map(({ data, ...m }) => m), read: async (id) => { if (id === '3' && failRead) throw new Error('io'); return files.find((f) => f.id === id).data; } };
  const inbox = new SmartInbox({ statementEngine: statements, folder: hostFolder(bridge), storage });
  const s1 = await inbox.scan();
  assert.equal(s1.new, 1, 'non-statement files are not read');
  assert.equal(s1.inserted, 4);
  assert.equal((await inbox.scan()).new, 0, 'nothing new');
  files.push({ id: '3', name: 'cards.txt', size: 7, lastModified: 2, data: Buffer.from(fx('phase4/exat-card-list.synthetic.txt')).toString('base64') });
  const s3 = await inbox.scan();
  assert.equal(s3.readErrors.length, 1);
  failRead = false;
  const s4 = await inbox.scan();
  assert.equal(s4.imported, 1, 'retried after the read error');
  inbox.setEnabled(false);
  assert.ok((await inbox.scan()).skipped);
  assert.equal(engine.listTransactions({}).length, 4);
});

// ---------------- Notification access ----------------
const EP = 'th.co.exat.android.exatportal';
test('[mock] notification access: off by default, allowlist gate before reading, OTP dropped, per-app toggle', async () => {
  const { registry } = await setup();
  const nm = await new NotificationAccessManager({ registry, now: () => NOW }).load();
  const toll = { packageName: EP, appName: 'EXAT Portal', title: 'Easy Pass', text: 'บัตร xxxx0001 ผ่านด่านสมมติ 1 ค่าผ่านทาง 50.00 บาท เวลา 09/12/2569 08:00 ยอดเงินคงเหลือ 1,184.50 บาท', postedAt: NOW };
  assert.equal((await nm.handle(toll)).reason, DropReason.DISABLED);
  assert.deepEqual(nm.packageFilter(), []);
  await nm.enable();
  assert.ok(nm.packageFilter().includes(EP));
  assert.equal((await nm.handle({ packageName: 'com.bank.app', text: 'Easy Pass ค่าผ่านทาง 50 บาท' })).reason, DropReason.NOT_ALLOWLISTED);
  assert.equal((await nm.handle({ packageName: EP, text: 'รหัส OTP ของคุณคือ 123456' })).reason, DropReason.SENSITIVE);
  await nm.setAppEnabled(EP, false);
  assert.equal((await nm.handle(toll)).reason, DropReason.APP_DISABLED);
  await nm.setAppEnabled(EP, true);
  const ok = await nm.handle(toll);
  assert.ok(['verified', 'incomplete'].includes(ok.status), ok.status);
  await nm.disable();
  assert.equal((await nm.handle(toll)).reason, DropReason.DISABLED);
  const s = nm.describe();
  assert.equal(s.stats.dropped[DropReason.SENSITIVE], 1);
  assert.ok(!JSON.stringify(s).includes('123456') && !JSON.stringify(s).includes('1,184.50'), 'no message text kept');
});

test('[mock] notification vs statement: same pass from both sources is stored once; incomplete goes to review', async () => {
  const { engine, registry, statements } = await setup();
  await statements.importFiles([{ name: 'cards.txt', text: fx('phase4/exat-card-list.synthetic.txt') }, { name: 'r.pdf', bytes: usagePdf() }]);
  const nm = await new NotificationAccessManager({ registry, now: () => NOW }).load();
  await nm.enable();
  const before = engine.listTransactions({}).length;
  const same = await nm.handle({ packageName: EP, appName: 'EXAT Portal', title: 'Easy Pass', text: 'บัตร xxxx0001 ผ่านด่านสมมติ 3 ค่าผ่านทาง 65.00 บาท เวลา 05/12/2026 12:31', postedAt: NOW });
  assert.ok(['duplicate', 'incomplete'].includes(same.status), same.status);
  assert.equal(engine.listTransactions({}).length, before, 'no double count');
  const partial = await nm.handle({ packageName: EP, appName: 'EXAT Portal', title: 'Easy Pass', text: 'ผ่านทาง Easy Pass เรียบร้อย', postedAt: NOW });
  assert.notEqual(partial.status, 'verified');
});

// ---------------- Companion sync ----------------
test('[mock] companion: offline queue, backoff, reconnect, ack, restart-safe sequence, multi-phone', async () => {
  const { engine, registry, statements } = await setup();
  await statements.importFiles([{ name: 'cards.txt', text: fx('phase4/exat-card-list.synthetic.txt') }]);
  const nm = await new NotificationAccessManager({ registry, now: () => NOW }).load();
  await nm.enable(); // box ingests through the notification connector (owner consent)
  const sync = new SmartTollSyncEngine({ engine, registry });
  let t = Date.parse(NOW);
  const now = () => t;
  const hub = new CompanionHub({ boxId: 'box-1', syncEngine: sync, now });
  const offerA = hub.createOffer({ deviceId: 'phone-a', label: 'โทรศัพท์ A', vehicles: ['รถคันที่ 1'] });
  const offerB = hub.createOffer({ deviceId: 'phone-b', label: 'โทรศัพท์ B', vehicles: ['รถคันที่ 2'] });
  const transport = new LoopbackTransport(hub);
  const phoneStore = new MemoryStorage();
  const outA = await new CompanionOutbox({ offer: offerA, deviceId: 'phone-a', transport, storage: phoneStore, now }).load();
  const rec = parseNotification({ packageName: EP, appName: 'EXAT Portal', title: 'Easy Pass', text: 'บัตร xxxx0001 ผ่านด่านสมมติ 1 ค่าผ่านทาง 50.00 บาท เวลา 09/12/2569 08:00', postedAt: NOW, channel: 'app' }).record;
  await outA.enqueue([rec]);
  const notPaired = await outA.flush();
  assert.equal(notPaired.sent, 0, 'box has not approved the phone yet');
  await hub.approve('phone-a');
  transport.online = false;
  const off = await outA.flush({ force: true });
  assert.equal(off.pending, 1);
  assert.equal(off.attempt, 2);
  assert.equal(off.nextTryAt - t, backoffMs(2));
  assert.equal((await outA.flush()).sent, 0, 'respects backoff');
  transport.online = true;
  t += backoffMs(2) + 1;
  // phone app restarted: queue + sequence restored from storage
  const outA2 = await new CompanionOutbox({ offer: offerA, deviceId: 'phone-a', transport, storage: phoneStore, now }).load();
  const ok = await outA2.flush();
  assert.equal(ok.sent, 1);
  assert.equal(ok.pending, 0);
  await hub.approve('phone-b');
  const outB = await new CompanionOutbox({ offer: offerB, deviceId: 'phone-b', transport, now }).load();
  await outB.enqueue([rec]); // same pass reported by the second phone
  assert.equal((await outB.flush()).sent, 1);
  assert.equal(engine.listTransactions({ provider: 'easypass' }).length, 1, 'same pass from two phones is stored once');
  const devs = hub.devices();
  assert.deepEqual(devs.map((d) => [d.deviceId, d.approved, d.received]), [['phone-a', true, 1], ['phone-b', true, 1]]);
  // phone A's key cannot speak for phone B
  const forged = await new CompanionOutbox({ offer: offerA, deviceId: 'phone-b', transport, now }).load();
  await forged.enqueue([rec]);
  assert.equal((await forged.flush({ force: true })).sent, 0);
});

test('[mock] companion relay is disabled by default (no public backend)', async () => {
  await assert.rejects(new RelayTransport().send('{}'), { code: 'E_RELAY_DISABLED' });
  await assert.rejects(new RelayTransport({ enabled: true, url: 'http://insecure', post: async () => ({ ok: true, json: async () => ({}) }) }).send('{}'), /https/);
});

// ---------------- Data source management ----------------
test('[mock] data source manager: freshness + trust, time always shown, stale never "current", estimate after tolls', async () => {
  const { engine } = await setup();
  const acc = await engine.addAccount({ provider: 'easypass' });
  const card = await engine.addCard({ accountId: acc.accountId, cardNumber: '0700000099' });
  const dsm = new DataSourceManager({ engine, now: () => Date.parse(NOW) });
  assert.equal(dsm.balanceOf(card.cardId).status, DataStatus.UNAVAILABLE);
  await engine.recordBalance({ cardId: card.cardId, amountTHB: 500, asOf: '2026-12-01T02:00:00.000Z', source: 'statement' });
  await engine.recordBalance({ cardId: card.cardId, amountTHB: 505, asOf: '2026-12-01T02:05:00.000Z', source: 'manual' });
  let b = dsm.balanceOf(card.cardId);
  assert.equal(b.source, 'statement', 'within 10 min the more trusted source wins');
  assert.equal(b.status, DataStatus.IMPORTED);
  assert.equal(b.isCurrent, false);
  assert.match(b.label, /^ยอด ณ 01\/12\/2569 09:00 น\./);
  await engine.addTransaction({ cardId: card.cardId, occurredAt: '2026-12-05T01:00:00.000Z', plazaName: 'ด่านสมมติ', amountTHB: 50, type: 'toll' }, { source: 'notification' });
  b = dsm.balanceOf(card.cardId);
  assert.deepEqual([b.amountTHB, b.estimate.amountTHB, b.estimate.tollsSince], [500, 450, 1]);
  await engine.recordBalance({ cardId: card.cardId, amountTHB: 470, asOf: '2026-12-08T02:00:00.000Z', source: 'manual' });
  assert.equal(dsm.balanceOf(card.cardId).source, 'manual', 'clearly newer data wins');
  dsm.setPermitted('manual', false);
  assert.equal(dsm.balanceOf(card.cardId).source, 'statement', 'switched-off source is ignored');
  assert.equal(dsm.summary('easypass').anyCurrent, false);
});
