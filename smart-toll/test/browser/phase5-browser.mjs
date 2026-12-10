// Phase 5 Chromium check (optional; needs Playwright). node test/browser/phase5-browser.mjs
// Runs the Smart Statement Engine, Share Target FormData path, XLSX (DecompressionStream deflate-raw),
// e-mail attachments and Companion sync inside headless Chromium with an Android phone profile.
// SYNTHETIC data only, no external network.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { buildSyntheticPdf } from '../pdf-fixture.js';
import { buildXlsx, buildEml } from '../office-fixture.js';
import { parseCsv } from '../../src/index.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const types = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.csv': 'text/csv', '.json': 'application/json', '.html': 'text/html', '.txt': 'text/plain' };
const server = createServer(async (req, res) => {
  const p = normalize(join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
  if (!p.startsWith(root)) return res.writeHead(403).end();
  try {
    const body = req.url === '/' ? '<!doctype html><title>phase5</title>' : await readFile(p);
    res.writeHead(200, { 'content-type': types[extname(p)] ?? 'text/html' }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const require = createRequire(import.meta.url);
let pw;
try {
  pw = require('playwright');
} catch {
  console.log('SKIPPED: playwright not available');
  server.close();
  process.exit(0);
}
const fx = (f) => readFileSync(new URL(`../../fixtures/${f}`, import.meta.url), 'utf8');
const usage = fx('phase4/exat-usage-report.synthetic.txt');
const pdf = buildSyntheticPdf([usage.split('\n').filter((l) => l.trim()).join('\n')]);
const b64 = (u8) => Buffer.from(u8).toString('base64');
const input = {
  pdf: b64(pdf),
  xlsx: b64(buildXlsx(parseCsv(fx('easypass-statement-th.csv')))),
  eml: buildEml({ attachments: [{ filename: 'report.pdf', contentType: 'application/pdf', bytes: pdf }] }),
  cards: fx('phase4/exat-card-list.synthetic.txt'),
};
const browser = await pw.chromium.launch();
const ctx = await browser.newContext({ ...pw.devices['Pixel 7'] });
const page = await ctx.newPage();
const errors = [];
const external = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('request', (r) => { if (!r.url().startsWith(base)) external.push(r.url()); });
await page.goto(base + '/');
const result = await page.evaluate(async (inp) => {
  const m = await import('/src/index.js');
  const u8 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const storage = new m.WebStorageAdapter(localStorage);
  const engine = await m.createTollEngine({ storage, dataMode: 'live' });
  const registry = m.createUniversalRegistry({ engine, phase3Providers: m.createPhase3Providers(), notificationConsent: null });
  const se = new m.SmartStatementEngine({ engine, registry, storage });
  const out = { ua: navigator.userAgent.includes('Android') };
  const fd = new FormData();
  fd.append('files', new File([u8(inp.pdf)], 'report.pdf', { type: 'application/pdf' }));
  fd.append('files', new File([inp.cards], 'cards.txt', { type: 'text/plain' }));
  const share = await new m.ShareImporter({ statementEngine: se }).fromFormData(fd);
  out.share = [share.imported, share.inserted];
  const x = await se.importFiles([{ name: 's.xlsx', bytes: u8(inp.xlsx) }, { name: 'm.eml', text: inp.eml }, { name: 'again.pdf', bytes: u8(inp.pdf) }]);
  out.batch = x.results.map((r) => r.status);
  out.xlsxInserted = x.results[0].inserted;
  out.total = engine.listTransactions({}).length;
  const se2 = await new m.SmartStatementEngine({ engine, registry, storage }).load();
  out.historyAfterReload = se2.history().length;
  // companion loopback in the browser (WebCrypto AES-GCM / HKDF)
  const sync = new m.SmartTollSyncEngine({ engine, registry });
  const nm = await new m.NotificationAccessManager({ registry }).load();
  await nm.enable();
  const hub = new m.CompanionHub({ boxId: 'box', syncEngine: sync });
  const offer = hub.createOffer({ deviceId: 'p1' });
  await hub.approve('p1');
  const ob = await new m.CompanionOutbox({ offer, deviceId: 'p1', transport: new m.LoopbackTransport(hub) }).load();
  const rec = m.parseNotification({ packageName: 'th.co.exat.android.exatportal', appName: 'EXAT Portal', title: 'Easy Pass', text: 'บัตร xxxx0002 ผ่านด่านสมมติ 9 ค่าผ่านทาง 40.00 บาท เวลา 09/12/2569 07:00', postedAt: new Date().toISOString(), channel: 'app' }).record;
  await ob.enqueue([rec]);
  out.companion = (await ob.flush()).sent;
  const card = engine.listAccounts({ provider: 'easypass' })[0].cards[0];
  out.balanceLabel = new m.DataSourceManager({ engine }).balanceOf(card.cardId).label.startsWith('ยอด ณ');
  return out;
}, input);
await browser.close();
server.close();
console.log(JSON.stringify({ result, errors, externalRequests: external }, null, 2));
const ok = result.ua && result.share[0] === 2 && result.share[1] === 4 && result.batch.join() === 'imported,imported,duplicate-file' && result.xlsxInserted === 8 && result.total === 12 && result.historyAfterReload >= 4 && result.companion === 1 && result.balanceLabel && !errors.length && !external.length;
console.log(ok ? 'PASS phase5 chromium (Android profile)' : 'FAIL');
process.exit(ok ? 0 : 1);
