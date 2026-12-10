window.__dashxStarted = true; // read by compat.js watchdog (module parsed and running)
// Dash X Toll Companion (TEST BUILD) — web UI running inside the Companion APK WebView.
// Same engine as smart-toll/src (copied to ./engine at build time). Two roles on one APK:
//   Phone: official-app notifications -> parse on phone -> encrypted queue -> Box (LAN)
//   Box:   pairing QR + owner approval, receives records, statement import, toll list
// No raw notification text, OTP or credentials leave the phone. No cloud, no public server.
import {
  createTollEngine, WebStorageAdapter, EncryptedStorage, createUniversalRegistry, createPhase3Providers,
  SmartTollSyncEngine, SmartStatementEngine, ShareImporter, NotificationAccessManager, DataSourceManager,
  PairingHub, PhoneAgent, ENGINE_VERSION,
} from './engine/index.js';

const host = window.DashXHost ?? window.__mockHost; // __mockHost: browser test harness only
const $ = (s) => document.querySelector(s);
const app = $('#app');
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const fmt = (iso) => (iso ? new Date(iso).toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' }) : '-');
const BOX_PORT = 47321;

// ---------------------------------------------------------------- host plumbing
const pending = new Map();
let cb = 0;
const secrets = { get: async (k) => host.secretGet(k), set: async (k, v) => host.secretSet(k, v ?? null) };
const lanBridge = {
  send: (address, envelope) => new Promise((resolve, reject) => {
    const id = `c${++cb}`;
    pending.set(id, { resolve, reject });
    host.postToBox(address, envelope, id);
  }),
};

window.dashx = {
  _resolve(id, raw) {
    const p = pending.get(id);
    pending.delete(id);
    if (!p) return;
    try {
      const v = JSON.parse(raw);
      if (v.__error) p.reject(Object.assign(new Error(v.__error), { transient: true }));
      else p.resolve(v);
    } catch (e) {
      p.reject(Object.assign(e, { transient: true }));
    }
  },
  onPairLink: (link) => ctx.onPairLink?.(link),
  onShare: () => ctx.onShare?.(),
  onResume: () => ctx.onResume?.(),
  onNetwork: () => ctx.onNetwork?.(),
  onNotification: () => ctx.onResume?.(),
  onEnvelope: async (id, env) => host.envelopeResult(id, JSON.stringify(ctx.hub ? await ctx.hub.receive(env) : { ok: false, error: 'box-not-ready', transient: true })),
};

async function encryptedStorage() {
  let raw = await secrets.get('storage-key');
  if (!raw) {
    raw = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
    await secrets.set('storage-key', raw);
  }
  const key = await crypto.subtle.importKey('raw', Uint8Array.from(atob(raw), (c) => c.charCodeAt(0)), 'AES-GCM', false, ['encrypt', 'decrypt']);
  return new EncryptedStorage(new WebStorageAdapter(localStorage), key);
}

const ctx = {};

async function baseEngine(storage) {
  const engine = await createTollEngine({ storage, dataMode: 'live' });
  const registry = createUniversalRegistry({ engine, phase3Providers: createPhase3Providers(), notificationConsent: null });
  const statements = await new SmartStatementEngine({ engine, registry, storage }).load();
  return { engine, registry, statements, share: new ShareImporter({ statementEngine: statements }) };
}

async function handleShare() {
  const raw = host.takeShare();
  if (!raw || !ctx.share) return;
  const r = await ctx.share.fromAndroid(raw);
  ctx.lastImport = summarizeImport(r);
  bumpCounter('shareImports');
  render();
}
const summarizeImport = (r) => ({ at: new Date().toISOString(), files: r.files, imported: r.imported, inserted: r.inserted, duplicates: r.duplicates, statuses: r.results.map((x) => `${x.docType ?? '?'}: ${x.status}`), rejected: (r.rejected ?? []).map((x) => x.reason) });

function bumpCounter(k) {
  const c = JSON.parse(localStorage.getItem('dashx.companion.counters') ?? '{}');
  c[k] = (c[k] ?? 0) + 1;
  localStorage.setItem('dashx.companion.counters', JSON.stringify(c));
}

// ---------------------------------------------------------------- start

// Owner-facing Thai text for known engine/host error codes; unknown codes keep the raw text in muted style.
const THAI_ERRORS = {
  'not a Dash X pairing link': 'ลิงก์นี้ไม่ใช่ QR จับคู่ของ Dash X',
  'invalid pairing link': 'QR จับคู่ไม่ถูกต้องหรือไม่ครบ ให้สร้าง QR ใหม่ที่ Box',
  'box address must be on the local network': 'Box ต้องอยู่ใน Wi-Fi/Hotspot เดียวกัน (ไม่รับที่อยู่อินเทอร์เน็ตสาธารณะ)',
  'pairing-expired': 'QR หมดอายุแล้ว (10 นาที) ให้สร้าง QR ใหม่ที่ Box',
  'unknown-device': 'Box ไม่รู้จักโทรศัพท์นี้ ให้จับคู่ใหม่',
  'awaiting-owner-approval': 'รอเจ้าของกดอนุมัติที่ Box',
  'replayed': 'ข้อมูลชุดนี้ส่งไปแล้ว',
  'stale': 'ข้อมูลเก่าเกินไป ให้จับคู่ใหม่',
  'rejected': 'Box ปฏิเสธข้อมูล (กุญแจไม่ตรง) ให้จับคู่ใหม่',
  'box-not-ready': 'Box ยังไม่พร้อมรับข้อมูล',
  'offline': 'ติดต่อ Box ไม่ได้ (ไม่ได้อยู่ใน Wi-Fi เดียวกัน หรือ Box ยังไม่เปิดรับ) จะลองส่งใหม่เองเมื่อเปิดแอปอยู่',
  'not acknowledged': 'Box ไม่ตอบรับ จะลองส่งใหม่',
};
function thaiError(msg) {
  if (!msg) return '';
  const key = Object.keys(THAI_ERRORS).find((k) => String(msg).includes(k));
  return key ? THAI_ERRORS[key] : `เกิดข้อผิดพลาด (${msg})`;
}

async function start() {
  const info = JSON.parse(host.deviceInfo() || '{}');
  // restart evidence: remember boot counts seen with data intact
  const boots = JSON.parse(localStorage.getItem('dashx.companion.boots') ?? '[]');
  if (info.bootCount != null && !boots.includes(info.bootCount)) boots.push(info.bootCount);
  localStorage.setItem('dashx.companion.boots', JSON.stringify(boots.slice(-10)));
  ctx.info = info;
  const role = host.getRole();
  if (!role) return renderRolePicker();
  ctx.role = role;
  $('#role-tag').textContent = role === 'box' ? '· กล่องในรถ' : '· มือถือ';
  ctx.storage = await encryptedStorage();
  Object.assign(ctx, await baseEngine(ctx.storage));
  if (role === 'box') await startBox();
  else await startPhone();
  await handleShare();
  render();
}

function renderRolePicker() {
  app.innerHTML = `<section><h2>เครื่องนี้คืออะไร</h2>
    <p class="muted">เลือกครั้งเดียว (เปลี่ยนได้ภายหลังในหน้ารายงาน)</p>
    <button id="r-phone">มือถือของเจ้าของรถ</button><button id="r-box" class="secondary">กล่อง Android ในรถ (Android Box)</button>
    <p class="muted">อุปกรณ์: ${esc(ctx.info.manufacturer)} ${esc(ctx.info.model)} · Android ${esc(ctx.info.release)} · ${ctx.info.isTv ? 'TV/Box' : 'Phone/Tablet'}</p></section>`;
  $('#r-phone').onclick = () => { host.setRole('phone'); start(); };
  $('#r-box').onclick = () => { host.setRole('box'); start(); };
}

// ---------------------------------------------------------------- phone
async function startPhone() {
  ctx.agent = await new PhoneAgent({ storage: ctx.storage, secrets, bridge: lanBridge }).load();
  host.setPackageFilter(JSON.stringify(ctx.agent.packageFilter()));
  ctx.onPairLink = async (link) => {
    try { ctx.lastPair = await ctx.agent.pair(link); ctx.pairError = null; } catch (e) { ctx.pairError = e.message; }
    render();
  };
  ctx.onShare = handleShare;
  ctx.onResume = async () => {
    const events = JSON.parse(host.drainNotifications() || '[]');
    if (events.length) ctx.lastBatch = await ctx.agent.processNotifications(events);
    ctx.lastFlush = await ctx.agent.flush({ force: true }); // app opened by the owner: try now, backoff applies to retries
    render();
  };
  ctx.onNetwork = async () => { ctx.lastFlush = await ctx.agent.flush({ force: true }); render(); };
  // r4: while the app is open, retry the queue on its own (backoff still applies) so the owner does not
  // have to press "ส่งตอนนี้" when the Box comes back. In-app foreground timer only: no OS scheduled job.
  setInterval(async () => {
    const st = ctx.agent.status();
    if (document.visibilityState !== 'visible' || !st.pairing || st.revoked || (!st.pending && st.paired)) return;
    const r = await ctx.agent.flush();
    if (r.sent || r.lastError !== ctx.lastFlush?.lastError) { ctx.lastFlush = r; render(); }
  }, 15000);
  await ctx.onResume();
}

function phoneView() {
  const s = ctx.agent.status();
  const access = host.notificationAccessGranted();
  const apps = ctx.info.officialApps ?? {};
  return `
  <section><h2>การจับคู่กับกล่อง</h2>
    ${s.revoked ? '<p class="bad">กล่องยกเลิกการจับคู่มือถือเครื่องนี้แล้ว รายการที่ค้างจะถูกเก็บไว้ ให้สแกน QR ใหม่บนกล่อง</p>' : s.paired ? `<p class="ok">จับคู่แล้ว (${esc(s.pairing.deviceId)})</p>` : s.pairing ? `<p class="warn">รอเจ้าของกด "อนุมัติ" บนกล่อง…</p>` : '<p class="warn">ยังไม่ได้จับคู่ — สแกน QR บนหน้าจอกล่องด้วยกล้องมือถือ</p>'}
    ${ctx.pairError ? `<p class="bad">${esc(thaiError(ctx.pairError))}</p>` : ''}
    <details><summary class="muted">วางลิงก์จับคู่เอง (ถ้ากล้องเปิดแอปไม่ได้)</summary><textarea id="link" rows="3"></textarea><button id="pair">จับคู่</button></details>
    ${s.pairing ? '<button class="secondary" id="unpair">ยกเลิกการจับคู่บนมือถือนี้</button>' : ''}
  </section>
  <section><h2>การแจ้งเตือนจากแอปทางการ</h2>
    <p>${access ? '<span class="ok">เปิดสิทธิ์แล้ว</span>' : '<span class="warn">ยังไม่เปิดสิทธิ์</span>'} <button class="secondary" id="notif">ตั้งค่า Notification access</button></p>
    <table><tr><th>แอป</th><th>Package</th><th>ติดตั้ง</th></tr>${s.allowlist.map((a) => `<tr><td>${esc(a.appName)}</td><td>${esc(a.packageName)}${a.packageVerified ? '' : ' <span class="warn">(ยังไม่ยืนยัน)</span>'}</td><td>${apps[a.packageName] ? `<span class="ok">v${esc(apps[a.packageName])}</span>` : '<span class="muted">ไม่พบ</span>'}</td></tr>`).join('')}</table>
    <p class="muted">อ่านเฉพาะแอปในตารางนี้ ข้อความ OTP/รหัสผ่านถูกทิ้งทันที ข้อความดิบไม่ถูกเก็บหลังประมวลผล</p>
    <p>รับแล้ว ${s.stats.received} · ส่งเข้าคิว ${s.stats.queued} · ซ้ำ ${s.stats.duplicates} · ทิ้ง ${Object.values(s.stats.dropped).reduce((a, b) => a + b, 0)} · ไม่รู้จักรูปแบบ ${Object.values(s.stats.ignored).reduce((a, b) => a + b, 0)}</p>
  </section>
  <section><h2>คิวส่งไปกล่อง</h2>
    <p>รอส่ง <b>${s.pending}</b> รายการ · ส่งล่าสุด ${fmt(s.lastSentAt)} ${s.lastError ? `· <span class="warn">${esc(thaiError(s.lastError))}</span>` : ''}</p>
    <button id="flush">ส่งตอนนี้</button>
  </section>`;
}

// ---------------------------------------------------------------- box
async function startBox() {
  ctx.notif = await new NotificationAccessManager({ registry: ctx.registry, storage: ctx.storage }).load();
  ctx.sync = new SmartTollSyncEngine({ engine: ctx.engine, registry: ctx.registry });
  let boxId = await secrets.get('box-id');
  if (!boxId) { boxId = `box-${crypto.randomUUID().slice(0, 8)}`; await secrets.set('box-id', boxId); }
  ctx.hub = await new PairingHub({ boxId, syncEngine: ctx.sync, storage: ctx.storage, secrets }).load();
  await ctx.hub.purgeExpired();
  ctx.dsm = new DataSourceManager({ engine: ctx.engine });
  ctx.onShare = handleShare;
  ctx.onResume = () => render();
  if (localStorage.getItem('dashx.companion.receiving') === '1') startReceiving();
}

function startReceiving() {
  const r = JSON.parse(host.startBoxServer(BOX_PORT));
  ctx.boxAddress = r.address ?? null;
  ctx.boxError = r.error ?? null;
  localStorage.setItem('dashx.companion.receiving', r.address ? '1' : '0');
}

function boxView() {
  const devices = ctx.hub.list();
  const cards = ctx.engine.listAccounts({}).flatMap((a) => a.cards ?? []);
  const tx = ctx.engine.listTransactions({}).sort((a, b) => (a.occurredAt < b.occurredAt ? 1 : -1)).slice(0, 15);
  return `
  <section><h2>รับข้อมูลจากมือถือ</h2>
    <p>${ctx.notif.settings.enabled ? '<span class="ok">อนุญาตให้บันทึกข้อมูลจากมือถือที่จับคู่</span>' : '<span class="warn">ยังไม่อนุญาตให้บันทึกข้อมูลจากมือถือ</span>'}
      <button class="secondary" id="consent">${ctx.notif.settings.enabled ? 'ปิด' : 'อนุญาต'}</button></p>
    <p>${ctx.boxAddress ? `<span class="ok">กำลังรอรับในเครือข่ายภายใน (${esc(ctx.boxAddress)})</span> <button class="secondary" id="stop">หยุดรับ</button>` : `<button id="recv">เริ่มรับข้อมูล (Wi-Fi/Hotspot เดียวกัน)</button>`} ${ctx.boxError ? `<span class="bad">${esc(thaiError(ctx.boxError))}</span>` : ''}</p>
    ${ctx.boxAddress ? '<button id="newpair">จับคู่มือถือเครื่องใหม่</button>' : ''}
    ${ctx.qr ? `<div class="qr">${ctx.qr.svg}</div><p class="muted">สแกนด้วยกล้องมือถือภายใน ${fmt(ctx.qr.expiresAt)} · ใช้ได้กับมือถือ 1 เครื่อง</p>` : ''}
    <table><tr><th>มือถือ</th><th>สถานะ</th><th>ติดต่อล่าสุด</th><th>รายการ</th><th></th></tr>
    ${devices.map((d) => `<tr><td>${esc(d.deviceId)}</td><td>${{ offered: 'รอสแกน', 'awaiting-approval': '<b class="warn">รออนุมัติ</b>', paired: '<span class="ok">จับคู่แล้ว</span>' }[d.state] ?? esc(d.state)}</td><td>${fmt(d.lastSeenAt)}</td><td>${d.received}</td>
      <td>${d.state === 'awaiting-approval' ? `<button data-approve="${esc(d.deviceId)}">อนุมัติ</button>` : ''}<button class="secondary" data-revoke="${esc(d.deviceId)}">ลบ</button></td></tr>`).join('')}</table>
  </section>
  <section><h2>ยอดเงิน</h2>
    ${cards.length ? `<table>${cards.map((c) => { const b = ctx.dsm.balanceOf(c.cardId); return `<tr><td>${esc(c.maskedNumber ?? c.label)}</td><td>${b.amountTHB == null ? '-' : b.amountTHB.toLocaleString('th-TH')} บาท</td><td class="muted">${esc(b.label)}</td></tr>`; }).join('')}</table>` : '<p class="muted">ยังไม่มีบัตร — นำเข้ารายการบัตร/รายงานจาก EXAT E-Service</p>'}
  </section>
  <section><h2>ค่าผ่านทางล่าสุด</h2>
    ${tx.length ? `<table>${tx.map((t) => `<tr><td>${fmt(t.occurredAt)}</td><td>${esc(t.plazaName)}</td><td>${t.amountTHB ?? '-'}</td><td class="muted">${esc(t.source)}</td></tr>`).join('')}</table>` : '<p class="muted">ยังไม่มีรายการ</p>'}
  </section>`;
}

// ---------------------------------------------------------------- shared panels
function importView() {
  const h = ctx.statements.history({ limit: 8 });
  return `<section><h2>นำเข้า Statement</h2>
    <p class="muted">แชร์ไฟล์จากแอปอื่นมาที่ "Dash X Toll Companion" หรือเลือกหลายไฟล์ที่นี่ (PDF, CSV, Excel, อีเมล)</p>
    <input type="file" id="files" multiple accept=".pdf,.csv,.xlsx,.eml,.txt">
    ${ctx.lastImport ? `<pre>${esc(JSON.stringify(ctx.lastImport, null, 1))}</pre>` : ''}
    ${ctx.statements.pending().length ? `<p class="warn">มีเอกสารรอยืนยัน ${ctx.statements.pending().length} ไฟล์</p>${ctx.statements.pending().map((p) => `<button data-confirm="${esc(p.id)}">ยืนยัน ${esc(p.provider)} (${esc(p.docType)})</button>`).join('')}` : ''}
    <table>${h.map((x) => `<tr><td>${fmt(x.importedAt)}</td><td>${esc(x.docType)}</td><td>${esc(x.status)}</td><td>${x.inserted ?? 0}/${x.rows ?? 0}</td></tr>`).join('')}</table></section>`;
}

function reportData() {
  const counters = JSON.parse(localStorage.getItem('dashx.companion.counters') ?? '{}');
  const boots = JSON.parse(localStorage.getItem('dashx.companion.boots') ?? '[]');
  const i = JSON.parse(host.deviceInfo() || '{}');
  return {
    report: 'dashx-companion-device-test', version: 1, generatedAt: new Date().toISOString(), engine: ENGINE_VERSION, app: i.appVersion, role: ctx.role,
    device: { manufacturer: i.manufacturer, model: i.model, android: i.release, sdkInt: i.sdkInt, isTv: i.isTv, hasTouch: i.hasTouch, webview: i.webview },
    features: { decompressionDeflateRaw: (() => { try { new DecompressionStream('deflate-raw'); return true; } catch { return false; } })(), webCrypto: !!crypto.subtle, secureContext: isSecureContext, localStorage: !!localStorage },
    persistence: { launches: i.nativeStats?.launches ?? null, bootCountsSeenWithDataIntact: boots.length, survivedDeviceRestart: boots.length > 1 },
    notifications: { accessGranted: i.notificationAccess, officialAppsInstalled: Object.fromEntries(Object.entries(i.officialApps ?? {}).map(([k, v]) => [k, !!v])), native: { queued: i.nativeStats?.queued ?? 0, droppedNotAllowlisted: i.nativeStats?.dropped_not_allowlisted ?? 0, droppedSensitive: i.nativeStats?.dropped_sensitive ?? 0 }, phone: ctx.agent ? { received: ctx.agent.stats.received, queued: ctx.agent.stats.queued, duplicates: ctx.agent.stats.duplicates, dropped: ctx.agent.stats.dropped, ignored: ctx.agent.stats.ignored } : null },
    share: { received: i.nativeStats?.shares_received ?? 0, imports: counters.shareImports ?? 0, last: ctx.lastImport ? { files: ctx.lastImport.files, imported: ctx.lastImport.imported, inserted: ctx.lastImport.inserted, duplicates: ctx.lastImport.duplicates, statuses: ctx.lastImport.statuses } : null },
    companion: ctx.agent ? { paired: ctx.agent.status().paired, pending: ctx.agent.status().pending, lastError: ctx.agent.status().lastError, lastSentAt: ctx.agent.status().lastSentAt } : ctx.hub ? { receiving: !!ctx.boxAddress, devices: ctx.hub.list().map((d) => ({ state: d.state, received: d.received, lastSeenAt: d.lastSeenAt })) } : null,
    data: { transactions: ctx.engine.listTransactions({}).length, imports: ctx.statements.history({ limit: 1000 }).length },
    privacy: 'ไม่มีเลขบัตร ทะเบียนรถ ชื่อ หรือข้อความแจ้งเตือนในรายงานนี้',
  };
}

function reportView() {
  return `<section><h2>รายงานทดสอบอุปกรณ์จริง</h2>
    <p class="muted">กดสร้างรายงาน แล้วคัดลอกส่งกลับให้ทีม 2 (ไม่มีข้อมูลส่วนบุคคล)</p>
    <button id="report">สร้างรายงาน</button><button class="secondary" id="copy">คัดลอก</button>
    <button class="secondary" id="switch">เปลี่ยนบทบาทเครื่อง</button>
    ${ctx.report ? `<pre id="report-out">${esc(JSON.stringify(ctx.report, null, 1))}</pre>` : ''}</section>`;
}

function render() {
  if (!ctx.engine) return;
  app.innerHTML = (ctx.role === 'box' ? boxView() : phoneView()) + importView() + reportView();
  const on = (sel, fn) => { const el = $(sel); if (el) el.onclick = fn; };
  on('#pair', () => ctx.onPairLink($('#link').value));
  on('#unpair', async () => { await ctx.agent.unpair(); render(); });
  on('#notif', () => host.openNotificationAccessSettings());
  on('#flush', async () => { ctx.lastFlush = await ctx.agent.flush({ force: true }); render(); });
  on('#recv', () => { startReceiving(); render(); });
  on('#stop', () => { host.stopBoxServer(); ctx.boxAddress = null; localStorage.setItem('dashx.companion.receiving', '0'); render(); });
  on('#consent', async () => { ctx.notif.settings.enabled ? await ctx.notif.disable() : await ctx.notif.enable(); render(); });
  on('#newpair', async () => { const p = await ctx.hub.createPairing({ address: ctx.boxAddress }); ctx.qr = { svg: host.qrSvg(p.link), expiresAt: p.expiresAt, link: p.link }; render(); });
  on('#report', () => { ctx.report = reportData(); render(); });
  on('#copy', () => navigator.clipboard?.writeText(JSON.stringify(ctx.report ?? reportData(), null, 1)));
  on('#switch', () => { host.setRole(''); location.reload(); });
  document.querySelectorAll('[data-approve]').forEach((b) => (b.onclick = async () => { await ctx.hub.approve(b.dataset.approve); ctx.qr = null; render(); }));
  document.querySelectorAll('[data-revoke]').forEach((b) => (b.onclick = async () => { await ctx.hub.revoke(b.dataset.revoke); render(); }));
  document.querySelectorAll('[data-confirm]').forEach((b) => (b.onclick = async () => { await ctx.statements.confirmPending(b.dataset.confirm); render(); }));
  const f = $('#files');
  if (f) f.onchange = async () => {
    const files = await Promise.all([...f.files].map(async (x) => ({ name: x.name, mime: x.type, bytes: new Uint8Array(await x.arrayBuffer()), source: 'file-picker' })));
    ctx.lastImport = summarizeImport(await ctx.statements.importFiles(files));
    render();
  };
}

// refresh the Box screen periodically is NOT done with timers (engine guardrail); the Box re-renders on
// every received envelope instead.
const origEnvelope = window.dashx.onEnvelope;
window.dashx.onEnvelope = async (id, env) => { await origEnvelope(id, env); if (ctx.role === 'box') render(); };

if (window.__dashxCompat?.ok !== false) start().catch((e) => { app.innerHTML = `<section><h2 class="bad">เริ่มแอปไม่สำเร็จ</h2><pre>${esc(e.stack ?? e.message)}</pre></section>`; });
