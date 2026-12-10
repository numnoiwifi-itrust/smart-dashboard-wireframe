// Phase 5 quickstart — SYNTHETIC data only. node starter-kit/quickstart-phase5.mjs
// Engine -> Smart Statement Engine (multi-file) -> Share -> Smart Inbox -> Notification access ->
// Companion (phone -> box) -> Data Source Manager -> Team 1 contract outputs.
import { readFileSync } from 'node:fs';
import {
  createTollEngine, MemoryStorage, createUniversalRegistry, createPhase3Providers, SmartTollSyncEngine,
  SmartStatementEngine, ShareImporter, SmartInbox, hostFolder, NotificationAccessManager,
  CompanionHub, CompanionOutbox, LoopbackTransport, DataSourceManager, parseNotification, buildConnectionStatus,
} from '../src/index.js';
import { buildSyntheticPdf } from '../test/pdf-fixture.js';
import { buildEml } from '../test/office-fixture.js';

const fx = (f) => readFileSync(new URL(`../fixtures/${f}`, import.meta.url), 'utf8');
const log = (title, v) => console.log(`\n== ${title}\n${JSON.stringify(v, null, 1).slice(0, 900)}`);

const storage = new MemoryStorage();
const engine = await createTollEngine({ storage, dataMode: 'live' });
const registry = createUniversalRegistry({ engine, phase3Providers: createPhase3Providers(), notificationConsent: null });
const statements = await new SmartStatementEngine({ engine, registry, storage }).load();

// 1) one step: owner selects several files at once (PDF + card list + CSV)
const pdf = buildSyntheticPdf([fx('phase4/exat-usage-report.synthetic.txt').split('\n').filter((l) => l.trim()).join('\n')]);
const r1 = await statements.importFiles([
  { name: 'cards.txt', text: fx('phase4/exat-card-list.synthetic.txt') },
  { name: 'report.pdf', bytes: pdf },
  { name: 'statement.csv', text: fx('easypass-statement-th.csv') },
]);
log('multi-file import', { imported: r1.imported, inserted: r1.inserted, results: r1.results.map((r) => [r.name, r.status, r.docType]) });

// 2) Android share sheet: owner shares the monthly EXAT e-mail (.eml) -> attachment imported, PDF already known
const eml = buildEml({ attachments: [{ filename: 'report.pdf', contentType: 'application/pdf', bytes: pdf }] });
const r2 = await new ShareImporter({ statementEngine: statements }).fromAndroid({ files: [{ name: 'exat.eml', mime: 'message/rfc822', base64: Buffer.from(eml).toString('base64') }] });
log('android share (duplicate attachment)', r2.results.map((r) => [r.status, r.attachments?.map((a) => a.status)]));

// 3) Smart Inbox: folder chosen once (SAF on Android); new files only
const folder = hostFolder({ list: async () => [{ id: 'mf', name: 'mflow.txt', size: 1, lastModified: 1 }], read: async () => Buffer.from(fx('phase5/mflow-bill.synthetic.txt')).toString('base64') });
const inbox = new SmartInbox({ statementEngine: statements, folder, storage });
const r3 = await inbox.scan();
log('smart inbox (provisional M-Flow layout -> owner confirms)', r3.results.map((r) => [r.status, r.preview?.plate, r.preview?.dueDate, r.preview?.totalTHB]));
for (const p of statements.pending()) await statements.confirmPending(p.id);

// 4) Notification access (owner switches it on)
const notifications = await new NotificationAccessManager({ registry, storage }).load();
await notifications.enable();
log('notification', await notifications.handle({ packageName: 'th.co.exat.android.exatportal', appName: 'EXAT Portal', title: 'Easy Pass', text: 'บัตร xxxx0001 ผ่านด่านสมมติ 1 ค่าผ่านทาง 50.00 บาท เวลา 09/12/2569 08:00', postedAt: new Date().toISOString() }));

// 5) Companion: phone -> box
const sync = new SmartTollSyncEngine({ engine, registry });
const hub = new CompanionHub({ boxId: 'box-1', syncEngine: sync });
const offer = hub.createOffer({ deviceId: 'phone-1', label: 'มือถือเจ้าของรถ', vehicles: ['รถคันที่ 1'] }); // shown as QR on the box
await hub.approve('phone-1');
const outbox = await new CompanionOutbox({ offer, deviceId: 'phone-1', transport: new LoopbackTransport(hub) }).load();
await outbox.enqueue([parseNotification({ packageName: 'th.co.exat.android.exatportal', appName: 'EXAT Portal', title: 'Easy Pass', text: 'บัตร xxxx0002 ผ่านด่านสมมติ 2 ค่าผ่านทาง 25.00 บาท เวลา 09/12/2569 18:00', postedAt: new Date().toISOString(), channel: 'app' }).record]);
log('companion flush', await outbox.flush());

// 6) Data Source Manager: balance always with its time
const dsm = new DataSourceManager({ engine });
const card = engine.listAccounts({ provider: 'easypass' })[0].cards.find((c) => engine.getBalance(c.cardId));
log('balance', dsm.balanceOf(card.cardId));
log('import history', statements.history().map((h) => [h.name, h.status, h.docType]));
log('coverage', statements.coverage());
log('connection status (contract 3.1)', buildConnectionStatus(sync).providers.map((p) => [p.provider, p.dataStatus]));
