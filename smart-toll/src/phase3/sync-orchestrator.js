// Phase 3 — Sync Orchestrator: per-provider isolation, circuit breaker, refresh plan, offline view.
//
// - Each provider is synced inside its own try/catch: an exception (even a non-TollError bug in one
//   connector) is converted into that provider's failure and never stops the others.
// - Circuit breaker per provider: after `threshold` consecutive failed runs the provider is skipped
//   until `cooldownMinutes` pass (protects the provider and the device; no hammering).
// - Refresh plan respects each provider's refreshPolicy (min interval, max per day). The engine never
//   starts timers; a host scheduler may call planRefresh() only after the owner approves auto refresh.
// - providerView(): last known data + data state (live / stale / offline-cache / mock / manual).

import { DataSource } from '../model.js';
import { ProviderErrorCode } from '../sync/errors.js';

export const DataState = Object.freeze({
  LIVE: 'live', // fresh data from an authorized provider channel
  STALE: 'stale', // last provider data is old
  OFFLINE_CACHE: 'offline-cache', // provider unreachable right now; showing the last saved data
  USER_PROVIDED: 'user-provided', // statement import / manual entry only
  MOCK: 'mock',
  NO_DATA: 'no-data',
});

export class SyncOrchestrator {
  /** @param {{engine:any, providers:Record<string,any>, threshold?:number, cooldownMinutes?:number}} o */
  constructor({ engine, providers, threshold = 3, cooldownMinutes = 30 }) {
    this.engine = engine;
    this.providers = providers;
    this.threshold = threshold;
    this.cooldownMs = cooldownMinutes * 60e3;
    this.breakers = new Map(); // provider -> { failures, openUntil }
    this.runs = []; // per-day run counter for maxPerDay: { provider, at }
  }

  #now() {
    return new Date(this.engine.clock()).getTime();
  }
  breaker(provider) {
    const b = this.breakers.get(provider) ?? { failures: 0, openUntil: null };
    const open = b.openUntil != null && this.#now() < b.openUntil;
    return { provider, failures: b.failures, open, openUntil: b.openUntil ? new Date(b.openUntil).toISOString() : null };
  }
  #record(provider, ok) {
    const b = this.breakers.get(provider) ?? { failures: 0, openUntil: null };
    if (ok) this.breakers.set(provider, { failures: 0, openUntil: null });
    else {
      const failures = b.failures + 1;
      this.breakers.set(provider, { failures, openUntil: failures >= this.threshold ? this.#now() + this.cooldownMs : b.openUntil });
    }
  }

  /** Sync one provider's accounts. Never throws. */
  async syncProvider(provider, { trigger = 'manual' } = {}) {
    const br = this.breaker(provider);
    if (br.open) return { provider, ok: false, skipped: 'circuit-open', breaker: br, accounts: [] };
    const accounts = [];
    let ok = true;
    for (const a of this.engine.listAccounts({ provider })) {
      let r;
      try {
        r = await this.engine.syncAccount(a.accountId, { trigger });
      } catch (e) {
        // A connector bug must not leak out of its provider.
        r = { ok: false, accountId: a.accountId, error: { code: ProviderErrorCode.PROVIDER_ERROR, message: 'Unexpected connector failure (isolated)', transient: false } };
      }
      accounts.push(r);
      if (!r.ok && !r.skipped) ok = false;
    }
    if (accounts.length) {
      this.#record(provider, ok);
      this.runs.push({ provider, at: this.#now() });
    }
    return { provider, ok, accounts, breaker: this.breaker(provider) };
  }

  /** Sync every provider independently (in parallel). */
  async syncAll(opts) {
    const ids = Object.keys(this.providers);
    const settled = await Promise.allSettled(ids.map((p) => this.syncProvider(p, opts)));
    return settled.map((s, i) => (s.status === 'fulfilled' ? s.value : { provider: ids[i], ok: false, error: { code: ProviderErrorCode.PROVIDER_ERROR, message: 'isolated failure' }, accounts: [] }));
  }

  /** Which providers a host scheduler MAY refresh now (plan only; executes nothing). */
  planRefresh() {
    const now = this.#now();
    const dayAgo = now - 864e5;
    this.runs = this.runs.filter((r) => r.at >= dayAgo);
    const plan = [];
    for (const [id, p] of Object.entries(this.providers)) {
      const br = this.breaker(id);
      const accounts = this.engine.listAccounts({ provider: id });
      if (!accounts.length) continue;
      const statuses = accounts.map((a) => this.engine.getSyncStatus(a.accountId));
      const live = statuses.filter((s) => s.isLive && s.connector.available !== false);
      if (!live.length) {
        plan.push({ provider: id, due: false, reason: 'no-live-channel' });
        continue;
      }
      if (br.open) {
        plan.push({ provider: id, due: false, reason: 'circuit-open', retryAt: br.openUntil });
        continue;
      }
      const todays = this.runs.filter((r) => r.provider === id).length;
      if (todays >= p.refreshPolicy.maxPerDay) {
        plan.push({ provider: id, due: false, reason: 'daily-limit' });
        continue;
      }
      const ages = live.map((s) => s.freshness.ageMinutes ?? Infinity);
      const due = Math.max(...ages) >= p.refreshPolicy.minIntervalMinutes;
      plan.push({ provider: id, due, reason: due ? 'interval' : 'fresh-enough', minIntervalMinutes: p.refreshPolicy.minIntervalMinutes });
    }
    return { executesNothing: true, plan };
  }

  /** What the UI should show for a provider right now, including offline / stale state. */
  providerView(provider) {
    const accounts = this.engine.listAccounts({ provider }).map((a) => {
      const st = this.engine.getSyncStatus(a.accountId);
      return { accountId: a.accountId, status: st, dataState: dataStateOf(this.engine, st) };
    });
    const order = [DataState.OFFLINE_CACHE, DataState.STALE, DataState.MOCK, DataState.USER_PROVIDED, DataState.LIVE, DataState.NO_DATA];
    const worst = accounts.map((a) => a.dataState).sort((x, y) => order.indexOf(x) - order.indexOf(y))[0] ?? DataState.NO_DATA;
    return { provider, dataState: worst, breaker: this.breaker(provider), accounts };
  }
}

export function dataStateOf(engine, st) {
  if (st.isMock || engine.dataMode === 'mock') return DataState.MOCK;
  if (!st.freshness.syncedAt) return DataState.NO_DATA;
  if (st.lastError?.transient && st.consecutiveFailures > 0) return DataState.OFFLINE_CACHE;
  if (st.freshness.level === 'stale') return DataState.STALE;
  if (['statement', 'manual', 'notification', 'email'].includes(st.freshness.method)) return DataState.USER_PROVIDED;
  return DataState.LIVE;
}

/** Human-readable provenance of one stored record. Mock data is never labelled as real. */
export function provenanceOf(record) {
  const src = record?.source ?? record?.balanceSource;
  const map = {
    [DataSource.API]: { label: 'ข้อมูลจากผู้ให้บริการ (ช่องทางที่ได้รับอนุญาต)', isReal: true, providerVerified: true },
    [DataSource.STATEMENT]: { label: 'นำเข้าจาก Statement ทางการ', isReal: true, providerVerified: false },
    [DataSource.MANUAL]: { label: 'ผู้ใช้กรอกเอง', isReal: true, providerVerified: false },
    [DataSource.MOCK]: { label: 'ข้อมูลจำลอง — ไม่ใช่ข้อมูลจริง', isReal: false, providerVerified: false },
    [DataSource.NOTIFICATION]: { label: 'จากการแจ้งเตือนของแอป/SMS ทางการ — รอยืนยันกับ Statement', isReal: true, providerVerified: false },
    [DataSource.EMAIL]: { label: 'จากอีเมลของผู้ให้บริการ — รอยืนยันกับ Statement', isReal: true, providerVerified: false },
    [DataSource.TRIP_INFERRED]: { label: 'คาดการณ์จาก Smart Trip — รอตรวจสอบ', isReal: false, providerVerified: false },
  };
  return { source: src ?? 'unknown', ...(map[src] ?? { label: 'ไม่ทราบที่มา', isReal: false, providerVerified: false }) };
}
