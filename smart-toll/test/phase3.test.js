// Phase 3 — provider adapters, authorized account + session, multi-vehicle, dedup, offline recovery,
// provider isolation, statement import, integration contract v3, security & privacy.
// All provider data here is SIMULATED (fixtures/phase3). No real provider is contacted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  TollEngine, MemorySecretStore, Channel, ChannelState, AuthorizationRegister, checkAuthorization, AuthorizedAccountConnector,
  EasyPassProvider, MPassProvider, MFlowProvider, createPhase3Providers, SyncOrchestrator, DataState, provenanceOf, assertNoSecrets,
  buildSmartTollView, buildSmartExpenses, buildNotificationFeed, buildHomeWidget, buildSmartTripTolls, bridgeMessage, parseBridgeMessage,
  CONTRACT_VERSION, ENGINE_VERSION, ProviderErrorCode,
} from '../src/index.js';
import { makeClock, fixture } from './helpers.js';
import { createBridgeSim, simExport, TEST_AUTH } from './account-bridge-sim.js';

let fetchCalls = 0;
globalThis.fetch = async () => {
  fetchCalls++;
  throw new Error('network forbidden in tests');
};

/** Live engine with all three providers on the authorized-account channel (simulated bridges). */
async function liveSetup({ clock = makeClock('2026-12-10T09:00:00+07:00'), auth = true, ttlMs } = {}) {
  const secretStore = new MemorySecretStore();
  const engine = await new TollEngine({ clock, dataMode: 'live', secretStore }).load();
  const providers = createPhase3Providers();
  const reg = new AuthorizationRegister(auth ? ['easypass', 'mpass', 'mflow'].map((p) => TEST_AUTH(p)) : []);
  const now = () => new Date(clock()).getTime();
  const bridges = {
    easypass: createBridgeSim({ data: simExport('easypass-export'), now, ttlMs }),
    mpass: createBridgeSim({ data: simExport('mpass-export'), now, ttlMs }),
    mflow: createBridgeSim({ data: simExport('mflow-export'), now, ttlMs }),
  };
  for (const [id, p] of Object.entries(providers)) {
    engine.providerManager.setConnector(id, p.createConnector({ channel: Channel.AUTHORIZED_ACCOUNT, authorizations: reg, bridge: bridges[id], dataMode: 'live', now }));
  }
  const car1 = await engine.addVehicle({ plate: '1กข 1234', label: 'Aion V' });
  const car2 = await engine.addVehicle({ plate: '2ขค 5678', label: 'รถครอบครัว' });
  const acc = {};
  for (const id of ['easypass', 'mpass', 'mflow']) acc[id] = await engine.addAccount({ provider: id, ownerLabel: `ทดสอบ ${id}` });
  await engine.linkVehicle({ vehicleId: car1.vehicleId, accountId: acc.mflow.accountId });
  await engine.linkVehicle({ vehicleId: car2.vehicleId, accountId: acc.mflow.accountId });
  const orchestrator = new SyncOrchestrator({ engine, providers });
  return { engine, clock, providers, reg, bridges, acc, car1, car2, secretStore, orchestrator, now };
}
async function connectAll(engine, acc) {
  for (const a of Object.values(acc)) {
    const r = await engine.connectAccount(a.accountId);
    assert.equal(r.step, 'owner-sign-in');
    await engine.completeAccountConnection(a.accountId, {});
  }
}

// ---------------- provider adapters ----------------
test('engine version is Phase 5 (Phase 3 features retained)', () => assert.equal(ENGINE_VERSION, '0.5.0-phase5'));

test('Provider classes: data types per provider', () => {
  const p = createPhase3Providers();
  assert.ok(p.easypass instanceof EasyPassProvider && p.mpass instanceof MPassProvider && p.mflow instanceof MFlowProvider);
  for (const id of ['easypass', 'mpass']) for (const t of ['balance', 'cards', 'obu', 'toll-history', 'topup-history', 'last-updated', 'low-balance-alert']) assert.ok(p[id].dataTypes.includes(t), `${id} ${t}`);
  for (const t of ['multi-plate', 'outstanding', 'toll-history', 'payment-history', 'due-date', 'due-alerts']) assert.ok(p.mflow.dataTypes.includes(t), t);
  assert.equal(p.easypass.research.officialPublicApi, false);
  assert.equal(p.mpass.research.officialPublicApi, false);
  assert.equal(p.mflow.research.officialPublicApi, false);
});

test('Channels without provider authorization: live channels need permission; statement/manual available', () => {
  const p = createPhase3Providers();
  const ch = (prov, mode = 'live') => Object.fromEntries(prov.channels({ dataMode: mode }).map((c) => [c.channel, c.state]));
  for (const id of ['easypass', 'mpass']) {
    const c = ch(p[id]);
    assert.equal(c[Channel.OFFICIAL_API], ChannelState.NEEDS_PROVIDER_PERMISSION);
    assert.equal(c[Channel.AUTHORIZED_ACCOUNT], ChannelState.NEEDS_PROVIDER_PERMISSION);
    assert.equal(c[Channel.STATEMENT_IMPORT], ChannelState.AVAILABLE);
    assert.equal(c[Channel.MANUAL_ENTRY], ChannelState.AVAILABLE);
    assert.equal(c[Channel.MOCK], ChannelState.DISABLED_IN_MODE);
  }
  const mf = ch(p.mflow);
  assert.equal(mf[Channel.STATEMENT_IMPORT], ChannelState.NOT_OFFERED);
  assert.equal(ch(p.easypass, 'mock')[Channel.AUTHORIZED_ACCOUNT], ChannelState.DISABLED_IN_MODE);
});

test('createConnector falls back to UnavailableConnector unless authorized (no auth / write scope / expired / no bridge)', () => {
  const ep = new EasyPassProvider();
  const now = () => new Date('2026-12-10T00:00:00Z').getTime();
  const bridge = createBridgeSim({ data: {}, now });
  const mk = (auths, b = bridge) => ep.createConnector({ channel: Channel.AUTHORIZED_ACCOUNT, authorizations: new AuthorizationRegister(auths), bridge: b, now });
  assert.equal(mk([]).kind, 'unavailable');
  assert.equal(mk([TEST_AUTH('easypass', { scopes: ['read', 'topup'] })]).kind, 'unavailable');
  assert.equal(mk([TEST_AUTH('easypass', { validUntil: '2026-06-01T00:00:00Z' })]).kind, 'unavailable');
  assert.equal(mk([TEST_AUTH('mpass')]).kind, 'unavailable');
  assert.equal(mk([TEST_AUTH('easypass')], null).kind, 'unavailable');
  assert.equal(mk([TEST_AUTH('easypass')]).kind, 'authorized-account');
  assert.equal(ep.createConnector({ channel: Channel.OFFICIAL_API }).kind, 'unavailable');
  assert.match(checkAuthorization(TEST_AUTH('easypass', { scopes: ['read', 'pay'] }), { providerId: 'easypass', channel: 'authorized-account' }).reason, /write scopes/);
});

test('AuthorizedAccountConnector refuses a bridge that exposes payment / form-automation methods', () => {
  const ep = new EasyPassProvider();
  const base = createBridgeSim({ data: {}, now: Date.now });
  for (const bad of ['topUp', 'payBill', 'solveCaptcha', 'fillForm']) {
    assert.throws(() => new AuthorizedAccountConnector({ provider: ep, authorization: TEST_AUTH('easypass'), bridge: { ...base, [bad]: async () => {} } }), (e) => e.code === ProviderErrorCode.READ_ONLY_VIOLATION, bad);
  }
});

test('normalizeSnapshot: Easy Pass cards + OBU, toll / top-up types, Thai amounts', () => {
  const s = new EasyPassProvider().normalizeSnapshot(simExport('easypass-export'));
  assert.equal(s.cards.length, 2);
  assert.deepEqual(s.cards.map((c) => c.kind), ['smartcard', 'obu']);
  assert.equal(s.cards[0].balanceTHB, 860);
  assert.equal(s.cards[1].plate, '2ขค5678');
  assert.deepEqual(s.transactions.map((t) => t.type), ['toll', 'toll', 'topup', 'toll']);
  const mp = new MPassProvider().normalizeSnapshot(simExport('mpass-export'));
  assert.equal(mp.transactions[1].type, 'topup'); // "เติมเงิน"
});

test('normalizeSnapshot: M-Flow multi-plate, default due date = pass + 7 days, payments', () => {
  const s = new MFlowProvider().normalizeSnapshot(simExport('mflow-export'));
  assert.deepEqual([...new Set(s.outstanding.map((o) => o.plate))], ['1กข1234', '2ขค5678']);
  const a = s.outstanding.find((o) => o.billId === 'SIM-MF-3001');
  assert.equal(new Date(a.dueDate).getTime() - new Date(a.tripAt).getTime(), 7 * 864e5);
  assert.equal(s.outstanding.find((o) => o.billId === 'SIM-MF-3101').dueDate, '2026-12-16T20:00:00+07:00');
  assert.equal(s.payments.length, 1);
});

// ---------------- account & session ----------------
test('Authorized account: owner signs in on provider page, snapshot applied read-only for all 3 providers', async () => {
  const { engine, acc, bridges, orchestrator } = await liveSetup();
  await connectAll(engine, acc);
  const res = await orchestrator.syncAll();
  assert.ok(res.every((r) => r.ok), JSON.stringify(res.map((r) => [r.provider, r.accounts.map((a) => a.error)])));
  const d = engine.getDashboard({ apiVersion: '2.0' });
  const ep = d.providers.find((p) => p.provider === 'easypass');
  assert.equal(ep.totalBalanceTHB, 955);
  assert.equal(ep.accounts[0].cards.find((c) => c.kind === 'obu').lowBalance, true); // 95 < 100
  assert.equal(engine.listTransactions({ provider: 'easypass', type: 'topup' }).length, 1);
  assert.equal(engine.listTransactions({ provider: 'mpass' }).length, 2);
  assert.ok(engine.listTransactions().every((t) => t.source === 'api'));
  assert.equal(engine.getSyncStatus(acc.easypass.accountId).status, 'connected');
  assert.equal(engine.getSyncStatus(acc.easypass.accountId).freshness.syncedAt != null, true);
  // sign-in always went to the provider's own page
  assert.equal(bridges.easypass.log[0].officialUrl, 'https://www.thaieasypass.com/');
  assert.equal(provenanceOf(engine.listTransactions()[0]).isReal, true);
  assert.equal(fetchCalls, 0);
});

test('Session expired -> status session-expired, session removed, owner re-login restores sync', async () => {
  const { engine, acc, clock, secretStore, orchestrator } = await liveSetup({ ttlMs: 20 * 60e3 });
  await connectAll(engine, acc);
  assert.ok((await orchestrator.syncProvider('easypass')).ok);
  clock.set('2026-12-10T10:00:00+07:00'); // past the 20-min provider session
  const r = await engine.syncAccount(acc.easypass.accountId);
  assert.equal(r.ok, false);
  assert.equal(r.error.code, ProviderErrorCode.SESSION_EXPIRED);
  assert.equal(engine.getSyncStatus(acc.easypass.accountId).status, 'session-expired');
  assert.ok(!(await secretStore.get(`session:${acc.easypass.accountId}`)));
  // data stays visible after expiry
  assert.equal(engine.getDashboard().providers.find((p) => p.provider === 'easypass').totalBalanceTHB, 955);
  await engine.connectAccount(acc.easypass.accountId);
  await engine.completeAccountConnection(acc.easypass.accountId, {});
  assert.equal((await engine.syncAccount(acc.easypass.accountId)).ok, true);
});

test('Owner cancels sign-in -> AUTH_FAILED; passwords / OTP are never accepted by the engine', async () => {
  const { engine, acc, bridges } = await liveSetup();
  bridges.easypass.ownerCompletes = false;
  await engine.connectAccount(acc.easypass.accountId);
  await assert.rejects(engine.completeAccountConnection(acc.easypass.accountId, {}), (e) => e.code === ProviderErrorCode.AUTH_FAILED);
  await assert.rejects(engine.completeAccountConnection(acc.easypass.accountId, { password: 'x', otp: '123456' }), /never accepts/);
});

test('Provider export carrying a credential field is rejected and nothing is stored', async () => {
  const { engine, acc, bridges } = await liveSetup();
  await connectAll(engine, acc);
  bridges.mpass.data = { ...simExport('mpass-export'), session: { cookie: 'abc' } };
  const r = await engine.syncAccount(acc.mpass.accountId);
  assert.equal(r.ok, false);
  assert.equal(r.error.code, ProviderErrorCode.INVALID_RESPONSE);
  assert.equal(engine.listTransactions({ provider: 'mpass' }).length, 0);
  assert.throws(() => assertNoSecrets({ a: [{ otp: '1' }] }));
});

// ---------------- multiple vehicles / M-Flow ----------------
test('M-Flow multiple plates: outstanding per plate, payments, due-soon + overdue alerts', async () => {
  const { engine, acc, orchestrator, clock } = await liveSetup();
  await connectAll(engine, acc);
  await orchestrator.syncProvider('mflow');
  const open = engine.listOutstanding({ provider: 'mflow' });
  assert.equal(open.length, 3);
  assert.deepEqual([...new Set(open.map((o) => o.plate))].sort(), ['1กข1234', '2ขค5678']);
  assert.equal(engine.listOutstanding({ provider: 'mflow', plate: '2ขค5678' }).length, 1);
  assert.equal(engine.listOutstanding({ provider: 'mflow', includePaid: true }).filter((o) => o.status === 'paid').length, 1);
  clock.set('2026-12-10T09:00:00+07:00');
  const fresh = await engine.evaluateAlerts();
  const rules = fresh.map((n) => n.ruleId);
  assert.ok(rules.includes('overdue'), rules.join(',')); // SIM-MF-3002 due 12-08
  assert.ok(rules.includes('outstanding'));
  clock.set('2026-12-13T09:00:00+07:00'); // SIM-MF-3001 due 12-15 08:00 -> D-3 window
  assert.ok((await engine.evaluateAlerts()).some((n) => n.ruleId === 'due-soon'));
});

// ---------------- deduplication ----------------
test('Dedup: re-sync of the same export adds nothing; statement import after API sync does not double count', async () => {
  const { engine, acc, orchestrator } = await liveSetup();
  await connectAll(engine, acc);
  await orchestrator.syncAll();
  const n = engine.listTransactions().length;
  const spend = engine.getExpenseReport({ period: 'lifetime' }).totalTHB;
  const again = await orchestrator.syncAll();
  assert.equal(engine.listTransactions().length, n);
  assert.ok(again.flatMap((r) => r.accounts).every((a) => a.ok && a.counts.inserted === 0));
  const csv = 'วันที่เวลา,หมายเลขบัตร,ด่าน,สายทาง,ประเภท,จำนวนเงิน,ยอดคงเหลือ\n09/12/2569 08:15,0000-1111-2222-3333,ด่านดินแดง,ทางพิเศษเฉลิมมหานคร,ผ่านทาง,50.00,910.00\n';
  const rep = await engine.importStatement({ accountId: acc.easypass.accountId, content: csv });
  assert.equal(rep.inserted, 0);
  assert.equal(engine.getExpenseReport({ period: 'lifetime' }).totalTHB, spend);
});

test('Smart Expenses: top-ups excluded; Easy Pass Plus paying an M-Flow lane is counted once', async () => {
  const { engine, acc, orchestrator } = await liveSetup();
  await connectAll(engine, acc);
  await orchestrator.syncProvider('mflow');
  // M-Flow bill for the OBU car at ทับช้าง 1 (same pass as Easy Pass tx SIM-EP-1004)
  await engine.addOutstanding({ provider: 'mflow', accountId: acc.mflow.accountId, plate: '2ขค5678', tripAt: '2026-12-08T09:05:00+07:00', plazaName: 'ทับช้าง 1', amountTHB: 30, source: 'manual' });
  await orchestrator.syncProvider('easypass');
  const settled = engine.listOutstanding({ provider: 'mflow', includePaid: true }).find((o) => o.plazaName === 'ทับช้าง 1' && o.plate === '2ขค5678');
  assert.equal(settled.status, 'paid');
  assert.equal(settled.settledBy.type, 'card-toll');
  const ex = buildSmartExpenses(engine);
  assert.equal(ex.filter((e) => e.amount === 30 && e.date === '2026-12-08' && e.provider === 'easypass').length, 1);
  assert.ok(ex.every((e) => !/เติมเงิน|top-?up/i.test(e.description)));
  assert.equal(new Set(ex.map((e) => e.tollId)).size, ex.length);
});

// ---------------- isolation / offline ----------------
test('Provider isolation: one connector crashing (non-provider error) does not affect the others', async () => {
  const { engine, acc, bridges, orchestrator } = await liveSetup();
  await connectAll(engine, acc);
  bridges.easypass.failWith = new TypeError('cannot read properties of undefined'); // bug inside a bridge
  const res = Object.fromEntries((await orchestrator.syncAll()).map((r) => [r.provider, r]));
  assert.equal(res.easypass.ok, false);
  assert.equal(res.mpass.ok, true);
  assert.equal(res.mflow.ok, true);
  assert.equal(engine.listTransactions({ provider: 'mpass' }).length, 2);
});

test('Circuit breaker: provider skipped after 3 failed runs, retried after cooldown', async () => {
  const { engine, acc, bridges, orchestrator, clock } = await liveSetup({ ttlMs: 864e5 });
  await connectAll(engine, acc);
  bridges.mpass.offline = true;
  for (let i = 0; i < 3; i++) assert.equal((await orchestrator.syncProvider('mpass')).ok, false);
  const skipped = await orchestrator.syncProvider('mpass');
  assert.equal(skipped.skipped, 'circuit-open');
  assert.equal((await orchestrator.syncProvider('easypass')).ok, true); // others unaffected
  bridges.mpass.offline = false;
  clock.set('2026-12-10T09:31:00+07:00');
  assert.equal((await orchestrator.syncProvider('mpass')).ok, true);
  assert.equal(orchestrator.breaker('mpass').failures, 0);
});

test('Offline -> online: last data shown as offline cache, recovery without duplicates', async () => {
  const { engine, acc, bridges, orchestrator, clock } = await liveSetup({ ttlMs: 864e5 });
  await connectAll(engine, acc);
  await orchestrator.syncProvider('easypass');
  const n = engine.listTransactions({ provider: 'easypass' }).length;
  assert.equal(orchestrator.providerView('easypass').dataState, DataState.LIVE);
  bridges.easypass.offline = true;
  clock.set('2026-12-10T12:00:00+07:00');
  const r = await orchestrator.syncProvider('easypass');
  assert.equal(r.ok, false);
  assert.equal(r.accounts[0].error.code, ProviderErrorCode.NETWORK);
  assert.equal(orchestrator.providerView('easypass').dataState, DataState.OFFLINE_CACHE);
  assert.equal(engine.getDashboard().providers.find((p) => p.provider === 'easypass').totalBalanceTHB, 955);
  bridges.easypass.offline = false;
  assert.equal((await orchestrator.syncProvider('easypass')).ok, true);
  assert.equal(orchestrator.providerView('easypass').dataState, DataState.LIVE);
  assert.equal(engine.listTransactions({ provider: 'easypass' }).length, n);
});

test('Stale data: no successful sync for 8 days -> stale state + stale-sync alert', async () => {
  const { engine, acc, orchestrator, clock, bridges } = await liveSetup({ ttlMs: 30 * 864e5 });
  await connectAll(engine, acc);
  await orchestrator.syncProvider('mpass');
  bridges.mpass.offline = false;
  clock.set('2026-12-18T09:00:00+07:00');
  assert.equal(orchestrator.providerView('mpass').dataState, DataState.STALE);
  assert.ok((await engine.evaluateAlerts()).some((n) => n.ruleId === 'stale-sync'));
});

test('Refresh plan respects provider limits and executes nothing', async () => {
  const { engine, acc, orchestrator, clock } = await liveSetup({ ttlMs: 864e5 });
  await connectAll(engine, acc);
  await orchestrator.syncAll();
  let plan = orchestrator.planRefresh();
  assert.equal(plan.executesNothing, true);
  assert.ok(plan.plan.every((p) => p.due === false));
  clock.set('2026-12-10T16:00:00+07:00'); // 7 h later: EP/MP (6 h) due, M-Flow (12 h) not yet
  plan = Object.fromEntries(orchestrator.planRefresh().plan.map((p) => [p.provider, p]));
  assert.equal(plan.easypass.due, true);
  assert.equal(plan.mflow.due, false);
});

test('Without provider authorization every live sync is refused and labelled provider-unavailable', async () => {
  const { engine, acc } = await liveSetup({ auth: false });
  await assert.rejects(engine.connectAccount(acc.easypass.accountId), (e) => e.code === ProviderErrorCode.PROVIDER_UNAVAILABLE);
  const r = await engine.syncAccount(acc.mflow.accountId);
  assert.equal(r.error.code, ProviderErrorCode.PROVIDER_UNAVAILABLE);
  assert.equal(engine.getSyncStatus(acc.mflow.accountId).status, 'provider-unavailable');
});

test('Mode isolation: authorized connector refused in mock mode; mock data refused in live mode', async () => {
  const mock = await new TollEngine({ clock: makeClock(), dataMode: 'mock' }).load();
  const ep = new EasyPassProvider();
  const c = ep.createConnector({ channel: Channel.AUTHORIZED_ACCOUNT, authorizations: new AuthorizationRegister([TEST_AUTH('easypass')]), bridge: createBridgeSim({ data: {}, now: Date.now }) });
  assert.throws(() => mock.providerManager.setConnector('easypass', c), (e) => e.code === ProviderErrorCode.MODE_VIOLATION);
  const { engine, acc } = await liveSetup();
  await assert.rejects(engine.syncMock({ accountId: acc.easypass.accountId }), (e) => e.code === ProviderErrorCode.MODE_VIOLATION);
  assert.throws(() => ep.createConnector({ channel: Channel.MOCK, dataMode: 'live' }), (e) => e.code === ProviderErrorCode.MODE_VIOLATION);
});

// ---------------- statement import ----------------
test('Statement import still works per provider (Easy Pass TH + M-Pass EN) in Phase 3', async () => {
  const { engine, acc } = await liveSetup({ auth: false });
  await engine.addCard({ accountId: acc.easypass.accountId, cardNumber: '0000-1111-2222-3333' });
  const ep = await engine.importStatement({ accountId: acc.easypass.accountId, content: fixture('easypass-statement-th.csv') });
  assert.ok(ep.inserted > 0 && ep.errors.length === 0);
  await engine.addCard({ accountId: acc.mpass.accountId, cardNumber: '5555-6666-7777-8888' });
  const mp = await engine.importStatement({ accountId: acc.mpass.accountId, content: fixture('mpass-statement-en.csv') });
  assert.ok(mp.inserted > 0);
  assert.equal(engine.getSyncStatus(acc.easypass.accountId).status, 'manual-import');
  assert.ok(engine.listTransactions().every((t) => provenanceOf(t).providerVerified === false));
});

// ---------------- integration contract v3 ----------------
test('Integration contract v3: Smart Toll view, Home widget, Notification feed, Smart Trip', async () => {
  const { engine, acc, orchestrator, providers } = await liveSetup();
  await connectAll(engine, acc);
  await orchestrator.syncAll();
  await engine.evaluateAlerts();
  const view = buildSmartTollView(engine, { providers, orchestrator });
  assert.equal(view.contractVersion, CONTRACT_VERSION);
  assert.equal(view.containsMockData, false);
  assert.ok(view.providers.every((p) => p.dataState === 'live' && p.channels.length === 5));
  assert.ok(view.providers.flatMap((p) => p.accounts.flatMap((a) => a.cards)).every((c) => c.provenance.isReal));
  const home = buildHomeWidget(engine);
  assert.equal(home.top.provider, 'mflow');
  assert.equal(home.top.severity, 'critical');
  assert.equal(home.providers.find((p) => p.provider === 'easypass').lowBalanceCards, 1);
  const feed = buildNotificationFeed(engine);
  assert.ok(feed.length > 0 && feed.every((n) => n.key.startsWith('smarttoll:') && n.isMock === false));
  assert.ok(Array.isArray(buildSmartTripTolls(engine)));
});

test('Bridge messages: round trip, version check, credentials and session handles refused', () => {
  const json = bridgeMessage('toll.home', { a: 1 }, { now: '2026-12-10T00:00:00Z' });
  const m = parseBridgeMessage(json);
  assert.equal(m.version, CONTRACT_VERSION); // 3.1 since Phase 4 (minor, backward compatible)
  assert.throws(() => parseBridgeMessage(JSON.stringify({ ...m, version: '4.0' })), /Unsupported/);
  assert.throws(() => bridgeMessage('toll.pay', {}), /Unknown/);
  assert.throws(() => bridgeMessage('toll.status', { handle: 'sim-handle-1' }), /credentials/);
  assert.throws(() => bridgeMessage('toll.status', { note: 'Bearer abc.def' }), /credentials/);
});

// ---------------- security & privacy ----------------
test('Security: session handles live only in the SecretStore, never in the Toll Store snapshot or errors', async () => {
  const { engine, acc, orchestrator, bridges } = await liveSetup();
  await connectAll(engine, acc);
  await orchestrator.syncAll();
  const snap = JSON.stringify(engine.exportSnapshot());
  assert.ok(!/sim-handle/.test(snap), 'handle leaked into Toll Store');
  bridges.easypass.failWith = new Error('upstream said access_token=SECRET123 password=hunter2');
  const r = await engine.syncAccount(acc.easypass.accountId);
  assert.ok(!/SECRET123|hunter2/.test(JSON.stringify(r)));
  assert.ok(!/SECRET123|hunter2/.test(JSON.stringify(engine.exportSnapshot())));
});

test('Guardrail: Phase 3 sources contain no network calls, timers, storage of passwords or payment code', () => {
  const root = fileURLToPath(new URL('../src/', import.meta.url));
  const files = [];
  const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); statSync(p).isDirectory() ? walk(p) : p.endsWith('.js') && files.push(p); } };
  walk(join(root, 'phase3'));
  files.push(join(root, 'integrations', 'dashx-v3.js'));
  for (const f of files) {
    const src = readFileSync(f, 'utf8').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.ok(!/\bfetch\(|XMLHttpRequest|WebSocket|setInterval\(|setTimeout\(|navigator\.sendBeacon/.test(src), `network/timer in ${f}`);
    assert.ok(!/async\s+(pay|topUp|topup|transfer|charge)\w*\(/.test(src), `payment method in ${f}`);
  }
});
