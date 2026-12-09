// Trip Matching v2 — links toll transactions to Smart Trip trips with an explicit confidence.
// Never invents a link: anything below the "matched" bar stays tripId = null with status
// "candidate" (user can confirm), "ambiguous" or "unmatched".

import { TxType, normalizePlate, normalizePlaza } from '../model.js';

export const MatchStatus = Object.freeze({ MATCHED: 'matched', CONFIRMED: 'confirmed', CANDIDATE: 'candidate', AMBIGUOUS: 'ambiguous', UNMATCHED: 'unmatched' });
export const MATCH_THRESHOLDS = Object.freeze({ matched: 0.8, candidate: 0.5, margin: 0.2 });

const plateOrNull = (p) => {
  try {
    return p ? normalizePlate(p) : null;
  } catch {
    return null;
  }
};

/**
 * @param {object[]} transactions  engine transactions (type toll)
 * @param {object[]} trips         TripRecord[] { tripId, startedAt, endedAt, plate?, vehicleId?, tollPlazasPassed?[] }
 * @param {{plateOf:(tx)=>string|null, vehicleIdOf:(tx)=>string|null, graceMinutes?:number, plazaToleranceMinutes?:number}} o
 */
export function reconcileTollsWithTrips(transactions, trips, { plateOf = () => null, vehicleIdOf = () => null, graceMinutes = 10, plazaToleranceMinutes = 5 } = {}) {
  const grace = graceMinutes * 60e3;
  const tol = plazaToleranceMinutes * 60e3;
  const out = [];
  for (const tx of transactions) {
    if (tx.type !== TxType.TOLL) continue;
    const t = new Date(tx.occurredAt).getTime();
    const txPlate = plateOf(tx);
    const txGate = tx.plazaName ? normalizePlaza(tx.plazaName).toLowerCase() : null;
    const cands = [];
    for (const trip of trips) {
      const s = new Date(trip.startedAt).getTime();
      const e = new Date(trip.endedAt).getTime();
      if (t < s - grace || t > e + grace) continue;
      const reasons = [];
      let score = t >= s && t <= e ? 0.5 : 0.3;
      reasons.push(t >= s && t <= e ? 'time-inside-trip' : 'time-within-grace');
      const tripPlate = plateOrNull(trip.plate);
      if (txPlate && tripPlate) {
        if (txPlate !== tripPlate) continue; // different vehicle: impossible
        score += 0.3;
        reasons.push('plate-match');
      }
      if (txGate && (trip.tollPlazasPassed ?? []).some((p) => normalizePlaza(p.plazaName).toLowerCase() === txGate && Math.abs(new Date(p.passedAt).getTime() - t) <= tol)) {
        score += 0.2;
        reasons.push('gate-geofence-match');
      }
      cands.push({ tripId: trip.tripId, score: Math.round(Math.min(1, score) * 100) / 100, reasons });
    }
    cands.sort((a, b) => b.score - a.score);
    const [best, second] = cands;
    let status = MatchStatus.UNMATCHED;
    if (best && best.score >= MATCH_THRESHOLDS.matched) status = second && best.score - second.score < MATCH_THRESHOLDS.margin ? MatchStatus.AMBIGUOUS : MatchStatus.MATCHED;
    else if (best && best.score >= MATCH_THRESHOLDS.candidate) status = second && best.score - second.score < MATCH_THRESHOLDS.margin ? MatchStatus.AMBIGUOUS : MatchStatus.CANDIDATE;
    out.push({
      txId: tx.id,
      occurredAt: tx.occurredAt,
      provider: tx.provider,
      vehicleId: vehicleIdOf(tx),
      plate: txPlate,
      tollGate: tx.plazaName,
      amountTHB: tx.amountTHB,
      tripId: status === MatchStatus.MATCHED ? best.tripId : null,
      status,
      confidence: best?.score ?? 0,
      reasons: best?.reasons ?? [],
      candidates: cands.slice(0, 3).map(({ tripId, score }) => ({ tripId, score })),
    });
  }
  return out;
}
