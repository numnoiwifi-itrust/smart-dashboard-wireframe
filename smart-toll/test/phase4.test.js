// Phase 4 tests. Data class of every test: FIXTURE (synthetic files in fixtures/phase4) or MOCK.
// Real-data validation is NOT part of this suite (real owner files are never committed); it is
// recorded separately in docs/phase4/TEST-REPORT-PHASE4.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  createTollEngine, MemoryStorage, createUniversalRegistry, UniversalConnectorRegistry, UniversalConnectorKind as K,
  Verdict, FEASIBILITY, feasibilityOf, DataStatus, SmartTollSyncEngine, MFLOW_PLAZAS_OFFICIAL,
  parseNotification, parseProviderEmail, parseExatCardList, parseExatUsageReport, extractPdfText,
  createPairingOffer, CompanionSender, CompanionReceiver, AndroidAppConnector, createPhase3Providers,
} from '../src/index.js';
import { buildSyntheticPdf } from './pdf-fixture.js';

const fx = (f) => readFileSync(new URL(`../fixtures/phase4/${f}`, import.meta.url), 'utf8');
const NOTES = JSON.parse(fx('notifications.synthetic.json')).items;
const note = (id) => NOTES.find((n) => n.id === id);
const NOW = '2026-12-10T03:00:00.000Z';

async function setup({ dataMode = 'dev', consent = true, storage = new MemoryStorage() } = {}) {
  const engine = await createTollEngine({ dataMode, storage, clock: () => NOW });
  const registry = createUniversalRegistry({ engine, phase3Providers: createPhase3Providers(), notificationConsent: consent ? { grantedAt: NOW, scope: 'toll-provider-notifications' } : null });
  const sync = new SmartTollSyncEngine({ engine, registry });
  return { engine, registry, sync, storage };
}
async function withEasyPassCards(ctx) {
  const acc = await ctx.engine.addAccount({ provider: 'easypass', label: 'EXAT' });
  await ctx.registry.get('easypass', K.STATEMENT).importExatCardList({ accountId: acc.accountId, text: fx('exat-card-list.synthetic.txt') });
  return acc;
}

// ---------------- feasibility / connectivity matrix ----------------
test('[fixture] matrix: no live channel is claimed VERIFIED WORKING without real-test evidence', () => {
  for (const p of ['easypass', 'mpass', 'mflow']) {
    for (const k of [K.OFFICIAL_API, K.AUTHORIZED_WEB, K.ANDROID_APP, K.NOTIFICATION, K.EMAIL]) assert.notEqual(feasibilityOf(p, k).verdict, Verdict.VERIFIED_WORKING, `${p}/${k}`);
    if (p !== 'easypass') assert.notEqual(feasibilityOf(p, K.STATEMENT).verdict, Verdict.VERIFIED_WORKING, `${p}/statement`);
    assert.equal(FEASIBILITY[p][K.OFFICIAL_API].verdict, Verdict.REQUIRES_PROVIDER_APPROVAL);
  }
  // Easy Pass statement is VERIFIED only through a recorded real-data evidence entry
  const ep = feasibilityOf('easypass', K.STATEMENT);
  assert.equal(ep.verdict, Verdict.VERIFIED_WORKING);
  assert.equal(FEASIBILITY.easypass[K.STATEMENT].verdict, Verdict.SUPPORTED_NOT_TESTED, 'base verdict unchanged; promotion comes from evidence');
  assert.ok(ep.evidence.every((e) => e.passed && !/\d{6,}/.test(JSON.stringify(e))), 'evidence holds no identifiers');
  assert.deepEqual(MFLOW_PLAZAS_OFFICIAL.M9.plazas.length, 4);
  assert.deepEqual(MFLOW_PLAZAS_OFFICIAL.M81.plazas.length, 8);
});

// ---------------- connector registry / fallback ----------------
test('[mock] registry plan without provider authorization: no live channel, owner inputs only, never mock', async () => {
  const { registry } = await setup();
  const plan = registry.plan('easypass');
  assert.equal(plan.primary, null);
  assert.ok(plan.ownerInputs.includes(K.STATEMENT) && plan.ownerInputs.includes(K.MANUAL) && plan.ownerInputs.includes(K.NOTIFICATION));
  const r = await registry.refresh('easypass');
  assert.equal(r.ok, false);
  assert.equal(r.usedKind, null);
  assert.ok(r.attempts.every((a) => a.skipped), 'all pull connectors skipped');
  assert.ok(!r.attempts.some((a) => a.kind === K.MOCK));
});

test('[mock] connectors are switched independently and per provider', async () => {
  const { registry } = await setup();
  registry.setEnabled('easypass', K.STATEMENT, false);
  assert.equal(registry.get('easypass', K.STATEMENT).availability().available, false);
  assert.equal(registry.get('mpass', K.STATEMENT).availability().available, true);
  assert.ok(!registry.plan('easypass').ownerInputs.includes(K.STATEMENT));
});

test('[mock] fallback: failing primary falls through to the next authorized channel', async () => {
  const reg = new UniversalConnectorRegistry();
  const fake = (kind, behaviour) => ({ kind, provider: 'easypass', enabled: true, availability: () => ({ available: true }), describe() { return { kind, provider: 'easypass', available: true }; }, refresh: behaviour });
  reg.register(fake(K.OFFICIAL_API, async () => { const e = new Error('down'); e.code = 'E_NETWORK'; e.transient = true; throw e; }));
  reg.register(fake(K.AUTHORIZED_WEB, async () => ({ ok: true })));
  const r = await reg.refresh('easypass');
  assert.equal(r.ok, true);
  assert.equal(r.usedKind, K.AUTHORIZED_WEB);
  assert.equal(r.attempts[0].transient, true);
});

test('[mock] mock connector refused in live mode; owner inputs refused in mock mode', async () => {
  const live = await setup({ dataMode: 'live' });
  assert.equal(live.registry.get('easypass', K.MOCK).availability().available, false);
  const mock = await setup({ dataMode: 'mock' });
  assert.equal(mock.registry.get('easypass', K.NOTIFICATION).availability().available, false);
  await assert.rejects(() => mock.registry.get('easypass', K.NOTIFICATION).ingest([note('ep-toll')]));
});

test('[security] Android connector: no data contract => NOT SUPPORTED; bridges with scraping / payment methods rejected', async () => {
  const c = new AndroidAppConnector({ provider: 'easypass', packageName: 'th.co.exat.android.exatportal', bridge: { publishedContracts: () => [], openOfficialApp: async () => true } });
  assert.equal(c.availability().available, false);
  assert.equal(c.availability().verdict, Verdict.NOT_SUPPORTED);
  assert.equal(await c.openOfficialApp(), true);
  for (const m of ['readAppData', 'accessibilityScrape', 'topUp', 'readOtp', 'readSms']) assert.throws(() => new AndroidAppConnector({ provider: 'easypass', bridge: { publishedContracts: () => [], [m]: () => {} } }));
});

// ---------------- EXAT documents ----------------
test('[fixture] EXAT card list: cards, OBU, plates, balances; personal header dropped', () => {
  const r = parseExatCardList(fx('exat-card-list.synthetic.txt'));
  assert.equal(r.cards.length, 3);
  assert.equal(r.totalTHB, 1609.75);
  assert.deepEqual(r.cards[2], { seq: 3, label: 'Pickup Y', obuRef: '3333', serial: '0700000003', plate: 'ก9999', province: 'นนทบุรี', balanceTHB: 75.25 });
  assert.ok(r.droppedPersonalLines >= 5);
  assert.ok(!JSON.stringify(r).includes('ทดสอบสมมติ') && !JSON.stringify(r).includes('99/9'));
});

test('[fixture] EXAT usage report: rows, footer count, contiguity, period, personal data dropped', () => {
  const r = parseExatUsageReport(fx('exat-usage-report.synthetic.txt'));
  assert.equal(r.transactions.length, 4);
  assert.equal(r.declaredCount, 4);
  assert.equal(r.pages, 2);
  assert.deepEqual(Object.values(r.checks).filter((v) => v === false), []);
  assert.equal(r.card.balanceTHB, 1234.5);
  assert.equal(r.card.serial, '0700000001');
  assert.equal(r.card.obuLast4, '1111');
  assert.equal(r.card.plate, '1กข1234');
  assert.equal(r.transactions[0].occurredAt, '2026-12-01T01:00:10.000Z'); // 08:00:10 Bangkok
  assert.equal(r.transactions[1].plazaName, 'ด่านสมมติ 2');
  const s = JSON.stringify(r);
  for (const pii of ['ทดสอบสมมติ', '99/9', 'Z0000000001', '9999000000000001111', '0000000000000']) assert.ok(!s.includes(pii), pii);
});

test('[fixture] usage report: missing row and unknown type are reported, not hidden', () => {
  const txt = fx('exat-usage-report.synthetic.txt').replace(/^\s+3\s+ด่านสมมติ 1.*$/m, '').replace('05/12/2026 12:30:59   ผ่านทาง', '05/12/2026 12:30:59   โอนยอด');
  const r = parseExatUsageReport(txt);
  assert.equal(r.checks.countMatchesFooter, false);
  assert.equal(r.checks.sequenceContiguous, false);
  assert.deepEqual(r.unknownTypes, ['โอนยอด']);
});

test('[fixture] PDF text extractor reads a pdfmake-shaped PDF (ToUnicode + widths + multi-page)', async () => {
  const pages = fx('exat-usage-report.synthetic.txt').split(/(?=ลำดับ\s+สถานที่\s+เครื่อง\/เลน\s+วันที่เกิดรายการ\s+ประเภท\s+จำนวนเงิน\n\s+4)/);
  const pdf = buildSyntheticPdf(pages.map((p) => p.split('\n').filter((l) => l.trim()).join('\n')));
  const r = await extractPdfText(pdf);
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.pages, 2);
  const parsed = parseExatUsageReport(r.text);
  assert.equal(parsed.transactions.length, 4);
  assert.equal(parsed.card.serial, '0700000001');
  assert.deepEqual(parsed.transactions.map((t) => t.rowRef), parseExatUsageReport(fx('exat-usage-report.synthetic.txt')).transactions.map((t) => t.rowRef));
  assert.deepEqual(await extractPdfText(new TextEncoder().encode('hello')), { ok: false, reason: 'not a PDF' });
});

test('[fixture] import usage report (PDF): matches card from card list, idempotent re-import, survives restart, no PII stored', async () => {
  const storage = new MemoryStorage();
  const ctx = await setup({ storage });
  const acc = await withEasyPassCards(ctx);
  const st = ctx.registry.get('easypass', K.STATEMENT);
  const pdf = buildSyntheticPdf([fx('exat-usage-report.synthetic.txt').split('\n').filter((l) => l.trim()).join('\n')]);
  const r1 = await st.importExatUsageReport({ accountId: acc.accountId, pdf });
  assert.equal(r1.ok, true);
  assert.equal(r1.cardCreated, false, 'S/N matched the card from the card list');
  assert.equal(r1.inserted, 4);
  const r2 = await st.importExatUsageReport({ accountId: acc.accountId, text: fx('exat-usage-report.synthetic.txt') });
  assert.equal(r2.inserted, 0);
  assert.equal(r2.duplicates, 4);
  const restarted = await createTollEngine({ dataMode: 'dev', storage, clock: () => NOW });
  assert.equal(restarted.listTransactions({ provider: 'easypass' }).length, 4);
  assert.equal(restarted.listAccounts({ provider: 'easypass' })[0].cards.length, 3);
  const stored = [...storage.map.values()].join('');
  for (const pii of ['ทดสอบสมมติ', '99/9', '0000000000000', 'Z0000000001', '9999000000000001111', '0700000001']) assert.ok(!stored.includes(pii), `stored ${pii}`);
});

// ---------------- notifications ----------------
test('[fixture] notification parser: toll / top-up / low balance / M-Flow; OTP, phishing and unrelated dropped', () => {
  const toll = parseNotification(note('ep-toll')).record;
  assert.deepEqual([toll.provider, toll.kind, toll.amountTHB, toll.balanceTHB, toll.cardLast4, toll.plazaName], ['easypass', 'toll', 50, 1184.5, '0001', 'สมมติ 1']);
  assert.equal(toll.templateVerified, false);
  const top = parseNotification(note('ep-topup')).record;
  assert.deepEqual([top.kind, top.amountTHB, top.balanceTHB, top.occurredAt], ['topup', 500, 800, '2026-12-02T02:30:00.000Z']);
  assert.equal(parseNotification(note('ep-low')).record.kind, 'low-balance');
  const mf = parseNotification(note('mf-outstanding')).record;
  assert.deepEqual([mf.provider, mf.kind, mf.amountTHB, mf.itemCount, mf.plate, mf.occurredAt], ['mflow', 'outstanding', 90, 2, '1กข1234', null]);
  assert.equal(mf.dueDate, '2026-12-11T17:00:00.000Z');
  assert.deepEqual(parseNotification(note('otp')), { accepted: false, reason: 'sensitive-dropped' });
  assert.equal(parseNotification(note('phish')).reason, 'possible-phishing-link');
  assert.deepEqual(parseNotification(note('unrelated')), { accepted: false, reason: 'not-a-toll-provider' });
  assert.ok(!JSON.stringify(parseNotification(note('ep-toll'))).includes('ยอดเงินคงเหลือ'), 'raw text never returned');
});

test('[fixture] notification connector needs explicit consent', async () => {
  const ctx = await setup({ consent: false });
  assert.equal(ctx.registry.get('easypass', K.NOTIFICATION).availability().available, false);
  await assert.rejects(() => ctx.registry.get('easypass', K.NOTIFICATION).ingest([note('ep-toll')]));
});

test('[fixture] dedup: same notification twice, then the statement row for the same pass => one transaction', async () => {
  const ctx = await setup();
  const acc = await withEasyPassCards(ctx);
  const nc = ctx.registry.get('easypass', K.NOTIFICATION);
  const a = await nc.ingest([note('ep-toll'), note('ep-toll')]);
  assert.equal(a.inserted, 1);
  assert.equal(a.repeatedMessage, 1);
  // statement says 08:00:10 at "ด่านสมมติ 1 (ทางออก 1)"; the notification said 08:00 at "สมมติ 1" (different naming)
  const st = await ctx.registry.get('easypass', K.STATEMENT).importExatUsageReport({ accountId: acc.accountId, text: fx('exat-usage-report.synthetic.txt') });
  assert.equal(st.inserted + st.merged, 4);
  const txs = ctx.engine.listTransactions({ provider: 'easypass' });
  assert.equal(txs.length, 4, 'notification merged into the statement row');
  const merged = txs.find((t) => t.occurredAt === '2026-12-01T01:00:10.000Z' && t.amountTHB === 50);
  assert.equal(merged.source, 'statement', 'higher-ranked source wins');
  assert.equal(merged.plazaName, 'ด่านสมมติ 1 (ทางออก 1)', 'statement plaza name kept');
  // reverse order: the statement row exists, a late notification must not add a second pass
  const late = await nc.ingest([{ ...note('ep-toll'), text: note('ep-toll').text.replace('08:00', '08:01'), postedAt: 'x' }]);
  assert.equal(late.inserted, 0);
  assert.equal(ctx.engine.listTransactions({ provider: 'easypass' }).length, 4);
});

test('[fixture] two different plazas at the same second stay two passes', async () => {
  const ctx = await setup();
  const acc = await withEasyPassCards(ctx);
  const r = await ctx.registry.get('easypass', K.STATEMENT).importExatUsageReport({ accountId: acc.accountId, text: fx('exat-usage-report.synthetic.txt') });
  assert.equal(r.inserted, 4);
  assert.equal(ctx.engine.listTransactions({ from: '2026-12-01T01:00:00Z', to: '2026-12-01T01:01:00Z' }).length, 2);
});

test('[fixture] top-up from a notification is not an expense; unknown card goes to review', async () => {
  const ctx = await setup();
  await withEasyPassCards(ctx);
  const nc = ctx.registry.get('easypass', K.NOTIFICATION);
  const r = await nc.ingest([note('ep-topup'), { ...note('ep-toll'), text: note('ep-toll').text.replace('xxxx0001', 'xxxx9876') }]);
  assert.equal(r.inserted, 1);
  assert.equal(r.queuedForReview, 1);
  assert.ok(ctx.engine.exportPwaExpenses().every((e) => e.amountTHB !== 500), 'top-up never counted as toll expense');
  assert.equal(nc.ingestor.pendingReview()[0].reason, 'card not found / ambiguous');
});

test('[fixture] M-Flow: single passage -> outstanding item; aggregate reminder -> summary only (multi-vehicle)', async () => {
  const ctx = await setup();
  const acc = await ctx.engine.addAccount({ provider: 'mflow', label: 'M-Flow' });
  for (const plate of ['1กข1234', '2ขค5678']) {
    const v = await ctx.engine.addVehicle({ plate });
    await ctx.engine.linkVehicle({ vehicleId: v.vehicleId, accountId: acc.accountId });
  }
  const nc = ctx.registry.get('mflow', K.NOTIFICATION);
  const r = await nc.ingest([note('mf-single'), note('mf-outstanding'), { ...note('mf-outstanding'), text: note('mf-outstanding').text.replace('1กข 1234', '2ขค 5678') }]);
  assert.equal(r.outstanding, 1);
  assert.equal(r.summaries, 2);
  const o = ctx.engine.listOutstanding({ provider: 'mflow' });
  assert.equal(o.length, 1);
  assert.equal(o[0].plazaName, 'ทับช้าง 1');
  assert.equal(nc.ingestor.summaries.size, 2);
});

// ---------------- e-mail ----------------
const mail = (from, auth, body, extra = '') => `From: ${from}\r\nSubject: =?UTF-8?Q?Easy_Pass?=\r\nDate: Tue, 01 Dec 2026 01:00:00 +0000\r\n${auth ? `Authentication-Results: mx.example; dkim=pass header.d=${auth}\r\n` : ''}Content-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: quoted-printable\r\n${extra}\r\n${body}`;
const qp = (s) => [...new TextEncoder().encode(s)].map((b) => (b > 127 || b === 61 ? `=${b.toString(16).toUpperCase().padStart(2, '0')}` : String.fromCharCode(b))).join('');

test('[fixture] e-mail: DKIM-verified provider mail accepted; unverified -> review; non-provider rejected', () => {
  const body = qp('เติมเงินบัตร ****0002 จำนวน 300.00 บาท คงเหลือ 600.00 บาท 01/12/2026 08:00');
  const ok = parseProviderEmail(mail('EXAT <noreply@exat.co.th>', 'exat.co.th', body));
  assert.equal(ok.accepted, true);
  assert.deepEqual([ok.record.kind, ok.record.amountTHB, ok.record.senderVerified, ok.record.channel], ['topup', 300, true, 'email']);
  const spoof = parseProviderEmail(mail('EXAT <noreply@exat.co.th>', null, body));
  assert.equal(spoof.record.needsReview, true);
  assert.equal(parseProviderEmail(mail('x@evil.example', null, body)).reason, 'sender-not-a-toll-provider');
  assert.equal(parseProviderEmail(mail('EXAT <noreply@exat.co.th>', 'exat.co.th', qp('รหัส OTP 123456'))).reason, 'sensitive-dropped');
});

// ---------------- companion ----------------
test('[mock] companion: encrypted phone -> box transfer; replay, tamper, unknown device and raw text refused', async () => {
  let t = Date.parse(NOW);
  const offer = createPairingOffer({ boxId: 'box-1', now: t });
  const phone = new CompanionSender({ offer, deviceId: 'phone-1', now: () => t });
  const box = new CompanionReceiver({ offer, now: () => t });
  const rec = parseNotification(note('ep-toll')).record;
  const env = await phone.seal([rec]);
  await assert.rejects(() => box.open(env), /unknown device/);
  box.approveDevice('phone-1');
  const opened = await box.open(env);
  assert.deepEqual(opened.records[0], rec);
  await assert.rejects(() => box.open(env), /replayed/);
  const env2 = JSON.parse(await phone.seal([rec]));
  env2.ct = env2.ct.slice(0, -4) + (env2.ct.endsWith('AAAA') ? 'BBBB' : 'AAAA');
  await assert.rejects(() => box.open(JSON.stringify(env2)), /authentication failed/);
  await assert.rejects(() => phone.seal([{ ...rec, text: 'raw' }]), /raw text/);
  const old = await phone.seal([rec]);
  t += 25 * 3600e3;
  await assert.rejects(() => box.open(old), /stale/);
  assert.throws(() => new CompanionSender({ offer, deviceId: 'p2', now: () => t }), /expired/);
  assert.ok(!JSON.stringify(env).includes('สมมติ'), 'envelope is encrypted');
});

test('[mock] companion records flow into the engine through the sync engine', async () => {
  const ctx = await setup();
  await withEasyPassCards(ctx);
  const offer = createPairingOffer({ boxId: 'box-1', now: Date.parse(NOW) });
  const phone = new CompanionSender({ offer, deviceId: 'phone-1', now: () => Date.parse(NOW) });
  const box = new CompanionReceiver({ offer, now: () => Date.parse(NOW) });
  box.approveDevice('phone-1');
  const out = await ctx.sync.ingestCompanion(await box.open(await phone.seal([parseNotification(note('ep-toll')).record, parseNotification(note('ep-low')).record])));
  assert.equal(out.easypass.inserted, 1);
  assert.equal(out.easypass.balances, 2);
});

// ---------------- sync engine ----------------
test('[fixture] data status: unavailable -> imported -> manual; mock mode -> mock; plan executes nothing', async () => {
  const ctx = await setup();
  assert.equal(ctx.sync.statusOf('easypass').status, DataStatus.UNAVAILABLE);
  const acc = await withEasyPassCards(ctx);
  const s1 = ctx.sync.statusOf('easypass');
  assert.equal(s1.status, DataStatus.IMPORTED);
  assert.equal(s1.newestSource, 'statement');
  assert.equal(s1.provenance.isReal, true);
  assert.equal(s1.lastSyncAt, NOW);
  assert.equal(s1.liveChannel, null);
  const plan = ctx.sync.autoRefreshPlan();
  assert.equal(plan.executesNothing, true);
  assert.ok(plan.plan.every((p) => p.due === false && p.reason === 'no-live-channel'));
  const r = await ctx.sync.manualRefresh('easypass');
  assert.equal(r.ok, false);
  assert.ok(r.needsOwnerInput.includes(K.STATEMENT));
  const mock = await setup({ dataMode: 'mock' });
  const ma = await mock.engine.addAccount({ provider: 'easypass' });
  await mock.engine.addCard({ accountId: ma.accountId, cardNumber: '0700000009' });
  await mock.registry.get('easypass', K.MOCK).refresh({ days: 3 });
  assert.equal(mock.sync.statusOf('easypass').status, DataStatus.MOCK);
  void acc;
});

test('[fixture] multi-account: two Easy Pass accounts keep cards and balances apart', async () => {
  const ctx = await setup();
  const a1 = await withEasyPassCards(ctx);
  const a2 = await ctx.engine.addAccount({ provider: 'easypass', label: 'Second' });
  const other = fx('exat-card-list.synthetic.txt').replace(/07000000(\d\d)/g, '07100000$1');
  await ctx.registry.get('easypass', K.STATEMENT).importExatCardList({ accountId: a2.accountId, text: other });
  const accs = ctx.engine.listAccounts({ provider: 'easypass' });
  assert.deepEqual(accs.map((a) => a.cards.length), [3, 3]);
  await assert.rejects(() => ctx.registry.get('easypass', K.STATEMENT).importExatCardList({ accountId: a2.accountId, text: fx('exat-card-list.synthetic.txt') }), /another account/);
  void a1;
});

test('[fixture] contract 3.1: buildConnectionStatus + toll.connection bridge message (no secrets)', async () => {
  const { buildConnectionStatus, bridgeMessage, parseBridgeMessage, CONTRACT_VERSION } = await import('../src/index.js');
  const ctx = await setup();
  await withEasyPassCards(ctx);
  const cs = buildConnectionStatus(ctx.sync);
  assert.match(CONTRACT_VERSION, /^3\.[1-9]/, 'contract 3.x, at least 3.1 (backward compatible)');
  const ep = cs.providers.find((p) => p.provider === 'easypass');
  assert.deepEqual([ep.dataStatus, ep.isRealData, ep.providerVerified, ep.liveChannel], ['imported', true, false, null]);
  assert.equal(ep.connectors.find((c) => c.kind === 'official-api').verdict, 'REQUIRES PROVIDER APPROVAL');
  assert.equal(cs.providers.find((p) => p.provider === 'mpass').dataStatus, 'unavailable');
  assert.equal(parseBridgeMessage(bridgeMessage('toll.connection', cs)).type, 'toll.connection');
});
