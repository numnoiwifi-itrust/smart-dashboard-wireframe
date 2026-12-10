// Team 1 integration example (Phase 6, contract 3.2) — SYNTHETIC data. node starter-kit/examples/integration-example.mjs
// Shows how each Dash X module reads its data from ONE facade. In the PWA use EncryptedStorage(WebStorageAdapter(localStorage), key).
import { readFileSync } from 'node:fs';
import { createSmartTollIntegration, MemoryStorage, parseBridgeMessage } from '../../src/index.js';
import { buildSyntheticPdf } from '../../test/pdf-fixture.js';

const fx = (f) => readFileSync(new URL(`../../fixtures/${f}`, import.meta.url), 'utf8');
const toll = await createSmartTollIntegration({ storage: new MemoryStorage(), platform: 'pwa' });

// Smart Toll: owner picks / shares statement files (any mix, many at once)
const pdf = buildSyntheticPdf([fx('phase4/exat-usage-report.synthetic.txt').split('\n').filter((l) => l.trim()).join('\n')]);
const res = await toll.importFiles([{ name: 'cards.txt', text: fx('phase4/exat-card-list.synthetic.txt') }, { name: 'report.pdf', bytes: pdf }]);
console.log('import:', res.results.map((r) => `${r.docType}=${r.status}`).join(', '));

const b = toll.bundle();
console.log('\nHome Dashboard widget  ->', JSON.stringify(b.home.top));
console.log('Smart Toll balances     ->', b.balances.cards.map((c) => `${c.maskedNumber}: ${c.amountTHB} (${c.label})`).join(' | '));
console.log('Smart Expenses entries  ->', b.expenses.length, 'items, first:', JSON.stringify(b.expenses[0]));
console.log('Smart Trip toll links   ->', b.tripTolls.length);
console.log('Notification Center     ->', b.notifications.length, 'notices');
console.log('Connection chip         ->', b.connection.providers.map((p) => `${p.provider}:${p.dataStatus}`).join(' '));
console.log('Import history          ->', b.imports.history.map((h) => `${h.docType}:${h.status}`).join(' '));

// Hybrid Android: send the whole bundle over the JS bridge (JSON, size-capped, no secrets)
const msg = toll.bridge('toll.bundle');
console.log('\nbridge message:', parseBridgeMessage(msg).type, `${msg.length} bytes`);
