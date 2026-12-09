// Demo with mock data only:  node demo/demo.mjs
import { readFileSync } from 'node:fs';
import { createTollEngine, Provider } from '../src/index.js';

const fx = (n) => readFileSync(new URL(`../fixtures/${n}`, import.meta.url), 'utf8');
const clock = () => '2026-12-09T03:00:00.000Z'; // fixed "now" = 9 Dec 2026 10:00 Bangkok
const engine = await createTollEngine({ clock });

const ep = await engine.addAccount({ provider: Provider.EASY_PASS, ownerLabel: 'บัญชีส่วนตัว' });
const mp = await engine.addAccount({ provider: Provider.M_PASS, ownerLabel: 'บัญชีส่วนตัว' });
const mf = await engine.addAccount({ provider: Provider.M_FLOW, ownerLabel: 'บัญชีส่วนตัว' });
const card = await engine.addCard({ accountId: ep.accountId, cardNumber: '0000-1111-2222-3333', label: 'Aion V' });
await engine.addCard({ accountId: mp.accountId, cardNumber: '5555-6666-7777-8888', label: 'Aion V' });
const car = await engine.addVehicle({ plate: '1กข 1234', province: 'กรุงเทพมหานคร', label: 'Aion V' });
await engine.linkVehicle({ vehicleId: car.vehicleId, accountId: ep.accountId, cardId: card.cardId });
await engine.linkVehicle({ vehicleId: car.vehicleId, accountId: mf.accountId });

console.log('import Easy Pass:', summary(await engine.importStatement({ accountId: ep.accountId, content: fx('easypass-statement-th.csv') })));
console.log('re-import Easy Pass:', summary(await engine.importStatement({ accountId: ep.accountId, content: fx('easypass-statement-th.csv') })));
console.log('import M-Pass:', summary(await engine.importStatement({ accountId: mp.accountId, content: fx('mpass-statement-en.csv') })));
console.log('M-Flow from Smart Trip:', (await engine.inferFromTrips(JSON.parse(fx('smart-trips.json')))).inserted, 'possible bills');
await engine.manual.recordBalance({ cardId: card.cardId, amountTHB: 150 });

for (const n of await engine.evaluateAlerts()) console.log(`🔔 [${n.severity}] ${n.title} — ${n.body}`);

const d = engine.getDashboard();
console.log('\nDashboard:');
for (const p of d.providers) console.log(` ${p.displayName.padEnd(10)} balance=${p.totalBalanceTHB ?? '-'}  accounts=${p.accounts.length}`);
console.log(` outstanding: ${d.outstanding.count} (unknown amount: ${d.outstanding.unknownAmountCount}, overdue: ${d.outstanding.overdueCount})`);
console.log(` spend this month: ${d.summary.month.spendTHB} THB, lifetime: ${d.summary.lifetime.spendTHB} THB`);

function summary(r) {
  return { inserted: r.inserted, duplicates: r.duplicates, merged: r.merged, errors: r.errors.length, totalsByMonth: r.totalsByMonth };
}
