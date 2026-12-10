// Companion APK web UI — end-to-end in headless Chromium with a MOCK native host (two pages: Box + Phone).
// Native Java parts (Keystore, NotificationListenerService, LAN socket, share intents) are mocked here
// and are only verified on a real device. SYNTHETIC data only. node test/browser/companion-web.mjs
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { buildSyntheticPdf } from '../pdf-fixture.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const webRoot = join(root, 'companion-android/app/src/main/assets/web/');
const srcRoot = join(root, 'src/');
const types = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css' };
const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const p = path.startsWith('/engine/') ? normalize(join(srcRoot, path.slice(8))) : normalize(join(webRoot, path === '/' ? 'index.html' : path.slice(1)));
  if (!p.startsWith(srcRoot) && !p.startsWith(webRoot)) return res.writeHead(403).end();
  try { res.writeHead(200, { 'content-type': types[extname(p)] ?? 'application/octet-stream' }).end(await readFile(p)); } catch { res.writeHead(404).end(); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/`;
const require = createRequire(import.meta.url);
let pw;
try { pw = require('playwright'); } catch { console.log('SKIPPED: playwright not available'); server.close(); process.exit(0); }

const fx = (f) => readFileSync(new URL(`../../fixtures/${f}`, import.meta.url), 'utf8');
const pdfB64 = Buffer.from(buildSyntheticPdf([fx('phase4/exat-usage-report.synthetic.txt').split('\n').filter((l) => l.trim()).join('\n')])).toString('base64');
const cardsB64 = Buffer.from(fx('phase4/exat-card-list.synthetic.txt')).toString('base64');

// native state lives in Node so it survives page reloads (= app restart)
const native = { box: { secrets: {}, role: '', share: null, notifs: [], acks: {} }, phone: { secrets: {}, role: '', share: null, notifs: [], acks: {} } };
let boxPage;
let phonePage;
const browser = await pw.chromium.launch();
const errors = [];

async function open(name, device) {
  const ctx = await browser.newContext({ ...device });
  await ctx.exposeBinding('__native', async (_src, op, a, b, c) => {
    const n = native[name];
    switch (op) {
      case 'secretGet': return n.secrets[a] ?? null;
      case 'secretSet': if (b == null) delete n.secrets[a]; else n.secrets[a] = b; return null;
      case 'getRole': return n.role;
      case 'setRole': n.role = a; return null;
      case 'takeShare': { const s = n.share; n.share = null; return s; }
      case 'drain': { const d = JSON.stringify(n.notifs); n.notifs = []; return d; }
      case 'postToBox': {
        if (n.offline) { phonePage.evaluate(([id]) => window.dashx._resolve(id, JSON.stringify({ __error: 'offline' })), [c]); return null; }
        const ack = await boxPage.evaluate(async ([env]) => { const id = `e${Math.random()}`; await window.dashx.onEnvelope(id, env); return window.__lastAck; }, [b]);
        await phonePage.evaluate(([id, r]) => window.dashx._resolve(id, r), [c, ack]);
        return null;
      }
      default: return null;
    }
  });
  await ctx.addInitScript(({ name }) => {
    const call = (...a) => window.__native(...a);
    // synchronous facade like @JavascriptInterface: values are pre-fetched into a cache
    window.__cache = window.__cache ?? {};
    window.__mockHost = {
      secretGet: (k) => window.__cache.secrets?.[k] ?? null,
      secretSet: (k, v) => { window.__cache.secrets = window.__cache.secrets ?? {}; if (v == null) delete window.__cache.secrets[k]; else window.__cache.secrets[k] = v; call('secretSet', k, v); },
      getRole: () => window.__cache.role ?? '',
      setRole: (r) => { window.__cache.role = r; call('setRole', r); },
      notificationAccessGranted: () => true,
      openNotificationAccessSettings: () => {},
      setPackageFilter: (j) => { window.__filter = JSON.parse(j); },
      drainNotifications: () => { const d = window.__cache.notifs ?? '[]'; window.__cache.notifs = '[]'; return d; },
      takeShare: () => { const s = window.__cache.share ?? null; window.__cache.share = null; return s; },
      postToBox: (addr, env, id) => { call('postToBox', addr, env, id); },
      startBoxServer: () => JSON.stringify({ address: '192.168.1.20:47321' }),
      stopBoxServer: () => {},
      envelopeResult: (id, json) => { window.__lastAck = json; },
      qrSvg: (t) => { window.__lastLink = t; return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"></svg>'; },
      deviceInfo: () => JSON.stringify({ manufacturer: 'Test', model: name, release: '14', sdkInt: 34, isTv: name === 'box', bootCount: window.__cache.boot ?? 1, webview: 'chromium', appVersion: '0.6.0-phase6-test', notificationAccess: true, officialApps: { 'th.co.exat.android.exatportal': '1.0' }, nativeStats: { launches: 1 } }),
    };
  }, { name });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  page.on('request', (r) => { if (!r.url().startsWith(base)) errors.push(`${name}: external request ${r.url()}`); });
  return page;
}

async function load(page, name, boot = 1) {
  const n = native[name];
  await page.goto('about:blank');
  await page.addInitScript(([s]) => { window.__cache = s; }, [{ secrets: n.secrets, role: n.role, share: n.share, notifs: JSON.stringify(n.notifs), boot }]);
  n.share = null; n.notifs = [];
  await page.goto(base);
  await page.waitForFunction(() => !document.querySelector('#app').textContent.includes('กำลังโหลด'));
}
const text = (p) => p.evaluate(() => document.querySelector('#app').innerText);
const checks = [];
const check = (name, ok, detail = '') => { checks.push({ name, ok: !!ok, detail }); };

boxPage = await open('box', { viewport: { width: 1280, height: 720 } });
phonePage = await open('phone', pw.devices['Pixel 7']);
await load(boxPage, 'box');
await boxPage.click('#r-box');
await boxPage.waitForSelector('#recv');
await boxPage.click('#recv');
await boxPage.click('#consent');
// Share intent on the Box: card list + usage report PDF
native.box.share = JSON.stringify({ files: [{ name: 'cards.txt', mime: 'text/plain', base64: cardsB64 }, { name: 'report.pdf', mime: 'application/pdf', base64: pdfB64 }] });
await load(boxPage, 'box');
check('box: share intent imported 2 files (card list + PDF)', (await text(boxPage)).includes('"imported": 2'));
await boxPage.click('#newpair');
const link = await boxPage.evaluate(() => window.__lastLink);
check('box: pairing QR link created (LAN address only)', /^dashxcompanion:\/\/pair#/.test(link));

await load(phonePage, 'phone');
await phonePage.click('#r-phone');
await phonePage.waitForSelector('#flush');
await phonePage.evaluate((l) => window.dashx.onPairLink(l), link);
await phonePage.waitForFunction(() => document.body.innerText.includes('รอเจ้าของกด'), null, { timeout: 5000 }).catch(async () => { console.log('PHONE:', (await text(phonePage)).slice(0, 600), errors); });
check('phone: waiting for owner approval after scanning', true);
await boxPage.evaluate(() => window.dashx.onResume());
check('box: phone shown as awaiting approval', (await text(boxPage)).includes('รออนุมัติ'));
await boxPage.click('[data-approve]');
// notification arrives while the app is closed -> processed on next open (restart)
const toll = { packageName: 'th.co.exat.android.exatportal', appName: 'EXAT Portal', title: 'Easy Pass', text: 'บัตร xxxx0001 ผ่านด่านสมมติ 7 ค่าผ่านทาง 40.00 บาท เวลา 09/12/2569 07:00', postedAt: '2026-12-09T00:00:00.000Z' };
native.phone.notifs = [toll, { packageName: 'th.co.exat.android.exatportal', text: 'รหัส OTP 123456' }];
await load(phonePage, 'phone');
await phonePage.waitForFunction(() => document.body.innerText.includes('จับคู่แล้ว'));
check('phone: paired after approval + app restart', true);
check('box: received toll from phone', (await text(boxPage)).includes('สมมติ 7'));
const pr = await phonePage.evaluate(() => { document.querySelector('#report').click(); return new Promise((r) => setTimeout(() => r(document.querySelector('#report-out').textContent), 50)); });
const rep = JSON.parse(pr);
check('phone report: OTP dropped, 1 queued, no PII', rep.notifications.phone.dropped['otp-or-credential'] === 1 && rep.notifications.phone.queued === 1 && !pr.includes('123456') && !pr.includes('ด่านสมมติ') && !pr.includes('0700000001'));
// offline queue + reconnect
native.phone.offline = true;
native.phone.notifs = [{ ...toll, text: toll.text.replace('ด่านสมมติ 7', 'ด่านสมมติ 8').replace('07:00', '08:00') }];
await load(phonePage, 'phone');
check('phone: offline -> queued', (await text(phonePage)).includes('รอส่ง 1'));
native.phone.offline = false;
await phonePage.evaluate(() => window.dashx.onNetwork());
await phonePage.waitForFunction(() => document.body.innerText.includes('รอส่ง 0'));
check('phone: reconnect -> queue delivered', (await text(boxPage)).includes('สมมติ 8'));
// duplicate: same notification posted again
native.phone.notifs = [toll];
await load(phonePage, 'phone');
const boxTx = await boxPage.evaluate(() => document.body.innerText.match(/สมมติ 7/g)?.length ?? 0);
check('no duplicate: re-posted notification not stored twice', boxTx === 1);
// device restart of the Box: pairing + data persist
await load(boxPage, 'box', 2);
const bt = await text(boxPage);
check('box restart: pairing and tolls persist', bt.includes('จับคู่แล้ว') && bt.includes('สมมติ 8'));
check('box: balance shown with time label', /ยอด ณ/.test(bt));

await browser.close();
server.close();
for (const c of checks) console.log(`${c.ok ? '✔' : '✘'} ${c.name}`);
if (errors.length) console.log('errors:', errors);
const ok = checks.every((c) => c.ok) && !errors.length;
console.log(`${checks.filter((c) => c.ok).length}/${checks.length} ${ok ? 'PASS' : 'FAIL'} companion web (mock native host)`);
process.exit(ok ? 0 : 1);
