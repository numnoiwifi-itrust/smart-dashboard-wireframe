// Phase 4 — Smart Toll Synchronization Engine.
//
// Builds on the Phase 2 SyncManager (sessions, retry/backoff, secure storage) and Phase 3
// SyncOrchestrator (per-provider isolation, circuit breaker), and adds:
//   - connector selection + fallback via UniversalConnectorRegistry;
//   - owner-input channels (statement / PDF / notification / e-mail / companion) on the same path;
//   - a single DataStatus per provider: live | cached | imported | manual | mock | unavailable,
//     with last sync time, age and the source that produced the newest data;
//   - an auto-refresh PLAN only (the engine never starts timers or scheduled tasks).

import { DataStatus, DATA_STATUS_LABEL_TH, ConnectorKind } from './status.js';
import { provenanceOf } from '../phase3/sync-orchestrator.js';

const IMPORTED = new Set(['statement', 'notification', 'email']);

export class SmartTollSyncEngine {
  /**
   * @param {{engine:any, registry:import('./connectors.js').UniversalConnectorRegistry, orchestrator?:any,
   *          refreshPolicy?:Record<string,{minIntervalMinutes:number,maxPerDay:number}>, staleAfterMinutes?:Record<string,number>}} o
   */
  constructor({ engine, registry, orchestrator = null, refreshPolicy = {}, staleAfterMinutes = {} }) {
    this.engine = engine;
    this.registry = registry;
    this.orchestrator = orchestrator;
    this.refreshPolicy = { easypass: { minIntervalMinutes: 360, maxPerDay: 4 }, mpass: { minIntervalMinutes: 360, maxPerDay: 4 }, mflow: { minIntervalMinutes: 720, maxPerDay: 2 }, ...refreshPolicy };
    // owner-provided data is "current" for a day for prepaid balances, M-Flow needs fresher data (7-day rule)
    this.staleAfter = { easypass: 24 * 60, mpass: 24 * 60, mflow: 12 * 60, ...staleAfterMinutes };
    this.runs = [];
  }

  #now() {
    return new Date(this.engine.clock()).getTime();
  }

  /** Manual refresh of one provider: authorized pull channels in fallback order; never mock. */
  async manualRefresh(provider) {
    if (this.orchestrator?.breaker(provider)?.open) return { provider, ok: false, skipped: 'circuit-open', status: this.statusOf(provider) };
    let r;
    try {
      r = await this.registry.refresh(provider, { trigger: 'manual' });
    } catch {
      r = { provider, ok: false, attempts: [{ error: 'isolated failure' }] };
    }
    if (r.usedKind) this.runs.push({ provider, at: this.#now() });
    return { ...r, status: this.statusOf(provider) };
  }

  /** Refresh every provider in isolation. */
  async refreshAll() {
    const ids = this.registry.providers();
    const settled = await Promise.allSettled(ids.map((p) => this.manualRefresh(p)));
    return settled.map((s, i) => (s.status === 'fulfilled' ? s.value : { provider: ids[i], ok: false, error: 'isolated failure' }));
  }

  /** Which providers a host scheduler MAY refresh now (requires owner opt-in; plan only). */
  autoRefreshPlan() {
    const now = this.#now();
    this.runs = this.runs.filter((r) => r.at >= now - 864e5);
    return {
      executesNothing: true,
      plan: this.registry.providers().map((provider) => {
        const plan = this.registry.plan(provider);
        const pol = this.refreshPolicy[provider];
        if (!plan.primary) return { provider, due: false, reason: 'no-live-channel', ownerInputs: plan.ownerInputs };
        if (this.orchestrator?.breaker(provider)?.open) return { provider, due: false, reason: 'circuit-open' };
        if (this.runs.filter((r) => r.provider === provider).length >= pol.maxPerDay) return { provider, due: false, reason: 'daily-limit' };
        const st = this.statusOf(provider);
        const due = st.ageMinutes == null || st.ageMinutes >= pol.minIntervalMinutes;
        return { provider, due, reason: due ? 'interval' : 'fresh-enough', via: plan.primary, minIntervalMinutes: pol.minIntervalMinutes };
      }),
    };
  }

  /** Newest record (balance / transaction / outstanding) for a provider, with its source. */
  #newest(provider) {
    const pick = (coll, timeKey) => this.engine.store.list(coll, (r) => r.provider === provider).map((r) => ({ at: r[timeKey] ?? r.updatedAt ?? r.createdAt, source: r.source ?? r.balanceSource }));
    const all = [...pick('balances', 'recordedAt'), ...pick('transactions', 'createdAt'), ...pick('outstanding', 'createdAt')].filter((r) => r.at);
    return all.sort((a, b) => (a.at < b.at ? 1 : -1))[0] ?? null;
  }

  /** One DataStatus for the provider card in the UI. */
  statusOf(provider) {
    const accounts = this.engine.listAccounts({ provider });
    const statuses = accounts.map((a) => this.engine.getSyncStatus(a.accountId));
    const plan = this.registry.plan(provider);
    const newest = this.#newest(provider);
    const lastSyncAt = statuses.map((s) => s.freshness?.syncedAt).filter(Boolean).sort().pop() ?? null;
    const ageMinutes = lastSyncAt ? Math.max(0, Math.round((this.#now() - new Date(lastSyncAt).getTime()) / 60e3)) : null;
    let status;
    if (this.engine.dataMode === 'mock' || statuses.some((s) => s.isMock) || newest?.source === 'mock') status = DataStatus.MOCK;
    else if (!newest) status = DataStatus.UNAVAILABLE;
    else if (newest.source === 'api') {
      const failing = statuses.some((s) => s.lastError && s.consecutiveFailures > 0);
      status = failing || statuses.some((s) => s.freshness?.level === 'stale') ? DataStatus.CACHED : DataStatus.LIVE;
    } else if (IMPORTED.has(newest.source)) status = DataStatus.IMPORTED;
    else if (newest.source === 'manual') status = DataStatus.MANUAL;
    else status = DataStatus.IMPORTED;
    const stale = ageMinutes != null && ageMinutes > this.staleAfter[provider];
    return {
      provider,
      status,
      label: DATA_STATUS_LABEL_TH[status],
      stale: status !== DataStatus.LIVE && stale,
      lastSyncAt,
      ageMinutes,
      newestSource: newest?.source ?? null,
      provenance: newest ? provenanceOf({ source: newest.source }) : null,
      liveChannel: plan.primary,
      ownerInputs: plan.ownerInputs,
      accounts: statuses.map((s) => ({ accountId: s.accountId, connection: s.status, lastError: s.lastError?.code ?? null, sessionExpiresAt: s.sessionExpiresAt })),
    };
  }

  /** Records received from a paired phone (already opened by CompanionReceiver). */
  async ingestCompanion(opened) {
    const out = {};
    const byProvider = new Map();
    for (const r of opened.records) {
      if (!['easypass', 'mpass', 'mflow'].includes(r.provider)) continue;
      if (!byProvider.has(r.provider)) byProvider.set(r.provider, []);
      byProvider.get(r.provider).push(r);
    }
    for (const [provider, recs] of byProvider) {
      const c = this.registry.get(provider, ConnectorKind.NOTIFICATION);
      if (!c?.availability().available) {
        out[provider] = { skipped: c?.availability().reason ?? 'no notification connector' };
        continue;
      }
      out[provider] = await c.ingestor.ingestRecords(recs, { source: recs[0].channel === 'email' ? 'email' : 'notification' });
    }
    return out;
  }
}
