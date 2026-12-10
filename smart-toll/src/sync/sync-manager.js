// Sync Manager — account connection, manual sync, retry with backoff, session expiry,
// connection status and data freshness. It never starts timers: "auto sync" is only a
// plan (planAutoSync) that a future, owner-approved host scheduler could execute.

import { ConnectorKind } from './connectors.js';
import { ProviderError, ProviderErrorCode, isTransient, redact } from './errors.js';
import { DataSource, ErrorCode, SyncMethod, SyncResult, TollError } from '../model.js';

export const ConnectionStatus = Object.freeze({
  CONNECTED: 'connected',
  DISCONNECTED: 'disconnected',
  SYNCING: 'syncing',
  SESSION_EXPIRED: 'session-expired',
  STALE_DATA: 'stale-data',
  MOCK_DATA: 'mock-data',
  MANUAL_IMPORT: 'manual-import',
  PROVIDER_UNAVAILABLE: 'provider-unavailable',
});

export const Freshness = Object.freeze({ FRESH: 'fresh', AGING: 'aging', STALE: 'stale', NEVER: 'never' });

export const DEFAULT_SYNC_POLICY = Object.freeze({
  maxAttempts: 3,
  baseDelayMs: 2000,
  factor: 2,
  maxDelayMs: 5 * 60 * 1000,
  autoSyncEnabled: false, // Phase 2: background scheduler NOT allowed
  autoSyncIntervalMinutes: 6 * 60,
  freshHours: 24,
});

export function backoffDelay(attempt, policy = DEFAULT_SYNC_POLICY, retryAfterMs = null) {
  const d = Math.min(policy.maxDelayMs, policy.baseDelayMs * policy.factor ** Math.max(0, attempt - 1));
  return retryAfterMs != null ? Math.max(d, retryAfterMs) : d;
}

const sessionKey = (accountId) => `session:${accountId}`;

export class SyncManager {
  /**
   * @param {{engine:any, providerManager:any, secretStore:any, clock:()=>string,
   *          sleep?:(ms:number)=>Promise<void>, policy?:object}} o
   *  sleep: host-provided wait used for in-call retries. When absent, a transient failure is
   *         returned with nextRetryAt and NOT retried automatically (no timers inside the engine).
   */
  constructor({ engine, providerManager, secretStore, clock, sleep = null, policy = {} }) {
    this.engine = engine;
    this.pm = providerManager;
    this.secrets = secretStore;
    this.clock = clock;
    this.sleep = sleep;
    this.policy = { ...DEFAULT_SYNC_POLICY, ...policy, autoSyncEnabled: false };
    this.inFlight = new Set();
  }

  // ---------- connection records (non-secret, persisted in the Toll Store) ----------
  #conn(accountId) {
    return this.engine.store.get('connections', accountId);
  }
  #putConn(accountId, patch) {
    const acc = this.engine.getAccount(accountId);
    const prev = this.#conn(accountId) ?? { accountId, provider: acc.provider, state: 'disconnected', consecutiveFailures: 0, lastError: null, nextRetryAt: null, connectedAt: null, sessionExpiresAt: null };
    const next = { ...prev, ...patch, connectorKind: this.pm.connector(acc.provider).kind, updatedAt: this.clock() };
    this.engine.store.put('connections', accountId, next);
    return next;
  }

  // ---------- connect / disconnect ----------
  /** Step 1. For partner APIs returns { step:'redirect', url } for the OWNER to open. */
  async beginConnect(accountId, opts = {}) {
    const acc = this.engine.getAccount(accountId);
    const c = this.pm.connector(acc.provider);
    try {
      const r = await c.beginConnect({ accountId, ...opts });
      this.#putConn(accountId, { state: 'connecting' });
      await this.engine.save();
      return r;
    } catch (e) {
      await this.#fail(accountId, e, 'connect');
      throw e;
    }
  }

  /** Step 2. Receives the provider callback (code/state) — never a password or OTP. */
  async completeConnect(accountId, callback = {}) {
    const acc = this.engine.getAccount(accountId);
    const c = this.pm.connector(acc.provider);
    if ('password' in callback || 'otp' in callback || 'pin' in callback) {
      throw new TollError(ErrorCode.VALIDATION, 'Dash X never accepts provider passwords/OTP; the owner enters them on the provider page');
    }
    try {
      const { session, externalAccountRef } = await c.completeConnect({ accountId, ...callback });
      await this.secrets.set(sessionKey(accountId), session);
      this.#putConn(accountId, { state: 'connected', connectedAt: this.clock(), sessionExpiresAt: session.expiresAt ? new Date(session.expiresAt).toISOString() : null, externalAccountRef: externalAccountRef ?? null, lastError: null, consecutiveFailures: 0, nextRetryAt: null, isLive: !!c.isLive });
      await this.engine.save();
      this.engine.emit('connection:changed', this.getStatus(accountId));
      return this.getStatus(accountId);
    } catch (e) {
      await this.#fail(accountId, e, 'connect');
      throw e;
    }
  }

  async disconnect(accountId) {
    const acc = this.engine.getAccount(accountId);
    const session = await this.secrets.get(sessionKey(accountId));
    try {
      await this.pm.connector(acc.provider).disconnect({ session });
    } finally {
      await this.secrets.delete(sessionKey(accountId));
      this.#putConn(accountId, { state: 'disconnected', sessionExpiresAt: null, nextRetryAt: null });
      await this.engine.save();
      this.engine.emit('connection:changed', this.getStatus(accountId));
    }
  }

  // ---------- manual sync ----------
  /** @returns {Promise<SyncOutcome>} never throws for provider errors; returns { ok:false, error } */
  async syncAccount(accountId, { trigger = 'manual' } = {}) {
    const acc = this.engine.getAccount(accountId);
    if (!this.pm.isEnabled(acc.provider)) return { ok: false, accountId, skipped: 'provider-disabled', status: this.getStatus(accountId) };
    if (this.inFlight.has(accountId)) return { ok: false, accountId, skipped: 'already-syncing', status: this.getStatus(accountId) };
    const c = this.pm.connector(acc.provider);
    this.inFlight.add(accountId);
    const prevState = this.#conn(accountId)?.state ?? 'disconnected';
    this.#putConn(accountId, { state: 'syncing', lastSyncTrigger: trigger });
    this.engine.emit('connection:changed', this.getStatus(accountId));
    let attempts = 0;
    try {
      if (c.kind === ConnectorKind.UNAVAILABLE) await c.fetchSnapshot(); // throws PROVIDER_UNAVAILABLE

      let session = c.kind === ConnectorKind.MOCK ? { mock: true } : await this.secrets.get(sessionKey(accountId));
      if (!session) throw new ProviderError(ProviderErrorCode.SESSION_EXPIRED, 'Not connected; owner must connect the account first');
      if (session.expiresAt && new Date(this.clock()).getTime() >= session.expiresAt) session = await this.#refresh(accountId, c, session);

      let snapshot;
      let refreshed = false;
      for (;;) {
        attempts++;
        try {
          snapshot = await c.fetchSnapshot({ session, since: null });
          break;
        } catch (e) {
          if (e.code === ProviderErrorCode.SESSION_EXPIRED && !refreshed && c.kind === ConnectorKind.PARTNER_API) {
            refreshed = true;
            session = await this.#refresh(accountId, c, session);
            continue;
          }
          if (isTransient(e) && attempts < this.policy.maxAttempts && this.sleep) {
            await this.sleep(backoffDelay(attempts, this.policy, e.retryAfterMs));
            continue;
          }
          throw e;
        }
      }

      if (c.kind !== ConnectorKind.MOCK) validateSnapshot(snapshot); // all-or-nothing: bad data never reaches the store
      const counts = c.kind === ConnectorKind.MOCK ? await this.engine.syncMock({ accountId }) : await this.#apply(acc, snapshot);
      this.#putConn(accountId, { state: 'connected', lastError: null, consecutiveFailures: 0, nextRetryAt: null, lastSuccessAt: this.clock(), providerUpdatedAt: snapshot.providerUpdatedAt ?? null });
      await this.engine.save();
      const outcome = { ok: true, accountId, attempts, counts, status: this.getStatus(accountId) };
      this.engine.emit('sync:completed', outcome);
      return outcome;
    } catch (e) {
      if (!(e instanceof TollError)) throw e;
      const conn = await this.#fail(accountId, e, 'sync', prevState);
      const outcome = { ok: false, accountId, attempts, error: { code: e.code, message: e.message, transient: !!e.transient }, nextRetryAt: conn.nextRetryAt, status: this.getStatus(accountId) };
      this.engine.emit('sync:failed', outcome);
      return outcome;
    } finally {
      this.inFlight.delete(accountId);
    }
  }

  async syncAll({ provider } = {}) {
    const out = [];
    for (const a of this.engine.listAccounts({ provider })) out.push(await this.syncAccount(a.accountId));
    return out;
  }

  async #refresh(accountId, c, session) {
    try {
      const next = await c.refresh({ session });
      await this.secrets.set(sessionKey(accountId), next);
      this.#putConn(accountId, { sessionExpiresAt: next.expiresAt ? new Date(next.expiresAt).toISOString() : null });
      return next;
    } catch (e) {
      await this.secrets.delete(sessionKey(accountId));
      throw e.code === ProviderErrorCode.SESSION_EXPIRED ? e : new ProviderError(ProviderErrorCode.SESSION_EXPIRED, `Session refresh failed: ${e.message}`);
    }
  }

  async #fail(accountId, e, phase, prevState = 'disconnected') {
    const prev = this.#conn(accountId);
    const failures = (prev?.consecutiveFailures ?? 0) + 1;
    let state = prevState === 'syncing' ? 'disconnected' : prevState;
    if (e.code === ProviderErrorCode.SESSION_EXPIRED) state = 'session-expired';
    else if (e.code === ProviderErrorCode.AUTH_FAILED) state = 'disconnected';
    else if (e.code === ProviderErrorCode.PROVIDER_UNAVAILABLE) state = 'unavailable';
    else if (isTransient(e) && (prevState === 'connected' || prevState === 'syncing')) state = 'connected';
    const nextRetryAt = isTransient(e) ? new Date(new Date(this.clock()).getTime() + backoffDelay(failures, this.policy, e.retryAfterMs)).toISOString() : null;
    const conn = this.#putConn(accountId, { state, consecutiveFailures: failures, nextRetryAt, lastError: { code: e.code, message: redact(e.message), phase, at: this.clock(), transient: !!e.transient } });
    const acc = this.engine.getAccount(accountId);
    this.engine.recordSyncAttempt(acc.provider, accountId, SyncMethod.API, SyncResult.ERROR, { code: e.code });
    await this.engine.save();
    return conn;
  }

  // ---------- apply a partner snapshot (read-only data into the Toll Store) ----------
  async #apply(acc, snap) {
    const e = this.engine;
    const counts = { cards: 0, balances: 0, inserted: 0, duplicates: 0, merged: 0, outstanding: 0, payments: 0, unlinkedPlates: [] };
    const cardMap = new Map();
    for (const c of snap.cards ?? []) {
      const card = await e.upsertExternalCard({ accountId: acc.accountId, externalRef: c.cardRef, maskedNumber: c.maskedNumber, kind: c.kind ?? 'smartcard' });
      cardMap.set(c.cardRef, card.cardId);
      counts.cards++;
      if (c.plate) {
        const v = e.findVehicleByPlateSafe(c.plate);
        if (v) await e.linkVehicle({ vehicleId: v.vehicleId, accountId: acc.accountId, cardId: card.cardId });
        else counts.unlinkedPlates.push(c.plate);
      }
      if (c.balanceTHB != null) {
        await e.recordBalance({ cardId: card.cardId, amountTHB: c.balanceTHB, asOf: c.balanceAsOf ?? snap.providerUpdatedAt ?? this.clock(), source: DataSource.API }, { commit: false });
        counts.balances++;
      }
    }
    for (const t of snap.transactions ?? []) {
      const r = await e.addTransaction(
        { provider: acc.provider, accountId: acc.accountId, cardId: t.cardRef ? cardMap.get(t.cardRef) ?? null : null, plate: t.plate ?? null, type: t.type ?? 'toll', occurredAt: t.occurredAt, plazaName: t.plazaName, route: t.route ?? null, amountTHB: t.amountTHB, providerTxId: t.txId, balanceAfterTHB: t.balanceAfterTHB ?? null },
        { source: DataSource.API, commit: false },
      );
      counts[r.status === 'inserted' ? 'inserted' : r.status === 'merged' ? 'merged' : 'duplicates']++;
    }
    for (const o of snap.outstanding ?? []) {
      const r = await e.addOutstanding({ provider: acc.provider, accountId: acc.accountId, plate: o.plate, tripAt: o.tripAt, plazaName: o.plazaName, amountTHB: o.amountTHB, dueDate: o.dueDate, status: o.status === 'paid' ? 'paid' : 'unpaid', source: DataSource.API, providerBillId: o.billId ?? null }, { commit: false });
      if (r.status === 'inserted') counts.outstanding++;
    }
    for (const p of snap.payments ?? []) {
      if (await e.applyProviderPayment({ accountId: acc.accountId, ...p })) counts.payments++;
    }
    e.recordSyncAttempt(acc.provider, acc.accountId, SyncMethod.API, SyncResult.OK, counts);
    return counts;
  }

  // ---------- status / freshness ----------
  freshness(accountId, now = this.clock()) {
    const acc = this.engine.getAccount(accountId);
    const ls = this.engine.getLastSync(acc.provider, accountId);
    if (!ls?.syncedAt) return { level: Freshness.NEVER, syncedAt: null, ageMinutes: null };
    const ageMin = Math.max(0, Math.floor((new Date(now) - new Date(ls.syncedAt)) / 60000));
    const staleDays = this.engine.getSettings().staleSyncDays;
    const level = ageMin >= staleDays * 1440 ? Freshness.STALE : ageMin >= this.policy.freshHours * 60 ? Freshness.AGING : Freshness.FRESH;
    return { level, syncedAt: ls.syncedAt, ageMinutes: ageMin, method: ls.method };
  }

  getStatus(accountId, now = this.clock()) {
    const acc = this.engine.getAccount(accountId);
    const c = this.pm.connector(acc.provider);
    const conn = this.#conn(accountId);
    const fresh = this.freshness(accountId, now);
    let status;
    if (conn?.state === 'syncing') status = ConnectionStatus.SYNCING;
    else if (this.engine.dataMode === 'mock' || c.kind === ConnectorKind.MOCK) status = ConnectionStatus.MOCK_DATA;
    else if (conn?.state === 'session-expired') status = ConnectionStatus.SESSION_EXPIRED;
    else if (c.kind === ConnectorKind.UNAVAILABLE) {
      if (fresh.level === Freshness.NEVER || !['statement', 'manual'].includes(fresh.method)) status = ConnectionStatus.PROVIDER_UNAVAILABLE;
      else status = fresh.level === Freshness.STALE ? ConnectionStatus.STALE_DATA : ConnectionStatus.MANUAL_IMPORT;
    } else if (!conn || conn.state === 'disconnected' || conn.state === 'connecting') status = ConnectionStatus.DISCONNECTED;
    else if (conn.lastError?.transient && conn.consecutiveFailures > 0) status = ConnectionStatus.PROVIDER_UNAVAILABLE;
    else if (fresh.level === Freshness.STALE) status = ConnectionStatus.STALE_DATA;
    else status = ConnectionStatus.CONNECTED;
    return {
      accountId,
      provider: acc.provider,
      status,
      isLive: !!c.isLive && this.engine.dataMode !== 'mock',
      isMock: status === ConnectionStatus.MOCK_DATA,
      connector: c.describe(),
      freshness: fresh,
      lastError: conn?.lastError ?? null,
      consecutiveFailures: conn?.consecutiveFailures ?? 0,
      nextRetryAt: conn?.nextRetryAt ?? null,
      sessionExpiresAt: conn?.sessionExpiresAt ?? null,
      connectedAt: conn?.connectedAt ?? null,
    };
  }

  listStatuses(now) {
    return this.engine.listAccounts().map((a) => this.getStatus(a.accountId, now));
  }

  /** Auto Sync ARCHITECTURE only: which accounts a scheduler would sync now. Never executes. */
  planAutoSync(now = this.clock()) {
    const nowMs = new Date(now).getTime();
    const due = [];
    for (const s of this.listStatuses(now)) {
      if (!this.pm.isEnabled(s.provider)) continue;
      if (![ConnectionStatus.CONNECTED, ConnectionStatus.STALE_DATA, ConnectionStatus.MOCK_DATA, ConnectionStatus.PROVIDER_UNAVAILABLE].includes(s.status)) continue;
      if (s.connector.kind === ConnectorKind.UNAVAILABLE) continue;
      if (s.nextRetryAt && new Date(s.nextRetryAt).getTime() > nowMs) continue;
      const age = s.freshness.ageMinutes;
      if (age == null || age >= this.policy.autoSyncIntervalMinutes || s.nextRetryAt) due.push({ accountId: s.accountId, provider: s.provider, reason: s.nextRetryAt ? 'retry' : age == null ? 'never-synced' : 'interval' });
    }
    return { autoSyncEnabled: this.policy.autoSyncEnabled, intervalMinutes: this.policy.autoSyncIntervalMinutes, due };
  }
}

/** Reject a provider snapshot that would put invalid data into the store. */
export function validateSnapshot(snap) {
  const bad = (msg) => {
    throw new ProviderError(ProviderErrorCode.INVALID_RESPONSE, `Invalid provider data: ${msg}`);
  };
  const isDate = (v) => typeof v === 'string' && !Number.isNaN(new Date(v).getTime());
  const isAmt = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 1e7;
  for (const [i, c] of (snap.cards ?? []).entries()) {
    if (!c.cardRef) bad(`cards[${i}].cardRef missing`);
    if (c.balanceTHB != null && !(typeof c.balanceTHB === 'number' && Number.isFinite(c.balanceTHB))) bad(`cards[${i}].balanceTHB`);
    if (c.balanceAsOf != null && !isDate(c.balanceAsOf)) bad(`cards[${i}].balanceAsOf`);
  }
  for (const [i, t] of (snap.transactions ?? []).entries()) {
    if (!t.txId) bad(`transactions[${i}].txId missing`);
    if (!isDate(t.occurredAt)) bad(`transactions[${i}].occurredAt`);
    if (!isAmt(t.amountTHB)) bad(`transactions[${i}].amountTHB`);
    if (t.type && !['toll', 'topup', 'payment', 'adjustment'].includes(t.type)) bad(`transactions[${i}].type`);
    if (!t.cardRef && !t.plate) bad(`transactions[${i}] needs cardRef or plate`);
  }
  for (const [i, o] of (snap.outstanding ?? []).entries()) {
    if (!o.plate || !isDate(o.tripAt)) bad(`outstanding[${i}] plate/tripAt`);
    if (o.amountTHB != null && !isAmt(o.amountTHB)) bad(`outstanding[${i}].amountTHB`);
    if (o.dueDate != null && !isDate(o.dueDate)) bad(`outstanding[${i}].dueDate`);
  }
  for (const [i, p] of (snap.payments ?? []).entries()) {
    if (!p.paymentId || !isDate(p.paidAt) || !isAmt(p.amountTHB)) bad(`payments[${i}]`);
  }
  return true;
}
