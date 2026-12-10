import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePlate, normalizeCardNumber, maskCardNumber, toSatang, periodKey, fnv1a64, toIso, computeDedupKey, TollError } from '../src/index.js';

test('plate normalization (Thai plates)', () => {
  assert.equal(normalizePlate('1กข 1234'), '1กข1234');
  assert.equal(normalizePlate('กข-1234'), 'กข1234');
  assert.throws(() => normalizePlate('!!'), TollError);
});

test('card numbers are masked, never stored raw', () => {
  const d = normalizeCardNumber('0000-1111-2222-3333');
  assert.equal(d, '0000111122223333');
  assert.equal(maskCardNumber(d), '•••• 3333');
  assert.throws(() => normalizeCardNumber('12'), TollError);
});

test('money is summed in satang (no float drift)', () => {
  assert.equal(toSatang(0.1) + toSatang(0.2), 30);
  assert.equal(toSatang('1,000.50'), 100050);
  assert.equal(toSatang('฿55'), 5500);
});

test('period keys use Thailand time (UTC+7)', () => {
  // 2026-11-30 23:59 Bangkok = 16:59Z -> still November
  assert.equal(periodKey(toIso('2026-11-30 23:59'), 'month'), '2026-11');
  assert.equal(periodKey('2026-11-30T17:01:00Z', 'month'), '2026-12'); // 00:01 on 1 Dec in Bangkok
  assert.equal(periodKey('2026-12-31T17:00:00Z', 'year'), '2027');
  assert.equal(periodKey('2026-12-31T17:00:00Z', 'lifetime'), 'lifetime');
});

test('zone-less strings are read as Bangkok local time', () => {
  assert.equal(toIso('2026-12-09 07:00'), '2026-12-09T00:00:00.000Z');
});

test('dedup key is deterministic and sensitive to each field', () => {
  const base = { provider: 'easypass', cardRef: 'abc', occurredAt: '2026-12-01T01:00:10Z', plazaName: 'ด่านดินแดง', amountTHB: 50, type: 'toll' };
  const k = computeDedupKey(base);
  assert.equal(k, computeDedupKey({ ...base, occurredAt: '2026-12-01T01:00:50Z' }), 'same minute -> same key');
  assert.equal(k, computeDedupKey({ ...base, plazaName: '  ด่านดินแดง ' }), 'whitespace-insensitive plaza');
  assert.notEqual(k, computeDedupKey({ ...base, amountTHB: 55 }));
  assert.notEqual(k, computeDedupKey({ ...base, occurredAt: '2026-12-01T01:01:00Z' }));
  assert.notEqual(k, computeDedupKey({ ...base, cardRef: 'xyz' }));
  assert.equal(computeDedupKey({ ...base, providerTxId: 'T1' }), 'easypass:tx:T1');
  assert.equal(fnv1a64('a'), fnv1a64('a'));
});
