// Mock Provider — deterministic fake data for development and tests.
// Never touches a real provider. Every record it produces is tagged source = "mock".

import { Provider, TxType, DAY_MS } from '../model.js';

const PLAZAS = {
  [Provider.EASY_PASS]: [
    { plazaName: 'ด่านดินแดง', route: 'ทางพิเศษเฉลิมมหานคร', fee: 50 },
    { plazaName: 'ด่านบางนา', route: 'ทางพิเศษบูรพาวิถี', fee: 55 },
    { plazaName: 'ด่านประชาชื่น', route: 'ทางพิเศษศรีรัช', fee: 50 },
    { plazaName: 'ด่านจตุโชติ', route: 'ทางพิเศษฉลองรัช', fee: 45 },
  ],
  [Provider.M_PASS]: [
    { plazaName: 'ด่านลาดกระบัง', route: 'ทางหลวงพิเศษหมายเลข 7', fee: 30 },
    { plazaName: 'ด่านบางปะกง', route: 'ทางหลวงพิเศษหมายเลข 7', fee: 40 },
    { plazaName: 'ด่านชลบุรี', route: 'ทางหลวงพิเศษหมายเลข 7', fee: 55 },
  ],
  [Provider.M_FLOW]: [
    { plazaName: 'ทับช้าง 1', route: 'ทางหลวงพิเศษหมายเลข 9', fee: 30 },
    { plazaName: 'ธัญบุรี 1', route: 'ทางหลวงพิเศษหมายเลข 9', fee: 25 },
  ],
};

/** Mulberry32 seeded PRNG. */
function prng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function seedFrom(str) {
  let h = 2166136261;
  for (const ch of str) h = Math.imul(h ^ ch.codePointAt(0), 16777619);
  return h >>> 0;
}

export class MockProvider {
  constructor({ seed = 42 } = {}) {
    this.seed = seed;
    this.isMock = true;
  }

  /**
   * Generate a provider snapshot for one account.
   * @returns {{balances:Array, transactions:Array, outstanding:Array}}
   */
  generate({ provider, accountId, cards = [], plates = [], now, days = 30, tripsPerDay = 1 }) {
    // Seeded by provider + shape (not by random ids) so the same setup always yields the same data.
    const rnd = prng(seedFrom(`${this.seed}|${provider}|${cards.length}|${plates.length}|${days}`));
    const nowMs = new Date(now).getTime();
    const plazas = PLAZAS[provider] ?? [];
    const out = { balances: [], transactions: [], outstanding: [] };

    if (provider === Provider.M_FLOW) {
      plates.forEach((plate, pi) => {
        for (let i = 0; i < 3; i++) {
          const p = plazas[Math.floor(rnd() * plazas.length)];
          const tripAt = new Date(nowMs - (i * 3 + 1 + pi) * DAY_MS - Math.floor(rnd() * 8) * 3600e3);
          out.outstanding.push({ plate, tripAt: tripAt.toISOString(), plazaName: p.plazaName, route: p.route, amountTHB: p.fee });
        }
      });
      return out;
    }

    cards.forEach((card, ci) => {
      for (let d = days - 1; d >= 0; d--) {
        for (let k = 0; k < tripsPerDay; k++) {
          if (rnd() < 0.3) continue;
          const p = plazas[Math.floor(rnd() * plazas.length)];
          const at = new Date(nowMs - d * DAY_MS - (8 + Math.floor(rnd() * 10)) * 3600e3 - Math.floor(rnd() * 60) * 60e3);
          out.transactions.push({
            cardId: card.cardId,
            providerTxId: `MOCK-${provider}-${card.cardId}-${days - d}-${k}`,
            type: TxType.TOLL,
            occurredAt: at.toISOString(),
            plazaName: p.plazaName,
            route: p.route,
            amountTHB: p.fee,
          });
        }
        if (d % 10 === 0) {
          out.transactions.push({
            cardId: card.cardId,
            providerTxId: `MOCK-${provider}-${card.cardId}-topup-${days - d}`,
            type: TxType.TOPUP,
            occurredAt: new Date(nowMs - d * DAY_MS - 20 * 3600e3).toISOString(),
            plazaName: 'เติมเงิน (จำลอง)',
            amountTHB: 500,
          });
        }
      }
      // Card 0 ends with a low balance so alert flows can be demonstrated.
      out.balances.push({ cardId: card.cardId, amountTHB: ci === 0 ? 120 : 300 + Math.floor(rnd() * 900), asOf: new Date(nowMs).toISOString() });
    });
    return out;
  }
}
