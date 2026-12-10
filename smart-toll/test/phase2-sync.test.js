// Phase 2 — provider manager, account connection, sync manager, mock/live isolation, security.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TollEngine, ProviderAdapter, ProviderManager, ProviderRegistry, MockConnector, PartnerApiConnector, ConnectionStatus,
  MemorySecretStore, WebStorageAdapter, redact, backoffDelay, DEFAULT_SYNC_POLICY, easyPassAdapter, mPassAdapter, createMFlowAdapter,
} from '../src/index.js';
import { makeClock, newEngine, FakeLocalStorage, fixture } from './helpers.js';
import { createPartnerSim, easyPassSimData, SIM_CONFIG } from './partner-sim.js';

let fetchCalls = 0;
globalThis.fetch = async () => {
  fetchCalls++;
  throw new Error('network forbidden');
};

async function liveEngineWithSim({ clock = makeClock('2026-12-09T10:00:00+07:00'), sleep = null, data = easyPassSimData(), ttl = 3600, policy } = {}) {
  const secretStore = new MemorySecretStore();
  const sim = createPartnerSim({ data, tokenTtlSec: ttl, now: () => new Date(clock()).getTime() });
  const engine = await new TollEngine({ clock, dataMode: 'live', secretStore, sleep, syncPolicy: policy }).load();
  engine.providerManager.setConnector('easypass', sim.connector());
  const acc = await engine.addAccount({ provider: 'easypass', ownerLabel: 'ทดสอบ' });
  const v1 = await engine.addVehicle({ plate: '1กข1234' });
  const v2 = await engine.addVehicle({ plate: '2ขค5678' });
  return { engine, sim, acc, clock, secretStore, v1, v2 };
}
async function connect(engine, accountId) {
  const r = await engine.connectAccount(accountId);
  return engine.completeAccountConnection(accountId, { state: r.state, code: 'auth-code-from-provider' });
}

test('Provider Manager: Phase 2 priority, real providers have no authorized connector', async () => {
  const { engine } = await newEngine();
  const list = engine.listProvidersV2();
  assert.deepEqual(list.map((p) => [p.id, p.developmentPriority]).sort((a, b) => a[1] - b[1]), [['easypass', 1], ['mpass', 2], ['mflow', 3]]);
  for (const p of list) {
    assert.equal(p.connection.kind, 'unavailable');
    assert.equal(p.connection.available, false);
    assert.equal(p.capabilities.liveSync, false);
  }
  assert.deepEqual(list.find((p) => p.id === 'mflow').connection.alternatives, ['trip-inference', 'manual-entry', 'official-link']);
});

test('Provider Adapter: a new provider is added without changing the core', async () => {
  const { engine } = await newEngine();
  const newcomer = new ProviderAdapter({ id: 'newway', displayName: 'NewWay', displayNameTh: 'นิวเวย์', operator: 'TEST', priority: 9, capabilities: { manualEntry: true, statementImport: true, officialLink: false, tripInference: false, liveSync: false, billing: 'prepaid-card' }, officialLinks: {}, statementProfile: null });
  engine.providerManager.registerProvider(newcomer);
  const acc = await engine.addAccount({ provider: 'newway' });
  const card = await engine.addCard({ accountId: acc.accountId, cardNumber: '1234-5678-9012' });
  await engine.manual.addToll({ cardId: card.cardId, occurredAt: '2026-12-09 08:00', plazaName: 'ด่านทดสอบ', amountTHB: 20 });
  assert.equal(engine.getExpenseReport({ period: 'day', at: '2026-12-09' }).byProvider.newway, 20);
  assert.equal(engine.getSyncStatus(acc.accountId).status, 'manual-import');
});

test('read-only: connectors with money-moving methods are rejected; POST to provider API is blocked', async () => {
  const pm = new ProviderManager({ registry: new ProviderRegistry([easyPassAdapter, mPassAdapter, createMFlowAdapter()]) });
  const evil = { providerId: 'easypass', kind: 'partner-api', isLive: true, describe: () => ({}), topUp() {}, payBill() {} };
  assert.throws(() => pm.setConnector('easypass', evil), { code: 'E_READ_ONLY_VIOLATION' });
  const sim = createPartnerSim({ data: easyPassSimData() });
  const c = sim.connector();
  const proto = Object.getOwnPropertyNames(PartnerApiConnector.prototype);
  assert.ok(!proto.some((m) => /pay|topup|transfer|charge/i.test(m)), 'no write methods in partner connector');
  // a misconfiguration where a POST would hit the provider API is refused before sending
  const bad = sim.connector({ apiBaseUrl: 'https://partner.example.test/oauth/' });
  const b = await bad.beginConnect({ accountId: 'a' });
  const before = sim.requests.length;
  await assert.rejects(bad.completeConnect({ state: b.state, code: 'c' }), { code: 'E_READ_ONLY_VIOLATION' });
  assert.equal(sim.requests.length, before, 'request never sent');
});

test('real providers: manual sync reports provider-unavailable; statement import => manual-import => stale-data', async () => {
  const { engine, clock } = await newEngine({ dataMode: 'live' });
  const acc = await engine.addAccount({ provider: 'easypass' });
  await engine.addCard({ accountId: acc.accountId, cardNumber: '0000-1111-2222-3333' });
  const r = await engine.syncAccount(acc.accountId);
  assert.equal(r.ok, false);
  assert.equal(r.error.code, 'E_PROVIDER_UNAVAILABLE');
  assert.equal(r.status.status, ConnectionStatus.PROVIDER_UNAVAILABLE);
  await engine.importStatement({ accountId: acc.accountId, content: fixture('easypass-statement-th.csv') });
  assert.equal(engine.getSyncStatus(acc.accountId).status, ConnectionStatus.MANUAL_IMPORT);
  assert.equal(engine.getSyncStatus(acc.accountId).freshness.level, 'fresh');
  clock.advanceDays(2);
  assert.equal(engine.getSyncStatus(acc.accountId).freshness.level, 'aging');
  clock.advanceDays(6);
  assert.equal(engine.getSyncStatus(acc.accountId).status, ConnectionStatus.STALE_DATA);
  assert.equal(fetchCalls, 0);
});

test('account connection: OAuth2 PKCE, owner authenticates on provider page, Dash X never takes password/OTP', async () => {
  const { engine, sim, acc, secretStore } = await liveEngineWithSim();
  assert.equal(engine.getSyncStatus(acc.accountId).status, ConnectionStatus.DISCONNECTED);
  const begin = await engine.connectAccount(acc.accountId);
  assert.equal(begin.step, 'redirect');
  const u = new URL(begin.url);
  assert.equal(u.origin + u.pathname, SIM_CONFIG.authorizeUrl);
  assert.equal(u.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(u.searchParams.get('code_challenge').length, 43);
  assert.ok(!u.searchParams.has('code_verifier'), 'verifier never leaves the device');
  await assert.rejects(engine.completeAccountConnection(acc.accountId, { state: begin.state, password: 'hunter2' }), { code: 'E_VALIDATION' });
  await assert.rejects(engine.completeAccountConnection(acc.accountId, { state: begin.state, otp: '123456' }), { code: 'E_VALIDATION' });
  const st = await engine.completeAccountConnection(acc.accountId, { state: begin.state, code: 'abc' });
  assert.equal(st.status, ConnectionStatus.CONNECTED);
  assert.equal(st.isLive, true);
  assert.equal(sim.lastVerifierOk, true);
  assert.equal(secretStore.size, 1);
  const snap = JSON.stringify(engine.exportSnapshot());
  assert.ok(!/SECRET|sim-access|sim-refresh|refresh_token|access_token/.test(snap), 'no token in Toll Store');
  // replayed / unknown state
  await assert.rejects(engine.completeAccountConnection(acc.accountId, { state: begin.state, code: 'abc' }), { code: 'E_AUTH_FAILED' });
});

test('authentication failure: owner denies consent / token endpoint rejects', async () => {
  const { engine, sim, acc } = await liveEngineWithSim();
  let b = await engine.connectAccount(acc.accountId);
  await assert.rejects(engine.completeAccountConnection(acc.accountId, { state: b.state, error: 'access_denied' }), { code: 'E_AUTH_FAILED' });
  assert.equal(engine.getSyncStatus(acc.accountId).status, ConnectionStatus.DISCONNECTED);
  sim.tokenFail = 400;
  b = await engine.connectAccount(acc.accountId);
  await assert.rejects(engine.completeAccountConnection(acc.accountId, { state: b.state, code: 'bad' }), { code: 'E_AUTH_FAILED' });
  const s = engine.getSyncStatus(acc.accountId);
  assert.equal(s.lastError.code, 'E_AUTH_FAILED');
  assert.equal(s.consecutiveFailures, 2);
});

test('sync (simulated partner): multi-card, balances, history, top-ups, vehicle mapping, no duplicates', async () => {
  const { engine, acc, v1, v2 } = await liveEngineWithSim();
  await connect(engine, acc.accountId);
  const r = await engine.syncAccount(acc.accountId);
  assert.equal(r.ok, true, JSON.stringify(r.error));
  assert.deepEqual([r.counts.cards, r.counts.balances, r.counts.inserted], [2, 2, 4]);
  const cards = engine.listAccounts()[0].cards;
  assert.deepEqual(cards.map((c) => c.maskedNumber).sort(), ['•••• 3333', '•••• 4444']);
  assert.equal(engine.getVehicle(v1.vehicleId).links[0].cardId, cards.find((c) => c.last4 === '3333').cardId);
  assert.equal(engine.getVehicle(v2.vehicleId).links[0].cardId, cards.find((c) => c.last4 === '4444').cardId);
  assert.equal(engine.listTransactions({ type: 'topup' }).length, 1);
  assert.ok(engine.listTransactions().every((t) => t.source === 'api'));
  const st = engine.getSyncStatus(acc.accountId);
  assert.equal(st.status, ConnectionStatus.CONNECTED);
  assert.equal(engine.getLastSync('easypass', acc.accountId).method, 'api');
  // re-sync: nothing new
  const r2 = await engine.syncAccount(acc.accountId);
  assert.deepEqual([r2.counts.inserted, r2.counts.duplicates], [0, 4]);
  // statement of the same passes (no txId) is recognised as the same records
  const cardA = cards.find((c) => c.last4 === '3333');
  const stmt = 'occurredAt,type,plazaName,amountTHB\n2026-12-08T08:05:00+07:00,toll,ด่านดินแดง,50\n';
  const imp = await engine.importStatement({ accountId: acc.accountId, cardId: cardA.cardId, content: stmt });
  assert.equal(imp.inserted, 0);
  assert.equal(engine.listTransactions().length, 4);
});

test('session expiration: refresh succeeds; refresh rejected => session-expired and token wiped', async () => {
  const { engine, sim, acc, clock, secretStore } = await liveEngineWithSim({ ttl: 600 });
  await connect(engine, acc.accountId);
  clock.set('2026-12-09T10:20:00+07:00'); // token (10 min) expired
  const r = await engine.syncAccount(acc.accountId);
  assert.equal(r.ok, true);
  assert.ok(sim.requests.some((q) => q.body?.includes('grant_type=refresh_token')));
  clock.set('2026-12-09T11:00:00+07:00');
  sim.refreshFail = 401;
  const r2 = await engine.syncAccount(acc.accountId);
  assert.equal(r2.ok, false);
  assert.equal(r2.error.code, 'E_SESSION_EXPIRED');
  assert.equal(r2.status.status, ConnectionStatus.SESSION_EXPIRED);
  assert.equal(secretStore.size, 0, 'expired session removed');
  // data from the last good sync is still available offline
  assert.equal(engine.listTransactions().length, 4);
  assert.equal(engine.getLastSync('easypass', acc.accountId).result, 'error');
  assert.ok(engine.getLastSync('easypass', acc.accountId).syncedAt);
  // owner reconnects
  sim.refreshFail = null;
  await connect(engine, acc.accountId);
  assert.equal(engine.getSyncStatus(acc.accountId).status, ConnectionStatus.CONNECTED);
});

test('session rejected mid-sync (401 on API) triggers one refresh then succeeds', async () => {
  const { engine, sim, acc } = await liveEngineWithSim();
  await connect(engine, acc.accountId);
  sim.failPlan.push({ status: 401 });
  const r = await engine.syncAccount(acc.accountId);
  assert.equal(r.ok, true);
  assert.equal(sim.requests.filter((q) => q.body?.includes('refresh_token')).length, 1);
});

test('retry with backoff (host-provided sleep), rate limit Retry-After, sync failure keeps cached data', async () => {
  const delays = [];
  const { engine, sim, acc } = await liveEngineWithSim({ sleep: async (ms) => delays.push(ms) });
  await connect(engine, acc.accountId);
  sim.failPlan.push({ status: 503 }, { throw: 'ECONNRESET access_token=leaky123' });
  const r = await engine.syncAccount(acc.accountId);
  assert.equal(r.ok, true);
  assert.equal(r.attempts, 3);
  assert.deepEqual(delays, [2000, 4000]);
  delays.length = 0;
  sim.failPlan.push({ status: 429, headers: { 'retry-after': '30' } }, { status: 500 }, { status: 500 });
  const r2 = await engine.syncAccount(acc.accountId);
  assert.equal(r2.ok, false);
  assert.equal(r2.error.code, 'E_PROVIDER_ERROR');
  assert.equal(r2.error.transient, true);
  assert.deepEqual(delays, [30000, 4000]);
  assert.equal(r2.status.status, ConnectionStatus.PROVIDER_UNAVAILABLE);
  assert.ok(r2.nextRetryAt);
  assert.equal(engine.listTransactions().length, 4, 'cached data kept');
  assert.equal(backoffDelay(10, DEFAULT_SYNC_POLICY), DEFAULT_SYNC_POLICY.maxDelayMs);
});

test('no host sleep => no in-call retry, nextRetryAt returned (no timers in engine)', async () => {
  const { engine, sim, acc, clock } = await liveEngineWithSim();
  await connect(engine, acc.accountId);
  sim.failPlan.push({ throw: 'socket hang up' });
  const r = await engine.syncAccount(acc.accountId);
  assert.equal(r.ok, false);
  assert.equal(r.attempts, 1);
  assert.equal(r.error.code, 'E_NETWORK');
  assert.equal(r.nextRetryAt, new Date(new Date(clock()).getTime() + 2000).toISOString());
  const plan = engine.planAutoSync(new Date(new Date(clock()).getTime() + 3000).toISOString());
  assert.equal(plan.autoSyncEnabled, false, 'scheduler is never enabled in Phase 2');
  assert.deepEqual(plan.due.map((d) => d.reason), ['retry']);
});

test('auto-sync policy cannot be switched on in Phase 2', async () => {
  const { engine } = await newEngine({ syncPolicy: { autoSyncEnabled: true } });
  assert.equal(engine.planAutoSync().autoSyncEnabled, false);
});

test('data validation: malformed provider data is rejected as a whole', async () => {
  const data = easyPassSimData();
  data.transactions.push({ txId: 'EP-BAD', cardRef: 'EXT-CARD-A', type: 'toll', occurredAt: 'yesterday', plazaName: 'x', amountTHB: -10 });
  const { engine, acc } = await liveEngineWithSim({ data });
  await connect(engine, acc.accountId);
  const r = await engine.syncAccount(acc.accountId);
  assert.equal(r.ok, false);
  assert.equal(r.error.code, 'E_INVALID_RESPONSE');
  assert.equal(engine.listTransactions().length, 0, 'nothing partially applied');
  assert.equal(engine.listAccounts()[0].cards.length, 0);
});

test('M-Flow via (simulated) partner: bills, due date, payment history; card-paid M-Flow counted once', async () => {
  const clock = makeClock('2026-12-09T10:00:00+07:00');
  const sim = createPartnerSim({
    now: () => new Date(clock()).getTime(),
    data: {
      providerUpdatedAt: '2026-12-09T02:00:00Z',
      cards: [],
      transactions: [],
      outstanding: [
        { billId: 'MF-1', plate: '1กข1234', tripAt: '2026-12-05T01:00:00Z', plazaName: 'ทับช้าง 1', amountTHB: 30, dueDate: '2026-12-12T01:00:00Z', status: 'unpaid' },
        { billId: 'MF-2', plate: '1กข1234', tripAt: '2026-12-01T01:00:00Z', plazaName: 'ธัญบุรี 1', amountTHB: 25, dueDate: '2026-12-08T01:00:00Z', status: 'unpaid' },
        { billId: 'MF-3', plate: '2ขค5678', tripAt: '2026-11-20T01:00:00Z', plazaName: 'ทับช้าง 2', amountTHB: 30, dueDate: '2026-11-27T01:00:00Z', status: 'unpaid' },
      ],
      payments: [{ paymentId: 'P-9', billIds: ['MF-3'], paidAt: '2026-11-25T05:00:00Z', amountTHB: 30, channel: 'MFlowThai app' }],
    },
  });
  const engine = await new TollEngine({ clock, dataMode: 'live' }).load();
  engine.providerManager.setConnector('mflow', sim.connector({ providerId: 'mflow' }));
  const mf = await engine.addAccount({ provider: 'mflow' });
  await engine.addVehicle({ plate: '1กข1234' });
  await engine.addVehicle({ plate: '2ขค5678' });
  await connect(engine, mf.accountId);
  const r = await engine.syncAccount(mf.accountId);
  assert.equal(r.ok, true, JSON.stringify(r.error));
  assert.equal(r.counts.payments, 1);
  const open = engine.listOutstanding();
  assert.equal(open.length, 2);
  assert.equal(open.find((o) => o.providerBillId === 'MF-2').effectiveStatus, 'overdue');
  const hist = engine.listOutstanding({ includePaid: true }).find((o) => o.providerBillId === 'MF-3');
  assert.equal(hist.status, 'paid');
  const alerts = await engine.evaluateAlerts();
  assert.ok(alerts.some((a) => a.ruleId === 'overdue'));
  assert.ok(alerts.some((a) => a.ruleId === 'due-soon' && a.data.daysLeft === 3));
  assert.equal(engine.getExpenseReport({ period: 'month', at: '2026-11-25' }).byProvider.mflow, 30, 'payment counted as M-Flow spend');

  // Easy Pass Plus: Easy Pass card pays an M-Flow lane -> M-Flow item settled, counted once
  const ep = await engine.addAccount({ provider: 'easypass' });
  const card = await engine.addCard({ accountId: ep.accountId, cardNumber: '0000-1111-2222-3333' });
  await engine.linkVehicle({ vehicleId: engine.findVehicleByPlate('1กข1234').vehicleId, accountId: ep.accountId, cardId: card.cardId });
  await engine.manual.addToll({ cardId: card.cardId, occurredAt: '2026-12-05T01:03:00Z', plazaName: 'ทับช้าง 1', amountTHB: 30 });
  const mf1 = engine.listOutstanding({ includePaid: true }).find((o) => o.providerBillId === 'MF-1');
  assert.equal(mf1.status, 'paid');
  assert.equal(mf1.settledBy.type, 'card-toll');
  const dec = engine.getExpenseReport({ period: 'month', at: '2026-12-05' });
  assert.equal(dec.totalTHB, 30, 'not 60');
});

test('mock / live isolation', async () => {
  const ls = new FakeLocalStorage();
  const clock = makeClock();
  const live = await new TollEngine({ clock, dataMode: 'live', storage: new WebStorageAdapter(ls) }).load();
  const acc = await live.addAccount({ provider: 'easypass' });
  const card = await live.addCard({ accountId: acc.accountId, cardNumber: '0000-1111-2222-3333' });
  await assert.rejects(live.syncMock({ accountId: acc.accountId }), { code: 'E_MODE_VIOLATION' });
  await assert.rejects(live.recordBalance({ cardId: card.cardId, amountTHB: 10, source: 'mock' }), { code: 'E_MODE_VIOLATION' });
  assert.throws(() => live.providerManager.setConnector('easypass', new MockConnector({ providerId: 'easypass' })), { code: 'E_MODE_VIOLATION' });

  const mock = await new TollEngine({ clock, dataMode: 'mock', storage: new WebStorageAdapter(ls) }).load();
  assert.equal(mock.listAccounts().length, 0, 'mock store does not see live data');
  const macc = await mock.addAccount({ provider: 'easypass' });
  await mock.addCard({ accountId: macc.accountId, cardNumber: '0000-1111-2222-3333' });
  const sim = createPartnerSim({ data: easyPassSimData() });
  assert.throws(() => mock.providerManager.setConnector('easypass', sim.connector()), { code: 'E_MODE_VIOLATION' });
  const r = await mock.syncAccount(macc.accountId);
  assert.equal(r.ok, true);
  assert.equal(r.status.status, ConnectionStatus.MOCK_DATA);
  assert.equal(r.status.isLive, false);
  const d = mock.getDashboard({ apiVersion: '2.0' });
  assert.equal(d.dataMode, 'mock');
  assert.equal(d.containsMockData, true);
  const notes = await mock.evaluateAlerts();
  assert.ok(notes.length && notes.every((n) => n.title.startsWith('MOCK · ') && n.data.isMock !== false));
  assert.ok(mock.exportPwaExpenses().every((e) => e.description.endsWith('· MOCK')));
  // live store untouched
  const live2 = await new TollEngine({ clock, dataMode: 'live', storage: new WebStorageAdapter(ls) }).load();
  assert.equal(live2.listTransactions().length, 0);
  assert.ok(ls.getItem('dashx.smarttoll.state.v1') && ls.getItem('dashx.smarttoll.state.mock.v1'));
  // simulated failure in mock mode
  mock.providerManager.setConnector('easypass', new MockConnector({ providerId: 'easypass', failPlan: ['E_NETWORK'] }));
  const f = await mock.syncAccount(macc.accountId);
  assert.equal(f.ok, false);
  assert.equal(f.error.code, 'E_NETWORK');
});

test('security regression: secrets never persisted or leaked in errors', async () => {
  const ls = new FakeLocalStorage();
  const clock = makeClock('2026-12-09T10:00:00+07:00');
  const sim = createPartnerSim({ data: easyPassSimData(), now: () => new Date(clock()).getTime() });
  const engine = await new TollEngine({ clock, dataMode: 'live', storage: new WebStorageAdapter(ls), secretStore: new MemorySecretStore() }).load();
  engine.providerManager.setConnector('easypass', sim.connector());
  const acc = await engine.addAccount({ provider: 'easypass' });
  await connect(engine, acc.accountId);
  sim.failPlan.push({ throw: 'fail Authorization: Bearer sim-access-1-SECRET password=hunter2 otp=123456' });
  const r = await engine.syncAccount(acc.accountId);
  assert.equal(r.ok, false);
  const everything = [...ls.m.values()].join('\n') + JSON.stringify(r) + JSON.stringify(engine.exportSnapshot()) + JSON.stringify(engine.listSyncStatuses());
  for (const s of ['sim-access', 'sim-refresh', 'SECRET', 'hunter2', '123456', 'code_verifier']) assert.ok(!everything.includes(s), `leaked ${s}`);
  assert.equal(redact('refresh_token=abc&x=1'), 'refresh_token=[REDACTED]&x=1');
  assert.equal(redact('{"password":"p@ss"}'), '{"password":"[REDACTED]"}');
  assert.equal(JSON.stringify({ s: engine.secretStore }), '{"s":"[MemorySecretStore]"}');
  // PDPA wipe clears sessions too
  await engine.wipe();
  assert.equal(engine.secretStore.size, 0);
  // partner connector requires https endpoints
  assert.throws(() => new PartnerApiConnector({ ...SIM_CONFIG, apiBaseUrl: 'http://insecure.example.test/' }, sim.transport), /https/);
  assert.equal(fetchCalls, 0);
});
