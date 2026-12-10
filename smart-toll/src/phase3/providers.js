// Phase 3 — Provider classes: EasyPassProvider, MPassProvider, MFlowProvider.
//
// Each class wraps the Phase 1/2 adapter (rules, statement profile, official links) and adds:
//   - which data types the provider can deliver and through which channel
//   - the state of each acquisition channel (official API / authorized account / statement / manual / mock)
//   - normalizeSnapshot(): provider export -> canonical Provider Snapshot v1 (validated by the Sync Manager)
//   - createConnector(): picks the right connector; anything not authorized becomes UnavailableConnector
// Providers are independent objects: one provider's failure or misconfiguration never touches another.

import { easyPassAdapter } from '../providers/easypass.js';
import { mPassAdapter } from '../providers/mpass.js';
import { mFlowAdapter, MFLOW_PAYMENT_WINDOW_DAYS } from '../providers/mflow.js';
import { DAY_MS, normalizeCardNumber, normalizePlate, toIso } from '../model.js';
import { PartnerApiConnector, UnavailableConnector, MockConnector } from '../sync/connectors.js';
import { ProviderError, ProviderErrorCode } from '../sync/errors.js';
import { Channel, ChannelState, checkAuthorization } from './channels.js';
import { AuthorizedAccountConnector } from './authorized-account.js';

export const DataType = Object.freeze({
  BALANCE: 'balance',
  CARDS: 'cards',
  OBU: 'obu',
  TOLL_HISTORY: 'toll-history',
  TOPUP_HISTORY: 'topup-history',
  LAST_UPDATED: 'last-updated',
  LOW_BALANCE_ALERT: 'low-balance-alert',
  OUTSTANDING: 'outstanding',
  PAYMENT_HISTORY: 'payment-history',
  DUE_DATE: 'due-date',
  MULTI_PLATE: 'multi-plate',
  DUE_ALERTS: 'due-alerts',
});

/**
 * Research status (Dec 2026) — see docs/phase3/PROVIDER-CONNECTIVITY.md. `false` = verified absent or
 * not public; nothing here claims a channel that has not been confirmed.
 */
export const PROVIDER_RESEARCH = Object.freeze({
  easypass: { officialPublicApi: false, partnerProgram: 'private (bank partners only)', ownerChannels: ['EXAT Portal app', 'thaieasypass.com member site', 'Call 1543'], publicOpenData: 'fee tables / service locations only (data.go.th, datagov.mot.go.th) — no account data' },
  mpass: { officialPublicApi: false, partnerProgram: 'none published', ownerChannels: ['M-Pass app', 'thaim-pass.com', 'Call 1586'], publicOpenData: 'motorway fee tables only' },
  mflow: { officialPublicApi: false, partnerProgram: 'none published', ownerChannels: ['mflowthai.com plate lookup', 'M-Flow app', 'LINE @mflowthai', 'Call 1586 press 1'], publicOpenData: 'none for plate data' },
});

const OFFERED = {
  easypass: [Channel.OFFICIAL_API, Channel.AUTHORIZED_ACCOUNT, Channel.STATEMENT_IMPORT, Channel.MANUAL_ENTRY, Channel.MOCK],
  mpass: [Channel.OFFICIAL_API, Channel.AUTHORIZED_ACCOUNT, Channel.STATEMENT_IMPORT, Channel.MANUAL_ENTRY, Channel.MOCK],
  mflow: [Channel.OFFICIAL_API, Channel.AUTHORIZED_ACCOUNT, Channel.MANUAL_ENTRY, Channel.MOCK], // no statement export known
};

const isObuRef = (ref) => /^obu/i.test(String(ref ?? ''));

class TollProvider {
  constructor({ adapter, dataTypes, channelDataTypes, officialSignInUrl, refreshPolicy }) {
    this.adapter = adapter;
    this.id = adapter.id;
    this.displayName = adapter.displayName;
    this.displayNameTh = adapter.displayNameTh;
    this.dataTypes = Object.freeze([...dataTypes]);
    this.channelDataTypes = channelDataTypes;
    this.officialSignInUrl = officialSignInUrl;
    // Auto refresh plan — the host decides whether to schedule it; the engine never starts timers.
    this.refreshPolicy = Object.freeze({ minIntervalMinutes: 360, maxPerDay: 4, ...refreshPolicy });
    this.research = PROVIDER_RESEARCH[this.id];
  }

  /** State of each channel for this host/environment. */
  channels({ authorizations = null, dataMode = 'dev', now = Date.now(), hasBridge = false } = {}) {
    return Object.values(Channel).map((ch) => {
      const offered = OFFERED[this.id].includes(ch);
      let state = ChannelState.AVAILABLE;
      let reason = null;
      if (!offered) [state, reason] = [ChannelState.NOT_OFFERED, 'provider has no such channel'];
      else if (ch === Channel.MOCK && dataMode === 'live') [state, reason] = [ChannelState.DISABLED_IN_MODE, 'mock data is refused in live mode'];
      else if ((ch === Channel.OFFICIAL_API || ch === Channel.AUTHORIZED_ACCOUNT) && dataMode === 'mock') [state, reason] = [ChannelState.DISABLED_IN_MODE, 'real accounts are refused in mock mode'];
      else if (ch === Channel.OFFICIAL_API || ch === Channel.AUTHORIZED_ACCOUNT) {
        const r = checkAuthorization(authorizations?.get?.(this.id, ch) ?? null, { providerId: this.id, channel: ch, now });
        if (!r.ok) [state, reason] = [ChannelState.NEEDS_PROVIDER_PERMISSION, r.reason];
        else if (ch === Channel.AUTHORIZED_ACCOUNT && !hasBridge) [state, reason] = [ChannelState.NEEDS_PROVIDER_PERMISSION, 'no account bridge on this platform'];
      } else if (ch === Channel.STATEMENT_IMPORT && !this.adapter.capabilities.statementImport) [state, reason] = [ChannelState.NOT_OFFERED, 'no statement export'];
      return { channel: ch, state, reason, isLive: ch === Channel.OFFICIAL_API || ch === Channel.AUTHORIZED_ACCOUNT, dataTypes: [...(this.channelDataTypes[ch] ?? [])] };
    });
  }

  /**
   * Choose a connector for this provider. Anything not authorized falls back to UnavailableConnector,
   * so a misconfigured provider can never break the others.
   */
  createConnector({ channel, authorizations = null, partnerConfig = null, transport = null, bridge = null, dataMode = 'dev', now = () => Date.now() } = {}) {
    if (dataMode === 'mock' || channel === Channel.MOCK) {
      if (dataMode === 'live') throw new ProviderError(ProviderErrorCode.MODE_VIOLATION, 'Mock connector not allowed in live mode');
      return new MockConnector({ providerId: this.id });
    }
    const unavailable = (reason) => new UnavailableConnector({ providerId: this.id, reason: `${this.displayName}: ${reason}`, alternatives: this.channels({ dataMode }).filter((c) => !c.isLive && c.state === ChannelState.AVAILABLE && c.channel !== Channel.MOCK).map((c) => c.channel) });
    if (channel === Channel.OFFICIAL_API) {
      const r = checkAuthorization(authorizations?.get?.(this.id, channel) ?? null, { providerId: this.id, channel, now: now() });
      if (!r.ok) return unavailable(r.reason);
      if (!partnerConfig || !transport) return unavailable('official API configuration not installed');
      return new PartnerApiConnector({ ...partnerConfig, providerId: this.id, now }, transport);
    }
    if (channel === Channel.AUTHORIZED_ACCOUNT) {
      const auth = authorizations?.get?.(this.id, channel) ?? null;
      const r = checkAuthorization(auth, { providerId: this.id, channel, now: now() });
      if (!r.ok) return unavailable(r.reason);
      if (!bridge) return unavailable('no account bridge on this platform');
      return new AuthorizedAccountConnector({ provider: this, authorization: auth, bridge, now });
    }
    return unavailable('only statement import / manual entry are available');
  }

  describe(opts) {
    return { provider: this.id, displayName: this.displayName, displayNameTh: this.displayNameTh, dataTypes: [...this.dataTypes], channels: this.channels(opts), refreshPolicy: { ...this.refreshPolicy }, research: { ...this.research } };
  }

  // ---------- normalization helpers ----------
  _baseSnapshot(raw) {
    if (!raw || typeof raw !== 'object') throw new ProviderError(ProviderErrorCode.INVALID_RESPONSE, `${this.displayName}: empty export`);
    return { providerUpdatedAt: raw.updatedAt ?? raw.providerUpdatedAt ?? null, cards: [], transactions: [], outstanding: [], payments: [] };
  }
  _num(v) {
    if (v == null || v === '') return null;
    const n = typeof v === 'number' ? v : Number(String(v).replace(/[,\s฿]|บาท/g, ''));
    return Number.isFinite(n) ? n : NaN; // NaN is rejected by validateSnapshot
  }
}

/** Prepaid card / OBU providers (Easy Pass, M-Pass) share one export shape. */
class PrepaidProvider extends TollProvider {
  normalizeSnapshot(raw) {
    const snap = this._baseSnapshot(raw);
    for (const c of raw.cards ?? []) {
      const ref = String(c.cardNo ?? c.serial ?? c.obuNo ?? c.cardRef ?? '').trim();
      const digits = normalizeCardNumber(ref) || ref;
      const kind = c.kind === 'obu' || c.obuNo || isObuRef(ref) ? 'obu' : 'smartcard';
      snap.cards.push({ cardRef: digits, maskedNumber: digits, kind, plate: c.plate ? normalizePlate(c.plate) : null, balanceTHB: this._num(c.balance ?? c.balanceTHB), balanceAsOf: c.balanceAsOf ?? c.updatedAt ?? snap.providerUpdatedAt });
    }
    for (const t of raw.transactions ?? []) {
      const type = /top|เติม/i.test(t.type ?? '') ? 'topup' : /adj|ปรับ/i.test(t.type ?? '') ? 'adjustment' : 'toll';
      const ref = t.cardNo ?? t.serial ?? t.obuNo ?? t.cardRef;
      snap.transactions.push({ txId: t.txId ?? t.id ?? t.ref, cardRef: ref ? normalizeCardNumber(ref) || String(ref) : null, plate: t.plate ? normalizePlate(t.plate) : null, type, occurredAt: t.occurredAt ?? t.datetime, plazaName: t.plaza ?? t.plazaName ?? null, route: t.route ?? null, amountTHB: this._num(t.amount ?? t.amountTHB), balanceAfterTHB: this._num(t.balanceAfter ?? t.balanceAfterTHB) });
    }
    return snap;
  }
}

export class EasyPassProvider extends PrepaidProvider {
  constructor() {
    super({
      adapter: easyPassAdapter,
      dataTypes: [DataType.BALANCE, DataType.CARDS, DataType.OBU, DataType.TOLL_HISTORY, DataType.TOPUP_HISTORY, DataType.LAST_UPDATED, DataType.LOW_BALANCE_ALERT],
      channelDataTypes: {
        [Channel.OFFICIAL_API]: ['balance', 'cards', 'obu', 'toll-history', 'topup-history', 'last-updated'],
        [Channel.AUTHORIZED_ACCOUNT]: ['balance', 'cards', 'obu', 'toll-history', 'topup-history', 'last-updated'],
        [Channel.STATEMENT_IMPORT]: ['toll-history', 'topup-history', 'balance (latest row)'],
        [Channel.MANUAL_ENTRY]: ['balance', 'cards', 'toll-history', 'topup-history'],
        [Channel.MOCK]: ['all (simulated)'],
      },
      officialSignInUrl: 'https://www.thaieasypass.com/',
      refreshPolicy: { minIntervalMinutes: 360, maxPerDay: 4 },
    });
  }
}

export class MPassProvider extends PrepaidProvider {
  constructor() {
    super({
      adapter: mPassAdapter,
      dataTypes: [DataType.BALANCE, DataType.CARDS, DataType.OBU, DataType.TOLL_HISTORY, DataType.TOPUP_HISTORY, DataType.LAST_UPDATED, DataType.LOW_BALANCE_ALERT],
      channelDataTypes: {
        [Channel.OFFICIAL_API]: ['balance', 'cards', 'obu', 'toll-history', 'topup-history', 'last-updated'],
        [Channel.AUTHORIZED_ACCOUNT]: ['balance', 'cards', 'obu', 'toll-history', 'topup-history', 'last-updated'],
        [Channel.STATEMENT_IMPORT]: ['toll-history', 'topup-history', 'balance (latest row)'],
        [Channel.MANUAL_ENTRY]: ['balance', 'cards', 'toll-history', 'topup-history'],
        [Channel.MOCK]: ['all (simulated)'],
      },
      officialSignInUrl: 'https://www.thaim-pass.com/',
      refreshPolicy: { minIntervalMinutes: 360, maxPerDay: 4 },
    });
  }
}

export class MFlowProvider extends TollProvider {
  constructor({ adapter = mFlowAdapter } = {}) {
    super({
      adapter,
      dataTypes: [DataType.MULTI_PLATE, DataType.OUTSTANDING, DataType.TOLL_HISTORY, DataType.PAYMENT_HISTORY, DataType.DUE_DATE, DataType.DUE_ALERTS, DataType.LAST_UPDATED],
      channelDataTypes: {
        [Channel.OFFICIAL_API]: ['outstanding', 'toll-history', 'payment-history', 'due-date', 'multi-plate'],
        [Channel.AUTHORIZED_ACCOUNT]: ['outstanding', 'toll-history', 'payment-history', 'due-date', 'multi-plate'],
        [Channel.MANUAL_ENTRY]: ['outstanding', 'payment-history'],
        [Channel.MOCK]: ['all (simulated)'],
      },
      officialSignInUrl: 'https://www.mflowthai.com/',
      // M-Flow balances can appear ~1 day after the trip; frequent refresh adds nothing.
      refreshPolicy: { minIntervalMinutes: 720, maxPerDay: 2 },
    });
  }

  /** Export may be per plate: { plates:[{ plate, items:[...], payments:[...] }] } or flat lists. */
  normalizeSnapshot(raw) {
    const snap = this._baseSnapshot(raw);
    const groups = Array.isArray(raw.plates) ? raw.plates : [{ plate: null, items: raw.items ?? raw.outstanding ?? [], payments: raw.payments ?? [] }];
    for (const g of groups) {
      for (const o of g.items ?? []) {
        const plate = normalizePlate(o.plate ?? g.plate ?? '');
        const tripAt = o.tripAt ?? o.passedAt;
        let dueDate = o.dueDate ?? null;
        if (!dueDate && tripAt && !Number.isNaN(new Date(tripAt).getTime())) dueDate = new Date(new Date(toIso(tripAt)).getTime() + MFLOW_PAYMENT_WINDOW_DAYS * DAY_MS).toISOString();
        snap.outstanding.push({ billId: o.billId ?? o.id ?? null, plate, tripAt, plazaName: o.plaza ?? o.plazaName ?? null, amountTHB: this._num(o.amount ?? o.amountTHB), dueDate, status: /^\s*(paid|settled)\s*$|^ชำระแล้ว/i.test(o.status ?? '') ? 'paid' : 'unpaid' });
      }
      for (const p of g.payments ?? []) {
        snap.payments.push({ paymentId: p.paymentId ?? p.id, billIds: p.billIds ?? [], paidAt: p.paidAt, amountTHB: this._num(p.amount ?? p.amountTHB), channel: p.channel ?? 'provider' });
      }
    }
    return snap;
  }
}

/** One instance per provider. Providers never share mutable state. */
export function createPhase3Providers({ mflowAdapter } = {}) {
  return { easypass: new EasyPassProvider(), mpass: new MPassProvider(), mflow: new MFlowProvider(mflowAdapter ? { adapter: mflowAdapter } : {}) };
}
