// Alert rules. Pure function of (state, now) -> notification candidates.
// No timers here: the host calls engine.evaluateAlerts() when the app opens, after an import,
// or from its own approved background mechanism. (Phase 1 does not create scheduled tasks.)

import { DAY_MS, OutstandingStatus, formatThaiDateTime, fromSatang, toSatang } from '../model.js';
import { lowBalanceThreshold, dueSoonDaysFor } from '../notifications/settings.js';

const MOCK = 'mock';
const mockTitle = (isMock, t) => (isMock ? `MOCK · ${t}` : t);

export const AlertRule = Object.freeze({
  LOW_BALANCE: 'low-balance',
  OUTSTANDING: 'outstanding',
  DUE_SOON: 'due-soon',
  OVERDUE: 'overdue',
  STALE_SYNC: 'stale-sync',
});

export const Severity = Object.freeze({ INFO: 'info', WARNING: 'warning', CRITICAL: 'critical' });

/** Latest balance per card (by asOf). */
export function latestBalances(state) {
  const latest = {};
  for (const b of Object.values(state.balances)) {
    const cur = latest[b.cardId];
    if (!cur || b.asOf > cur.asOf) latest[b.cardId] = b;
  }
  return latest;
}

/** Effective outstanding status at `now` (unpaid past dueDate => overdue). */
export function effectiveStatus(o, nowIso) {
  if (o.status === OutstandingStatus.PAID) return OutstandingStatus.PAID;
  if (o.dueDate && nowIso > o.dueDate) return OutstandingStatus.OVERDUE;
  return o.status;
}

/**
 * @returns {Array<{id:string, ruleId:string, targetType:string, targetId:string, severity:string, title:string, body:string, data:object, scheduledAt:string}>}
 */
export function evaluateRules(state, nowIso, { providerName = (p) => p } = {}) {
  const out = [];
  const s = state.settings;
  const nowMs = new Date(nowIso).getTime();

  // 1) Low balance (prepaid cards)
  for (const [cardId, bal] of Object.entries(latestBalances(state))) {
    const card = state.cards[cardId];
    if (!card || card.archived) continue;
    const threshold = lowBalanceThreshold(s, card);
    const isMock = bal.source === MOCK;
    if (toSatang(bal.amountTHB) < toSatang(threshold)) {
      out.push({
        id: `${AlertRule.LOW_BALANCE}:${cardId}:${bal.asOf}`,
        ruleId: AlertRule.LOW_BALANCE,
        targetType: 'card',
        targetId: cardId,
        severity: Severity.WARNING,
        title: mockTitle(isMock, `ยอดเงิน ${providerName(card.provider)} ต่ำ`),
        body: `บัตร ${card.maskedNumber}${card.label ? ` (${card.label})` : ''} เหลือ ${bal.amountTHB.toFixed(2)} บาท ต่ำกว่าเกณฑ์ ${Number(threshold).toFixed(2)} บาท`,
        data: { provider: card.provider, amountTHB: bal.amountTHB, thresholdTHB: threshold, asOf: bal.asOf, isMock },
        scheduledAt: nowIso,
      });
    }
  }

  // 2) Outstanding / due soon / overdue (postpaid items, e.g. M-Flow)
  const byPlate = {};
  for (const o of Object.values(state.outstanding)) {
    const st = effectiveStatus(o, nowIso);
    if (st === OutstandingStatus.PAID) continue;
    (byPlate[`${o.provider}|${o.plate}`] ??= []).push({ o, st });

    if (st === OutstandingStatus.OVERDUE) {
      out.push({
        id: `${AlertRule.OVERDUE}:${o.id}`,
        ruleId: AlertRule.OVERDUE,
        targetType: 'outstanding',
        targetId: o.id,
        severity: Severity.CRITICAL,
        title: mockTitle(o.source === MOCK, `${providerName(o.provider)} เลยกำหนดชำระ`),
        body: o.confidence === 'possible'
          ? `ทะเบียน ${o.plate} อาจมียอดค้างจากการผ่าน${o.plazaName} ที่เลยกำหนด 7 วันแล้ว กรุณาตรวจสอบที่หน้าค้นหาทางการ`
          : `ทะเบียน ${o.plate} ผ่าน${o.plazaName} เลยกำหนดชำระแล้ว อาจมีค่าปรับเพิ่ม กรุณาตรวจสอบและชำระผ่านช่องทางทางการ`,
        data: { provider: o.provider, plate: o.plate, dueDate: o.dueDate, amountTHB: o.amountTHB, confidence: o.confidence, isMock: o.source === MOCK },
        scheduledAt: nowIso,
      });
      continue;
    }
    if (o.dueDate) {
      const msLeft = new Date(o.dueDate).getTime() - nowMs;
      const daysLeft = Math.ceil(msLeft / DAY_MS);
      // pick the tightest stage reached, e.g. [3,1]: D-3 then D-1
      const stages = [...dueSoonDaysFor(s, o.provider)].sort((a, b) => a - b);
      const stage = stages.find((d) => daysLeft <= d);
      if (stage !== undefined) {
        out.push({
          id: `${AlertRule.DUE_SOON}:${o.id}:D-${stage}`,
          ruleId: AlertRule.DUE_SOON,
          targetType: 'outstanding',
          targetId: o.id,
          severity: stage <= 1 ? Severity.CRITICAL : Severity.WARNING,
          title: mockTitle(o.source === MOCK, `${providerName(o.provider)} ใกล้ครบกำหนดชำระ (D-${stage})`),
          body: `ทะเบียน ${o.plate} ${o.confidence === 'possible' ? 'อาจมียอดค้างจากการ' : ''}ผ่าน${o.plazaName} ${o.amountTHB != null ? `${o.amountTHB.toFixed(2)} บาท ` : ''}ครบกำหนด ${formatThaiDateTime(o.dueDate)}`,
          data: { provider: o.provider, plate: o.plate, dueDate: o.dueDate, daysLeft, stage, amountTHB: o.amountTHB, confidence: o.confidence, isMock: o.source === MOCK },
          scheduledAt: nowIso,
        });
      }
    }
  }
  for (const [key, items] of Object.entries(byPlate)) {
    const [provider, plate] = key.split('|');
    const known = items.filter((x) => x.o.amountTHB != null);
    const totalS = known.reduce((a, x) => a + toSatang(x.o.amountTHB), 0);
    const ids = items.map((x) => x.o.id).sort();
    out.push({
      id: `${AlertRule.OUTSTANDING}:${provider}:${plate}:${ids.length}:${totalS}`,
      ruleId: AlertRule.OUTSTANDING,
      targetType: 'vehicle',
      targetId: plate,
      severity: Severity.INFO,
      title: mockTitle(items.some((x) => x.o.source === MOCK), `มียอด ${providerName(provider)} ค้างชำระ`),
      body: `ทะเบียน ${plate} มี ${items.length} รายการ${known.length ? ` รวม ${fromSatang(totalS).toFixed(2)} บาท` : ''}${known.length < items.length ? ` (${items.length - known.length} รายการยังไม่ทราบยอด)` : ''}`,
      data: { provider, plate, count: items.length, totalKnownTHB: fromSatang(totalS), outstandingIds: ids, isMock: items.some((x) => x.o.source === MOCK) },
      scheduledAt: nowIso,
    });
  }

  // 3) Stale data (offline / not updated for a long time)
  for (const ls of Object.values(state.lastSync)) {
    const ageDays = (nowMs - new Date(ls.syncedAt).getTime()) / DAY_MS;
    if (ageDays >= s.staleSyncDays) {
      const bucket = Math.floor(ageDays / s.staleSyncDays);
      out.push({
        id: `${AlertRule.STALE_SYNC}:${ls.provider}:${ls.accountId}:${bucket}`,
        ruleId: AlertRule.STALE_SYNC,
        targetType: 'account',
        targetId: ls.accountId,
        severity: Severity.INFO,
        title: mockTitle(ls.method === MOCK, `ข้อมูล ${providerName(ls.provider)} ไม่ได้อัปเดต ${Math.floor(ageDays)} วัน`),
        body: `อัปเดตล่าสุด ${formatThaiDateTime(ls.syncedAt)} — กรุณาบันทึกยอดหรือนำเข้า Statement ใหม่`,
        data: { provider: ls.provider, accountId: ls.accountId, syncedAt: ls.syncedAt, ageDays: Math.floor(ageDays) },
        scheduledAt: nowIso,
      });
    }
  }
  return out;
}
