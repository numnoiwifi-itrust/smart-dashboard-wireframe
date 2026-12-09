// Expense reporting for Smart Expense. Spend = prepaid toll usage + postpaid (M-Flow) payments.
// Top-ups are money moved INTO a card, not spend, so they are excluded (prevents double counting
// "top-up 1,000" + "toll 50" as 1,050 of expense). Card-paid M-Flow passes are settled by the card's
// toll transaction and never also counted as an M-Flow payment.

import { TxType, fromSatang, periodKey, toSatang } from '../model.js';

export function isSpend(tx, billingOf) {
  if (tx.type === TxType.TOLL) return true;
  if (tx.type === TxType.PAYMENT && billingOf(tx.provider) === 'plate-postpaid') return true;
  return false;
}

/**
 * @param {{transactions:object[], billingOf:(p)=>string, vehicleOf:(tx)=>{vehicleId,plate}|null,
 *          period:string, key:string, provider?:string, vehicleId?:string, trips?:object[]}} o
 */
export function buildExpenseReport({ transactions, billingOf, vehicleOf, period, key, provider, vehicleId, trips = [] }) {
  const r = { period, key, totalTHB: 0, count: 0, byProvider: {}, byVehicle: {}, excluded: { topupTHB: 0, topupCount: 0 }, costPerKm: null };
  let total = 0;
  let topup = 0;
  const bp = {};
  const bv = {};
  const tripToll = new Map();
  for (const tx of transactions) {
    if (provider && tx.provider !== provider) continue;
    if (periodKey(tx.occurredAt, period) !== key) continue;
    const veh = vehicleOf(tx);
    if (vehicleId && veh?.vehicleId !== vehicleId) continue;
    if (tx.type === TxType.TOPUP) {
      topup += toSatang(tx.amountTHB);
      r.excluded.topupCount++;
      continue;
    }
    if (!isSpend(tx, billingOf)) continue;
    const a = toSatang(tx.amountTHB);
    total += a;
    r.count++;
    bp[tx.provider] = (bp[tx.provider] ?? 0) + a;
    const vk = veh?.vehicleId ?? 'unassigned';
    bv[vk] ??= { vehicleId: veh?.vehicleId ?? null, plate: veh?.plate ?? null, s: 0, count: 0 };
    bv[vk].s += a;
    bv[vk].count++;
    if (tx.tripId) tripToll.set(tx.tripId, (tripToll.get(tx.tripId) ?? 0) + a);
  }
  r.totalTHB = fromSatang(total);
  r.excluded.topupTHB = fromSatang(topup);
  for (const [p, v] of Object.entries(bp)) r.byProvider[p] = fromSatang(v);
  for (const [k, v] of Object.entries(bv)) r.byVehicle[k] = { vehicleId: v.vehicleId, plate: v.plate, totalTHB: fromSatang(v.s), count: v.count };

  // Toll cost per km: only trips with a verified distance and at least one matched toll.
  const verified = trips.filter((t) => t.distanceVerified === true && Number(t.distanceKm) > 0 && tripToll.has(t.tripId));
  if (!verified.length) {
    r.costPerKm = { valueTHBPerKm: null, reason: 'no-verified-distance', distanceKm: 0, tollTHB: 0, trips: 0 };
  } else {
    const km = verified.reduce((x, t) => x + Number(t.distanceKm), 0);
    const toll = verified.reduce((x, t) => x + tripToll.get(t.tripId), 0);
    r.costPerKm = { valueTHBPerKm: Math.round((fromSatang(toll) / km) * 100) / 100, reason: null, distanceKm: Math.round(km * 10) / 10, tollTHB: fromSatang(toll), trips: verified.length, scope: 'tolled-trips-with-verified-distance' };
  }
  return r;
}
