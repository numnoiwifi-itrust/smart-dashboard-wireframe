// Smart Toll Integration Starter Kit — runnable quick start (Node 18+ or a browser module).
// Shows the whole Phase 4 path Team 1 needs: engine -> connectors -> owner input -> status -> Dash X modules.
// Uses the SYNTHETIC fixtures only. In the PWA replace MemoryStorage with WebStorageAdapter(localStorage)
// and feed the PDF bytes from <input type="file">.
import { readFileSync } from 'node:fs';
import {
  createTollEngine, MemoryStorage, createUniversalRegistry, createPhase3Providers, SmartTollSyncEngine, UniversalConnectorKind as K,
  buildConnectionStatus, buildHomeWidget, buildSmartExpenses, buildNotificationFeed, bridgeMessage, fromPwaCategories,
} from '../src/index.js';

const fx = (f) => readFileSync(new URL(`../fixtures/phase4/${f}`, import.meta.url), 'utf8');

// 1) engine: 'dev' = real owner data allowed, mock refused from live sources; never 'mock' for real data
const engine = await createTollEngine({ dataMode: 'dev', storage: new MemoryStorage() });

// 2) connectors (8 per provider). notificationConsent only after the owner enables it in Android settings.
const registry = createUniversalRegistry({ engine, phase3Providers: createPhase3Providers(), notificationConsent: { grantedAt: new Date().toISOString(), scope: 'toll-provider-notifications' } });
const sync = new SmartTollSyncEngine({ engine, registry });

// 3) PWA notification preferences (Team 1 key 'dashx-notification-categories-v1'), read-only
await engine.updateNotificationSettings(fromPwaCategories({ tollLow: { enabled: true, value: 200 }, tollDue: { enabled: true, value: 3 } }));

// 4) owner input: EXAT E-Service documents (card list text, usage report PDF or text)
const acc = await engine.addAccount({ provider: 'easypass', label: 'Easy Pass' });
const statement = registry.get('easypass', K.STATEMENT);
console.log('card list  :', await statement.importExatCardList({ accountId: acc.accountId, text: fx('exat-card-list.synthetic.txt') }));
const usage = await statement.importExatUsageReport({ accountId: acc.accountId, text: fx('exat-usage-report.synthetic.txt') });
console.log('usage      :', { ok: usage.ok, rows: usage.rows, inserted: usage.inserted, checks: usage.checks });

// 5) owner input: an official-app notification forwarded by the Android host / Smartphone Companion
const notes = JSON.parse(fx('notifications.synthetic.json')).items;
console.log('notify     :', await registry.get('easypass', K.NOTIFICATION).ingest(notes.filter((n) => n.id.startsWith('ep-'))));

// 6) status for the card chip + "how do I get real data" hint; manual refresh never falls back to mock
console.log('refresh    :', (await sync.manualRefresh('easypass')).needsOwnerInput);
const conn = buildConnectionStatus(sync);
console.log('connection :', conn.providers.map((p) => `${p.provider}=${p.dataStatus}${p.isRealData ? ' (real)' : ''}`).join(', '));

// 7) Dash X modules
await engine.evaluateAlerts();
const home = buildHomeWidget(engine);
const expenses = buildSmartExpenses(engine); // -> recordExpense(e) each; idempotent on tollId; top-ups excluded
const feed = buildNotificationFeed(engine); // -> enqueueNotice({ key, category, title, body })
console.log('home       :', home.top?.provider, home.top?.severity, 'month', home.monthSpendTHB);
console.log('expenses   :', expenses.length, 'entries (tolls only; top-ups and the duplicate notification are not counted)');
console.log('notices    :', feed.length);

// 8) bridge to Hybrid Android / Smartphone (JSON, size-capped, secrets refused)
console.log('bridge     :', bridgeMessage('toll.connection', conn).length, 'bytes');
