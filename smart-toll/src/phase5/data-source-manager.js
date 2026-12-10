// Phase 5 — Data Source Management.
//
// Sources (most to least trusted): Official API > Authorized Account > Statement > E-mail >
// Android Notification > Manual > Local cache. A value is chosen by freshness first, then trust,
// and only from sources the owner has permitted (switched on).
//
// Rule from the owner: a balance from old data is NEVER shown as the current balance without its
// update time. Every value carries `asOf`, `status` and a Thai label that includes the time;
// `isCurrent` is true only for LIVE data inside the freshness window.

import { DataStatus, DATA_STATUS_LABEL_TH } from '../phase4/status.js';

export const SourceKind = Object.freeze({
  OFFICIAL_API: 'api',
  AUTHORIZED_ACCOUNT: 'authorized-web',
  STATEMENT: 'statement',
  EMAIL: 'email',
  NOTIFICATION: 'notification',
  MANUAL: 'manual',
  CACHE: 'cache',
});
export const SOURCE_TRUST = Object.freeze({ api: 7, 'authorized-web': 6, statement: 5, email: 4, notification: 3, manual: 2, cache: 1, 'trip-inferred': 0, mock: -1 });
const LIVE_SOURCES = new Set(['api', 'authorized-web']);
const IMPORTED_SOURCES = new Set(['statement', 'email', 'notification']);
const SAME_TIME_MS = 10 * 60e3;

const fmtTH = (iso) => {
  if (!iso) return 'ไม่ทราบเวลา';
  const d = new Date(new Date(iso).getTime() + 7 * 3600e3);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear() + 543} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())} น.`;
};

export class DataSourceManager {
  /** @param {{engine:any, permitted?:Partial<Record<string,boolean>>, liveFreshMinutes?:number, now?:()=>number}} o */
  constructor({ engine, permitted = {}, liveFreshMinutes = 30, now = () => Date.now() }) {
    this.engine = engine;
    this.permitted = { api: true, 'authorized-web': true, statement: true, email: true, notification: true, manual: true, cache: true, ...permitted };
    this.liveFreshMinutes = liveFreshMinutes;
    this.now = now;
  }
  setPermitted(source, on) {
    if (!(source in this.permitted)) throw new Error('unknown source');
    this.permitted[source] = !!on;
  }

  #candidates(cardId) {
    return this.engine.store.list('balances', (b) => b.cardId === cardId && this.permitted[b.source] !== false && b.source !== 'mock');
  }

  /** Pick: newest asOf; when two values are within 10 minutes, the more trusted source wins. */
  #pick(list) {
    return [...list].sort((a, b) => {
      const dt = new Date(b.asOf) - new Date(a.asOf);
      if (Math.abs(dt) > SAME_TIME_MS) return dt;
      return (SOURCE_TRUST[b.source] ?? 0) - (SOURCE_TRUST[a.source] ?? 0) || dt;
    })[0];
  }

  #status(b) {
    if (!b) return DataStatus.UNAVAILABLE;
    if (LIVE_SOURCES.has(b.source)) return this.#ageMin(b.asOf) <= this.liveFreshMinutes ? DataStatus.LIVE : DataStatus.CACHED;
    if (IMPORTED_SOURCES.has(b.source)) return DataStatus.IMPORTED;
    if (b.source === 'manual') return DataStatus.MANUAL;
    return DataStatus.CACHED;
  }
  #ageMin(iso) {
    return Math.max(0, Math.round((this.now() - new Date(iso).getTime()) / 60e3));
  }

  /** Balance to display for one card, always with its update time. */
  balanceOf(cardId) {
    const b = this.#pick(this.#candidates(cardId));
    const status = this.#status(b);
    if (!b) return { cardId, status, amountTHB: null, asOf: null, isCurrent: false, label: DATA_STATUS_LABEL_TH.unavailable };
    const isCurrent = status === DataStatus.LIVE;
    // tolls known after the balance time (e.g. from notifications) -> an ESTIMATE, labelled as such
    const after = this.engine.listTransactions({ cardId }).filter((t) => t.occurredAt > b.asOf && t.type === 'toll');
    const spent = after.reduce((s, t) => s + (t.amountTHB ?? 0), 0);
    const estimate = after.length ? { amountTHB: Math.round((b.amountTHB - spent) * 100) / 100, tollsSince: after.length, basis: 'last balance minus tolls recorded after it' } : null;
    return {
      cardId,
      amountTHB: b.amountTHB,
      asOf: b.asOf,
      ageMinutes: this.#ageMin(b.asOf),
      source: b.source,
      status,
      isCurrent,
      estimate,
      // statements carry no "as of" time of their own: the balance is as of the export, recorded at import
      asOfNote: IMPORTED_SOURCES.has(b.source) && b.source !== 'notification' ? 'เวลาที่นำเข้าเอกสาร ยอดจริงอาจเปลี่ยนไปหลังจากนั้น' : null,
      label: isCurrent ? `${DATA_STATUS_LABEL_TH.live} · อัปเดต ${fmtTH(b.asOf)}` : `ยอด ณ ${fmtTH(b.asOf)} · ${DATA_STATUS_LABEL_TH[status]}`,
      alternatives: this.#candidates(cardId).filter((x) => x !== b).sort((x, y) => (x.asOf < y.asOf ? 1 : -1)).slice(0, 3).map((x) => ({ amountTHB: x.amountTHB, asOf: x.asOf, source: x.source })),
    };
  }

  /** Per provider: which sources are switched on and which one currently supplies data. */
  summary(provider) {
    const cards = this.engine.listAccounts({ provider }).flatMap((a) => a.cards ?? []);
    const balances = cards.map((c) => this.balanceOf(c.cardId));
    return {
      provider,
      permitted: Object.entries(this.permitted).filter(([, v]) => v).map(([k]) => k),
      cards: balances.map((b) => ({ cardId: b.cardId, status: b.status, asOf: b.asOf, source: b.source ?? null, isCurrent: b.isCurrent })),
      anyCurrent: balances.some((b) => b.isCurrent),
    };
  }
}
