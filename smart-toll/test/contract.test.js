import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { API_VERSION, Provider } from '../src/index.js';
import { newEngine, fixture } from './helpers.js';

const SRC = fileURLToPath(new URL('../src', import.meta.url));
const files = (dir) => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : [join(dir, f)]));

test('dashboard view model matches API-CONTRACT.md v1.0 shape', async () => {
  const { engine } = await newEngine();
  const ep = await engine.addAccount({ provider: Provider.EASY_PASS, ownerLabel: 'me' });
  const card = await engine.addCard({ accountId: ep.accountId, cardNumber: '0000-1111-2222-3333' });
  await engine.importStatement({ accountId: ep.accountId, content: fixture('easypass-statement-th.csv') });
  const d = engine.getDashboard();
  assert.equal(d.apiVersion, API_VERSION);
  assert.deepEqual(Object.keys(d).sort(), ['apiVersion', 'generatedAt', 'notifications', 'offline', 'outstanding', 'providers', 'recentTransactions', 'summary', 'vehicles']);
  assert.deepEqual(Object.keys(d.offline).sort(), ['isStale', 'oldestSyncAt', 'savedAt']);
  assert.deepEqual(d.providers.map((p) => p.provider), ['easypass', 'mflow', 'mpass'], 'priority order Easy Pass > M-Flow > M-Pass');
  const p = d.providers[0];
  for (const k of ['displayName', 'displayNameTh', 'billing', 'capabilities', 'officialLinks', 'accounts', 'totalBalanceTHB']) assert.ok(k in p, k);
  const c = p.accounts[0].cards[0];
  assert.deepEqual(Object.keys(c).sort(), ['balanceAsOf', 'balanceSource', 'balanceTHB', 'cardId', 'kind', 'label', 'lowBalance', 'lowBalanceThresholdTHB', 'maskedNumber', 'vehiclePlate']);
  assert.equal(c.cardId, card.cardId);
  assert.equal(d.providers[1].totalBalanceTHB, null, 'M-Flow is postpaid: no balance');
  for (const k of ['today', 'month', 'year', 'lifetime']) assert.ok('spendTHB' in d.summary[k]);
  assert.deepEqual(Object.keys(d.outstanding).sort(), ['count', 'items', 'overdueCount', 'totalKnownTHB', 'unknownAmountCount']);
  assert.doesNotThrow(() => JSON.stringify(d), 'view model is plain JSON (safe for postMessage / native bridge)');
});

test('guardrails: engine source has no network, timers, payments or imports outside smart-toll/', () => {
  for (const f of files(SRC)) {
    const code = readFileSync(f, 'utf8');
    assert.ok(!/\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon/.test(code), `network call in ${f}`);
    assert.ok(!/setInterval|setTimeout|registerPeriodicSync|WorkManager/.test(code), `scheduler in ${f}`);
    for (const m of code.matchAll(/from\s+'([^']+)'/g)) assert.ok(m[1].startsWith('./') || m[1].startsWith('../'), `external import ${m[1]} in ${f}`);
    for (const m of code.matchAll(/from\s+'(\.\.\/[^']+)'/g)) {
      const resolved = join(f, '..', m[1]);
      assert.ok(resolved.startsWith(SRC), `import escapes smart-toll/src: ${m[1]} in ${f}`);
    }
  }
});
