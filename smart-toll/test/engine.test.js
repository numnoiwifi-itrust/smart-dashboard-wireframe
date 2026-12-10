import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TollEngine, WebStorageAdapter, EncryptedStorage, MemoryStorage, generateStorageKey, ProviderAdapter, ProviderRegistry,
  easyPassAdapter, mPassAdapter, createMFlowAdapter, Provider, TollError,
} from '../src/index.js';
import { fixture, makeClock, newEngine, FakeLocalStorage } from './helpers.js';

// Guard: the engine must never touch the network in Phase 1.
let fetchCalls = 0;
globalThis.fetch = async () => {
  fetchCalls++;
  throw new Error('network is forbidden in Smart Toll Phase 1 tests');
};

async function seed(engine) {
  const ep1 = await engine.addAccount({ provider: Provider.EASY_PASS, ownerLabel: 'บัญชีส่วนตัว' });
  const ep2 = await engine.addAccount({ provider: Provider.EASY_PASS, ownerLabel: 'บัญชีบริษัท' });
  const mp = await engine.addAccount({ provider: Provider.M_PASS, ownerLabel: 'บัญชีส่วนตัว' });
  const mf = await engine.addAccount({ provider: Provider.M_FLOW, ownerLabel: 'บัญชีส่วนตัว' });
  const c1 = await engine.addCard({ accountId: ep1.accountId, cardNumber: '0000-1111-2222-3333', label: 'Aion V' });
  const c2 = await engine.addCard({ accountId: ep1.accountId, cardNumber: '0000-1111-2222-4444', label: 'รถสำรอง', kind: 'obu' });
  const c3 = await engine.addCard({ accountId: ep2.accountId, cardNumber: '9999-8888-7777-6666', label: 'รถบริษัท' });
  const c4 = await engine.addCard({ accountId: mp.accountId, cardNumber: '5555-6666-7777-8888' });
  const v1 = await engine.addVehicle({ plate: '1กข 1234', province: 'กรุงเทพมหานคร', label: 'Aion V' });
  const v2 = await engine.addVehicle({ plate: '2ขค 5678', province: 'นนทบุรี', label: 'รถบริษัท' });
  await engine.linkVehicle({ vehicleId: v1.vehicleId, accountId: ep1.accountId, cardId: c1.cardId });
  await engine.linkVehicle({ vehicleId: v1.vehicleId, accountId: mp.accountId, cardId: c4.cardId });
  await engine.linkVehicle({ vehicleId: v1.vehicleId, accountId: mf.accountId });
  await engine.linkVehicle({ vehicleId: v2.vehicleId, accountId: ep2.accountId, cardId: c3.cardId });
  await engine.linkVehicle({ vehicleId: v2.vehicleId, accountId: mf.accountId });
  return { ep1, ep2, mp, mf, c1, c2, c3, c4, v1, v2 };
}

test('multi-account, multi-card, multi-vehicle model', async () => {
  const { engine } = await newEngine();
  const s = await seed(engine);
  assert.equal(engine.listAccounts({ provider: 'easypass' }).length, 2);
  const acc = engine.listAccounts().find((a) => a.accountId === s.ep1.accountId);
  assert.equal(acc.cards.length, 2);
  assert.deepEqual(acc.vehicles.map((v) => v.plate), ['1กข1234']);
  const mflowAcc = engine.listAccounts({ provider: 'mflow' })[0];
  assert.equal(mflowAcc.vehicles.length, 2, 'one M-Flow account covers two plates');
  assert.equal(engine.vehicleForCard(s.c3.cardId).plate, '2ขค5678');
  // raw card number never persisted
  const raw = JSON.stringify(engine.exportSnapshot());
  assert.ok(!raw.includes('0000111122223333') && !raw.includes('0000-1111-2222-3333'));
  assert.equal(s.c1.maskedNumber, '•••• 3333');
  // conflicts / validation
  await assert.rejects(engine.addCard({ accountId: s.ep2.accountId, cardNumber: '0000 1111 2222 3333' }), { code: 'E_CONFLICT' });
  await assert.rejects(engine.addCard({ accountId: s.mf.accountId, cardNumber: '123456789' }), { code: 'E_VALIDATION' });
  await assert.rejects(engine.addVehicle({ plate: '1กข-1234', province: 'กรุงเทพมหานคร' }), { code: 'E_CONFLICT' });
  await assert.rejects(engine.linkVehicle({ vehicleId: s.v1.vehicleId, accountId: s.ep2.accountId, cardId: s.c1.cardId }), { code: 'E_VALIDATION' });
  await assert.rejects(engine.addAccount({ provider: 'unknown' }), { code: 'E_PROVIDER_UNSUPPORTED' });
});

test('Manual Provider: balance, toll, top-up; LastSync = manual', async () => {
  const { engine, clock } = await newEngine();
  const s = await seed(engine);
  await engine.manual.recordBalance({ cardId: s.c1.cardId, amountTHB: 350 });
  const r = await engine.manual.addToll({ cardId: s.c1.cardId, occurredAt: '2026-12-09 08:00', plazaName: 'ด่านดินแดง', amountTHB: 50 });
  assert.equal(r.status, 'inserted');
  assert.equal(r.transaction.source, 'manual');
  const again = await engine.manual.addToll({ cardId: s.c1.cardId, occurredAt: '2026-12-09 08:00:40', plazaName: 'ด่านดินแดง ', amountTHB: 50 });
  assert.equal(again.status, 'duplicate', 'same pass typed twice is ignored');
  await engine.manual.addTopup({ cardId: s.c1.cardId, occurredAt: '2026-12-09 09:00', amountTHB: 500 });
  assert.equal(engine.getBalance(s.c1.cardId).amountTHB, 350);
  const ls = engine.getLastSync('easypass', s.ep1.accountId);
  assert.equal(ls.method, 'manual');
  assert.equal(ls.syncedAt, clock());
  await assert.rejects(engine.manual.addToll({ cardId: s.c1.cardId, occurredAt: '2026-12-09 08:00', plazaName: 'x', amountTHB: -5 }), { code: 'E_VALIDATION' });
});

test('Statement import + duplicate protection (PoC pass criterion 1 & 2)', async () => {
  const { engine } = await newEngine();
  const s = await seed(engine);
  const content = fixture('easypass-statement-th.csv');
  const r1 = await engine.importStatement({ accountId: s.ep1.accountId, content, fileName: 'easypass.csv' });
  assert.equal(r1.inserted, 8);
  assert.equal(r1.duplicates, 0);
  assert.equal(r1.errors.length, 0);
  assert.equal(r1.provisional, true);
  // monthly totals equal statement (toll only): Nov 50+55+50+45+50 = 250, Dec 50+55 = 105
  assert.deepEqual(r1.totalsByMonth, { '2026-11': 250, '2026-12': 105 });
  assert.equal(engine.getSummary({ period: 'month', at: '2026-11-15 12:00', cardId: s.c1.cardId }).tollTHB, 250);
  assert.equal(engine.getSummary({ period: 'month', at: '2026-12-01 12:00', cardId: s.c1.cardId }).tollTHB, 105);
  // balance taken from last row
  assert.equal(engine.getBalance(s.c1.cardId).amountTHB, 1645);
  assert.equal(engine.getBalance(s.c1.cardId).source, 'statement');
  // card resolved from card number column even though the account has 2 cards
  assert.ok(engine.listTransactions({ accountId: s.ep1.accountId }).every((t) => t.cardId === s.c1.cardId));

  // re-import same file -> zero new rows
  const r2 = await engine.importStatement({ accountId: s.ep1.accountId, content });
  assert.equal(r2.inserted, 0);
  assert.equal(r2.duplicates, 8);
  assert.equal(engine.listTransactions().length, 8);
  assert.equal(engine.getLastSync('easypass', s.ep1.accountId).method, 'statement');
});

test('manual entry later confirmed by statement is merged, not duplicated', async () => {
  const { engine } = await newEngine();
  const s = await seed(engine);
  await engine.manual.addToll({ cardId: s.c1.cardId, occurredAt: '2026-12-06 08:00', plazaName: 'ด่านดินแดง', amountTHB: 50 });
  const r = await engine.importStatement({ accountId: s.ep1.accountId, cardId: s.c1.cardId, content: fixture('dashx-canonical.csv') });
  assert.equal(r.merged, 1);
  assert.equal(r.inserted, 1);
  const tx = engine.listTransactions({ cardId: s.c1.cardId });
  assert.equal(tx.length, 2);
  const merged = tx.find((t) => t.providerTxId === 'EP-9001');
  assert.equal(merged.source, 'statement');
  // importing again is a pure duplicate
  const r2 = await engine.importStatement({ accountId: s.ep1.accountId, cardId: s.c1.cardId, content: fixture('dashx-canonical.csv') });
  assert.deepEqual([r2.inserted, r2.merged, r2.duplicates], [0, 0, 2]);
});

test('M-Pass statement: single-card account, period boundary at Bangkok midnight', async () => {
  const { engine } = await newEngine();
  const s = await seed(engine);
  const r = await engine.importStatement({ accountId: s.mp.accountId, content: fixture('mpass-statement-en.csv') });
  assert.equal(r.inserted, 5);
  assert.deepEqual(r.totalsByMonth, { '2026-11': 125, '2026-12': 30 });
  const dec = engine.getSummary({ period: 'month', at: '2026-12-09', provider: 'mpass' });
  assert.equal(dec.tollTHB, 30);
  assert.equal(dec.topupTHB, 500);
});

test('statement errors: partial result and account/card checks', async () => {
  const { engine } = await newEngine();
  const s = await seed(engine);
  // ep1 has two cards and bad-rows.csv has no card column -> must pass cardId
  const noCard = await engine.importStatement({ accountId: s.ep1.accountId, content: fixture('bad-rows.csv') });
  assert.equal(noCard.inserted, 0);
  assert.equal(noCard.errors.length, 4);
  assert.equal(engine.getLastSync('easypass', s.ep1.accountId).result, 'error');
  const ok = await engine.importStatement({ accountId: s.ep1.accountId, cardId: s.c2.cardId, content: fixture('bad-rows.csv') });
  assert.equal(ok.inserted, 1);
  assert.equal(ok.errors.length, 3);
  assert.equal(engine.getLastSync('easypass', s.ep1.accountId).result, 'partial');
  // card from another account in the file -> row error
  const other = await engine.importStatement({ accountId: s.ep2.accountId, content: fixture('easypass-statement-th.csv') });
  assert.equal(other.inserted, 0);
  assert.match(other.errors[0].message, /another account/);
  // M-Flow has no statement import in Phase 1
  await assert.rejects(engine.importStatement({ accountId: s.mf.accountId, content: 'x' }), { code: 'E_CAPABILITY_UNAVAILABLE' });
});

test('M-Flow: trip inference (+7 days), manual confirmation merges, payment recorded by user', async () => {
  const { engine } = await newEngine();
  const s = await seed(engine);
  const trips = JSON.parse(fixture('smart-trips.json'));
  const r = await engine.inferFromTrips(trips);
  assert.equal(r.inserted, 2, 'only M-Flow plazas, only trips with a plate');
  const o = engine.listOutstanding({ plate: '1กข1234' });
  assert.equal(o.length, 2);
  const first = o.find((x) => x.plazaName === 'ทับช้าง 1');
  assert.equal(first.status, 'unknown');
  assert.equal(first.confidence, 'possible');
  assert.equal(first.amountTHB, null);
  assert.equal(first.dueDate, '2026-12-08T00:50:00.000Z', 'trip 2026-12-01 07:50 +7 days');
  assert.equal(first.accountId, s.mf.accountId, 'resolved via vehicle link');
  // inference is idempotent
  assert.equal((await engine.inferFromTrips(trips)).duplicates, 2);
  // user confirms amount from official app -> merged into same item
  const m = await engine.manual.addOutstanding({ provider: 'mflow', plate: '1กข 1234', tripAt: '2026-12-01 07:50', plazaName: 'ทับช้าง 1', amountTHB: 30 });
  assert.equal(m.status, 'merged');
  assert.equal(m.outstanding.amountTHB, 30);
  assert.equal(m.outstanding.confidence, 'confirmed');
  assert.equal(m.outstanding.status, 'unpaid');
  assert.equal(engine.listOutstanding().length, 2);
  // payment recorded (user paid via official channel)
  const pay = await engine.manual.recordPayment({ outstandingIds: [first.id], paidAt: '2026-12-07 12:00', channel: 'MFlowThai app', reference: 'MF-PAY-1' });
  assert.equal(pay.amountTHB, 30);
  assert.equal(engine.listOutstanding().length, 1);
  await assert.rejects(engine.recordPayment({ outstandingIds: [first.id] }), { code: 'E_CONFLICT' });
  const exp = engine.exportExpenses();
  assert.ok(exp.some((e) => e.amountTHB === 30 && e.meta.provider === 'mflow'));
});

test('alerts: low balance, outstanding, D-3, D-1, overdue, stale data; no repeats', async () => {
  const clock = makeClock('2026-11-28T12:00:00+07:00');
  const published = [];
  const { engine } = await newEngine({ clock, notificationCenter: { publish: (n) => published.push(n) } });
  const s = await seed(engine);
  await engine.updateCard(s.c3.cardId, { lowBalanceTHB: 500 });
  await engine.manual.recordBalance({ cardId: s.c1.cardId, amountTHB: 150 }); // < 200 default
  await engine.manual.recordBalance({ cardId: s.c2.cardId, amountTHB: 250 });
  await engine.manual.recordBalance({ cardId: s.c3.cardId, amountTHB: 450 }); // < 500 per-card
  await engine.manual.addOutstanding({ provider: 'mflow', plate: '2ขค5678', tripAt: '2026-11-27 09:00', plazaName: 'ธัญบุรี 1', amountTHB: 25 }); // due 12-04 09:00

  let n = await engine.evaluateAlerts();
  const rules = n.map((x) => x.ruleId).sort();
  assert.deepEqual(rules, ['low-balance', 'low-balance', 'outstanding']);
  assert.equal(published.length, 3, 'published to Smart Notification Center');
  assert.equal((await engine.evaluateAlerts()).length, 0, 'same state -> no repeat');

  clock.set('2026-12-01T10:00:00Z'); // 2 days 6h before due -> D-3
  n = await engine.evaluateAlerts();
  assert.deepEqual(n.map((x) => x.id.split(':').slice(0, 1)[0] + (x.data.stage ? `:D-${x.data.stage}` : '')), ['due-soon:D-3']);
  clock.set('2026-12-03T12:00:00+07:00'); // < 1 day -> D-1
  n = await engine.evaluateAlerts();
  assert.equal(n.length, 1);
  assert.equal(n[0].data.stage, 1);
  assert.equal(n[0].severity, 'critical');
  clock.set('2026-12-04T09:01:00+07:00');
  n = await engine.evaluateAlerts();
  assert.deepEqual(n.map((x) => x.ruleId), ['overdue']);
  assert.equal(engine.listOutstanding()[0].effectiveStatus, 'overdue');

  // balance topped up -> new low reading later would alert again (keyed by asOf)
  await engine.manual.recordBalance({ cardId: s.c1.cardId, amountTHB: 900 });
  assert.equal((await engine.evaluateAlerts()).filter((x) => x.ruleId === 'low-balance').length, 0);

  clock.advanceDays(8);
  n = await engine.evaluateAlerts();
  assert.ok(n.some((x) => x.ruleId === 'stale-sync'), 'data older than 7 days is flagged');
  const d = engine.listNotifications()[0];
  await engine.dismissNotification(d.id);
  assert.ok(!engine.listNotifications().some((x) => x.id === d.id));
});

test('offline storage: persist, reload, last sync shown; encrypted at rest', async () => {
  const ls = new FakeLocalStorage();
  const clock = makeClock();
  const { engine } = await newEngine({ clock, storage: new WebStorageAdapter(ls) });
  const s = await seed(engine);
  await engine.importStatement({ accountId: s.ep1.accountId, content: fixture('easypass-statement-th.csv') });
  assert.ok(ls.getItem('dashx.smarttoll.state.v1'));

  // "app restarted while offline"
  const reloaded = await new TollEngine({ clock, storage: new WebStorageAdapter(ls) }).load();
  assert.equal(reloaded.listTransactions().length, 8);
  const dash = reloaded.getDashboard();
  assert.ok(dash.offline.savedAt);
  const epAcc = dash.providers.find((p) => p.provider === 'easypass').accounts.find((a) => a.accountId === s.ep1.accountId);
  assert.equal(epAcc.lastSync.method, 'statement');
  assert.equal(epAcc.lastSync.syncedAt, clock());
  // dedup index survives reload
  const r = await reloaded.importStatement({ accountId: s.ep1.accountId, content: fixture('easypass-statement-th.csv') });
  assert.equal(r.inserted, 0);

  // encrypted storage
  const inner = new MemoryStorage();
  const key = await generateStorageKey();
  const enc = await new TollEngine({ clock, storage: new EncryptedStorage(inner, key) }).load();
  await enc.addVehicle({ plate: '9กก 9999', province: 'กรุงเทพมหานคร' });
  const rawStored = await inner.getItem('state.v1');
  assert.ok(!rawStored.includes('9กก9999'), 'plate not readable at rest');
  const enc2 = await new TollEngine({ clock, storage: new EncryptedStorage(inner, key) }).load();
  assert.equal(enc2.listVehicles()[0].plate, '9กก9999');
  const wrongKey = await generateStorageKey();
  await assert.rejects(new TollEngine({ clock, storage: new EncryptedStorage(inner, wrongKey) }).load());
});

test('real provider sync is refused in Phase 1; failure recorded without losing last success', async () => {
  const { engine, clock } = await newEngine();
  const s = await seed(engine);
  await engine.manual.recordBalance({ cardId: s.c1.cardId, amountTHB: 500 });
  const before = engine.getLastSync('easypass', s.ep1.accountId).syncedAt;
  clock.advanceDays(1);
  for (const acc of [s.ep1, s.mp, s.mf]) {
    await assert.rejects(engine.sync({ accountId: acc.accountId }), { code: 'E_CAPABILITY_UNAVAILABLE' });
  }
  const ls = engine.getLastSync('easypass', s.ep1.accountId);
  assert.equal(ls.syncedAt, before);
  assert.equal(ls.result, 'error');
  assert.equal(ls.lastAttemptMethod, 'api');
  assert.equal(fetchCalls, 0, 'no network request was made');
});

test('Mock Provider: deterministic, idempotent, tagged as mock', async () => {
  const { engine } = await newEngine();
  const s = await seed(engine);
  const a = await engine.syncMock({ accountId: s.ep1.accountId, days: 30 });
  assert.ok(a.inserted > 20);
  assert.equal(a.balances, 2);
  const b = await engine.syncMock({ accountId: s.ep1.accountId, days: 30 });
  assert.equal(b.inserted, 0);
  assert.equal(b.duplicates, a.inserted);
  assert.ok(engine.listTransactions().every((t) => t.source === 'mock'));
  const m = await engine.syncMock({ accountId: s.mf.accountId });
  assert.equal(m.outstanding, 6, '3 mock bills x 2 plates');
  assert.equal(engine.getLastSync('mflow', s.mf.accountId).method, 'mock');

  // same seed in a fresh engine -> same data
  const { engine: e2 } = await newEngine();
  const s2 = await seed(e2);
  await e2.syncMock({ accountId: s2.ep1.accountId, days: 30 });
  assert.equal(e2.getSummary({ period: 'lifetime' }).tollTHB, engine.getSummary({ period: 'lifetime', provider: 'easypass' }).tollTHB);
});

test('provider adapters are swappable without touching the core (PoC pass criterion 4)', async () => {
  // e.g. future partner API for Easy Pass, or a different M-Flow plaza list
  const partnerEasyPass = new ProviderAdapter({
    ...easyPassAdapter.describe(),
    statementProfile: easyPassAdapter.statementProfile,
    capabilities: { ...easyPassAdapter.capabilities, liveSync: true },
    async fetchRemote() {
      return { ok: true, via: 'partner-api-stub' };
    },
  });
  const registry = new ProviderRegistry([partnerEasyPass, mPassAdapter, createMFlowAdapter({ plazas: ['ด่านทดสอบ M-Flow'] })]);
  const { engine } = await newEngine({ registry });
  const acc = await engine.addAccount({ provider: 'easypass' });
  assert.deepEqual(await engine.sync({ accountId: acc.accountId }), { ok: true, via: 'partner-api-stub' });
  await engine.addVehicle({ plate: '1กข1234' });
  const r = await engine.inferFromTrips([{ tripId: 't', startedAt: '2026-12-01T00:00:00Z', endedAt: '2026-12-01T01:00:00Z', plate: '1กข1234', tollPlazasPassed: [{ plazaName: 'ด่านทดสอบ M-Flow', passedAt: '2026-12-01T00:30:00Z' }, { plazaName: 'ทับช้าง 1', passedAt: '2026-12-01T00:40:00Z' }] }]);
  assert.equal(r.inserted, 1);
  assert.equal(engine.listProviders()[0].id, 'easypass');
});

test('integrations: Smart Trip matching, Expenses export idempotent keys, event bus', async () => {
  const { engine } = await newEngine();
  const s = await seed(engine);
  const events = [];
  engine.on('transaction:added', (t) => events.push(t.id));
  await engine.importStatement({ accountId: s.ep1.accountId, cardId: s.c1.cardId, content: fixture('dashx-canonical.csv') });
  assert.equal(events.length, 2);
  const trips = JSON.parse(fixture('smart-trips.json'));
  const matches = await engine.matchTrips(trips);
  // 08:00 toll -> trip-003 (07:40-08:30, no plate); 18:00 toll -> trip-002 (17:00-18:30, plate 1กข1234 = card's vehicle)
  assert.deepEqual(matches.map((m) => m.tripId).sort(), ['trip-002', 'trip-003']);
  assert.equal(engine.tollsForTrip('trip-002')[0].plazaName, 'ด่านบางนา');

  const store = new Map();
  const port = { upsertExpense: async (e) => store.set(e.externalId, e) };
  await engine.pushExpenses(port);
  await engine.pushExpenses(port);
  assert.equal(store.size, 2, 'expenses are idempotent on externalId');
  const e = [...store.values()][0];
  assert.equal(e.category, 'toll');
  assert.equal(e.vehicleId, s.v1.vehicleId);
  assert.ok(e.tripId);
});

test('PDPA: remove account cascades; wipe erases device data', async () => {
  const ls = new FakeLocalStorage();
  const { engine } = await newEngine({ storage: new WebStorageAdapter(ls) });
  const s = await seed(engine);
  await engine.importStatement({ accountId: s.ep1.accountId, content: fixture('easypass-statement-th.csv') });
  await engine.removeAccount(s.ep1.accountId);
  assert.equal(engine.listTransactions().length, 0);
  assert.ok(!engine.listVehicles().some((v) => v.links.some((l) => l.accountId === s.ep1.accountId)));
  assert.throws(() => engine.getCard(s.c1.cardId), TollError);
  // card can be re-added after removal (index rebuilt)
  const acc = await engine.addAccount({ provider: 'easypass' });
  await engine.addCard({ accountId: acc.accountId, cardNumber: '0000-1111-2222-3333' });
  await engine.wipe();
  assert.equal(ls.getItem('dashx.smarttoll.state.v1'), null);
  assert.equal(engine.listAccounts().length, 0);
});
