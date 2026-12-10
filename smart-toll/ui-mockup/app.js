// Smart Toll Interactive UI Mockup — binds ONLY to the Universal Toll Engine public API (Phase 2–4)
// (Integration Contract, API-CONTRACT.md v2.0). Engine runs in dataMode 'mock': no network,
// no real accounts, no payments, no top-ups. Every number on screen is simulated.
import { TollEngine, MemoryStorage, ENGINE_VERSION, CONTRACT_VERSION, buildHomeWidget, createUniversalRegistry, createPhase3Providers, SmartTollSyncEngine, UniversalConnectorKind, feasibilityOf, Verdict } from '../src/index.js';
import { SCENARIOS, SIM_NOW, DEFAULT_NOTIFICATION_SETTINGS, buildScenario, SAMPLE_STATEMENT_CSV } from './scenarios.js';
import { logoHtml } from './logos.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const PROVIDERS = ['easypass', 'mpass', 'mflow'];
const PNAME = { easypass: 'Easy Pass', mpass: 'M-Pass', mflow: 'M-Flow' };
const TX_TYPE = { toll: 'ผ่านทาง', topup: 'เติมเงิน', payment: 'ชำระ', adjustment: 'ปรับปรุง', refund: 'คืนเงิน', fee: 'ค่าธรรมเนียม', fine: 'ค่าปรับ' };
const SOURCE = { mock: 'จำลอง', manual: 'กรอกเอง', statement: 'Statement', api: 'API', inferred: 'อนุมาน' };
const STATUS = {
  'mock-data': ['mock', 'ข้อมูลจำลอง'], connected: ['ok', 'เชื่อมต่อแล้ว'], disconnected: ['info', 'ยังไม่เชื่อมต่อ'], syncing: ['info', 'กำลังซิงก์'],
  'session-expired': ['warn', 'เซสชันหมดอายุ'], 'stale-data': ['warn', 'ข้อมูลไม่อัปเดต'], 'manual-import': ['info', 'นำเข้าเอง'], 'provider-unavailable': ['info', 'ยังไม่มีช่องทางเชื่อมต่อ'],
};
const FRESH = { fresh: 'อัปเดตล่าสุด', aging: 'อัปเดตเมื่อ', stale: 'ข้อมูลเก่า · อัปเดตเมื่อ', never: 'ยังไม่เคยอัปเดต' };
const LS = 'dashx.smarttoll.mockup.ui.';

// ---------- formatting (Asia/Bangkok, Thai Buddhist calendar) ----------
const nf2 = new Intl.NumberFormat('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nf0 = new Intl.NumberFormat('th-TH', { maximumFractionDigits: 0 });
const thb = (v) => (v == null ? '—' : nf2.format(v));
const dtf = new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' });
const df = new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short' });
const fdt = (iso) => (iso ? dtf.format(new Date(iso)) : '—');
const fd = (iso) => (iso ? df.format(new Date(iso)) : '—');
function ago(min) {
  if (min == null) return '';
  if (min < 1) return 'เมื่อสักครู่';
  if (min < 60) return `${Math.round(min)} นาทีที่แล้ว`;
  if (min < 1440) return `${Math.round(min / 60)} ชม.ที่แล้ว`;
  return `${Math.floor(min / 1440)} วันที่แล้ว`;
}
function dueText(dueIso, nowIso) {
  const ms = new Date(dueIso) - new Date(nowIso);
  if (ms < 0) return { text: `เกินกำหนด ${Math.ceil(-ms / 864e5)} วัน`, sev: 'crit' };
  const h = ms / 36e5;
  if (h < 24) return { text: `ครบกำหนดใน ${Math.max(1, Math.round(h))} ชม.`, sev: 'crit' };
  const d = Math.ceil(h / 24);
  return { text: `อีก ${d} วัน`, sev: d <= 3 ? 'warn' : 'info' };
}
const ls = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(LS + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(LS + k, JSON.stringify(v)); } catch { /* storage may be disabled in WebView */ } },
};

// ---------- engine (mock mode, fixed simulated clock) ----------
let simNow = SIM_NOW;
const clock = () => new Date(simNow).toISOString();
clock.set = (iso) => { simNow = iso; };
const engine = new TollEngine({ clock, dataMode: 'mock', storage: new MemoryStorage() });
// Phase 4: connection status per provider (connector registry + sync engine, same contract as production)
const registry = createUniversalRegistry({ engine, phase3Providers: createPhase3Providers() });
const syncEngine = new SmartTollSyncEngine({ engine, registry });
const DSTATUS = { live: ['ok', 'ข้อมูลล่าสุด'], cached: ['warn', 'ข้อมูลที่บันทึกไว้'], imported: ['info', 'นำเข้าแล้ว'], manual: ['info', 'กรอกเอง'], mock: ['mock', 'จำลอง'], unavailable: ['info', 'ยังไม่มีข้อมูล'] };

const ui = {
  scenario: ls.get('scenario', 'all'),
  theme: ls.get('theme', 'light'),
  period: 'month',
  notiFilter: 'all',
  ctx: null,
  dash: null,
  drawer: null, // { provider, tab, txType }
  prevVals: new Map(),
};

// ---------- number animation (800 ms ease-out, respects reduced motion) ----------
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
function animateNumbers(root = document) {
  for (const el of $$('[data-anim]', root)) {
    const to = Number(el.dataset.anim);
    const key = el.dataset.key;
    const from = ui.prevVals.has(key) ? ui.prevVals.get(key) : 0;
    ui.prevVals.set(key, to);
    if (reduceMotion() || from === to || document.hidden) { el.textContent = thb(to); continue; }
    const t0 = performance.now();
    const step = (t) => {
      const p = Math.min(1, (t - t0) / 800);
      const e = 1 - (1 - p) ** 3;
      el.textContent = thb(from + (to - from) * e);
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
}

// ---------- theme ----------
const mq = matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  const t = ui.theme === 'auto' ? (mq.matches ? 'dark' : 'light') : ui.theme;
  document.documentElement.dataset.appearance = t;
  for (const b of $$('#themeSeg button')) b.setAttribute('aria-pressed', String(b.dataset.theme === ui.theme));
}
mq.addEventListener?.('change', applyTheme);

// ---------- toasts ----------
function toast(title, body, ms = 4200) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = `<b>${esc(title)}</b>${body ? `<span class="muted">${esc(body)}</span>` : ''}`;
  $('#toasts').append(el);
  setTimeout(() => el.remove(), ms);
}
function toastFresh(fresh) {
  fresh.slice(0, 3).forEach((n) => toast(n.title, n.body));
  if (fresh.length > 3) toast(`และการแจ้งเตือนใหม่อีก ${fresh.length - 3} รายการ`, 'ดูได้ที่ประวัติการแจ้งเตือน');
}

// ---------- scenario ----------
async function loadScenario(id) {
  if (!SCENARIOS.some((s) => s.id === id)) id = 'all';
  ui.scenario = id;
  ls.set('scenario', id);
  const settings = ls.get('notificationSettings', DEFAULT_NOTIFICATION_SETTINGS);
  await engine.wipe();
  ui.ctx = await buildScenario(engine, id, clock);
  try { await engine.updateNotificationSettings(settings); } catch { await engine.updateNotificationSettings(DEFAULT_NOTIFICATION_SETTINGS); }
  const fresh = await engine.evaluateAlerts();
  render();
  toastFresh(fresh);
}

// ---------- render ----------
function render() {
  ui.dash = engine.getDashboard({ apiVersion: '2.0' });
  $('#simTime').textContent = `เวลาจำลอง ${fdt(clock())}`;
  ui.home = buildHomeWidget(engine);
  $('#engineVer').textContent = `Engine ${ENGINE_VERSION} · Contract v${CONTRACT_VERSION}`;
  if (!$('#devPanel').hidden) renderDevPanel();
  for (const p of PROVIDERS) renderProviderCard(p);
  renderExpenses();
  renderNotifications();
  if (ui.drawer) renderDrawer();
  animateNumbers();
}

// ---------- Developer Test Panel (testing only — not part of the production UI) ----------
function renderDevPanel() {
  $('#devPanel').innerHTML = `
    <h2 id="devTitle">Developer Test Panel <span class="chip mock">ทดสอบเท่านั้น</span><span class="spacer"></span><button type="button" class="btn" data-devclose>ปิด</button></h2>
    <p class="note" style="margin:0">จำลองสถานการณ์ผ่าน Universal Toll Engine (dataMode: mock) · เวลาจำลอง ${esc(fdt(clock()))} · ไม่เชื่อมต่อบัญชีจริง ไม่มีการชำระเงินจริง</p>
    <div class="scen" role="group" aria-label="สถานการณ์จำลอง">${SCENARIOS.map((x) => `<button type="button" data-scenario="${x.id}" aria-pressed="${x.id === ui.scenario}"><b>${esc(x.th)}</b><span>${esc(x.desc)}</span></button>`).join('')}</div>
    <div class="row"><button type="button" class="btn" id="devReset">คืนค่าการตั้งค่าแจ้งเตือน</button><button type="button" class="btn" id="devRebuild">สร้างข้อมูลจำลองใหม่</button></div>
    <div class="note">Engine ${esc(ENGINE_VERSION)} · Integration Contract v${esc(CONTRACT_VERSION)} · Home widget: ${esc(ui.home?.top ? `${PNAME[ui.home.top.provider]} (${ui.home.top.severity})` : '—')}</div>`;
}
function toggleDevPanel(open = $('#devPanel').hidden) {
  $('#devPanel').hidden = !open;
  $('#devBtn').setAttribute('aria-expanded', String(open));
  if (open) { renderDevPanel(); $('#devPanel [data-devclose]').focus(); }
}

const prov = (p) => ui.dash.providers.find((x) => x.provider === p);
const monthSpend = (p) => ui.dash.expenses.month.byProvider?.[p] ?? 0;
const outItems = () => ui.dash.outstanding.items.filter((o) => o.provider === 'mflow');

/** Phase 4: data status + live-channel availability chip (tooltip explains the channel). */
function connChip(p) {
  const s = syncEngine.statusOf(p);
  const api = feasibilityOf(p, UniversalConnectorKind.OFFICIAL_API).verdict;
  const live = s.liveChannel ? 'เชื่อมต่อช่องทางทางการ' : api === Verdict.REQUIRES_PROVIDER_APPROVAL ? 'ช่องทางจริงรออนุมัติผู้ให้บริการ' : 'ยังไม่มีช่องทางจริง';
  const inputs = s.ownerInputs.length ? `รับข้อมูลได้จาก: ${s.ownerInputs.join(', ')}` : 'mock mode: ปิดการนำเข้าข้อมูลจริง';
  return `<span class="chip conn ${s.liveChannel ? 'ok' : 'info'}" data-conn="${p}" title="${esc(`${live} · ${inputs} · ซิงก์ล่าสุด ${fdt(s.lastSyncAt)}`)}">${s.liveChannel ? '● ' : '○ '}${esc(s.liveChannel ? 'Live' : 'API รออนุมัติ')}</span>`;
}

function statusChips(pv) {
  const st = pv.accounts[0]?.status;
  if (!st) return '<span class="chip info">ยังไม่มีบัญชี</span>';
  const [cls, label] = STATUS[st.status] ?? ['info', st.status];
  const f = st.freshness;
  const freshCls = f.level === 'stale' ? 'warn' : 'info';
  const freshTxt = f.level === 'stale' ? `ข้อมูลไม่อัปเดต · ${ago(f.ageMinutes)}` : `${FRESH[f.level] ?? ''} ${f.level === 'never' ? '' : ago(f.ageMinutes)}`;
  if (st.status === 'mock-data' || st.status === 'stale-data') return `<span class="chip ${f.level === 'stale' ? 'warn' : 'mock'}" title="${esc(label)} · อัปเดตล่าสุด ${esc(fdt(f.syncedAt))}">จำลอง · ${esc(freshTxt)}</span>`;
  return `<span class="chip ${cls}">${esc(label)}</span><span class="chip ${freshCls}" title="อัปเดตล่าสุด ${esc(fdt(f.syncedAt))}">${esc(freshTxt)}</span>`;
}

function actionsHtml(p) {
  return `<div class="pactions">
    <button type="button" class="btn primary" data-open="${p}">รายละเอียด</button>
    <button type="button" class="btn" data-settings="${p}">ตั้งค่าแจ้งเตือน</button>
    <button type="button" class="btn ghost" disabled title="ปิดในโหมดข้อมูลจำลอง — ไม่มีการเชื่อมต่อหรือชำระเงินจริง">ช่องทางทางการ</button>
  </div>`;
}

function recentHtml(p) {
  const tx = engine.listTransactions({ provider: p, limit: 40 }).filter((t) => (p === 'mflow' ? t.type === 'payment' : true)).slice(0, 2);
  const cardOf = (id) => (id ? engine.getCard(id) : null);
  if (!tx.length) return '<div class="recent"><span class="rh">รายการล่าสุด</span><span class="muted">ยังไม่มีรายการ</span></div>';
  return `<div class="recent"><span class="rh">${p === 'mflow' ? 'การชำระล่าสุด' : 'รายการล่าสุด'}</span>${tx.map((t) => {
    const c = cardOf(t.cardId);
    return `<span class="muted">${esc(fdt(t.occurredAt))}</span><span>${esc(t.type === 'toll' ? t.plazaName ?? 'ผ่านทาง' : t.type === 'payment' ? `ชำระ ${t.plazaName ?? t.note ?? ''}` : TX_TYPE[t.type] ?? t.type)}</span><span class="muted">${esc(c ? c.label : t.plate ?? '')}</span><span class="amt num">${t.type === 'topup' ? '+' : ''}${thb(t.amountTHB)}</span>`;
  }).join('')}</div>`;
}

function renderProviderCard(p) {
  const pv = prov(p);
  const el = $(`#card-${p}`);
  const logo = `<div class="plogo">${logoHtml(p)}<div class="pname-th">${esc(pv.displayNameTh)}</div></div>`;
  const off = pv.enabled === false || ui.dash.notificationSettings.providers?.[p]?.enabled === false;
  if (p !== 'mflow') {
    const cards = pv.accounts.flatMap((a) => a.cards);
    const lowCount = cards.filter((c) => c.lowBalance).length;
    const alert = lowCount ? `<span class="chip warn">ยอดเงินต่ำ ${lowCount} บัตร</span>` : '';
    el.innerHTML = `${logo}
      <div class="pbody">
        <div class="phead"><h2>${esc(pv.displayName)}</h2>${statusChips(pv)}${connChip(p)}${alert}${off ? '<span class="chip info">ปิดแจ้งเตือน</span>' : ''}</div>
        <div class="kpis">
          <div class="kpi ${lowCount ? 'warn' : ''}"><div class="k">ยอดเงินคงเหลือรวม</div><div class="v num"><span data-anim="${pv.totalBalanceTHB ?? 0}" data-key="${p}-bal">${thb(pv.totalBalanceTHB)}</span><small>บาท</small></div></div>
          <div class="kpi"><div class="k">ค่าผ่านทางเดือนนี้</div><div class="v small num"><span data-anim="${monthSpend(p)}" data-key="${p}-month">${thb(monthSpend(p))}</span><small>บาท</small></div></div>
          <div class="kpi"><div class="k">บัตร / OBU</div><div class="v small num">${cards.length}<small>ใบ</small></div></div>
        </div>
        <div class="subrows">${cards.map((c) => `<div class="mini ${c.lowBalance ? 'low' : ''}" title="เกณฑ์แจ้งเตือน ${thb(c.lowBalanceThresholdTHB)} บาท">
            <span>${esc(c.label)} <span class="muted">${esc(c.maskedNumber)}${c.kind === 'obu' ? ' · OBU' : ''}</span></span>
            <b class="num">${thb(c.balanceTHB)} ฿</b>${c.lowBalance ? `<span class="chip warn">ต่ำกว่า ${nf0.format(c.lowBalanceThresholdTHB)}</span>` : ''}</div>`).join('')}</div>
        ${recentHtml(p)}
      </div>${actionsHtml(p)}`;
  } else {
    const items = outItems();
    const total = items.reduce((s, o) => s + (o.amountTHB ?? 0), 0);
    const overdue = items.filter((o) => o.effectiveStatus === 'overdue').length;
    const next = items.filter((o) => o.effectiveStatus !== 'overdue').sort((a, b) => (a.dueDate < b.dueDate ? -1 : 1))[0];
    const nd = next ? dueText(next.dueDate, clock()) : null;
    const chips = [
      items.length ? `<span class="chip warn">ค้างชำระ ${items.length} รายการ</span>` : '<span class="chip ok">ไม่มียอดค้าง</span>',
      overdue ? `<span class="chip crit">เกินกำหนด ${overdue}</span>` : '',
      nd && nd.sev !== 'info' ? `<span class="chip ${nd.sev}">ใกล้ครบกำหนด</span>` : '',
    ].join('');
    el.innerHTML = `${logo}
      <div class="pbody">
        <div class="phead"><h2>${esc(pv.displayName)}</h2>${statusChips(pv)}${connChip(p)}${chips}${off ? '<span class="chip info">ปิดแจ้งเตือน</span>' : ''}</div>
        <div class="kpis">
          <div class="kpi ${overdue ? 'crit' : items.length ? 'warn' : ''}"><div class="k">ยอดค้างชำระ</div><div class="v num"><span data-anim="${total}" data-key="mf-out">${thb(total)}</span><small>บาท</small></div></div>
          <div class="kpi ${nd ? nd.sev : ''}"><div class="k">ครบกำหนดถัดไป</div><div class="v small">${nd ? esc(nd.text) : '—'}</div></div>
          <div class="kpi"><div class="k">ชำระแล้วเดือนนี้</div><div class="v small num"><span data-anim="${monthSpend(p)}" data-key="mf-month">${thb(monthSpend(p))}</span><small>บาท</small></div></div>
        </div>
        <div class="subrows">${items.length ? [...items].sort((a, b) => (a.dueDate < b.dueDate ? -1 : 1)).slice(0, 2).map((o) => {
          const d = dueText(o.dueDate, clock());
          return `<div class="mini ${d.sev === 'crit' ? 'crit' : d.sev === 'warn' ? 'low' : ''}" title="${esc(o.plazaName ?? '')} · ${esc(d.text)}"><span>${esc(o.plate)}</span><b class="num">${thb(o.amountTHB)} ฿</b><span class="muted">${esc(d.text.replace('เกินกำหนด', 'เกิน').replace('ครบกำหนดใน ', 'อีก '))}</span></div>`;
        }).join('') + (items.length > 2 ? `<div class="mini">+${items.length - 2} รายการ</div>` : '') : '<div class="mini">ไม่มีรายการค้างชำระ · ระบบ M-Flow ต้องชำระภายใน 7 วันหลังผ่านด่าน</div>'}</div>
        ${recentHtml(p)}
      </div>${actionsHtml(p)}`;
  }
}

function barsHtml(byProvider) {
  const max = Math.max(1, ...PROVIDERS.map((p) => byProvider?.[p] ?? 0));
  return `<div class="bars">${PROVIDERS.map((p) => {
    const v = byProvider?.[p] ?? 0;
    return `<div class="barrow" style="--pc:var(--${p === 'easypass' ? 'ep' : p === 'mpass' ? 'mp' : 'mf'})"><span>${PNAME[p]}</span><div class="bartrack"><div class="barfill" style="width:${((v / max) * 100).toFixed(1)}%"></div></div><span class="num" style="text-align:right">${thb(v)}</span></div>`;
  }).join('')}</div>`;
}

/** HTML bar chart (daily totals) with y max and first/last date labels. */
function barChart(series, days = 14) {
  const end = new Date(clock());
  const k = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(d);
  const map = new Map(series.map((x) => [x.key, x.totalTHB]));
  const keys = [];
  for (let i = days - 1; i >= 0; i--) keys.push(new Date(end.getTime() - i * 864e5));
  const vals = keys.map((d) => map.get(k(d)) ?? 0);
  const max = Math.max(1, ...vals);
  const top = Math.ceil(max / 50) * 50;
  return `<div class="chart" role="img" aria-label="ค่าผ่านทางรายวัน ${days} วันล่าสุด สูงสุด ${thb(max)} บาท">
    <span class="yl"><span>${nf0.format(top)}</span><span>${nf0.format(top / 2)}</span><span>0</span></span>
    <div class="plot">${vals.map((v, i) => `<i class="${i === days - 1 ? 'today' : ''}" style="height:${((v / top) * 100).toFixed(1)}%" title="${fd(keys[i].toISOString())}: ${thb(v)} บาท"></i>`).join('')}</div>
    <div class="xl"><span>${fd(keys[0].toISOString())}</span><span>วันนี้</span></div>
  </div>`;
}

function renderExpenses() {
  for (const b of $$('#periodSeg button')) b.setAttribute('aria-pressed', String(b.dataset.period === ui.period));
  const r = engine.getExpenseReport({ period: ui.period });
  const series = engine.getExpenseSeries({ period: 'day', from: new Date(new Date(clock()).getTime() - 15 * 864e5).toISOString() });
  const veh = Object.values(r.byVehicle ?? {}).sort((a, b) => b.totalTHB - a.totalTHB);
  const label = { day: 'วันนี้', week: 'สัปดาห์นี้', month: 'เดือนนี้', year: 'ปีนี้', lifetime: 'ทั้งหมด' }[ui.period];
  $('#expBody').innerHTML = `
    <div>
      <div class="exp-total"><span class="v num"><span data-anim="${r.totalTHB}" data-key="exp-${ui.period}">${thb(r.totalTHB)}</span></span><span class="muted">บาท · ${label} · ${r.count} รายการ</span></div>
      ${barChart(series, 14)}
    </div>
    ${barsHtml(r.byProvider)}
    <div class="vlist">
      ${veh.map((v) => `<div class="vrow"><span>ทะเบียน ${esc(v.plate)} <span class="muted">${v.count} รายการ</span></span><b class="num">${thb(v.totalTHB)} ฿</b></div>`).join('') || '<div class="empty">ยังไม่มีค่าใช้จ่ายในช่วงนี้</div>'}
      <div class="note">ไม่รวมยอดเติมเงิน ${thb(r.excluded?.topupTHB ?? 0)} บาท (${r.excluded?.topupCount ?? 0} ครั้ง) เพื่อไม่ให้นับซ้ำ · ค่าใช้จ่ายต่อกม. แสดงเมื่อมีระยะทางจาก Smart Trip ที่ยืนยันแล้ว</div>
    </div>`;
}

function renderNotifications() {
  for (const b of $$('#notiSeg button')) b.setAttribute('aria-pressed', String(b.dataset.f === ui.notiFilter));
  const list = engine.getNotificationHistory({ unreadOnly: ui.notiFilter === 'unread', limit: 50 }).filter((n) => !n.trimmed);
  const unread = engine.getNotificationHistory({ unreadOnly: true, limit: 500 }).filter((n) => !n.trimmed).length;
  const badge = $('#bellBadge');
  badge.hidden = unread === 0;
  badge.textContent = String(unread);
  $('#bellBtn').setAttribute('aria-label', `การแจ้งเตือนที่ยังไม่อ่าน ${unread} รายการ`);
  $('#notiList').innerHTML = list.length
    ? list.map((n) => `<button type="button" class="nitem ${n.readAt ? 'read' : ''}" data-sev="${esc(n.severity)}" data-nid="${esc(n.id)}" data-np="${esc(n.data?.provider ?? '')}">
        <span class="sev" aria-hidden="true"></span>
        <span><div class="t">${esc(n.title)}</div><div class="b">${esc(n.body)}</div><div class="m">${esc(fdt(n.sentAt))} · ${n.readAt ? 'อ่านแล้ว' : 'ยังไม่อ่าน'}</div></span>
      </button>`).join('')
    : `<div class="empty">${ui.notiFilter === 'unread' ? 'ไม่มีการแจ้งเตือนที่ยังไม่อ่าน' : 'ยังไม่มีการแจ้งเตือน'}</div>`;
}

// ---------- detail drawer ----------
function openDrawer(provider, tab = 'overview') {
  ui.drawer = { provider, tab, txType: '' };
  $('#drawerScrim').hidden = false;
  renderDrawer();
  $('#drawer [data-close]')?.focus();
}
function closeDrawer() {
  ui.drawer = null;
  $('#drawerScrim').hidden = true;
}
function renderDrawer() {
  const { provider: p, tab } = ui.drawer;
  const pv = prov(p);
  const tabs = [['overview', 'ภาพรวม'], ['history', 'ประวัติรายการ'], ['expense', 'ค่าใช้จ่าย']];
  if (p === 'mflow') tabs.splice(1, 0, ['outstanding', 'ยอดค้างชำระ']);
  else tabs.push(['import', 'นำเข้า Statement']);
  $('#drawer').innerHTML = `
    <div class="dh">${logoHtml(p, { size: 'sm' })}<div><h2 id="drawerTitle">${esc(pv.displayName)}</h2><div class="muted">${esc(pv.displayNameTh)} · ข้อมูลจำลอง</div></div>
      <span class="spacer"></span><button type="button" class="btn" data-settings="${p}">ตั้งค่าแจ้งเตือน</button><button type="button" class="btn" data-close>ปิด</button></div>
    <div class="tabs" role="tablist">${tabs.map(([id, l]) => `<button type="button" role="tab" data-tab="${id}" aria-selected="${id === tab}">${l}</button>`).join('')}</div>
    <div class="tabpanel" role="tabpanel">${{ overview: tabOverview, history: tabHistory, outstanding: tabOutstanding, expense: tabExpense, import: tabImport }[tab](p, pv)}</div>`;
  animateNumbers($('#drawer'));
}
function tabOverview(p, pv) {
  const vehicles = ui.dash.vehicles.filter((v) => v.links.some((l) => pv.accounts.some((a) => a.accountId === l.accountId)));
  return pv.accounts.map((a) => {
    const st = a.status;
    return `<div class="grid2" style="margin-bottom:10px">
      <div class="box"><h4>บัญชี</h4><div class="kv">
        <span class="k">ชื่อบัญชี</span><span>${esc(a.ownerLabel || a.label || '—')}</span>
        <span class="k">สถานะ</span><span>${esc(STATUS[st?.status]?.[1] ?? st?.status ?? '—')}</span>
        <span class="k">ช่องทางข้อมูล</span><span>${esc(st?.connector?.note ?? '—')}</span>
        <span class="k">อัปเดตล่าสุด</span><span>${esc(fdt(st?.freshness?.syncedAt))} (${esc(ago(st?.freshness?.ageMinutes))})</span>
        <span class="k">การเชื่อมต่อจริง</span><span>ปิด — ยังไม่มีช่องทางที่ได้รับอนุญาต (ไม่มีการล็อกอินบัญชีจริง)</span>
      </div></div>
      <div class="box"><h4>รถที่ผูกไว้</h4>${vehicles.map((v) => `<div class="vrow" style="margin-bottom:6px"><span>${esc(v.plate)} <span class="muted">${esc(v.province)}</span></span><span>${esc(v.label)}</span></div>`).join('') || '<div class="muted">—</div>'}</div>
    </div>
    ${p !== 'mflow' ? `<table><thead><tr><th>บัตร</th><th>หมายเลข</th><th>ประเภท</th><th>ทะเบียน</th><th class="r">ยอดคงเหลือ (บาท)</th><th class="r">เกณฑ์แจ้งเตือน</th><th>ข้อมูล ณ</th></tr></thead><tbody>
      ${a.cards.map((c) => `<tr><td>${esc(c.label)}</td><td>${esc(c.maskedNumber)}</td><td>${c.kind === 'obu' ? 'OBU' : 'บัตร'}</td><td>${esc(c.vehiclePlate ?? '—')}</td><td class="r num" style="${c.lowBalance ? 'color:var(--warn);font-weight:800' : ''}">${thb(c.balanceTHB)}</td><td class="r num">${thb(c.lowBalanceThresholdTHB)}</td><td>${esc(fdt(c.balanceAsOf))} · ${esc(SOURCE[c.balanceSource] ?? '')}</td></tr>`).join('')}
    </tbody></table>` : ''}`;
  }).join('') + '<p class="note">ปุ่มเติมเงิน / ชำระเงินไม่มีในระบบนี้โดยเจตนา (Read-only) — ผู้ใช้ทำรายการผ่านช่องทางทางการของผู้ให้บริการเอง</p>';
}
function tabHistory(p) {
  const types = p === 'mflow' ? [['', 'ทั้งหมด'], ['payment', 'ชำระ']] : [['', 'ทั้งหมด'], ['toll', 'ผ่านทาง'], ['topup', 'เติมเงิน']];
  const tx = engine.listTransactions({ provider: p, type: ui.drawer.txType || undefined, limit: 300 });
  const cardLabel = (id) => (id ? engine.getCard(id) : null);
  return `<div style="display:flex;gap:10px;align-items:center;margin:4px 0 8px"><div class="seg" role="group" aria-label="ประเภทรายการ">${types.map(([v, l]) => `<button type="button" data-txtype="${v}" aria-pressed="${v === ui.drawer.txType}">${l}</button>`).join('')}</div><span class="muted">${tx.length} รายการ</span></div>
    ${tx.length ? `<table><thead><tr><th>วันเวลา</th><th>ประเภท</th><th>ด่าน / รายละเอียด</th><th>สายทาง</th><th>บัตร / ทะเบียน</th><th class="r">จำนวนเงิน (บาท)</th><th>ที่มา</th></tr></thead><tbody>
      ${tx.map((t) => { const c = cardLabel(t.cardId); return `<tr><td>${esc(fdt(t.occurredAt))}</td><td>${esc(TX_TYPE[t.type] ?? t.type)}</td><td>${esc(t.plazaName ?? t.note ?? '—')}</td><td>${esc(t.route ?? '—')}</td><td>${esc(c ? `${c.label} ${c.maskedNumber}` : t.plate ?? '—')}</td><td class="r num">${t.type === 'topup' ? '+' : ''}${thb(t.amountTHB)}</td><td>${esc(SOURCE[t.source] ?? t.source)}</td></tr>`; }).join('')}
    </tbody></table>` : '<div class="empty">ไม่มีรายการ</div>'}`;
}
function tabOutstanding() {
  const open = engine.listOutstanding({ provider: 'mflow' });
  const paid = engine.listTransactions({ provider: 'mflow', type: 'payment', limit: 100 });
  return `<div class="box" style="margin-bottom:10px"><h4>ยอดค้างชำระ (${open.length} รายการ · ${thb(open.reduce((s, o) => s + (o.amountTHB ?? 0), 0))} บาท)</h4>
    ${open.length ? `<table><thead><tr><th></th><th>ทะเบียน</th><th>ด่าน</th><th>วันที่ผ่าน</th><th>ครบกำหนด</th><th>สถานะ</th><th class="r">จำนวนเงิน (บาท)</th></tr></thead><tbody>
      ${open.map((o) => { const d = dueText(o.dueDate, clock()); return `<tr><td><input type="checkbox" data-outsel="${esc(o.id)}" aria-label="เลือก ${esc(o.plate)} ${esc(o.plazaName)}"></td><td>${esc(o.plate)}</td><td>${esc(o.plazaName ?? '—')}</td><td>${esc(fdt(o.tripAt))}</td><td>${esc(fdt(o.dueDate))}</td><td><span class="chip ${d.sev}">${esc(d.text)}</span></td><td class="r num">${thb(o.amountTHB)}</td></tr>`; }).join('')}
    </tbody></table>
    <div style="display:flex;gap:10px;align-items:center;margin-top:10px"><button type="button" class="btn primary" id="markPaidBtn">บันทึกว่าชำระแล้วผ่านช่องทางทางการ (จำลอง)</button><span class="note">ระบบนี้ไม่ชำระเงินจริง — ปุ่มนี้แค่บันทึกสถานะหลังผู้ใช้ชำระเองที่ช่องทางทางการ</span></div>
    <div class="err" id="payErr"></div>` : '<div class="empty">ไม่มียอดค้างชำระ</div>'}</div>
    <div class="box"><h4>ประวัติการชำระ (${paid.length})</h4>${paid.length ? `<table><thead><tr><th>ชำระเมื่อ</th><th>ทะเบียน</th><th>ด่าน</th><th>อ้างอิง</th><th>ที่มา</th><th class="r">จำนวนเงิน (บาท)</th></tr></thead><tbody>
      ${paid.map((t) => `<tr><td>${esc(fdt(t.occurredAt))}</td><td>${esc(t.plate ?? '—')}</td><td>${esc(t.plazaName ?? '—')}</td><td>${esc(t.providerTxId ?? '—')}</td><td>${esc(SOURCE[t.source] ?? t.source)} (ผู้ใช้บันทึก)</td><td class="r num">${thb(t.amountTHB)}</td></tr>`).join('')}
    </tbody></table>` : '<div class="empty">ยังไม่มีประวัติการชำระ</div>'}</div>`;
}
function tabExpense(p) {
  const rows = ['day', 'week', 'month', 'year', 'lifetime'].map((period) => [period, engine.getExpenseReport({ period, provider: p })]);
  const label = { day: 'วันนี้', week: 'สัปดาห์นี้', month: 'เดือนนี้', year: 'ปีนี้', lifetime: 'สะสม' };
  const series = engine.getExpenseSeries({ period: 'day', provider: p, from: new Date(new Date(clock()).getTime() - 31 * 864e5).toISOString() });
  const m = rows[2][1];
  return `<div class="box" style="margin-bottom:10px"><h4>ค่าผ่านทางรายวัน 30 วันล่าสุด</h4>${barChart(series, 30)}</div>
    <div class="grid2"><div class="box"><h4>สรุปตามช่วงเวลา</h4><table><tbody>${rows.map(([k, r]) => `<tr><td>${label[k]}</td><td class="r num">${r.count} รายการ</td><td class="r num"><b>${thb(r.totalTHB)}</b> บาท</td></tr>`).join('')}</tbody></table></div>
    <div class="box"><h4>เดือนนี้ แยกตามรถ</h4>${Object.values(m.byVehicle ?? {}).map((v) => `<div class="vrow" style="margin-bottom:6px"><span>${esc(v.plate)} <span class="muted">${v.count} รายการ</span></span><b class="num">${thb(v.totalTHB)} ฿</b></div>`).join('') || '<div class="muted">—</div>'}
    <p class="note">${p === 'mflow' ? 'M-Flow นับค่าใช้จ่ายเมื่อชำระแล้ว' : `ไม่รวมยอดเติมเงินเดือนนี้ ${thb(m.excluded?.topupTHB ?? 0)} บาท`}</p></div></div>`;
}
function tabImport(p) {
  return `<div class="box"><h4>นำเข้า Statement (${PNAME[p]})</h4>
    <p class="note">รองรับ CSV ที่ดาวน์โหลดจากช่องทางทางการ ไฟล์ถูกอ่านในเครื่องนี้เท่านั้น ไม่ถูกส่งออกไปที่ใด · ระบบตัดรายการซ้ำให้อัตโนมัติ</p>
    <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:10px 0">
      <label class="btn">เลือกไฟล์ CSV<input type="file" accept=".csv,text/csv,text/plain" id="stmtFile" hidden></label>
      ${p === 'easypass' ? '<button type="button" class="btn primary" id="sampleStmtBtn">ใช้ไฟล์ตัวอย่าง (จำลอง 3 รายการ)</button>' : ''}
    </div>
    <div id="importResult"></div></div>
    ${p === 'easypass' ? `<div class="box" style="margin-top:12px"><h4>ทดลองนำเข้า PDF จริง: รายงานข้อมูลการใช้บัตร (EXAT E-Service)</h4>
    <p class="note">อ่าน PDF ในเครื่องนี้ด้วย Engine (ไม่มีการอัปโหลด) และแสดงผลแยกจากข้อมูลจำลองด้านบน · ข้อมูลส่วนบุคคล (ชื่อ เลขประจำตัว ที่อยู่) ถูกตัดทิ้งตั้งแต่ขั้นอ่าน</p>
    <label class="btn">เลือกไฟล์ PDF<input type="file" accept="application/pdf,.pdf" id="exatPdfFile" hidden></label>
    <div id="exatPdfResult" style="margin-top:10px"></div></div>` : ''}`;
}

/** Real-data preview: separate dev-mode engine, never mixed with the mock dashboard. */
async function previewExatPdf(file) {
  const out = $('#exatPdfResult');
  out.innerHTML = '<span class="muted">กำลังอ่าน…</span>';
  try {
    const real = new TollEngine({ dataMode: 'dev', storage: new MemoryStorage() });
    await real.load();
    const acc = await real.addAccount({ provider: 'easypass', label: 'EXAT (ตัวอย่างนำเข้า)' });
    const reg = createUniversalRegistry({ engine: real });
    const r = await reg.get('easypass', UniversalConnectorKind.STATEMENT).importExatUsageReport({ accountId: acc.accountId, pdf: new Uint8Array(await file.arrayBuffer()) });
    if (!r.ok) { out.innerHTML = `<div class="err">อ่านไฟล์ไม่ได้: ${esc(r.reason)}</div>`; return; }
    const card = real.listAccounts({ provider: 'easypass' })[0].cards[0];
    const bal = real.getBalance(card.cardId)?.amountTHB;
    const txs = real.listTransactions({ provider: 'easypass' });
    const okAll = Object.values(r.checks).every((v) => v !== false);
    out.innerHTML = `<div class="kv"><span class="k">สถานะข้อมูล</span><span><span class="chip info">นำเข้าจากไฟล์ PDF ของเจ้าของบัญชี</span></span>
      <span class="k">บัตร</span><span>${esc(card.label)} · ${esc(card.maskedNumber)}</span>
      <span class="k">ยอดคงเหลือ</span><span class="num">${thb(bal)} บาท</span>
      <span class="k">ช่วงวัน</span><span>${esc(fd(r.period.from))} – ${esc(fd(r.period.to))}</span>
      <span class="k">รายการ</span><span>${r.rows} / ${r.declaredCount ?? '—'} ตามท้ายรายงาน · เพิ่มใหม่ ${r.inserted}</span>
      <span class="k">ค่าผ่านทางรวม</span><span class="num">${thb(txs.reduce((s, t) => s + t.amountTHB, 0))} บาท</span>
      <span class="k">ตรวจสอบ</span><span>${okAll ? '<span class="chip ok">ครบถ้วน</span>' : `<span class="chip warn">${esc(r.warnings.join(' · '))}</span>`}</span></div>
      <table style="margin-top:8px"><tbody>${txs.slice(0, 6).map((t) => `<tr><td>${esc(fdt(t.occurredAt))}</td><td>${esc(t.plazaName)}</td><td class="r num">${thb(t.amountTHB)}</td></tr>`).join('')}</tbody></table>
      ${txs.length > 6 ? `<div class="muted">+${txs.length - 6} รายการ</div>` : ''}`;
  } catch (e) {
    out.innerHTML = `<div class="err">${esc(e.message)}</div>`;
  }
}
async function runImport(p, content, fileName) {
  const acc = prov(p).accounts[0];
  const out = $('#importResult');
  try {
    const r = await engine.importStatement({ provider: p, accountId: acc.accountId, content, fileName });
    out.innerHTML = `<div class="kv"><span class="k">ไฟล์</span><span>${esc(fileName)}</span><span class="k">ทั้งหมด</span><span>${r.totalRows} แถว</span><span class="k">เพิ่มใหม่</span><span>${r.inserted}</span><span class="k">ซ้ำ (ข้าม)</span><span>${r.duplicates}</span><span class="k">รวม</span><span>${r.merged}</span><span class="k">ข้อผิดพลาด</span><span>${r.errors.length}</span><span class="k">โปรไฟล์</span><span>${esc(r.profileId)}${r.provisional ? ' (ชั่วคราว รอไฟล์ตัวอย่างจริง)' : ''}</span></div>
      ${r.errors.length ? `<div class="err">${r.errors.slice(0, 5).map((e) => `บรรทัด ${esc(e.line)}: ${esc(e.message)}`).join('<br>')}</div>` : ''}`;
    const fresh = await engine.evaluateAlerts();
    render();
    ui.drawer.tab = 'import';
    toast('นำเข้า Statement แล้ว', `เพิ่ม ${r.inserted} · ซ้ำ ${r.duplicates}`);
    toastFresh(fresh);
    $('#importResult').innerHTML = out.innerHTML;
  } catch (e) {
    out.innerHTML = `<div class="err">${esc(e.message)}</div>`;
  }
}

// ---------- notification settings modal ----------
function openSettings(focusProvider) {
  const s = engine.getNotificationSettings();
  const sw = (name, checked, label) => `<label class="switch"><input type="checkbox" name="${name}" ${checked ? 'checked' : ''} aria-label="${esc(label)}"><span></span></label>`;
  const RULE_TH = { 'low-balance': 'ยอดเงินต่ำ', outstanding: 'มียอดค้างชำระ', 'due-soon': 'ใกล้ครบกำหนดชำระ', overdue: 'เลยกำหนดชำระ', 'stale-sync': 'ข้อมูลไม่อัปเดต' };
  $('#modal').innerHTML = `<form id="settingsForm" novalidate>
    <div class="dh"><h2 id="settingsTitle">ตั้งค่าการแจ้งเตือน</h2><span class="chip mock">ข้อมูลจำลอง</span><span class="spacer"></span><button type="button" class="btn" data-mclose>ปิด</button></div>
    <div class="form-row"><span><b>เปิดการแจ้งเตือน Smart Toll</b></span><div class="field">${sw('enabled', s.enabled, 'เปิดการแจ้งเตือนทั้งหมด')}</div></div>
    <div class="grid3">${PROVIDERS.map((p) => `<fieldset class="box" data-prov="${p}"><legend style="font-weight:800;padding:0 6px">${PNAME[p]}</legend>
      <div class="form-row"><span>แจ้งเตือน ${PNAME[p]}</span><div class="field">${sw(`${p}.enabled`, s.providers[p]?.enabled !== false, `แจ้งเตือน ${PNAME[p]}`)}</div></div>
      ${p !== 'mflow'
        ? `<div class="form-row"><label for="th-${p}">แจ้งเมื่อยอดเงินต่ำกว่า</label><div class="field"><input type="number" min="0" max="100000" step="1" id="th-${p}" name="${p}.lowBalanceTHB" value="${s.providers[p]?.lowBalanceTHB ?? 100}" inputmode="numeric"><span>บาท</span></div></div>`
        : `<div class="form-row"><label for="dd-mflow">แจ้งก่อนครบกำหนด</label><div class="field"><input type="text" id="dd-mflow" name="mflow.dueSoonDays" value="${esc((s.providers.mflow?.dueSoonDays ?? [3, 1]).join(', '))}" inputmode="numeric"><span>วัน (คั่นด้วย ,)</span></div></div>`}
    </fieldset>`).join('')}</div>
    <fieldset class="box" style="margin:10px 0"><legend style="font-weight:800;padding:0 6px">ประเภทการแจ้งเตือน</legend>
      <div class="rules">${Object.entries(RULE_TH).map(([r, l]) => `<div class="form-row"><span>${l}</span><div class="field">${sw(`rule.${r}`, s.rules?.[r] !== false, l)}</div></div>`).join('')}</div>
    </fieldset>
    <p class="note">การตั้งค่าเก็บในเครื่องนี้เท่านั้น (localStorage) · บันทึกแล้วระบบประเมินการแจ้งเตือนใหม่ทันทีผ่าน Engine</p>
    <div class="err" id="settingsErr" role="alert"></div>
    <div style="display:flex;gap:10px;justify-content:flex-end"><button type="button" class="btn" id="resetSettings">ค่าเริ่มต้น</button><button type="submit" class="btn primary">บันทึก</button></div>
  </form>`;
  $('#modalWrap').hidden = false;
  const target = focusProvider ? $(`[data-prov="${focusProvider}"] input[type=number], [data-prov="${focusProvider}"] input[type=text]`) : null;
  (target ?? $('#settingsForm input')).focus();
}
function closeSettings() { $('#modalWrap').hidden = true; }
function readSettingsForm(form) {
  const f = new FormData(form);
  const on = (n) => form.elements[n].checked;
  const num = (n) => {
    const raw = String(f.get(n) ?? '').trim();
    if (raw === '' || !/^\d+(\.\d+)?$/.test(raw)) throw new Error('กรุณากรอกจำนวนเงินเป็นตัวเลขตั้งแต่ 0 ขึ้นไป');
    return Number(raw);
  };
  const days = String(f.get('mflow.dueSoonDays') ?? '').split(/[,\s]+/).filter(Boolean).map(Number);
  if (!days.length || days.some((d) => !Number.isInteger(d) || d < 0 || d > 365)) throw new Error('จำนวนวันต้องเป็นจำนวนเต็ม 0–365 เช่น 3, 1');
  return {
    enabled: on('enabled'),
    providers: {
      easypass: { enabled: on('easypass.enabled'), lowBalanceTHB: num('easypass.lowBalanceTHB') },
      mpass: { enabled: on('mpass.enabled'), lowBalanceTHB: num('mpass.lowBalanceTHB') },
      mflow: { enabled: on('mflow.enabled'), dueSoonDays: [...new Set(days)].sort((a, b) => b - a) },
    },
    rules: Object.fromEntries(['low-balance', 'outstanding', 'due-soon', 'overdue', 'stale-sync'].map((r) => [r, on(`rule.${r}`)])),
  };
}
async function saveSettings(form) {
  const err = $('#settingsErr');
  try {
    const patch = readSettingsForm(form);
    const saved = await engine.updateNotificationSettings(patch);
    ls.set('notificationSettings', { enabled: saved.enabled, providers: saved.providers, rules: saved.rules });
    const fresh = await engine.evaluateAlerts();
    closeSettings();
    render();
    toast('บันทึกการตั้งค่าแล้ว', fresh.length ? `มีการแจ้งเตือนใหม่ ${fresh.length} รายการ` : 'ไม่มีการแจ้งเตือนใหม่');
    toastFresh(fresh);
  } catch (e) {
    err.textContent = e.message;
  }
}

// ---------- events ----------
document.addEventListener('click', async (ev) => {
  const t = ev.target.closest('button, [data-nid]');
  if (!t) {
    if (ev.target === $('#drawerScrim')) closeDrawer();
    if (ev.target === $('#modalWrap')) closeSettings();
    return;
  }
  if (t.dataset.theme) { ui.theme = t.dataset.theme; ls.set('theme', ui.theme); applyTheme(); return; }
  if (t.dataset.scenario) { await loadScenario(t.dataset.scenario); return; }
  if (t.dataset.period) { ui.period = t.dataset.period; renderExpenses(); animateNumbers($('#expBody')); return; }
  if (t.dataset.f) { ui.notiFilter = t.dataset.f; renderNotifications(); return; }
  if (t.dataset.open) { openDrawer(t.dataset.open); return; }
  if (t.dataset.settings) { openSettings(t.dataset.settings); return; }
  if (t.hasAttribute('data-close')) { closeDrawer(); return; }
  if (t.hasAttribute('data-mclose')) { closeSettings(); return; }
  if (t.dataset.tab) { ui.drawer.tab = t.dataset.tab; renderDrawer(); return; }
  if (t.dataset.txtype !== undefined) { ui.drawer.txType = t.dataset.txtype; renderDrawer(); return; }
  if (t.dataset.nid) {
    await engine.markNotificationRead(t.dataset.nid);
    renderNotifications();
    if (PROVIDERS.includes(t.dataset.np)) openDrawer(t.dataset.np, t.dataset.np === 'mflow' ? 'outstanding' : 'overview');
    return;
  }
  if (t.id === 'devBtn') { toggleDevPanel(); return; }
  if (t.hasAttribute('data-devclose')) { toggleDevPanel(false); $('#devBtn').focus(); return; }
  if (t.id === 'devReset') { ls.set('notificationSettings', DEFAULT_NOTIFICATION_SETTINGS); await loadScenario(ui.scenario); toast('คืนค่าการตั้งค่าแจ้งเตือนแล้ว', 'ใช้ค่าเริ่มต้นของ Mockup'); return; }
  if (t.id === 'devRebuild') { await loadScenario(ui.scenario); return; }
  if (t.id === 'bellBtn') { ui.notiFilter = 'unread'; renderNotifications(); $('#notiList').focus?.(); return; }
  if (t.id === 'settingsBtn') { openSettings(); return; }
  if (t.id === 'readAllBtn') {
    for (const n of engine.getNotificationHistory({ unreadOnly: true, limit: 500 })) await engine.markNotificationRead(n.id);
    renderNotifications();
    return;
  }
  if (t.id === 'resetSettings') {
    await engine.updateNotificationSettings(DEFAULT_NOTIFICATION_SETTINGS);
    openSettings();
    return;
  }
  if (t.id === 'sampleStmtBtn') { await runImport(ui.drawer.provider, SAMPLE_STATEMENT_CSV, 'easypass-sample-mock.csv'); return; }
  if (t.id === 'markPaidBtn') {
    const ids = $$('[data-outsel]:checked').map((x) => x.dataset.outsel);
    if (!ids.length) { $('#payErr').textContent = 'เลือกรายการที่ชำระแล้วอย่างน้อย 1 รายการ'; return; }
    const sel = engine.listOutstanding({ provider: 'mflow' }).filter((o) => ids.includes(o.id));
    const amount = sel.reduce((s, o) => s + (o.amountTHB ?? 0), 0);
    const byPlate = Map.groupBy ? Map.groupBy(sel, (o) => o.plate) : sel.reduce((m, o) => m.set(o.plate, [...(m.get(o.plate) ?? []), o]), new Map());
    // Contract: one recordPayment per plate (engine requires same provider + plate). Records status only — no money moves.
    for (const [plate, list] of byPlate) await engine.recordPayment({ outstandingIds: list.map((o) => o.id), paidAt: clock(), channel: 'user-reported', reference: `MOCK-UI-${plate}-${Date.now().toString(36)}` });
    await engine.evaluateAlerts();
    render();
    toast('บันทึกสถานะชำระแล้ว (จำลอง)', `${ids.length} รายการ · ${thb(amount)} บาท — ไม่มีการตัดเงินจริง`);
  }
});
document.addEventListener('change', async (ev) => {
  if (ev.target.id === 'exatPdfFile' && ev.target.files?.[0]) {
    const file = ev.target.files[0];
    if (file.size > 10 * 1024 * 1024) { $('#exatPdfResult').innerHTML = '<div class="err">ไฟล์ใหญ่เกิน 10 MB</div>'; return; }
    await previewExatPdf(file);
    return;
  }
  if (ev.target.id === 'stmtFile' && ev.target.files?.[0]) {
    const file = ev.target.files[0];
    if (file.size > 2 * 1024 * 1024) { $('#importResult').innerHTML = '<div class="err">ไฟล์ใหญ่เกิน 2 MB</div>'; return; }
    await runImport(ui.drawer.provider, await file.text(), file.name);
  }
});
document.addEventListener('input', (ev) => {
  if (ev.target.closest?.('#settingsForm')) $('#settingsErr').textContent = '';
});
document.addEventListener('submit', (ev) => {
  if (ev.target.id === 'settingsForm') { ev.preventDefault(); saveSettings(ev.target); }
});
document.addEventListener('keydown', (ev) => {
  if (ev.key !== 'Escape') return;
  if (!$('#modalWrap').hidden) closeSettings();
  else if (ui.drawer) closeDrawer();
  else if (!$('#devPanel').hidden) toggleDevPanel(false);
});

// ---------- boot ----------
const params = new URLSearchParams(location.search);
if (params.get('theme')) ui.theme = params.get('theme');
if (params.get('scenario')) ui.scenario = params.get('scenario');
applyTheme();
const ready = loadScenario(ui.scenario).then(() => { document.documentElement.dataset.ready = '1'; });
// Test/automation hook (Playwright, Android WebView evaluateJavascript). Mock engine only.
window.SmartTollMockup = { ready, engine, syncEngine, loadScenario, toggleDevPanel, previewExatPdf, setTheme: (t) => { ui.theme = t; applyTheme(); }, openDrawer, openSettings, closeDrawer, closeSettings, getDashboard: () => engine.getDashboard({ apiVersion: '2.0' }) };
