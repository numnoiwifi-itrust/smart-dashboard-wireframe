// Duplicate-transaction protection.
// Rule (Phase 1 report §7):
//   - provider txId available  -> key = provider + ":tx:" + providerTxId
//   - otherwise                -> key = hash(provider + card/plate + occurredAt (minute) + plaza + amount + type)
// Every write is an upsert on dedupKey, so re-importing the same statement never creates duplicates.

import { fnv1a64, normalizePlaza, toSatang } from './model.js';

export function minuteBucket(iso) {
  const t = new Date(iso).getTime();
  return new Date(Math.floor(t / 60000) * 60000).toISOString();
}

/**
 * @param {{provider:string, providerTxId?:string|null, cardRef?:string|null, plate?:string|null,
 *          occurredAt:string, plazaName?:string, amountTHB:number, type:string}} tx
 *   cardRef should be a stable, non-secret reference (card fingerprint), never the raw number.
 */
export function computeDedupKey(tx) {
  if (tx.providerTxId) return `${tx.provider}:tx:${String(tx.providerTxId).trim()}`;
  const subject = tx.cardRef ? `c:${tx.cardRef}` : tx.plate ? `p:${tx.plate}` : 'x:';
  const parts = [
    tx.provider,
    subject,
    minuteBucket(tx.occurredAt),
    normalizePlaza(tx.plazaName ?? '').toLowerCase(),
    String(toSatang(tx.amountTHB)),
    tx.type,
  ];
  return `${tx.provider}:h:${fnv1a64(parts.join('|'))}`;
}

export function dedupKeyForOutstanding(o) {
  return `${o.provider}:o:${fnv1a64([o.plate, minuteBucket(o.tripAt), normalizePlaza(o.plazaName).toLowerCase()].join('|'))}`;
}
