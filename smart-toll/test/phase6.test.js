// Phase 6 tests — MOCK transport / host bridges, SYNTHETIC records. Real-device results are reported
// separately in docs/phase6/REAL-DEVICE-TEST-REPORT.md (only what was actually run on hardware).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  createTollEngine, MemoryStorage, createUniversalRegistry, createPhase3Providers, SmartTollSyncEngine, SmartStatementEngine,
  NotificationAccessManager, PairingHub, PhoneAgent, decodePairingLink, encodePairingLink, isPrivateAddress, backoffMs,
} from '../src/index.js';

const fx = (f) => readFileSync(new URL(`../fixtures/${f}`, import.meta.url), 'utf8');
const NOW = Date.parse('2026-12-10T03:00:00.000Z');
const EP = 'th.co.exat.android.exatportal';
const memSecrets = () => { const m = new Map(); return { map: m, get: async (k) => m.get(k) ?? null, set: async (k, v) => (v == null ? m.delete(k) : m.set(k, v)) }; };
const toll = (n, at = '09/12/2569 08:00') => ({ packageName: EP, appName: 'EXAT Portal', title: 'Easy Pass', text: `บัตร xxxx0001 ผ่านด่านสมมติ ${n} ค่าผ่านทาง 50.00 บาท เวลา ${at}`, postedAt: '2026-12-09T01:00:00.000Z' });

async function box({ storage = new MemoryStorage(), secrets = memSecrets(), clock } = {}) {
  const engine = await createTollEngine({ dataMode: 'live', storage, clock: () => new Date(clock.t).toISOString() });
  const registry = createUniversalRegistry({ engine, phase3Providers: createPhase3Providers(), notificationConsent: null });
  await new SmartStatementEngine({ engine, registry, storage }).importFiles([{ name: 'cards.txt', text: fx('phase4/exat-card-list.synthetic.txt') }]);
  await (await new NotificationAccessManager({ registry, storage }).load()).enable(); // owner: accept records from paired phones
  const hub = await new PairingHub({ boxId: 'box-1', syncEngine: new SmartTollSyncEngine({ engine, registry }), storage, secrets, now: () => clock.t }).load();
  return { engine, hub, storage, secrets };
}
function lan(getHub) {
  const net = { online: true, sent: 0 };
  net.send = async (address, env) => {
    if (!net.online) throw Object.assign(new Error('offline'), { transient: true });
    assert.ok(isPrivateAddress(address));
    net.sent++;
    return getHub().receive(env);
  };
  return net;
}

test('[mock] pairing link: private LAN address only, tamper-evident structure', () => {
  assert.ok(isPrivateAddress('192.168.1.20:47321') && isPrivateAddress('10.0.0.5:8080') && isPrivateAddress('172.20.1.1:9000'));
  assert.ok(!isPrivateAddress('8.8.8.8:80') && !isPrivateAddress('example.com:443') && !isPrivateAddress('172.32.0.1:80'));
  const link = encodePairingLink({ offer: { v: 1, boxId: 'b', pairingSecret: 'x', expiresAt: 'z' }, deviceId: 'phone-1', address: '192.168.1.2:4000', boxPub: 'k' });
  assert.equal(decodePairingLink(link).deviceId, 'phone-1');
  assert.throws(() => decodePairingLink(encodePairingLink({ offer: { v: 1, boxId: 'b', pairingSecret: 'x' }, deviceId: 'p', address: '1.2.3.4:80', boxPub: 'k' })), /local network/);
  assert.throws(() => decodePairingLink(encodePairingLink({ offer: { v: 1, boxId: 'b', pairingSecret: 'x' }, deviceId: 'p', address: '192.168.1.2:4000' })), /invalid pairing link/, 'v2 link must carry the Box public key');
  assert.throws(() => decodePairingLink('dashxcompanion://pair#%%%not-base64'), /invalid pairing link/, 'garbage gives a clean error, not an atob error');
  assert.throws(() => decodePairingLink('https://evil.example/pair#abc'), /not a Dash X/);
});

test('[mock] secure pairing: QR claim -> owner approval on Box -> records flow; nothing ingested before approval', async () => {
  const clock = { t: NOW };
  const B = await box({ clock });
  const net = lan(() => B.hub);
  const { link, deviceId } = await B.hub.createPairing({ address: '192.168.1.20:47321', label: 'มือถือเจ้าของ' });
  const phone = await new PhoneAgent({ storage: new MemoryStorage(), secrets: memSecrets(), bridge: net, now: () => clock.t }).load();
  const hello = await phone.pair(link);
  assert.equal(hello.sent, 0);
  assert.equal(hello.lastError, 'awaiting-owner-approval');
  assert.equal(B.hub.list()[0].state, 'awaiting-approval');
  await phone.processNotifications([toll(1)]);
  clock.t += backoffMs(1) + 1;
  await phone.flush();
  assert.equal(B.engine.listTransactions({}).length, 0, 'not ingested before owner approval');
  await B.hub.approve(deviceId);
  clock.t += backoffMs(5) + 1;
  const r = await phone.flush();
  assert.equal(r.sent, 1);
  assert.equal(r.paired, true);
  assert.equal(B.engine.listTransactions({}).length, 1);
  assert.equal(B.hub.list()[0].state, 'paired');
});

test('[mock] one-time offer: a second phone with the same QR cannot pair; expired unclaimed offer is refused', async () => {
  const clock = { t: NOW };
  const B = await box({ clock });
  const net = lan(() => B.hub);
  const { link, deviceId } = await B.hub.createPairing({ address: '192.168.1.20:47321' });
  const p1 = await new PhoneAgent({ storage: new MemoryStorage(), secrets: memSecrets(), bridge: net, now: () => clock.t }).load();
  await p1.pair(link);
  await B.hub.approve(deviceId);
  const p2 = await new PhoneAgent({ storage: new MemoryStorage(), secrets: memSecrets(), bridge: net, now: () => clock.t }).load();
  // Same QR photographed by someone else. r3 emulator finding: retrying let the copied QR's seq overtake
  // and the Box accepted forged tolls. r4 binds the key to the first phone's own ECDH key.
  const before = (await B.engine.history?.())?.length;
  const r2 = await p2.pair(link);
  assert.equal(r2.sent, 0);
  assert.equal(r2.lastError, 'rejected');
  await p2.processNotifications([toll(99)]);
  for (let i = 0; i < 5; i++) {
    const r = await p2.flush({ force: true });
    assert.equal(r.sent, 0, `copied QR attempt ${i + 1} must be refused`);
    assert.equal(r.lastError, 'rejected');
  }
  assert.equal(p2.status().paired, false);
  if (before !== undefined) assert.equal((await B.engine.history()).length, before, 'nothing forged was stored');
  assert.equal(B.hub.list().find((d) => d.deviceId === deviceId).received, 0);
  // The genuine phone keeps working after the attack.
  await p1.processNotifications([toll(1)]);
  assert.equal((await p1.flush({ force: true })).sent, 1);
  assert.equal(B.hub.list().find((d) => d.deviceId === deviceId).received, 1);
  const late = await B.hub.createPairing({ address: '192.168.1.20:47321' });
  clock.t += 11 * 60e3;
  const p3 = await new PhoneAgent({ storage: new MemoryStorage(), secrets: memSecrets(), bridge: net, now: () => clock.t }).load();
  await assert.rejects(p3.pair(late.link), /expired/, 'phone refuses an expired offer');
  assert.equal((await B.hub.receive('{"deviceId":"' + late.deviceId + '"}')).error, 'pairing-expired');
  await B.hub.purgeExpired();
  assert.deepEqual(B.hub.list().map((d) => d.deviceId), [deviceId]);
});

test('[mock] app close / device restart on both sides: pairing, queue and replay protection survive', async () => {
  const clock = { t: NOW };
  const boxStorage = new MemoryStorage();
  const boxSecrets = memSecrets();
  let B = await box({ clock, storage: boxStorage, secrets: boxSecrets });
  const net = lan(() => B.hub);
  const { link, deviceId } = await B.hub.createPairing({ address: '192.168.1.20:47321' });
  const phoneStorage = new MemoryStorage();
  const phoneSecrets = memSecrets();
  let phone = await new PhoneAgent({ storage: phoneStorage, secrets: phoneSecrets, bridge: net, now: () => clock.t }).load();
  await phone.pair(link);
  await B.hub.approve(deviceId);
  clock.t += 60e3;
  await phone.processNotifications([toll(1)]);
  assert.equal((await phone.flush({ force: true })).sent, 1);
  // offline: queue while the Box is unreachable, then both restart
  net.online = false;
  await phone.processNotifications([toll(2, '09/12/2569 09:00'), toll(3, '09/12/2569 10:00')]);
  assert.equal((await phone.flush({ force: true })).pending, 2);
  clock.t += 24 * 3600e3 - 120e3; // next day, offer long expired
  phone = await new PhoneAgent({ storage: phoneStorage, secrets: phoneSecrets, bridge: net, now: () => clock.t }).load();
  B = await box({ clock, storage: boxStorage, secrets: boxSecrets });
  assert.equal(phone.status().pending, 2, 'queue survived restart');
  assert.equal(B.hub.list()[0].state, 'paired', 'pairing survived restart');
  net.online = true;
  const r = await phone.flush({ force: true });
  assert.equal(r.sent, 2);
  assert.equal(B.engine.listTransactions({}).length, 3);
});

test('[mock] no duplicate sends: same notification re-posted, phone resend after lost ack, box dedup', async () => {
  const clock = { t: NOW };
  const B = await box({ clock });
  let dropAck = false;
  const net = lan(() => B.hub);
  const inner = net.send;
  net.send = async (a, e) => { const ack = await inner(a, e); if (dropAck) { dropAck = false; throw Object.assign(new Error('timeout'), { transient: true }); } return ack; };
  const { link, deviceId } = await B.hub.createPairing({ address: '192.168.1.20:47321' });
  const phone = await new PhoneAgent({ storage: new MemoryStorage(), secrets: memSecrets(), bridge: net, now: () => clock.t }).load();
  await phone.pair(link);
  await B.hub.approve(deviceId);
  const a = await phone.processNotifications([toll(1), toll(1)]);
  assert.equal(a.duplicates, 1, 'same notification twice in a batch');
  dropAck = true; // Box ingests, but the ack is lost on the way back
  assert.equal((await phone.flush({ force: true })).sent, 0);
  assert.equal((await phone.flush({ force: true })).sent, 1, 'resent with a new sequence number');
  assert.equal(B.engine.listTransactions({}).length, 1, 'box did not count the resend twice');
  const again = await phone.processNotifications([toll(1)]);
  assert.equal(again.duplicates, 1, 'already-sent notification is not queued again');
});

test('[mock] phone drops non-allowlisted and OTP notifications before parsing; keeps no message text', async () => {
  const phone = await new PhoneAgent({ storage: new MemoryStorage(), secrets: memSecrets(), bridge: { send: async () => ({ ok: true }) } }).load();
  const r = await phone.processNotifications([{ packageName: 'com.chat.app', text: 'Easy Pass ค่าผ่านทาง 50 บาท' }, { packageName: EP, text: 'รหัส OTP 123456' }, toll(1)]);
  assert.equal(r.parsed, 1);
  const s = phone.status();
  assert.equal(s.stats.dropped['package-not-allowlisted'], 1);
  assert.equal(s.stats.dropped['otp-or-credential'], 1);
  assert.ok(!JSON.stringify(s).includes('123456') && !JSON.stringify(s).includes('ค่าผ่านทาง'));
  assert.deepEqual(phone.packageFilter(), ['th.co.exat.android.exatportal', 'th.co.smarttraffic.mpass', 'th.go.doh.mflow']);
});

test('[mock] revoke on Box: phone is cut off immediately', async () => {
  const clock = { t: NOW };
  const B = await box({ clock });
  const net = lan(() => B.hub);
  const { link, deviceId } = await B.hub.createPairing({ address: '192.168.1.20:47321' });
  const phone = await new PhoneAgent({ storage: new MemoryStorage(), secrets: memSecrets(), bridge: net, now: () => clock.t }).load();
  await phone.pair(link);
  await B.hub.approve(deviceId);
  await B.hub.revoke(deviceId);
  assert.equal(B.secrets.map.size, 0, 'secret removed');
  await phone.processNotifications([toll(1)]);
  const r = await phone.flush({ force: true });
  assert.equal(r.lastError, 'unknown-device');
  assert.equal(B.engine.listTransactions({}).length, 0);
});

// ---------------- Team 1 integration facade (contract 3.2) ----------------
import { createSmartTollIntegration, parseBridgeMessage, CONTRACT_VERSION } from '../src/index.js';
import { buildSyntheticPdf } from './pdf-fixture.js';

test('[fixture] integration facade: one call wires every module; bundle feeds Home/Toll/Expenses/Trip/Notifications', async () => {
  const toll = await createSmartTollIntegration({ storage: new MemoryStorage(), platform: 'hybrid', clock: () => '2026-12-10T03:00:00.000Z' });
  const pdf = buildSyntheticPdf([fx('phase4/exat-usage-report.synthetic.txt').split('\n').filter((l) => l.trim()).join('\n')]);
  const r = await toll.importFiles([{ name: 'cards.txt', text: fx('phase4/exat-card-list.synthetic.txt') }, { name: 'r.pdf', bytes: pdf }]);
  assert.equal(r.inserted, 4);
  const b = toll.bundle();
  assert.equal(b.contractVersion, CONTRACT_VERSION);
  assert.equal(CONTRACT_VERSION, '3.2');
  assert.equal(b.expenses.length, 4, 'Smart Expenses gets 4 toll expenses (top-ups excluded)');
  assert.ok(b.home.providers.find((p) => p.provider === 'easypass').balanceTHB > 0);
  assert.equal(b.balances.cards.length, 3);
  assert.ok(b.balances.cards.every((c) => c.amountTHB == null || (c.asOf && c.label.startsWith('ยอด ณ') && c.isCurrent === false)), 'balance always carries its time');
  assert.equal(b.imports.history.length, 2);
  assert.equal(b.connection.providers.find((p) => p.provider === 'easypass').dataStatus, 'imported');
  assert.ok(Array.isArray(b.tripTolls) && Array.isArray(b.notifications));
  const msg = parseBridgeMessage(toll.bridge('toll.bundle'));
  assert.equal(msg.type, 'toll.bundle');
  assert.ok(!JSON.stringify(msg).match(/0700000001|9999000000000001111|ทดสอบสมมติ/), 'no full card number / OBU / owner name on the bridge');
  await assert.rejects(createSmartTollIntegration({ storage: new MemoryStorage(), platform: 'ios' }), /platform/);
});

test('companion compat gate does not need eval (page CSP is script-src self)', async () => {
  const { readFile } = await import('node:fs/promises');
  const web = new URL('../companion-android/app/src/main/assets/web/', import.meta.url);
  const compat = await readFile(new URL('compat.js', web), 'utf8');
  const html = await readFile(new URL('index.html', web), 'utf8');
  const app = await readFile(new URL('app.js', web), 'utf8');
  const code = compat.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
  assert.doesNotMatch(code, /new Function|\beval\s*\(/, 'compat.js must not use eval/new Function');
  assert.doesNotMatch(html, /unsafe-eval/);
  assert.match(app.split('\n')[0], /window\.__dashxStarted = true/);
});

test('[mock] r4 emulator fixes: bad/expired link keeps the pairing, revoke is shown, pending records survive re-pair', async () => {
  const clock = { t: NOW };
  const B = await box({ clock });
  const net = lan(() => B.hub);
  const first = await B.hub.createPairing({ address: '192.168.1.20:47321' });
  const phone = await new PhoneAgent({ storage: new MemoryStorage(), secrets: memSecrets(), bridge: net, now: () => clock.t }).load();
  await phone.pair(first.link);
  await B.hub.approve(first.deviceId);
  await phone.processNotifications([toll(1)]);
  assert.equal((await phone.flush({ force: true })).sent, 1);
  assert.equal(phone.status().paired, true);

  // Same QR again on the same phone: no-op, still paired.
  assert.equal((await phone.pair(first.link)).alreadyPaired, true);
  assert.equal(phone.status().pairing.deviceId, first.deviceId);

  // Expired or garbage link: refused, current pairing untouched.
  const stale = await B.hub.createPairing({ address: '192.168.1.20:47321' });
  clock.t += 11 * 60e3;
  await assert.rejects(phone.pair(stale.link), /pairing-expired/);
  await assert.rejects(phone.pair('dashxcompanion://pair#@@@'), /invalid pairing link/);
  assert.equal(phone.status().pairing.deviceId, first.deviceId);
  assert.equal(phone.status().paired, true);

  // Owner revokes on the Box while a record is queued offline.
  net.online = false;
  await phone.processNotifications([toll(2)]);
  await B.hub.revoke(first.deviceId);
  net.online = true;
  const r = await phone.flush({ force: true });
  assert.equal(r.sent, 0);
  assert.equal(phone.status().paired, false, 'phone must not keep saying "paired" after revoke');
  assert.equal(phone.status().revoked, true);
  assert.equal(phone.status().pending, 1);

  // Re-pair with a fresh QR: the queued record moves to the new pairing and is delivered after approval.
  const again = await B.hub.createPairing({ address: '192.168.1.20:47321' });
  await phone.pair(again.link);
  assert.equal(phone.status().revoked, false);
  assert.equal(phone.status().pending, 1);
  await B.hub.approve(again.deviceId);
  assert.equal((await phone.flush({ force: true })).sent, 1);
  assert.equal(B.hub.list().find((d) => d.deviceId === again.deviceId).received, 1);
});
