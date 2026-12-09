// Adapters to the Dash X PWA Rev.439 data shapes (Team 1). The engine does NOT write PWA storage;
// the PWA calls these and stores results with its own recordExpense()/enqueueNotice().

import { thParts } from '../model.js';

/** Engine ExpenseRecord -> PWA recordExpense({ tollId, date, kind, description, amount, currency, vehicleKey }) */
export function toPwaExpense(e, { vehicleKeyOf } = {}) {
  const p = thParts(e.occurredAt);
  const isMock = e.meta?.source === 'mock';
  return {
    tollId: e.externalId, // idempotency: PWA skips if expenses.some(x => x.tollId === tollId)
    date: `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`,
    kind: 'Smart Toll',
    description: isMock ? `${e.description} · MOCK` : e.description,
    amount: e.amountTHB,
    currency: 'THB',
    ...(vehicleKeyOf && e.vehicleId ? { vehicleKey: vehicleKeyOf(e.vehicleId) } : {}),
    tripId: e.tripId ?? null,
    provider: e.meta?.provider ?? null,
    source: e.meta?.source ?? null,
  };
}
