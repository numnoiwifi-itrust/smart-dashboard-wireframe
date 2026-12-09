// Chromium smoke test (optional; needs Playwright installed on the machine).
//   node test/browser/smoke.mjs
// Serves smart-toll/ on localhost, loads the engine as ES modules in headless Chromium and runs
// Phase 1 + Phase 2 flows with mock / simulated data only. No external network.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = fileURLToPath(new URL('../../', import.meta.url));
const types = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.csv': 'text/csv', '.json': 'application/json', '.html': 'text/html' };
const server = createServer(async (req, res) => {
  const p = normalize(join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
  if (!p.startsWith(root)) return res.writeHead(403).end();
  try {
    const body = req.url === '/' ? '<!doctype html><title>smart-toll smoke</title>' : await readFile(p);
    res.writeHead(200, { 'content-type': types[extname(p)] ?? 'text/html' }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  console.log('SKIPPED: playwright not available');
  server.close();
  process.exit(0);
}
const browser = await chromium.launch();
const page = await browser.newPage();
const errors = [];
const external = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('request', (r) => { if (!r.url().startsWith(base)) external.push(r.url()); });
await page.goto(base + '/');
const result = await page.evaluate(async () => {
  const m = await import('/src/index.js');
  const csv = await (await fetch('/fixtures/easypass-statement-th.csv')).text();
  const out = {};
  // Phase 1 flow with encrypted localStorage
  const key = await m.generateStorageKey();
  const storage = () => new m.EncryptedStorage(new m.WebStorageAdapter(localStorage), key);
  const e = await m.createTollEngine({ storage: storage(), dataMode: 'live' });
  const a = await e.addAccount({ provider: 'easypass' });
  await e.addCard({ accountId: a.accountId, cardNumber: '0000-1111-2222-3333' });
  out.inserted = (await e.importStatement({ accountId: a.accountId, content: csv })).inserted;
  out.duplicates = (await e.importStatement({ accountId: a.accountId, content: csv })).duplicates;
  const e2 = await m.createTollEngine({ storage: storage(), dataMode: 'live' });
  out.reloaded = e2.listTransactions().length;
  out.encryptedAtRest = !localStorage.getItem('dashx.smarttoll.state.v1').includes('ด่าน');
  out.status = e2.getSyncStatus(a.accountId).status;
  out.syncUnavailable = (await e2.syncAccount(a.accountId)).error.code;
  // Phase 2: PKCE in browser WebCrypto
  out.pkceLen = (await m.pkceChallenge('x'.repeat(64))).length;
  // notification settings (owner examples)
  await e2.updateNotificationSettings({ providers: { easypass: { lowBalanceTHB: 100 }, mpass: { lowBalanceTHB: 200 }, mflow: { dueSoonDays: [3] } } });
  out.lowAlerts = (await e2.evaluateAlerts()).filter((n) => n.ruleId === 'low-balance').length; // balance 1645 -> 0
  out.week = e2.getExpenseReport({ period: 'week', at: '2026-12-02' }).totalTHB;
  // mock isolation in real localStorage
  const mk = await m.createTollEngine({ storage: new m.WebStorageAdapter(localStorage), dataMode: 'mock' });
  const ma = await mk.addAccount({ provider: 'mpass' });
  await mk.addCard({ accountId: ma.accountId, cardNumber: '5555-6666-7777-8888' });
  out.mockSync = (await mk.syncAccount(ma.accountId)).status.status;
  out.mockKeySeparate = !!localStorage.getItem('dashx.smarttoll.state.mock.v1');
  out.liveStillClean = (await m.createTollEngine({ storage: storage(), dataMode: 'live' })).listTransactions().every((t) => t.source !== 'mock');
  out.v2 = mk.getDashboard({ apiVersion: '2.0' }).containsMockData;
  return out;
});
await browser.close();
server.close();
const expect = { inserted: 8, duplicates: 8, reloaded: 8, encryptedAtRest: true, status: 'manual-import', syncUnavailable: 'E_PROVIDER_UNAVAILABLE', pkceLen: 43, lowAlerts: 0, week: 105, mockSync: 'mock-data', mockKeySeparate: true, liveStillClean: true, v2: true };
const fails = Object.entries(expect).filter(([k, v]) => result[k] !== v);
console.log(JSON.stringify({ result, pageErrors: errors, externalRequests: external }, null, 1));
if (fails.length || errors.length || external.length) {
  console.log('FAIL', fails);
  process.exit(1);
}
console.log('PASS chromium smoke test');
