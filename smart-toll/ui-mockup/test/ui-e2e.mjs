// End-to-end test for the Smart Toll UI Mockup (Chromium via Playwright, preinstalled).
// Runs: (1) ES-module build over a local loopback HTTP server, (2) the standalone single-file build over file://,
// (3) an Android-WebView-like profile (WebView UA, touch, landscape) — this is an EMULATED profile in desktop
// Chromium, not a real Android Emulator. Writes screenshots to ui-mockup/test/screenshots/.
// Usage: node ui-mockup/build-standalone.mjs && node ui-mockup/test/ui-e2e.mjs
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve, extname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const here = dirname(fileURLToPath(import.meta.url));
const mockupDir = resolve(here, '..');
const root = resolve(mockupDir, '..');
const shots = resolve(here, 'screenshots');
await mkdir(shots, { recursive: true });
const W = 1672, H = 941;
const results = [];
let failed = 0;
async function check(name, fn) {
  try {
    const detail = await fn();
    results.push({ name, ok: true, detail: detail ?? '' });
    console.log(`  ✔ ${name}${detail ? ` — ${detail}` : ''}`);
  } catch (e) {
    failed++;
    results.push({ name, ok: false, detail: e.message });
    console.log(`  ✘ ${name} — ${e.message}`);
  }
}
const assert = (c, m) => { if (!c) throw new Error(m); };

// ---- loopback static server (127.0.0.1 only) ----
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = createServer(async (req, res) => {
  try {
    const p = resolve(root, '.' + decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (!p.startsWith(root)) { res.writeHead(403).end(); return; }
    const body = await readFile(p);
    res.writeHead(200, { 'content-type': MIME[extname(p)] ?? 'application/octet-stream' }).end(body);
  } catch { res.writeHead(404).end(); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const moduleUrl = `${base}/ui-mockup/index.html`;
const standaloneUrl = pathToFileURL(resolve(mockupDir, 'dist', 'smart-toll-mockup.html')).href;

const browser = await chromium.launch();

async function openPage(url, ctxOpts = {}) {
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1, locale: 'th-TH', timezoneId: 'Asia/Bangkok', ...ctxOpts });
  const page = await ctx.newPage();
  const errors = [];
  const external = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('request', (r) => { const u = r.url(); if (!(u.startsWith(base) || u.startsWith('file:') || u.startsWith('blob:') || u.startsWith('data:'))) external.push(u); });
  await page.goto(url);
  await page.waitForFunction(() => document.documentElement.dataset.ready === '1', null, { timeout: 15000 });
  return { ctx, page, errors, external };
}
const clearToasts = (page) => page.evaluate(() => { document.getElementById('toasts').innerHTML = ''; });
async function scenario(page, id) {
  await page.evaluate((s) => window.SmartTollMockup.loadScenario(s), id);
  await clearToasts(page);
}
async function layoutChecks(page, label) {
  await page.evaluate(() => Promise.all([...document.querySelectorAll('.pcard .logo-plate img')].map((i) => i.decode().catch(() => null))));
  const m = await page.evaluate(() => {
    const de = document.documentElement;
    const over = [...document.querySelectorAll('.pcard, .panel, .topbar')].filter((el) => el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1).map((el) => el.id || el.className);
    const logos = ['easypass', 'mpass', 'mflow'].map((p) => {
      const c = document.getElementById('card-' + p);
      const l = c.querySelector('.plogo').getBoundingClientRect();
      const b = c.querySelector('.pbody').getBoundingClientRect();
      return { p, logoLeft: l.left < b.left, logoW: Math.round(l.width) };
    });
    const L = document.querySelector('.col.left').getBoundingClientRect(), R = document.querySelector('.col.right').getBoundingClientRect();
    const hs = ['easypass', 'mpass', 'mflow'].map((p) => Math.round(document.getElementById('card-' + p).getBoundingClientRect().height));
    const imgs = [...document.querySelectorAll('.pcard .logo-plate img')].map((i) => i.complete && i.naturalWidth > 0);
    return { sw: de.scrollWidth, sh: de.scrollHeight, over, logos, gap: Math.round(R.left - L.right), ratio: L.width / (L.width + R.width), hs, imgs, scenarioBar: !!document.querySelector('.scenario-bar, #scenarioSeg') };
  });
  assert(m.sw <= 1672 && m.sh <= 941, `page overflows viewport: ${m.sw}×${m.sh}`);
  assert(m.gap >= 0, `left and right columns overlap by ${-m.gap}px`);
  assert(Math.abs(m.ratio - 0.6) < 0.01, `left/right ratio ${m.ratio.toFixed(3)} is not 60/40`);
  assert(Math.max(...m.hs) - Math.min(...m.hs) <= 1, `card heights differ: ${m.hs.join('/')}`);
  assert(m.imgs.length === 3 && m.imgs.every(Boolean), `official logo not loaded: ${JSON.stringify(m.imgs)}`);
  assert(!m.scenarioBar, 'scenario menu bar must not be on the main screen');
  assert(m.over.length === 0, `content clipped in: ${m.over.join(', ')}`);
  assert(m.logos.every((l) => l.logoLeft), 'logo not on the left side');
  return `${label}: ${m.sw}×${m.sh}, 60/40 (${(m.ratio * 100).toFixed(1)}%), cards ${m.hs[0]}px ×3, official logos loaded`;
}

const SCEN = ['normal', 'low-balance', 'outstanding', 'due-soon', 'overdue', 'stale', 'all'];

// ======================= 1) ES-module build =======================
console.log(`\n[1] ES-module build ${moduleUrl}`);
{
  const { ctx, page, errors, external } = await openPage(moduleUrl, { reducedMotion: 'reduce' });
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => window.SmartTollMockup.setTheme(t), theme);
    for (const s of SCEN) {
      await scenario(page, s);
      await check(`layout 1672×941 ${theme}/${s}`, () => layoutChecks(page, `${theme}/${s}`));
      await page.screenshot({ path: resolve(shots, `${theme}-${s}.png`) });
    }
  }
  await page.evaluate(() => window.SmartTollMockup.setTheme('light'));

  await check('scenario low-balance: Easy Pass & M-Pass flagged low', async () => {
    await scenario(page, 'low-balance');
    const t = await page.evaluate(() => ({ ep: document.querySelector('#card-easypass').innerText, mp: document.querySelector('#card-mpass').innerText }));
    assert(/ยอดเงินต่ำ 1 บัตร/.test(t.ep) && /ต่ำกว่า 100/.test(t.ep), 'Easy Pass low chip missing');
    assert(/ยอดเงินต่ำ 1 บัตร/.test(t.mp) && /ต่ำกว่า 200/.test(t.mp), 'M-Pass low chip missing');
    const d = await page.evaluate(() => window.SmartTollMockup.getDashboard());
    const ep = d.providers.find((p) => p.provider === 'easypass');
    assert(ep.totalBalanceTHB === 1325, `EP total ${ep.totalBalanceTHB}`);
    return 'EP 85 < 100, MP 150 < 200, EP total 1,325.00';
  });
  await check('scenario outstanding: M-Flow 2 items 55.00 not yet due', async () => {
    await scenario(page, 'outstanding');
    const t = await page.locator('#card-mflow').innerText();
    assert(/55\.00/.test(t) && /ค้างชำระ 2 รายการ/.test(t) && !/เกินกำหนด/.test(t), t.slice(0, 200));
  });
  await check('scenario due-soon: D-1 (hours) and D-3 shown, critical notification', async () => {
    await scenario(page, 'due-soon');
    const t = await page.locator('#card-mflow').innerText();
    assert(/20 ชม\./.test(t) && /อีก 3 วัน/.test(t) && /ใกล้ครบกำหนด/.test(t), t.slice(0, 300));
    const sev = await page.$$eval('#notiList .nitem', (els) => els.map((e) => e.dataset.sev));
    assert(sev.includes('critical'), 'no critical notification');
  });
  await check('scenario overdue: overdue chip + critical notification', async () => {
    await scenario(page, 'overdue');
    const t = await page.locator('#card-mflow').innerText();
    assert(/เกินกำหนด 1/.test(t) && /เกิน 2 วัน/.test(t), t.slice(0, 300));
    assert(await page.locator('#notiList .nitem[data-sev="critical"]').count() >= 1, 'no critical notification');
  });
  await check('scenario stale: "ข้อมูลไม่อัปเดต" status + stale-sync notification', async () => {
    await scenario(page, 'stale');
    const t = await page.locator('#card-easypass').innerText();
    assert(/ข้อมูลไม่อัปเดต/.test(t) && /9 วันที่แล้ว/.test(t), t.slice(0, 200));
    assert(/ไม่ได้อัปเดต|ไม่อัปเดต|stale/i.test(await page.locator('#notiList').innerText()), 'no stale notification');
  });

  await scenario(page, 'all');
  await check('expense period tabs (day/week/month/year/lifetime) switch totals', async () => {
    const vals = {};
    for (const p of ['day', 'week', 'month', 'year', 'lifetime']) {
      await page.click(`#periodSeg [data-period="${p}"]`);
      vals[p] = await page.locator('.exp-total .v').innerText();
      const api = await page.evaluate((pp) => window.SmartTollMockup.engine.getExpenseReport({ period: pp }).totalTHB, p);
      assert(Number(vals[p].replace(/,/g, '')) === api, `${p}: UI ${vals[p]} ≠ engine ${api}`);
    }
    return Object.entries(vals).map(([k, v]) => `${k} ${v}`).join(', ');
  });
  await page.click('#periodSeg [data-period="month"]');

  await check('notification: click marks read, decrements bell badge, opens drawer', async () => {
    const before = Number(await page.locator('#bellBadge').innerText());
    await page.locator('#notiList .nitem:not(.read)').first().click();
    const after = Number(await page.locator('#bellBadge').innerText());
    assert(after === before - 1, `badge ${before} -> ${after}`);
    assert(await page.locator('#drawerScrim').isVisible(), 'drawer not open');
    await page.keyboard.press('Escape');
    assert(!(await page.locator('#drawerScrim').isVisible()), 'Escape did not close');
    return `badge ${before} → ${after}`;
  });
  await check('notification filter "ยังไม่อ่าน" + "อ่านทั้งหมด"', async () => {
    await page.click('#notiSeg [data-f="unread"]');
    const n1 = await page.locator('#notiList .nitem').count();
    await page.click('#readAllBtn');
    const n2 = await page.locator('#notiList .nitem').count();
    assert(n1 > 0 && n2 === 0 && (await page.locator('#bellBadge').isHidden()), `unread ${n1} -> ${n2}`);
    await page.click('#notiSeg [data-f="all"]');
  });

  await check('detail drawer Easy Pass: overview/history/expense/import tabs', async () => {
    await page.click('#card-easypass [data-open]');
    assert(/•••• 3333/.test(await page.locator('#drawer').innerText()), 'cards table missing');
    await page.screenshot({ path: resolve(shots, 'light-drawer-easypass-overview.png') });
    await page.click('#drawer [data-tab="history"]');
    const all = await page.locator('#drawer tbody tr').count();
    await page.click('#drawer [data-txtype="topup"]');
    const top = await page.locator('#drawer tbody tr').count();
    assert(all > top && top > 0, `history all ${all} topup ${top}`);
    await page.click('#drawer [data-txtype=""]');
    await page.screenshot({ path: resolve(shots, 'light-drawer-easypass-history.png') });
    await page.click('#drawer [data-tab="expense"]');
    assert(/สรุปตามช่วงเวลา/.test(await page.locator('#drawer').innerText()), 'expense tab');
    return `${all} tx, ${top} top-ups`;
  });
  await check('statement import (sample, simulated): 3 inserted, re-import = 3 duplicates', async () => {
    await page.click('#drawer [data-tab="import"]');
    await page.click('#sampleStmtBtn');
    await page.waitForSelector('#importResult .kv');
    const r1 = await page.locator('#importResult').innerText();
    await page.click('#sampleStmtBtn');
    await page.waitForFunction(() => /ซ้ำ \(ข้าม\)\s*3/.test(document.querySelector('#importResult').innerText));
    assert(/เพิ่มใหม่\s*3/.test(r1), r1);
    await page.screenshot({ path: resolve(shots, 'light-drawer-easypass-import.png') });
    await page.click('#drawer [data-close]');
  });
  await check('M-Flow: mark paid (record only, no payment) clears selected bills', async () => {
    await page.click('#card-mflow [data-open]');
    await page.click('#drawer [data-tab="outstanding"]');
    await page.screenshot({ path: resolve(shots, 'light-drawer-mflow-outstanding.png') });
    const before = await page.locator('[data-outsel]').count();
    await page.click('#markPaidBtn');
    assert(/อย่างน้อย 1 รายการ/.test(await page.locator('#payErr').innerText()), 'empty selection not validated');
    await page.locator('[data-outsel]').first().check();
    await page.click('#markPaidBtn');
    const after = await page.locator('[data-outsel]').count();
    assert(after === before - 1, `${before} -> ${after}`);
    const ch = await page.evaluate(() => window.SmartTollMockup.engine.listTransactions({ provider: 'mflow', type: 'payment', limit: 1 })[0]);
    assert(ch && ch.source !== 'api', 'payment tx missing');
    // multi-plate selection (engine needs one recordPayment per plate)
    const all = page.locator('[data-outsel]');
    for (let i = 0; i < (await all.count()); i++) await all.nth(i).check();
    await page.click('#markPaidBtn');
    assert((await page.locator('[data-outsel]').count()) === 0, 'multi-plate mark-paid failed');
    assert(/ไม่มียอดค้าง/.test(await page.locator('#card-mflow').innerText()), 'card not updated');
    await page.click('#drawer [data-close]');
    return `${before} → ${after} → 0 open bills (2 plates)`;
  });

  await check('settings: invalid threshold shows error, nothing saved', async () => {
    await page.click('#card-easypass [data-settings]');
    await page.fill('[name="easypass.lowBalanceTHB"]', '-5');
    await page.click('#settingsForm [type=submit]');
    assert(/ตัวเลข/.test(await page.locator('#settingsErr').innerText()), 'no validation error');
    await page.fill('[name="mflow.dueSoonDays"]', 'abc');
    await page.fill('[name="easypass.lowBalanceTHB"]', '100');
    await page.click('#settingsForm [type=submit]');
    assert(/0–365/.test(await page.locator('#settingsErr').innerText()), 'days not validated');
    const s = await page.evaluate(() => window.SmartTollMockup.engine.getNotificationSettings());
    assert(s.providers.easypass.lowBalanceTHB === 100, 'engine changed on invalid input');
  });
  await check('settings: raise Easy Pass threshold to 1300 → OBU card 1,240 also becomes low + new notification', async () => {
    await page.fill('[name="mflow.dueSoonDays"]', '3, 1');
    await page.fill('[name="easypass.lowBalanceTHB"]', '1300');
    await page.screenshot({ path: resolve(shots, 'light-settings-modal.png') });
    const n0 = await page.locator('#notiList .nitem').count();
    await page.click('#settingsForm [type=submit]');
    assert(await page.locator('#modalWrap').isHidden(), 'modal not closed');
    const t = await page.locator('#card-easypass').innerText();
    assert(/ยอดเงินต่ำ 2 บัตร/.test(t) && /ต่ำกว่า 1,300/.test(t), t.slice(0, 300));
    const n1 = await page.locator('#notiList .nitem').count();
    assert(n1 > n0, `notifications ${n0} -> ${n1}`);
    const top = await page.locator('#notiList').innerText();
    assert(/4444/.test(top) && /1,?300/.test(top), 'no low-balance notification for OBU 4444');
    const s = await page.evaluate(() => window.SmartTollMockup.engine.getNotificationSettings());
    assert(s.providers.easypass.lowBalanceTHB === 1300, 'engine not updated');
    return `notifications ${n0} → ${n1}`;
  });
  await check('settings: disable M-Pass alerts → M-Pass low alert suppressed after rebuild', async () => {
    await page.click('#settingsBtn');
    await page.locator('[name="mpass.enabled"]').uncheck();
    assert(!(await page.locator('[name="mpass.enabled"]').isChecked()), 'switch did not toggle');
    await page.click('#settingsForm [type=submit]');
    await scenario(page, 'low-balance');
    const titles = await page.$$eval('#notiList .nitem .t', (e) => e.map((x) => x.textContent));
    assert(!titles.some((t) => /M-Pass/.test(t)), titles.join(' | '));
    assert(titles.some((t) => /Easy Pass/.test(t)), 'Easy Pass alert missing');
    assert(/ปิดแจ้งเตือน/.test(await page.locator('#card-mpass').innerText()), 'M-Pass off chip missing');
  });
  await check('settings persist across reload (localStorage) and "ค่าเริ่มต้น" restores defaults', async () => {
    await page.reload();
    await page.waitForFunction(() => document.documentElement.dataset.ready === '1');
    let s = await page.evaluate(() => window.SmartTollMockup.engine.getNotificationSettings());
    assert(s.providers.mpass.enabled === false && s.providers.easypass.lowBalanceTHB === 1300, JSON.stringify(s.providers));
    await page.click('#settingsBtn');
    await page.click('#resetSettings');
    await page.click('#settingsForm [type=submit]');
    s = await page.evaluate(() => window.SmartTollMockup.engine.getNotificationSettings());
    assert(s.providers.mpass.enabled && s.providers.easypass.lowBalanceTHB === 100, 'defaults not restored');
  });
  await check('Developer Test Panel: opens from toolbar, switches scenario, closes with Escape', async () => {
    assert(await page.locator('#devPanel').isHidden(), 'panel visible by default');
    await page.click('#devBtn');
    assert(await page.locator('#devPanel').isVisible(), 'panel did not open');
    await page.screenshot({ path: resolve(shots, 'light-dev-panel.png') });
    await page.click('#devPanel [data-scenario="overdue"]');
    await clearToasts(page);
    assert(/เกินกำหนด/.test(await page.locator('#card-mflow').innerText()), 'scenario not applied');
    assert((await page.locator('#devPanel [data-scenario="overdue"]').getAttribute('aria-pressed')) === 'true', 'pressed state');
    await page.keyboard.press('Escape');
    assert(await page.locator('#devPanel').isHidden(), 'Escape did not close');
    await scenario(page, 'all');
  });
  await check('logos keep original colours: white plate and no filter in Light and Dark', async () => {
    const out = [];
    for (const t of ['light', 'dark']) {
      await page.evaluate((x) => window.SmartTollMockup.setTheme(x), t);
      const r = await page.evaluate(() => [...document.querySelectorAll('.pcard .logo-plate')].map((p) => ({ bg: getComputedStyle(p).backgroundColor, f: getComputedStyle(p.querySelector('img')).filter, root: getComputedStyle(document.documentElement).filter })));
      assert(r.every((x) => x.bg === 'rgb(255, 255, 255)' && x.f === 'none' && x.root === 'none'), JSON.stringify(r));
      out.push(t);
    }
    await page.evaluate(() => window.SmartTollMockup.setTheme('light'));
    return out.join(' + ') + ': plate #fff, filter none, no global invert';
  });
  await check('theme Auto follows the system colour scheme', async () => {
    await page.click('#themeSeg [data-theme="auto"]');
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForTimeout(150);
    const a = await page.evaluate(() => document.documentElement.dataset.appearance);
    await page.emulateMedia({ colorScheme: 'light' });
    await page.waitForTimeout(150);
    const b = await page.evaluate(() => document.documentElement.dataset.appearance);
    await page.click('#themeSeg [data-theme="light"]');
    assert(a === 'dark' && b === 'light', `${a}/${b}`);
    return 'system dark → dark, system light → light';
  });
  await check('theme toggle buttons switch data-appearance (light/dark)', async () => {
    await page.click('#themeSeg [data-theme="dark"]');
    const a = await page.evaluate(() => document.documentElement.dataset.appearance);
    await page.click('#themeSeg [data-theme="light"]');
    const b = await page.evaluate(() => document.documentElement.dataset.appearance);
    assert(a === 'dark' && b === 'light', `${a}/${b}`);
  });
  await check('dark mode drawer + settings screenshots', async () => {
    await page.click('#themeSeg [data-theme="dark"]');
    await scenario(page, 'all');
    await page.click('#card-mflow [data-open]');
    await page.click('#drawer [data-tab="outstanding"]');
    await page.screenshot({ path: resolve(shots, 'dark-drawer-mflow-outstanding.png') });
    await page.click('#drawer [data-close]');
    await page.click('#settingsBtn');
    await page.screenshot({ path: resolve(shots, 'dark-settings-modal.png') });
    await page.keyboard.press('Escape');
    await page.click('#themeSeg [data-theme="light"]');
  });
  await check('WCAG AA text contrast (ink & muted on solid surface) light + dark', async () => {
    const out = [];
    for (const theme of ['light', 'dark']) {
      await page.evaluate((t) => window.SmartTollMockup.setTheme(t), theme);
      const r = await page.evaluate(() => {
        const cs = getComputedStyle(document.documentElement);
        const hex = (v) => { v = v.trim().replace('#', ''); return [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16) / 255); };
        const L = (c) => { const [r, g, b] = c.map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
        const cr = (a, b) => { const [x, y] = [L(hex(a)), L(hex(b))].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
        const g = (n) => cs.getPropertyValue(n);
        return { ink: cr(g('--ink'), g('--lg-solid')), muted: cr(g('--muted'), g('--lg-solid')), accent: cr(g('--accent'), g('--lg-solid')), warn: cr(g('--warn'), g('--warn-bg')), crit: cr(g('--crit'), g('--crit-bg')) };
      });
      for (const [k, v] of Object.entries(r)) assert(v >= 4.5, `${theme} ${k} contrast ${v.toFixed(2)} < 4.5`);
      out.push(`${theme}: ${Object.entries(r).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(' ')}`);
    }
    await page.evaluate(() => window.SmartTollMockup.setTheme('light'));
    return out.join(' | ');
  });
  await check('no console errors / no external network requests (ES-module build)', () => {
    assert(errors.length === 0, errors.join(' | '));
    assert(external.length === 0, external.join(' | '));
  });
  await ctx.close();
}

// number animation (motion allowed)
await check('number animation 800 ms ease-out then settles on exact value', async () => {
  const { ctx, page } = await openPage(moduleUrl + '?scenario=normal');
  await page.evaluate(() => window.SmartTollMockup.loadScenario('low-balance'));
  const mid = await page.locator('[data-key="easypass-bal"]').innerText();
  await page.waitForTimeout(950);
  const end = await page.locator('[data-key="easypass-bal"]').innerText();
  await ctx.close();
  assert(end === '1,325.00', `final ${end}`);
  return `mid-frame ${mid} → final ${end}`;
});

// ======================= 2) standalone single file over file:// =======================
console.log(`\n[2] Standalone file ${standaloneUrl}`);
await check('standalone file:// loads, renders 3 cards, no errors, no network', async () => {
  const { ctx, page, errors, external } = await openPage(standaloneUrl + '?scenario=all&theme=dark', { reducedMotion: 'reduce' });
  await clearToasts(page);
  const t = await page.locator('#card-mflow').innerText();
  await page.click('#card-easypass [data-open]');
  await page.click('#drawer [data-tab="history"]');
  const rows = await page.locator('#drawer tbody tr').count();
  await page.click('#drawer [data-close]');
  await page.screenshot({ path: resolve(shots, 'standalone-file-dark-all.png') });
  await ctx.close();
  assert(/เกินกำหนด/.test(t) && rows > 10, 'content');
  assert(errors.length === 0, errors.join(' | '));
  assert(external.length === 0, external.join(' | '));
  return `${rows} history rows`;
});

// ======================= 3) Android WebView-like profile (emulated) =======================
console.log('\n[3] Android WebView-like profile (EMULATED in desktop Chromium — not a real device/emulator)');
await check('WebView UA + touch, landscape 1672×941: loads standalone, tap interactions work', async () => {
  const { ctx, page, errors, external } = await openPage(standaloneUrl + '?scenario=due-soon&theme=light', {
    userAgent: 'Mozilla/5.0 (Linux; Android 14; DashX Head Unit Build/UP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/124.0.0.0 Safari/537.36',
    hasTouch: true, isMobile: true, reducedMotion: 'reduce',
  });
  await clearToasts(page);
  const l = await layoutChecks(page, 'webview/due-soon');
  await page.tap('#card-mflow [data-settings]');
  await page.fill('[name="mflow.dueSoonDays"]', '5, 3, 1');
  await page.tap('#settingsForm [type=submit]');
  const s = await page.evaluate(() => window.SmartTollMockup.engine.getNotificationSettings().providers.mflow.dueSoonDays);
  await page.tap('#card-mflow [data-open]');
  await page.tap('#drawer [data-tab="outstanding"]');
  await page.screenshot({ path: resolve(shots, 'webview-emulated-mflow.png') });
  await ctx.close();
  assert(JSON.stringify(s) === '[5,3,1]', JSON.stringify(s));
  assert(errors.length === 0, errors.join(' | '));
  assert(external.length === 0, external.join(' | '));
  return `${l}; dueSoonDays saved ${JSON.stringify(s)}`;
});

// ======================= 4) Phase 4: connection status + EXAT PDF import =======================
console.log('\n[4] Phase 4 — connection status chips + EXAT E-Service PDF import (synthetic PDF)');
const { buildSyntheticPdf } = await import(pathToFileURL(resolve(root, 'test', 'pdf-fixture.js')).href);
const synthText = await readFile(resolve(root, 'fixtures', 'phase4', 'exat-usage-report.synthetic.txt'), 'utf8');
const synthPdf = Buffer.from(buildSyntheticPdf([synthText.split('\n').filter((l) => l.trim()).join('\n')]));
async function pdfImport(page, buffer, name) {
  await page.click('#card-easypass [data-open]');
  await page.click('#drawer [data-tab="import"]');
  await page.setInputFiles('#exatPdfFile', { name, mimeType: 'application/pdf', buffer });
  await page.waitForFunction(() => /รายการ|อ่านไฟล์ไม่ได้/.test(document.querySelector('#exatPdfResult')?.innerText ?? ''), null, { timeout: 5000 });
  return page.locator('#exatPdfResult').innerText();
}
await check('connection chip on all three cards (mock mode: no live channel, provider approval pending)', async () => {
  const { ctx, page } = await openPage(moduleUrl + '?scenario=all&theme=light', { reducedMotion: 'reduce' });
  const chips = await page.$$eval('[data-conn]', (els) => els.map((e) => [e.dataset.conn, e.innerText, e.title]));
  const l = await layoutChecks(page, 'phase4/conn');
  await ctx.close();
  assert(chips.length === 3, `chips ${chips.length}`);
  assert(chips.every(([, t, title]) => /API รออนุมัติ/.test(t) && /รออนุมัติผู้ให้บริการ/.test(title)), JSON.stringify(chips));
  return `${chips.map((c) => c[0]).join(', ')}; ${l}`;
});
await check('EXAT usage-report PDF import in browser (DecompressionStream): 4/4 rows, checks pass, isolated from mock data', async () => {
  const { ctx, page, errors, external } = await openPage(moduleUrl + '?scenario=all&theme=light', { reducedMotion: 'reduce' });
  await clearToasts(page);
  const before = await page.evaluate(() => window.SmartTollMockup.engine.listTransactions({ provider: 'easypass' }).length);
  const t = await pdfImport(page, synthPdf, 'exat-synthetic.pdf');
  const after = await page.evaluate(() => window.SmartTollMockup.engine.listTransactions({ provider: 'easypass' }).length);
  await page.screenshot({ path: resolve(shots, 'light-exat-pdf-import-synthetic.png') });
  await ctx.close();
  assert(/4 \/ 4/.test(t) && /ครบถ้วน/.test(t) && /1,234\.50/.test(t), t);
  assert(before === after, 'real-data preview must not touch the mock dashboard');
  assert(errors.length === 0, errors.join(' | '));
  assert(external.length === 0, external.join(' | '));
  return 'rows 4/4, balance 1,234.50, mock dashboard unchanged';
});
await check('EXAT PDF import in WebView-like profile (dark) + non-PDF rejected', async () => {
  const { ctx, page, errors } = await openPage(standaloneUrl + '?scenario=all&theme=dark', {
    userAgent: 'Mozilla/5.0 (Linux; Android 14; DashX Head Unit Build/UP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/124.0.0.0 Safari/537.36',
    hasTouch: true, isMobile: true, reducedMotion: 'reduce',
  });
  await clearToasts(page);
  const ok = await pdfImport(page, synthPdf, 'exat-synthetic.pdf');
  await page.screenshot({ path: resolve(shots, 'dark-webview-exat-pdf-import-synthetic.png') });
  await page.setInputFiles('#exatPdfFile', { name: 'x.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not a pdf') });
  await page.waitForFunction(() => /อ่านไฟล์ไม่ได้/.test(document.querySelector('#exatPdfResult')?.innerText ?? ''), null, { timeout: 5000 });
  const bad = await page.locator('#exatPdfResult').innerText();
  await ctx.close();
  assert(/4 \/ 4/.test(ok), ok);
  assert(/not a PDF/.test(bad), bad);
  assert(errors.length === 0, errors.join(' | '));
  return 'synthetic PDF read; invalid file rejected with reason';
});
// Optional, LOCAL ONLY: REAL_EXAT_PDF=/path/to/real.pdf — prints a non-identifying summary, no screenshot, not saved.
if (process.env.REAL_EXAT_PDF) {
  await check('[LIVE DATA, local only] real EXAT PDF in Chromium', async () => {
    const { ctx, page } = await openPage(moduleUrl + '?scenario=all&theme=light', { reducedMotion: 'reduce' });
    await clearToasts(page);
    const t = await pdfImport(page, await readFile(process.env.REAL_EXAT_PDF), 'real.pdf');
    await ctx.close();
    const m = /(\d+) \/ (\d+)/.exec(t);
    assert(m && m[1] === m[2] && /ครบถ้วน/.test(t), 'real report not fully read');
    return `rows ${m[1]}/${m[2]}, checks ครบถ้วน (values not printed)`;
  });
}

await browser.close();
server.close();
const summary = { when: new Date().toISOString(), chromium: browser.version?.() ?? 'n/a', passed: results.filter((r) => r.ok).length, failed, results };
await writeFile(resolve(here, 'ui-e2e-result.json'), JSON.stringify(summary, null, 2));
console.log(`\n${summary.passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
