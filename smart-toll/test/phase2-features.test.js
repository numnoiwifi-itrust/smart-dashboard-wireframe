// Phase 2 — notification settings/history, expense API, trip matching v2, offline v2, PWA compatibility.
import test from 'node:test';
import assert from 'node:assert/strict';
import { TollEngine, WebStorageAdapter, fromPwaCategories, toPwaCategories, PWA_CATEGORY_KEY, MatchStatus, Provider } from '../src/index.js';
import { makeClock, newEngine, FakeLocalStorage, fixture } from './helpers.js';

async function seed(engine) {
  const ep = await engine.addAccount({ provider: Provider.EASY_PASS });
  const mp = await engine.addAccount({ provider: Provider.M_PASS });
  const mf = await engine.addAccount({ provider: Provider.M_FLOW });
  const epCard = await engine.addCard({ accountId: ep.accountId, cardNumber: '0000-1111-2222-3333' });
  const epCard2 = await engine.addCard({ accountId: ep.accountId, cardNumber: '0000-1111-2222-4444' });
  const mpCard = await engine.addCard({ accountId: mp.accountId, cardNumber: '5555-6666-7777-8888' });
  const car1 = await engine.addVehicle({ plate: '1กข1234', label: 'Aion V' });
  const car2 = await engine.addVehicle({ plate: '2ขค5678', label: 'รถบริษัท' });
  await engine.linkVehicle({ vehicleId: car1.vehicleId, accountId: ep.accountId, cardId: epCard.cardId });
  await engine.linkVehicle({ vehicleId: car1.vehicleId, accountId: mp.accountId, cardId: mpCard.cardId });
  await engine.linkVehicle({ vehicleId: car1.vehicleId, accountId: mf.accountId });
  await engine.linkVehicle({ vehicleId: car2.vehicleId, accountId: ep.accountId, cardId: epCard2.cardId });
  return { ep, mp, mf, epCard, epCard2, mpCard, car1, car2 };
}

test('notification thresholds per provider (owner examples: EP < 100, MP < 200, M-Flow due within 3 days)', async () => {
  const clock = makeClock('2026-12-09T10:00:00+07:00');
  const { engine } = await newEngine({ clock });
  const s = await seed(engine);
  await engine.updateNotificationSettings({ providers: { easypass: { lowBalanceTHB: 100 }, mpass: { lowBalanceTHB: 200 }, mflow: { dueSoonDays: [3] } } });
  await engine.manual.recordBalance({ cardId: s.epCard.cardId, amountTHB: 120 }); // >= 100: no alert
  await engine.manual.recordBalance({ cardId: s.epCard2.cardId, amountTHB: 99 }); // < 100: alert
  await engine.manual.recordBalance({ cardId: s.mpCard.cardId, amountTHB: 150 }); // < 200: alert
  await engine.manual.addOutstanding({ provider: 'mflow', plate: '1กข1234', tripAt: '2026-12-05 09:00', plazaName: 'ทับช้าง 1', amountTHB: 30 }); // due 12-12 09:00 -> 2.96 days
  await engine.manual.addOutstanding({ provider: 'mflow', plate: '1กข1234', tripAt: '2026-12-08 09:00', plazaName: 'ทับช้าง 2', amountTHB: 30 }); // 5.96 days -> no
  const n = await engine.evaluateAlerts();
  const low = n.filter((x) => x.ruleId === 'low-balance');
  assert.deepEqual(low.map((x) => [x.data.provider, x.data.thresholdTHB]).sort(), [['easypass', 100], ['mpass', 200]]);
  const due = n.filter((x) => x.ruleId === 'due-soon');
  assert.equal(due.length, 1);
  assert.equal(due[0].data.stage, 3);
  // card-level threshold still wins over provider
  await engine.updateCard(s.epCard.cardId, { lowBalanceTHB: 150 });
  await engine.manual.recordBalance({ cardId: s.epCard.cardId, amountTHB: 140, asOf: '2026-12-09 10:30' });
  assert.equal((await engine.evaluateAlerts({ now: '2026-12-09 10:31' })).filter((x) => x.ruleId === 'low-balance').length, 1);
});

test('notification on/off per provider and per rule; settings validated and saved automatically', async () => {
  const ls = new FakeLocalStorage();
  const clock = makeClock('2026-12-09T10:00:00+07:00');
  const engine = await new TollEngine({ clock, storage: new WebStorageAdapter(ls) }).load();
  const s = await seed(engine);
  const changes = [];
  engine.on('settings:changed', (x) => changes.push(x));
  await engine.updateNotificationSettings({ providers: { mpass: { enabled: false } }, rules: { 'stale-sync': false } });
  assert.equal(changes.length, 1);
  await engine.manual.recordBalance({ cardId: s.mpCard.cardId, amountTHB: 5 });
  await engine.manual.recordBalance({ cardId: s.epCard.cardId, amountTHB: 5 });
  clock.advanceDays(10);
  const n = await engine.evaluateAlerts();
  assert.deepEqual(n.map((x) => [x.ruleId, x.data.provider]), [['low-balance', 'easypass']]);
  // persisted (auto-save) and reloaded
  const again = await new TollEngine({ clock, storage: new WebStorageAdapter(ls) }).load();
  assert.equal(again.getNotificationSettings().providers.mpass.enabled, false);
  assert.equal(again.getNotificationSettings().rules['stale-sync'], false);
  // global switch
  await again.updateNotificationSettings({ enabled: false });
  await again.manual.recordBalance({ cardId: s.epCard2.cardId, amountTHB: 1 });
  assert.equal((await again.evaluateAlerts()).length, 0);
  // validation
  await assert.rejects(engine.updateNotificationSettings({ providers: { easypass: { lowBalanceTHB: -1 } } }), { code: 'E_VALIDATION' });
  await assert.rejects(engine.updateNotificationSettings({ providers: { mflow: { dueSoonDays: [1.5] } } }), { code: 'E_VALIDATION' });
  await assert.rejects(engine.updateNotificationSettings({ rules: { 'pay-now': true } }), { code: 'E_VALIDATION' });
  await assert.rejects(engine.updateNotificationSettings({ historyLimit: 3 }), { code: 'E_VALIDATION' });
});

test('notification de-duplication and history (read, filter, retention without re-sending)', async () => {
  const clock = makeClock('2026-12-01T10:00:00+07:00');
  const { engine } = await newEngine({ clock });
  const s = await seed(engine);
  await engine.updateNotificationSettings({ historyLimit: 10 });
  await engine.manual.recordBalance({ cardId: s.epCard.cardId, amountTHB: 50 });
  const first = await engine.evaluateAlerts();
  assert.equal(first.length, 1);
  for (let i = 0; i < 3; i++) assert.equal((await engine.evaluateAlerts()).length, 0, 'same condition never re-sent');
  // generate > 10 distinct notifications
  for (let i = 0; i < 12; i++) {
    clock.set(`2026-12-${String(2 + i).padStart(2, '0')}T10:00:00+07:00`);
    await engine.manual.recordBalance({ cardId: s.epCard.cardId, amountTHB: 50 + i });
    await engine.evaluateAlerts();
  }
  const hist = engine.getNotificationHistory({ limit: 100 });
  assert.equal(hist.filter((h) => !h.trimmed).length, 10, 'retention keeps the newest N');
  assert.equal((await engine.evaluateAlerts()).length, 0, 'trimmed ids still block repeats');
  const h = engine.getNotificationHistory({ provider: 'easypass', ruleId: 'low-balance', limit: 1 })[0];
  await engine.markNotificationRead(h.id);
  assert.ok(!engine.getNotificationHistory({ unreadOnly: true }).some((x) => x.id === h.id));
});

test('Team 1 PWA compatibility: categories <-> settings, notices, expenses', async () => {
  const { engine } = await newEngine();
  const s = await seed(engine);
  // PWA Rev.439 stores { tollLow:{enabled,value}, tollDue:{enabled,value} } under this key
  assert.equal(PWA_CATEGORY_KEY, 'dashx-notification-categories-v1');
  await engine.updateNotificationSettings(fromPwaCategories({ tollLow: { enabled: true, value: 100 }, tollDue: { enabled: true, value: 3 } }));
  const ns = engine.getNotificationSettings();
  assert.equal(ns.providers.easypass.lowBalanceTHB, 100);
  assert.equal(ns.providers.mpass.lowBalanceTHB, 100);
  assert.deepEqual(ns.providers.mflow.dueSoonDays, [3]);
  assert.deepEqual(toPwaCategories(engine.getSettings()), { tollLow: { enabled: true, value: 100 }, tollDue: { enabled: true, value: 3 } });
  await engine.manual.recordBalance({ cardId: s.epCard.cardId, amountTHB: 80 });
  const [n] = await engine.evaluateAlerts();
  const [notice] = engine.toPwaNotices([n]);
  assert.equal(notice.category, 'tollLow');
  assert.ok(notice.key.startsWith('smarttoll:low-balance:'));
  await engine.manual.addToll({ cardId: s.epCard.cardId, occurredAt: '2026-12-09 08:00', plazaName: 'ด่านดินแดง', amountTHB: 50 });
  const [exp] = engine.exportPwaExpenses({ vehicleKeyOf: (id) => `veh:${id}` });
  assert.deepEqual(Object.keys(exp).sort(), ['amount', 'currency', 'date', 'description', 'kind', 'provider', 'source', 'tollId', 'tripId', 'vehicleKey']);
  assert.equal(exp.kind, 'Smart Toll');
  assert.equal(exp.date, '2026-12-09');
  assert.equal(exp.vehicleKey, `veh:${s.car1.vehicleId}`);
  assert.equal(engine.exportPwaExpenses()[0].tollId, exp.tollId, 'stable idempotency key');
});

test('expense API: day/week/month/year/lifetime, per vehicle/provider, top-ups excluded', async () => {
  const { engine } = await newEngine({ clock: makeClock('2026-12-09T10:00:00+07:00') });
  const s = await seed(engine);
  await engine.importStatement({ accountId: s.ep.accountId, content: fixture('easypass-statement-th.csv') }); // card 3333 -> car1
  await engine.importStatement({ accountId: s.mp.accountId, content: fixture('mpass-statement-en.csv') });
  await engine.manual.addToll({ cardId: s.epCard2.cardId, occurredAt: '2026-12-09 07:00', plazaName: 'ด่านดินแดง', amountTHB: 50 }); // car2
  const life = engine.getExpenseReport({ period: 'lifetime' });
  // EP tolls 355 + car2 50 + MP tolls 155 = 560; top-ups 1000 + 500 excluded
  assert.equal(life.totalTHB, 560);
  assert.deepEqual(life.excluded, { topupTHB: 1500, topupCount: 2 });
  assert.deepEqual(life.byProvider, { easypass: 405, mpass: 155 });
  assert.equal(life.byVehicle[s.car1.vehicleId].totalTHB, 510);
  assert.equal(life.byVehicle[s.car2.vehicleId].totalTHB, 50);
  assert.equal(engine.getExpenseReport({ period: 'day', at: '2026-12-09' }).totalTHB, 50);
  assert.equal(engine.getExpenseReport({ period: 'week', at: '2026-12-02' }).key, '2026-W49');
  assert.equal(engine.getExpenseReport({ period: 'week', at: '2026-12-02' }).totalTHB, 175); // Mon 30 Nov - Sun 6 Dec: MP 40 + 30, EP 50 + 55
  assert.equal(engine.getExpenseReport({ period: 'month', at: '2026-11-15' }).totalTHB, 375); // EP 250 + MP 125
  assert.equal(engine.getExpenseReport({ period: 'year', at: '2026-06-01' }).totalTHB, 560);
  assert.equal(engine.getExpenseReport({ period: 'lifetime', vehicleId: s.car2.vehicleId }).totalTHB, 50);
  assert.equal(engine.getExpenseReport({ period: 'lifetime', provider: 'mpass' }).totalTHB, 155);
  const series = engine.getExpenseSeries({ period: 'month' });
  assert.deepEqual(series.map((x) => [x.key, x.totalTHB]), [['2026-11', 375], ['2026-12', 185]]);
  assert.equal(life.costPerKm.valueTHBPerKm, null);
  assert.equal(life.costPerKm.reason, 'no-verified-distance');
});

test('expense: toll cost per km only with verified trip distance', async () => {
  const { engine } = await newEngine();
  const s = await seed(engine);
  await engine.manual.addToll({ cardId: s.epCard.cardId, occurredAt: '2026-12-09 08:00', plazaName: 'ด่านดินแดง', amountTHB: 50 });
  await engine.manual.addToll({ cardId: s.epCard.cardId, occurredAt: '2026-12-09 18:00', plazaName: 'ด่านบางนา', amountTHB: 55 });
  const trips = [
    { tripId: 'T1', startedAt: '2026-12-09T07:30:00+07:00', endedAt: '2026-12-09T08:30:00+07:00', plate: '1กข1234', distanceKm: 25, distanceVerified: true, tollPlazasPassed: [{ plazaName: 'ด่านดินแดง', passedAt: '2026-12-09T08:00:00+07:00' }] },
    { tripId: 'T2', startedAt: '2026-12-09T17:30:00+07:00', endedAt: '2026-12-09T18:30:00+07:00', plate: '1กข1234', distanceKm: 30, distanceVerified: false, tollPlazasPassed: [{ plazaName: 'ด่านบางนา', passedAt: '2026-12-09T18:00:00+07:00' }] },
  ];
  await engine.reconcileTrips(trips);
  const r = engine.getExpenseReport({ period: 'day', at: '2026-12-09', trips });
  assert.equal(r.costPerKm.valueTHBPerKm, 2); // 50 THB / 25 km; T2 distance not verified -> excluded
  assert.equal(r.costPerKm.trips, 1);
});

test('trip matching v2: matched / candidate / ambiguous / unmatched with confidence; never invents links', async () => {
  const { engine } = await newEngine();
  const s = await seed(engine);
  const add = (cardId, at, plaza) => engine.manual.addToll({ cardId, occurredAt: at, plazaName: plaza, amountTHB: 50 });
  const a = (await add(s.epCard.cardId, '2026-12-09 08:00', 'ด่านดินแดง')).transaction; // time+plate+gate -> matched 1.0
  const b = (await add(s.epCard.cardId, '2026-12-09 12:00', 'ด่านบางนา')).transaction; // time+plate only -> 0.8 matched? see trip T2 has no plate
  const c = (await add(s.epCard.cardId, '2026-12-09 15:00', 'ด่านประชาชื่น')).transaction; // two overlapping trips -> ambiguous
  const d = (await add(s.epCard.cardId, '2026-12-09 22:00', 'ด่านจตุโชติ')).transaction; // no trip -> unmatched
  const e = (await add(s.epCard2.cardId, '2026-12-09 08:05', 'ด่านดินแดง')).transaction; // car2, trip T1 is car1 -> excluded -> unmatched
  const trips = [
    { tripId: 'T1', startedAt: '2026-12-09T07:30:00+07:00', endedAt: '2026-12-09T08:30:00+07:00', plate: '1กข 1234', tollPlazasPassed: [{ plazaName: 'ด่านดินแดง', passedAt: '2026-12-09T08:01:00+07:00' }] },
    { tripId: 'T2', startedAt: '2026-12-09T11:30:00+07:00', endedAt: '2026-12-09T12:30:00+07:00' },
    { tripId: 'T3', startedAt: '2026-12-09T14:30:00+07:00', endedAt: '2026-12-09T15:30:00+07:00', plate: '1กข1234' },
    { tripId: 'T4', startedAt: '2026-12-09T14:45:00+07:00', endedAt: '2026-12-09T15:45:00+07:00', plate: '1กข1234' },
  ];
  const res = Object.fromEntries((await engine.reconcileTrips(trips)).map((r) => [r.txId, r]));
  assert.equal(res[a.id].status, MatchStatus.MATCHED);
  assert.equal(res[a.id].confidence, 1);
  assert.deepEqual(res[a.id].reasons, ['time-inside-trip', 'plate-match', 'gate-geofence-match']);
  assert.equal(res[a.id].vehicleId, s.car1.vehicleId);
  assert.equal(res[b.id].status, MatchStatus.CANDIDATE);
  assert.equal(res[b.id].tripId, null, 'candidate is not applied');
  assert.equal(res[c.id].status, MatchStatus.AMBIGUOUS);
  assert.equal(res[c.id].tripId, null);
  assert.equal(res[d.id].status, MatchStatus.UNMATCHED);
  assert.equal(res[e.id].status, MatchStatus.UNMATCHED, 'different vehicle never matched');
  assert.equal(engine.tollsForTrip('T1').length, 1);
  // user confirms the candidate; re-running reconcile keeps the user's decision
  await engine.confirmTripMatch(b.id, 'T2');
  await engine.reconcileTrips(trips);
  assert.equal(engine.getTripMatches({ status: MatchStatus.CONFIRMED })[0].tripId, 'T2');
  const fields = Object.keys(res[a.id]).sort();
  for (const f of ['occurredAt', 'vehicleId', 'tripId', 'tollGate', 'amountTHB', 'provider', 'confidence', 'status']) assert.ok(fields.includes(f), f);
});

test('dashboard v2 contract + offline cache with connection status', async () => {
  const ls = new FakeLocalStorage();
  const clock = makeClock('2026-12-09T10:00:00+07:00');
  const engine = await new TollEngine({ clock, dataMode: 'live', storage: new WebStorageAdapter(ls) }).load();
  const s = await seed(engine);
  await engine.importStatement({ accountId: s.ep.accountId, content: fixture('easypass-statement-th.csv') });
  const offline = await new TollEngine({ clock, dataMode: 'live', storage: new WebStorageAdapter(ls) }).load();
  const d = offline.getDashboard({ apiVersion: '2.0' });
  assert.equal(d.apiVersion, '2.0');
  for (const k of ['dataMode', 'containsMockData', 'sync', 'notificationSettings', 'expenses', 'tripMatching', 'offline', 'providers', 'summary', 'outstanding']) assert.ok(k in d, k);
  assert.equal(d.dataMode, 'live');
  assert.equal(d.containsMockData, false);
  const epAcc = d.providers.find((p) => p.provider === 'easypass').accounts.find((a) => a.accountId === s.ep.accountId);
  assert.equal(epAcc.status.status, 'manual-import');
  assert.equal(epAcc.status.freshness.syncedAt, clock());
  const mpAcc = d.providers.find((p) => p.provider === 'mpass').accounts[0];
  assert.equal(mpAcc.status.status, 'provider-unavailable');
  assert.deepEqual(d.providers.map((p) => p.developmentPriority), [1, 3, 2]); // display order unchanged; dev priority EP 1, MP 2, MF 3
  assert.doesNotThrow(() => JSON.stringify(d));
  // v1 shape still the default (Phase 1 compatibility)
  assert.equal(offline.getDashboard().apiVersion, '1.0');
});
