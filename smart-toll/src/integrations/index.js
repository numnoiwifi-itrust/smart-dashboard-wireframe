// Integration ports for other Dash X modules. The engine depends only on these shapes;
// Smart Trip, Expenses, Smart Notification Center and the Smart Toll Dashboard implement / consume them.
// Nothing here imports Dash X UI, PWA master, Native core or GAC code.

import { TxType, normalizePlate } from '../model.js';

/**
 * @typedef {Object} SmartTripPort  — implemented by Smart Trip
 * @property {(q:{from:string,to:string})=>Promise<TripRecord[]>} getTrips
 *
 * @typedef {Object} TripRecord
 * @property {string} tripId
 * @property {string} startedAt  ISO
 * @property {string} endedAt    ISO
 * @property {string=} plate     vehicle plate if known
 * @property {Array<{plazaName:string, passedAt:string}>=} tollPlazasPassed  plazas detected on the route (GPS geofence)
 */

/**
 * @typedef {Object} ExpensesPort  — implemented by Expenses
 * @property {(expense:ExpenseRecord)=>Promise<void>} upsertExpense  must be idempotent on expense.externalId
 *
 * @typedef {Object} ExpenseRecord
 * @property {string} externalId   = toll dedupKey (idempotency key)
 * @property {'toll'} category
 * @property {string} occurredAt
 * @property {number} amountTHB
 * @property {string} description
 * @property {string|null} vehicleId
 * @property {string|null} tripId
 * @property {object} meta
 */

/**
 * @typedef {Object} NotificationCenterPort — implemented by Smart Notification Center
 * @property {(n:object)=>Promise<void>|void} publish
 */

/** Match toll transactions to trips by time window (+ plate when both sides know it). */
export function matchTollsToTrips(transactions, trips, { graceMinutes = 10, plateOf = () => null } = {}) {
  const graceMs = graceMinutes * 60e3;
  const matches = [];
  for (const tx of transactions) {
    if (tx.type !== TxType.TOLL) continue;
    const t = new Date(tx.occurredAt).getTime();
    const txPlate = plateOf(tx);
    let best = null;
    for (const trip of trips) {
      const s = new Date(trip.startedAt).getTime() - graceMs;
      const e = new Date(trip.endedAt).getTime() + graceMs;
      if (t < s || t > e) continue;
      if (txPlate && trip.plate && safePlate(trip.plate) !== txPlate) continue;
      const dist = Math.abs(t - (s + e) / 2);
      if (!best || dist < best.dist) best = { trip, dist };
    }
    if (best) matches.push({ txId: tx.id, tripId: best.trip.tripId });
  }
  return matches;
}

function safePlate(p) {
  try {
    return normalizePlate(p);
  } catch {
    return null;
  }
}

export function toExpense(tx, { vehicleId = null, providerName = (p) => p } = {}) {
  return {
    externalId: tx.dedupKey,
    category: 'toll',
    occurredAt: tx.occurredAt,
    amountTHB: tx.amountTHB,
    description: `ค่าผ่านทาง ${providerName(tx.provider)}${tx.plazaName ? ` — ${tx.plazaName}` : ''}`,
    vehicleId,
    tripId: tx.tripId ?? null,
    meta: { provider: tx.provider, source: tx.source, txId: tx.id },
  };
}
