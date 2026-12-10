import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, parseStatement, parseStatementDate, easyPassAdapter, mPassAdapter, TollError } from '../src/index.js';
import { fixture } from './helpers.js';

test('CSV parser: quotes, escaped quotes, CRLF, BOM, delimiters', () => {
  assert.deepEqual(parseCsv('﻿a,b\r\n"1,000","x ""y"""\r\n'), [['a', 'b'], ['1,000', 'x "y"']]);
  assert.deepEqual(parseCsv('a;b\n1;2'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(parseCsv('a\tb\n1\t2\n\n'), [['a', 'b'], ['1', '2']]);
});

test('date parsing: Buddhist Era, Thai month names, ISO, 2-digit years', () => {
  assert.equal(parseStatementDate('01/11/2569 08:15'), '2026-11-01T01:15:00.000Z');
  assert.equal(parseStatementDate('5 ธ.ค. 2569 14:05'), '2026-12-05T07:05:00.000Z');
  assert.equal(parseStatementDate('2026-11-05 10:00'), '2026-11-05T03:00:00.000Z');
  assert.equal(parseStatementDate('05/12/69', '07:00'), '2026-12-05T00:00:00.000Z');
  assert.throws(() => parseStatementDate('32/13/2569'));
});

test('Easy Pass provisional profile: Thai headers, title line, BE years, amounts with commas', () => {
  const r = parseStatement({ content: fixture('easypass-statement-th.csv'), profile: easyPassAdapter.statementProfile });
  assert.equal(r.format, 'provider-csv');
  assert.equal(r.provisional, true);
  assert.equal(r.errors.length, 0);
  assert.equal(r.rows.length, 8);
  const topup = r.rows.find((x) => x.type === 'topup');
  assert.equal(topup.amountTHB, 1000);
  assert.equal(topup.balanceAfterTHB, 1845);
  assert.equal(r.rows[0].cardNumber, '0000-1111-2222-3333');
});

test('M-Pass provisional profile: English headers, (negative) amounts, references', () => {
  const r = parseStatement({ content: fixture('mpass-statement-en.csv'), profile: mPassAdapter.statementProfile });
  assert.equal(r.errors.length, 0);
  assert.equal(r.rows.length, 5);
  assert.deepEqual(r.rows.map((x) => x.amountTHB), [30, 55, 40, 30, 500]);
  assert.equal(r.rows[4].type, 'topup');
  assert.equal(r.rows[0].providerTxId, 'MP-0001');
});

test('canonical Dash X CSV and JSON', () => {
  const c = parseStatement({ content: fixture('dashx-canonical.csv') });
  assert.equal(c.format, 'dashx-csv');
  assert.equal(c.rows.length, 2);
  const j = parseStatement({ content: JSON.stringify({ rows: [{ occurredAt: '2026-12-06T08:00:00+07:00', amountTHB: 50, plazaName: 'ด่านดินแดง' }] }) });
  assert.equal(j.format, 'dashx-json');
  assert.equal(j.rows[0].type, 'toll');
});

test('bad rows are reported with line numbers, good rows kept', () => {
  const r = parseStatement({ content: fixture('bad-rows.csv') });
  assert.equal(r.rows.length, 1);
  assert.deepEqual(r.errors.map((e) => e.line), [3, 4, 5]);
});

test('unknown file layout -> E_IMPORT_FORMAT', () => {
  assert.throws(() => parseStatement({ content: 'foo,bar\n1,2' }), (e) => e instanceof TollError && e.code === 'E_IMPORT_FORMAT');
});
