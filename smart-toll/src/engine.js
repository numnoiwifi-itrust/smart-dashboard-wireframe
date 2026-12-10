// Dash X Universal Toll Engine — Phase 1 PoC core.
// Read-only toward providers: no payments, no top-ups, no provider credentials, no network.

import {
  DataSource, ErrorCode, OutstandingStatus, Provider, SyncMethod, SyncResult, TxType,
  SOURCE_RANK, APPROX_TIME_SOURCES, NEAR_MATCH_WINDOW_MS,
  assertEnum, assertNonNegative, assertProvider, fail, fnv1a64, fromSatang, maskCardNumber,
  newId, normAmount, normalizeCardNumber, normalizePlate, normalizePlaza, periodKey, toIso, toSatang,
} from './model.js';
import { computeDedupKey, dedupKeyForOutstanding } from './dedup.js';
import { TollStore } from './store.js';
import { defaultRegistry, MockProvider, ManualProvider } from './providers/index.js';
import { parseStatement } from './importer/statement-importer.js';
import { evaluateRules, latestBalances, effectiveStatus } from './alerts/alert-engine.js';
import { matchTollsToTrips, toExpense } from './integrations/index.js';
import { ProviderManager } from './core/provider-manager.js';
import { SyncManager } from './sync/sync-manager.js';
import { MemorySecretStore } from './sync/secret-store.js';
import { ProviderError, ProviderErrorCode } from './sync/errors.js';
import { defaultNotificationSettings, mergeNotificationSettings, lowBalanceThreshold, isAllowed, toPwaNotice } from './notifications/settings.js';
import { buildExpenseReport, isSpend } from './expenses/expense-report.js';
import { reconcileTollsWithTrips, MatchStatus } from './trips/trip-matcher.js';
import { toPwaExpense } from './integrations/pwa-compat.js';

/** dev: Phase 1 behaviour (mock + real may coexist, every record tagged by source).
 *  live: mock data refused. mock: everything is simulated and stored under a separate key. */
export const DataMode = Object.freeze({ DEV: 'dev', LIVE: 'live', MOCK: 'mock' });

/** Phase 4: "ด่านบางนา 3" ~ "บางนา 3 (ทางออก 2)" — providers name the same plaza differently per channel. */
function plazaCompatible(a, b) {
  const core = (x) => String(x).normalize('NFC').toLowerCase().replace(/\([^)]*\)/g, '').replace(/^\s*ด่าน(?:ฯ)?/, '').replace(/\s+/g, '');
  const [x, y] = [core(a), core(b)];
  return !!x && !!y && (x === y || x.includes(y) || y.includes(x));
}

export const ENGINE_VERSION = '0.4.0-phase4';
export const API_VERSION = '1.0'; // getDashboard() default shape (Phase 1)
export const API_VERSION_V2 = '2.0'; // getDashboard({ apiVersion: '2.0' })

export class TollEngine {
  /**
   * @param {{storage?:object, store?:TollStore, registry?:import('./providers/base.js').ProviderRegistry,
   *          mock?:MockProvider, clock?:()=>string, autosave?:boolean,
   *          notificationCenter?:import('./integrations/index.js').NotificationCenterPort}} opts
   */
  constructor(opts = {}) {
    this.dataMode = opts.dataMode ?? DataMode.DEV;
    if (!Object.values(DataMode).includes(this.dataMode)) fail(ErrorCode.VALIDATION, `Unknown dataMode: ${this.dataMode}`);
    // Mock and live never share a storage key.
    this.store = opts.store ?? new TollStore({ storage: opts.storage, key: this.dataMode === DataMode.MOCK ? 'state.mock.v1' : 'state.v1' });
    this.registry = opts.registry ?? defaultRegistry();
    this.mock = opts.mock ?? new MockProvider();
    this.clock = opts.clock ?? (() => new Date().toISOString());
    this.autosave = opts.autosave ?? true;
    this.notificationCenter = opts.notificationCenter ?? null;
    this.listeners = new Map();
    this.index = { tx: new Map(), txContent: new Map(), outstanding: new Map(), cardFp: new Map() };
    /** Manual Provider facade (user-entered data for any provider). */
    this.manual = new ManualProvider(this);
    this.providerManager = new ProviderManager({ registry: this.registry, dataMode: this.dataMode });
    this.secretStore = opts.secretStore ?? new MemorySecretStore();
    this.syncManager = new SyncManager({ engine: this, providerManager: this.providerManager, secretStore: this.secretStore, clock: this.clock, sleep: opts.sleep ?? null, policy: opts.syncPolicy ?? {} });
  }

  /** Data-mode guard: mock data never enters a live store, real data never enters a mock store. */
  #guardSource(source) {
    if (this.dataMode === DataMode.LIVE && source === DataSource.MOCK) throw new ProviderError(ProviderErrorCode.MODE_VIOLATION, 'Mock data is not allowed in live mode');
    if (this.dataMode === DataMode.MOCK && [DataSource.API, DataSource.NOTIFICATION, DataSource.EMAIL].includes(source)) throw new ProviderError(ProviderErrorCode.MODE_VIOLATION, 'Provider (live) data is not allowed in mock mode');
  }
  emit(event, payload) {
    this.#emit(event, payload);
  }

  // ---------------- lifecycle ----------------
  async load() {
    await this.store.load();
    this.state.settings.notifications ??= defaultNotificationSettings();
    this.state.connections ??= {};
    this.#reindex();
    return this;
  }
  async save() {
    await this.store.save(this.clock());
  }
  async #commit() {
    if (this.autosave) await this.save();
  }
  get state() {
    return this.store.state;
  }

  on(event, fn) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(fn);
    return () => this.listeners.get(event)?.delete(fn);
  }
  #emit(event, payload) {
    for (const fn of this.listeners.get(event) ?? []) {
      try {
        fn(payload);
      } catch {
        /* listener errors never break the engine */
      }
    }
    for (const fn of this.listeners.get('*') ?? []) {
      try {
        fn({ event, payload });
      } catch {
        /* ignore */
      }
    }
  }

  #reindex() {
    const ix = { tx: new Map(), txContent: new Map(), outstanding: new Map(), cardFp: new Map() };
    for (const t of Object.values(this.state.transactions)) {
      ix.tx.set(t.dedupKey, t.id);
      ix.txContent.set(t.contentKey, t.id);
    }
    for (const o of Object.values(this.state.outstanding)) ix.outstanding.set(o.dedupKey, o.id);
    for (const c of Object.values(this.state.cards)) ix.cardFp.set(`${c.provider}|${c.fingerprint}`, c.cardId);
    this.index = ix;
  }

  // ---------------- providers ----------------
  listProviders() {
    return this.registry.list().map((a) => a.describe());
  }
  providerName = (id) => (this.registry.has(id) ? this.registry.get(id).displayName : id);

  // ---------------- accounts / cards / vehicles ----------------
  async addAccount({ provider, ownerLabel = '', label = '' }) {
    this.registry.get(provider); // any registered provider (built-in or added later)
    const now = this.clock();
    const acc = { accountId: newId('acc'), provider, ownerLabel, label, createdAt: now, updatedAt: now };
    this.store.put('accounts', acc.accountId, acc);
    await this.#commit();
    this.#emit('account:added', acc);
    return acc;
  }
  listAccounts({ provider } = {}) {
    return this.store.list('accounts', (a) => !provider || a.provider === provider).map((a) => this.#accountView(a));
  }
  #accountView(a) {
    return {
      ...a,
      cards: this.store.list('cards', (c) => c.accountId === a.accountId && !c.archived),
      vehicles: this.store.list('vehicles', (v) => v.links.some((l) => l.accountId === a.accountId)),
      lastSync: this.getLastSync(a.provider, a.accountId),
    };
  }
  getAccount(accountId) {
    const a = this.store.get('accounts', accountId);
    if (!a) fail(ErrorCode.NOT_FOUND, `Account not found: ${accountId}`);
    return a;
  }
  /** PDPA: remove an account and every record that belongs to it. */
  async removeAccount(accountId) {
    const a = this.getAccount(accountId);
    const cardIds = new Set(this.store.list('cards', (c) => c.accountId === accountId).map((c) => c.cardId));
    for (const id of cardIds) this.store.delete('cards', id);
    for (const b of this.store.list('balances', (b) => cardIds.has(b.cardId))) this.store.delete('balances', b.id);
    for (const t of this.store.list('transactions', (t) => t.accountId === accountId)) this.store.delete('transactions', t.id);
    for (const o of this.store.list('outstanding', (o) => o.accountId === accountId)) this.store.delete('outstanding', o.id);
    for (const p of this.store.list('payments', (p) => p.accountId === accountId)) this.store.delete('payments', p.paymentId);
    for (const v of this.store.list('vehicles')) v.links = v.links.filter((l) => l.accountId !== accountId);
    this.store.delete('lastSync', `${a.provider}|${accountId}`);
    this.store.delete('connections', accountId);
    await this.secretStore.delete(`session:${accountId}`);
    this.store.delete('accounts', accountId);
    this.#reindex();
    await this.#commit();
    this.#emit('account:removed', { accountId });
  }

  #cardFingerprint(provider, digits) {
    // Non-reversible-by-design reference used for matching statement rows; raw number is never stored.
    return fnv1a64(`dashx-card|${provider}|${digits}`);
  }

  async addCard({ accountId, cardNumber, label = '', lowBalanceTHB = null, kind = 'smartcard' }) {
    const acc = this.getAccount(accountId);
    if (this.registry.get(acc.provider).capabilities.billing !== 'prepaid-card') {
      fail(ErrorCode.VALIDATION, `${this.providerName(acc.provider)} is plate based; add a vehicle instead of a card`);
    }
    const digits = normalizeCardNumber(cardNumber);
    const fingerprint = this.#cardFingerprint(acc.provider, digits);
    if (this.index.cardFp.has(`${acc.provider}|${fingerprint}`)) fail(ErrorCode.CONFLICT, 'This card is already registered');
    const card = {
      cardId: newId('card'),
      provider: acc.provider,
      accountId,
      kind, // smartcard | obu
      maskedNumber: maskCardNumber(digits),
      last4: digits.slice(-4),
      fingerprint,
      label,
      lowBalanceTHB: lowBalanceTHB == null ? null : assertNonNegative(lowBalanceTHB, 'lowBalanceTHB'),
      archived: false,
      createdAt: this.clock(),
    };
    this.store.put('cards', card.cardId, card);
    this.index.cardFp.set(`${acc.provider}|${fingerprint}`, card.cardId);
    await this.#commit();
    this.#emit('card:added', card);
    return card;
  }
  getCard(cardId) {
    const c = this.store.get('cards', cardId);
    if (!c) fail(ErrorCode.NOT_FOUND, `Card not found: ${cardId}`);
    return c;
  }
  findCardByNumber(provider, cardNumber) {
    let digits;
    try {
      digits = normalizeCardNumber(cardNumber);
    } catch {
      // statements may show a masked number: match on last 4 digits if unique
      const last4 = String(cardNumber ?? '').replace(/\D/g, '').slice(-4);
      if (last4.length !== 4) return null;
      const hits = this.store.list('cards', (c) => c.provider === provider && c.last4 === last4);
      return hits.length === 1 ? hits[0] : null;
    }
    const id = this.index.cardFp.get(`${provider}|${this.#cardFingerprint(provider, digits)}`);
    return id ? this.store.get('cards', id) : null;
  }
  async updateCard(cardId, patch) {
    const c = this.getCard(cardId);
    if ('label' in patch) c.label = String(patch.label ?? '');
    if ('lowBalanceTHB' in patch) c.lowBalanceTHB = patch.lowBalanceTHB == null ? null : assertNonNegative(patch.lowBalanceTHB, 'lowBalanceTHB');
    if ('archived' in patch) c.archived = !!patch.archived;
    await this.#commit();
    return c;
  }

  async addVehicle({ plate, province = '', label = '' }) {
    const p = normalizePlate(plate);
    if (this.store.list('vehicles', (v) => v.plate === p && v.province === province).length) fail(ErrorCode.CONFLICT, `Vehicle ${p} already exists`);
    const v = { vehicleId: newId('veh'), plate: p, province, label, links: [], createdAt: this.clock() };
    this.store.put('vehicles', v.vehicleId, v);
    await this.#commit();
    this.#emit('vehicle:added', v);
    return v;
  }
  getVehicle(vehicleId) {
    const v = this.store.get('vehicles', vehicleId);
    if (!v) fail(ErrorCode.NOT_FOUND, `Vehicle not found: ${vehicleId}`);
    return v;
  }
  findVehicleByPlate(plate) {
    const p = normalizePlate(plate);
    return this.store.list('vehicles', (v) => v.plate === p)[0] ?? null;
  }
  listVehicles() {
    return this.store.list('vehicles');
  }
  /** Link a vehicle to a provider account (and optionally to one of that account's cards). */
  async linkVehicle({ vehicleId, accountId, cardId = null }) {
    const v = this.getVehicle(vehicleId);
    const acc = this.getAccount(accountId);
    if (cardId) {
      const c = this.getCard(cardId);
      if (c.accountId !== accountId) fail(ErrorCode.VALIDATION, 'Card does not belong to this account');
    }
    v.links = v.links.filter((l) => l.accountId !== accountId);
    v.links.push({ provider: acc.provider, accountId, cardId });
    await this.#commit();
    this.#emit('vehicle:linked', { vehicleId, accountId, cardId });
    return v;
  }
  vehicleForCard(cardId) {
    return this.store.list('vehicles', (v) => v.links.some((l) => l.cardId === cardId))[0] ?? null;
  }

  // ---------------- balances ----------------
  async recordBalance({ cardId, amountTHB, asOf, source = DataSource.MANUAL }, { commit = true } = {}) {
    const card = this.getCard(cardId);
    assertEnum(source, DataSource, 'source');
    this.#guardSource(source);
    const at = toIso(asOf ?? this.clock());
    const b = { id: `${cardId}|${at}`, cardId, provider: card.provider, accountId: card.accountId, amountTHB: normAmount(amountTHB), asOf: at, source, recordedAt: this.clock() };
    this.store.put('balances', b.id, b);
    if (commit) {
      if (source === DataSource.MANUAL) this.#touchSync(card.provider, card.accountId, SyncMethod.MANUAL, SyncResult.OK, { balances: 1 });
      await this.#commit();
    }
    this.#emit('balance:recorded', b);
    return b;
  }
  getBalance(cardId) {
    return latestBalances(this.state)[cardId] ?? null;
  }

  // ---------------- transactions (upsert + dedup) ----------------
  /**
   * @returns {Promise<{status:'inserted'|'duplicate'|'merged', transaction:object}>}
   */
  async addTransaction(input, { source = DataSource.MANUAL, importId = null, commit = true } = {}) {
    const tx = this.#normalizeTx(input, source);
    const res = this.#upsertTx(tx, importId);
    if (commit) {
      if (source === DataSource.MANUAL && res.status === 'inserted') this.#touchSync(tx.provider, tx.accountId, SyncMethod.MANUAL, SyncResult.OK, { transactions: 1 });
      await this.#commit();
    }
    return res;
  }

  #normalizeTx(input, source) {
    assertEnum(source, DataSource, 'source');
    this.#guardSource(source);
    let card = null;
    let provider = input.provider;
    let accountId = input.accountId ?? null;
    if (input.cardId) {
      card = this.getCard(input.cardId);
      provider = card.provider;
      accountId = card.accountId;
    }
    this.registry.get(provider);
    const plate = input.plate ? normalizePlate(input.plate) : null;
    if (!card && !plate) fail(ErrorCode.VALIDATION, 'Transaction needs cardId or plate');
    if (!accountId) fail(ErrorCode.VALIDATION, 'Transaction needs accountId (or cardId)');
    const acc = this.getAccount(accountId);
    if (acc.provider !== provider) fail(ErrorCode.VALIDATION, 'Provider does not match account');
    const type = assertEnum(input.type ?? TxType.TOLL, TxType, 'type');
    const tx = {
      provider,
      accountId,
      cardId: card?.cardId ?? null,
      plate,
      type,
      occurredAt: toIso(input.occurredAt),
      plazaName: input.plazaName ? normalizePlaza(input.plazaName) : null,
      route: input.route ?? null,
      amountTHB: assertNonNegative(input.amountTHB),
      providerTxId: input.providerTxId ? String(input.providerTxId).trim() : null,
      balanceAfterTHB: input.balanceAfterTHB == null ? null : normAmount(input.balanceAfterTHB),
      note: input.note ?? null,
      source,
    };
    const cardRef = card?.fingerprint ?? null;
    tx.dedupKey = computeDedupKey({ ...tx, cardRef });
    tx.contentKey = computeDedupKey({ ...tx, cardRef, providerTxId: null });
    return tx;
  }

  #upsertTx(tx, importId) {
    let existingId = this.index.tx.get(tx.dedupKey);
    if (!existingId) {
      // Same content, one side missing the provider txId => same pass (e.g. manual entry later confirmed by statement).
      const cid = this.index.txContent.get(tx.contentKey);
      const other = cid && this.store.get('transactions', cid);
      if (other && (!other.providerTxId || !tx.providerTxId)) existingId = cid;
    }
    if (!existingId) existingId = this.#nearMatch(tx);
    if (existingId) {
      const ex = this.store.get('transactions', existingId);
      let changed = false;
      if (!ex.providerTxId && tx.providerTxId) {
        this.index.tx.delete(ex.dedupKey);
        ex.providerTxId = tx.providerTxId;
        ex.dedupKey = tx.dedupKey;
        this.index.tx.set(ex.dedupKey, ex.id);
        changed = true;
      }
      for (const f of ['route', 'balanceAfterTHB', 'plazaName']) {
        if (ex[f] == null && tx[f] != null) {
          ex[f] = tx[f];
          changed = true;
        }
      }
      // higher-ranked source (api > statement > email > notification > manual) wins provenance and exact time
      if ((SOURCE_RANK[tx.source] ?? 0) > (SOURCE_RANK[ex.source] ?? 0)) {
        ex.occurredAt = tx.occurredAt;
        if (tx.plazaName) ex.plazaName = tx.plazaName;
        ex.source = tx.source;
        // re-key on the precise record so a later re-import hits the exact index
        if (!ex.providerTxId || ex.providerTxId === tx.providerTxId) ex.dedupKey = tx.dedupKey;
        ex.contentKey = tx.contentKey;
        this.index.tx.set(ex.dedupKey, ex.id);
        this.index.txContent.set(ex.contentKey, ex.id);
        changed = true;
      }
      if (changed) {
        ex.updatedAt = this.clock();
        this.#emit('transaction:merged', ex);
        return { status: 'merged', transaction: ex };
      }
      return { status: 'duplicate', transaction: ex };
    }
    const rec = { id: newId('tx'), ...tx, importId, tripId: null, createdAt: this.clock() };
    this.store.put('transactions', rec.id, rec);
    this.index.tx.set(rec.dedupKey, rec.id);
    this.index.txContent.set(rec.contentKey, rec.id);
    this.#settleMFlowByCard(rec);
    this.#emit('transaction:added', rec);
    return { status: 'inserted', transaction: rec };
  }

  /**
   * Phase 4: same pass reported by an approximate-time source (notification / e-mail / manual) and a
   * precise one: same provider, card or plate, type and amount, plaza equal or unknown, within 5 minutes.
   */
  #nearMatch(tx) {
    const t = new Date(tx.occurredAt).getTime();
    for (const ex of this.store.list('transactions', (x) => x.provider === tx.provider && x.type === tx.type && x.amountTHB === tx.amountTHB)) {
      if (!APPROX_TIME_SOURCES.includes(ex.source) && !APPROX_TIME_SOURCES.includes(tx.source)) continue;
      if (tx.cardId ? ex.cardId !== tx.cardId : ex.plate !== tx.plate) continue;
      if (ex.providerTxId && tx.providerTxId && ex.providerTxId !== tx.providerTxId) continue;
      if (ex.plazaName && tx.plazaName && !plazaCompatible(ex.plazaName, tx.plazaName)) continue;
      if (Math.abs(new Date(ex.occurredAt).getTime() - t) <= NEAR_MATCH_WINDOW_MS) return ex.id;
    }
    return null;
  }

  listTransactions({ provider, accountId, cardId, plate, type, from, to, limit } = {}) {
    const fromIso = from ? toIso(from) : null;
    const toIso_ = to ? toIso(to) : null;
    const p = plate ? normalizePlate(plate) : null;
    const rows = this.store
      .list('transactions', (t) =>
        (!provider || t.provider === provider) &&
        (!accountId || t.accountId === accountId) &&
        (!cardId || t.cardId === cardId) &&
        (!p || t.plate === p) &&
        (!type || t.type === type) &&
        (!fromIso || t.occurredAt >= fromIso) &&
        (!toIso_ || t.occurredAt < toIso_))
      .sort((a, b) => (a.occurredAt < b.occurredAt ? 1 : -1));
    return limit ? rows.slice(0, limit) : rows;
  }

  // ---------------- outstanding (M-Flow style, postpaid) ----------------
  async addOutstanding(input, { commit = true } = {}) {
    const provider = input.provider ?? Provider.M_FLOW;
    const adapter = this.registry.get(provider);
    const plate = normalizePlate(input.plate);
    const tripAt = toIso(input.tripAt);
    const plazaName = normalizePlaza(input.plazaName ?? '');
    const source = assertEnum(input.source ?? DataSource.MANUAL, DataSource, 'source');
    this.#guardSource(source);
    const accountId = input.accountId ?? this.#accountForPlate(provider, plate);
    const o = {
      provider,
      accountId,
      plate,
      tripAt,
      plazaName,
      route: input.route ?? null,
      amountTHB: input.amountTHB == null ? null : assertNonNegative(input.amountTHB),
      dueDate: input.dueDate ? toIso(input.dueDate) : adapter.dueDateFor(tripAt),
      status: input.status ? assertEnum(input.status, OutstandingStatus, 'status') : source === DataSource.TRIP_INFERRED ? OutstandingStatus.UNKNOWN : OutstandingStatus.UNPAID,
      confidence: source === DataSource.TRIP_INFERRED ? 'possible' : 'confirmed',
      source,
      tripId: input.tripId ?? null,
      providerBillId: input.providerBillId ?? null,
    };
    o.dedupKey = dedupKeyForOutstanding(o);
    const exId = this.index.outstanding.get(o.dedupKey);
    if (exId) {
      const ex = this.store.get('outstanding', exId);
      let changed = false;
      if (ex.amountTHB == null && o.amountTHB != null) {
        ex.amountTHB = o.amountTHB;
        changed = true;
      }
      if (o.source === DataSource.API && o.status === OutstandingStatus.PAID && ex.status !== OutstandingStatus.PAID) {
        ex.status = OutstandingStatus.PAID;
        changed = true;
      }
      if (!ex.providerBillId && o.providerBillId) {
        ex.providerBillId = o.providerBillId;
        changed = true;
      }
      if (ex.confidence === 'possible' && o.confidence === 'confirmed') {
        Object.assign(ex, { confidence: 'confirmed', source: o.source, status: ex.status === OutstandingStatus.UNKNOWN ? OutstandingStatus.UNPAID : ex.status });
        changed = true;
      }
      if (!ex.accountId && o.accountId) {
        ex.accountId = o.accountId;
        changed = true;
      }
      if (changed) ex.updatedAt = this.clock();
      if (commit && changed) await this.#commit();
      return { status: changed ? 'merged' : 'duplicate', outstanding: ex };
    }
    const rec = { id: newId('out'), ...o, createdAt: this.clock() };
    this.store.put('outstanding', rec.id, rec);
    this.index.outstanding.set(rec.dedupKey, rec.id);
    if (commit) {
      if (accountId && source === DataSource.MANUAL) this.#touchSync(provider, accountId, SyncMethod.MANUAL, SyncResult.OK, { outstanding: 1 });
      await this.#commit();
    }
    this.#emit('outstanding:added', rec);
    return { status: 'inserted', outstanding: rec };
  }
  #accountForPlate(provider, plate) {
    const v = this.store.list('vehicles', (x) => x.plate === plate)[0];
    return v?.links.find((l) => l.provider === provider)?.accountId ?? null;
  }
  listOutstanding({ plate, provider, includePaid = false, now } = {}) {
    const n = now ?? this.clock();
    const p = plate ? normalizePlate(plate) : null;
    return this.store
      .list('outstanding', (o) => (!p || o.plate === p) && (!provider || o.provider === provider))
      .map((o) => ({ ...o, effectiveStatus: effectiveStatus(o, n) }))
      .filter((o) => includePaid || o.effectiveStatus !== OutstandingStatus.PAID)
      .sort((a, b) => (a.dueDate ?? '') < (b.dueDate ?? '') ? -1 : 1);
  }

  /**
   * Record a payment the USER already made through an official channel. Dash X never pays.
   */
  async recordPayment({ outstandingIds, paidAt, amountTHB, channel = 'user-reported', reference = null }) {
    if (!Array.isArray(outstandingIds) || !outstandingIds.length) fail(ErrorCode.VALIDATION, 'outstandingIds required');
    const items = outstandingIds.map((id) => {
      const o = this.store.get('outstanding', id);
      if (!o) fail(ErrorCode.NOT_FOUND, `Outstanding not found: ${id}`);
      if (o.status === OutstandingStatus.PAID) fail(ErrorCode.CONFLICT, `Already paid: ${id}`);
      return o;
    });
    const provider = items[0].provider;
    if (items.some((o) => o.provider !== provider || o.plate !== items[0].plate)) fail(ErrorCode.VALIDATION, 'All items must share provider and plate');
    const knownSum = items.reduce((a, o) => a + (o.amountTHB == null ? 0 : toSatang(o.amountTHB)), 0);
    const amt = amountTHB == null ? fromSatang(knownSum) : assertNonNegative(amountTHB);
    const at = toIso(paidAt ?? this.clock());
    const payment = { paymentId: newId('pay'), provider, accountId: items[0].accountId, plate: items[0].plate, outstandingIds: [...outstandingIds], paidAt: at, amountTHB: amt, channel, reference };
    this.store.put('payments', payment.paymentId, payment);
    for (const o of items) {
      o.status = OutstandingStatus.PAID;
      o.paymentId = payment.paymentId;
      o.updatedAt = this.clock();
    }
    if (payment.accountId) {
      await this.addTransaction(
        { provider, accountId: payment.accountId, plate: payment.plate, type: TxType.PAYMENT, occurredAt: at, amountTHB: amt, plazaName: items.map((o) => o.plazaName).join(', '), providerTxId: reference || `dashx-pay-${payment.paymentId}` },
        { source: DataSource.MANUAL, commit: false },
      );
    }
    await this.#commit();
    this.#emit('payment:recorded', payment);
    return payment;
  }

  /** M-Flow alert mode: derive "possible outstanding" items from Smart Trip trips that passed M-Flow plazas. */
  async inferFromTrips(trips, { provider = Provider.M_FLOW } = {}) {
    const adapter = this.registry.get(provider);
    if (!adapter.capabilities.tripInference) fail(ErrorCode.CAPABILITY_UNAVAILABLE, `${adapter.displayName} does not support trip inference`);
    const result = { inserted: 0, duplicates: 0, merged: 0, skipped: 0, items: [] };
    for (const trip of trips) {
      if (!trip.plate) {
        result.skipped += (trip.tollPlazasPassed ?? []).length;
        continue;
      }
      for (const p of trip.tollPlazasPassed ?? []) {
        if (!adapter.isMFlowPlaza(p.plazaName)) continue;
        const r = await this.addOutstanding({ provider, plate: trip.plate, tripAt: p.passedAt, plazaName: p.plazaName, source: DataSource.TRIP_INFERRED, tripId: trip.tripId }, { commit: false });
        result[r.status === 'inserted' ? 'inserted' : r.status === 'merged' ? 'merged' : 'duplicates']++;
        result.items.push(r.outstanding);
      }
    }
    await this.#commit();
    return result;
  }

  // ---------------- statement import ----------------
  async importStatement({ provider, accountId, cardId = null, content, format = 'auto', fileName = null }) {
    const acc = this.getAccount(accountId);
    if (provider && provider !== acc.provider) fail(ErrorCode.VALIDATION, 'Provider does not match account');
    const adapter = this.registry.get(acc.provider);
    if (!adapter.capabilities.statementImport) fail(ErrorCode.CAPABILITY_UNAVAILABLE, `${adapter.displayName}: statement import not supported`);
    const parsed = parseStatement({ content, format, profile: adapter.statementProfile });
    const importId = newId('imp');
    const report = {
      importId, provider: acc.provider, accountId, fileName, format: parsed.format, profileId: parsed.profileId, provisional: parsed.provisional,
      totalRows: parsed.rows.length + parsed.errors.length, inserted: 0, duplicates: 0, merged: 0, errors: [...parsed.errors], balanceUpdated: null, totalsByMonth: {},
    };
    const accountCards = this.store.list('cards', (c) => c.accountId === accountId && !c.archived);
    let latestBal = null;
    for (const row of parsed.rows) {
      try {
        let cid = cardId;
        if (row.cardNumber) {
          const c = this.findCardByNumber(acc.provider, row.cardNumber);
          if (c && c.accountId !== accountId) throw new Error('card belongs to another account');
          if (c) cid = c.cardId;
        }
        if (!cid && !row.plate) {
          if (accountCards.length === 1) cid = accountCards[0].cardId;
          else throw new Error('cannot determine card: add cardNumber column or pass cardId');
        }
        const r = await this.addTransaction({ ...row, provider: acc.provider, accountId, cardId: cid }, { source: DataSource.STATEMENT, importId, commit: false });
        report[r.status === 'inserted' ? 'inserted' : r.status === 'merged' ? 'merged' : 'duplicates']++;
        if (r.transaction.type === TxType.TOLL) {
          const k = periodKey(r.transaction.occurredAt, 'month');
          report.totalsByMonth[k] = fromSatang(toSatang(report.totalsByMonth[k] ?? 0) + toSatang(r.transaction.amountTHB));
        }
        if (row.balanceAfterTHB != null && cid && (!latestBal || row.occurredAt > latestBal.asOf)) latestBal = { cardId: cid, amountTHB: row.balanceAfterTHB, asOf: row.occurredAt };
      } catch (e) {
        report.errors.push({ line: row.line, message: e.message });
      }
    }
    if (latestBal) {
      const cur = this.getBalance(latestBal.cardId);
      if (!cur || cur.asOf < latestBal.asOf) {
        report.balanceUpdated = await this.recordBalance({ ...latestBal, source: DataSource.STATEMENT }, { commit: false });
      }
    }
    const result = report.errors.length === 0 ? SyncResult.OK : report.inserted + report.merged + report.duplicates > 0 ? SyncResult.PARTIAL : SyncResult.ERROR;
    this.#touchSync(acc.provider, accountId, SyncMethod.STATEMENT, result, { inserted: report.inserted, duplicates: report.duplicates, merged: report.merged, errors: report.errors.length, importId });
    await this.#commit();
    this.#emit('statement:imported', report);
    return report;
  }

  // ---------------- sync (Phase 1: mock only) ----------------
  /** Real providers: always refused in Phase 1 (no official API). Records the failed attempt. */
  async sync({ accountId }) {
    const acc = this.getAccount(accountId);
    const adapter = this.registry.get(acc.provider);
    try {
      return await adapter.fetchRemote({ account: acc });
    } catch (e) {
      this.#touchSync(acc.provider, accountId, SyncMethod.API, SyncResult.ERROR, { message: e.message });
      await this.#commit();
      throw e;
    }
  }

  /** Fill an account with deterministic mock data (development/testing only). */
  async syncMock({ accountId, days = 30 }) {
    if (this.dataMode === DataMode.LIVE) throw new ProviderError(ProviderErrorCode.MODE_VIOLATION, 'Mock sync is not allowed in live mode');
    const acc = this.getAccount(accountId);
    const cards = this.store.list('cards', (c) => c.accountId === accountId && !c.archived);
    const plates = this.store.list('vehicles', (v) => v.links.some((l) => l.accountId === accountId)).map((v) => v.plate);
    const snap = this.mock.generate({ provider: acc.provider, accountId, cards, plates, now: this.clock(), days });
    const counts = { inserted: 0, duplicates: 0, merged: 0, balances: 0, outstanding: 0 };
    for (const t of snap.transactions) {
      const r = await this.addTransaction({ ...t, accountId }, { source: DataSource.MOCK, commit: false });
      counts[r.status === 'inserted' ? 'inserted' : r.status === 'merged' ? 'merged' : 'duplicates']++;
    }
    for (const b of snap.balances) {
      await this.recordBalance({ ...b, source: DataSource.MOCK }, { commit: false });
      counts.balances++;
    }
    for (const o of snap.outstanding) {
      const r = await this.addOutstanding({ ...o, provider: acc.provider, accountId, source: DataSource.MOCK }, { commit: false });
      if (r.status === 'inserted') counts.outstanding++;
    }
    this.#touchSync(acc.provider, accountId, SyncMethod.MOCK, SyncResult.OK, counts);
    await this.#commit();
    return counts;
  }

  #touchSync(provider, accountId, method, result, counts = {}) {
    const key = `${provider}|${accountId}`;
    const now = this.clock();
    const prev = this.store.get('lastSync', key);
    const rec = {
      provider,
      accountId,
      syncedAt: result === SyncResult.ERROR ? prev?.syncedAt ?? null : now,
      method: result === SyncResult.ERROR ? prev?.method ?? null : method,
      result,
      lastAttemptAt: now,
      lastAttemptMethod: method,
      counts,
    };
    this.store.put('lastSync', key, rec);
    this.#emit('sync:updated', rec);
    return rec;
  }
  getLastSync(provider, accountId) {
    return this.store.get('lastSync', `${provider}|${accountId}`);
  }
  listLastSync() {
    return this.store.list('lastSync');
  }

  // ---------------- alerts ----------------
  async evaluateAlerts({ now } = {}) {
    const n = now ? toIso(now) : this.clock();
    // persist overdue status
    for (const o of Object.values(this.state.outstanding)) {
      if (o.status !== OutstandingStatus.PAID && o.dueDate && n > o.dueDate && o.status !== OutstandingStatus.OVERDUE) o.status = OutstandingStatus.OVERDUE;
    }
    const lsState = { ...this.state, lastSync: Object.fromEntries(Object.entries(this.state.lastSync).filter(([, v]) => v.syncedAt)) };
    const candidates = evaluateRules(lsState, n, { providerName: this.providerName });
    const fresh = [];
    for (const c of candidates) {
      if (this.store.get('notifications', c.id)) continue;
      if (!isAllowed(this.state.settings, c)) continue;
      const rec = { ...c, sentAt: n, readAt: null, dismissedAt: null };
      this.store.put('notifications', rec.id, rec);
      fresh.push(rec);
    }
    this.#trimNotificationHistory();
    await this.#commit();
    for (const rec of fresh) {
      this.#emit('notification', rec);
      if (this.notificationCenter) await this.notificationCenter.publish(rec);
    }
    return fresh;
  }
  listNotifications({ includeDismissed = false } = {}) {
    return this.store.list('notifications', (x) => includeDismissed || !x.dismissedAt).sort((a, b) => (a.sentAt < b.sentAt ? 1 : -1));
  }
  async dismissNotification(id) {
    const x = this.store.get('notifications', id);
    if (!x) fail(ErrorCode.NOT_FOUND, `Notification not found: ${id}`);
    x.dismissedAt = this.clock();
    await this.#commit();
    return x;
  }

  // ---------------- summaries / dashboard ----------------
  /** Totals for one period bucket. period: day | month | year | lifetime; at: any time inside the bucket. */
  getSummary({ period = 'month', at, provider, vehicleId, cardId } = {}) {
    const key = periodKey(at ? toIso(at) : this.clock(), period);
    const veh = vehicleId ? this.getVehicle(vehicleId) : null;
    const vehCards = veh ? new Set(veh.links.map((l) => l.cardId).filter(Boolean)) : null;
    const sum = { period, key, tollTHB: 0, topupTHB: 0, paymentTHB: 0, tollCount: 0, byProvider: {} };
    const s = { toll: 0, topup: 0, payment: 0 };
    const bp = {};
    for (const t of Object.values(this.state.transactions)) {
      if (provider && t.provider !== provider) continue;
      if (cardId && t.cardId !== cardId) continue;
      if (veh && !(t.plate === veh.plate || (t.cardId && vehCards.has(t.cardId)))) continue;
      if (periodKey(t.occurredAt, period) !== key) continue;
      const a = toSatang(t.amountTHB);
      if (t.type === TxType.TOLL) {
        s.toll += a;
        sum.tollCount++;
      } else if (t.type === TxType.TOPUP) s.topup += a;
      else if (t.type === TxType.PAYMENT) s.payment += a;
      // spend = prepaid toll usage + postpaid payments
      const isSpend = t.type === TxType.TOLL || (t.type === TxType.PAYMENT && this.registry.get(t.provider).capabilities.billing === 'plate-postpaid');
      if (isSpend) bp[t.provider] = (bp[t.provider] ?? 0) + a;
    }
    sum.tollTHB = fromSatang(s.toll);
    sum.topupTHB = fromSatang(s.topup);
    sum.paymentTHB = fromSatang(s.payment);
    sum.spendTHB = fromSatang(Object.values(bp).reduce((x, y) => x + y, 0));
    for (const [p, v] of Object.entries(bp)) sum.byProvider[p] = fromSatang(v);
    return sum;
  }

  /** View model for the Smart Toll Dashboard (Team 1 UI binds to this; see API-CONTRACT.md). */
  getDashboard({ now, apiVersion = API_VERSION } = {}) {
    if (apiVersion === API_VERSION_V2) return this.#dashboardV2(now);
    const n = now ? toIso(now) : this.clock();
    const balances = latestBalances(this.state);
    const settings = this.state.settings;
    const providers = this.registry.list().map((ad) => {
      const accounts = this.store.list('accounts', (a) => a.provider === ad.id).map((a) => {
        const cards = this.store.list('cards', (c) => c.accountId === a.accountId && !c.archived).map((c) => {
          const b = balances[c.cardId] ?? null;
          const threshold = lowBalanceThreshold(settings, c);
          return {
            cardId: c.cardId, label: c.label, maskedNumber: c.maskedNumber, kind: c.kind,
            vehiclePlate: this.vehicleForCard(c.cardId)?.plate ?? null,
            balanceTHB: b?.amountTHB ?? null, balanceAsOf: b?.asOf ?? null, balanceSource: b?.source ?? null,
            lowBalance: b ? toSatang(b.amountTHB) < toSatang(threshold) : false, lowBalanceThresholdTHB: threshold,
          };
        });
        return { accountId: a.accountId, label: a.label, ownerLabel: a.ownerLabel, cards, lastSync: this.getLastSync(ad.id, a.accountId) };
      });
      const known = accounts.flatMap((a) => a.cards).filter((c) => c.balanceTHB != null);
      const totalS = known.reduce((x, c) => x + toSatang(c.balanceTHB), 0);
      return {
        provider: ad.id, displayName: ad.displayName, displayNameTh: ad.displayNameTh, billing: ad.capabilities.billing,
        capabilities: { ...ad.capabilities }, officialLinks: { ...ad.officialLinks }, accounts,
        totalBalanceTHB: ad.capabilities.billing === 'prepaid-card' && known.length ? fromSatang(totalS) : null,
      };
    });
    const outstanding = this.listOutstanding({ now: n });
    const outKnown = outstanding.filter((o) => o.amountTHB != null).reduce((x, o) => x + toSatang(o.amountTHB), 0);
    const syncs = this.listLastSync().filter((l) => l.syncedAt);
    const oldest = syncs.reduce((m, l) => (!m || l.syncedAt < m ? l.syncedAt : m), null);
    return {
      apiVersion: API_VERSION,
      generatedAt: n,
      offline: {
        savedAt: this.state.savedAt,
        oldestSyncAt: oldest,
        isStale: !!oldest && (new Date(n) - new Date(oldest)) / 86400000 >= settings.staleSyncDays,
      },
      providers,
      vehicles: this.listVehicles().map((v) => ({ vehicleId: v.vehicleId, plate: v.plate, province: v.province, label: v.label, links: v.links })),
      outstanding: {
        count: outstanding.length,
        totalKnownTHB: fromSatang(outKnown),
        unknownAmountCount: outstanding.filter((o) => o.amountTHB == null).length,
        overdueCount: outstanding.filter((o) => o.effectiveStatus === OutstandingStatus.OVERDUE).length,
        items: outstanding,
      },
      summary: {
        today: this.getSummary({ period: 'day', at: n }),
        month: this.getSummary({ period: 'month', at: n }),
        year: this.getSummary({ period: 'year', at: n }),
        lifetime: this.getSummary({ period: 'lifetime', at: n }),
      },
      recentTransactions: this.listTransactions({ limit: 20 }),
      notifications: this.listNotifications().slice(0, 20),
    };
  }

  // ---------------- integrations ----------------
  /** Smart Trip: attach tripId to toll transactions that happened during a trip. */
  async matchTrips(trips) {
    const tx = this.listTransactions({ type: TxType.TOLL });
    const matches = matchTollsToTrips(tx, trips, {
      plateOf: (t) => t.plate ?? (t.cardId ? this.vehicleForCard(t.cardId)?.plate ?? null : null),
    });
    for (const m of matches) this.store.get('transactions', m.txId).tripId = m.tripId;
    await this.#commit();
    return matches;
  }
  tollsForTrip(tripId) {
    return this.store.list('transactions', (t) => t.tripId === tripId);
  }

  /** Expenses: spend records (idempotent on externalId = dedupKey). */
  exportExpenses({ since } = {}) {
    const s = since ? toIso(since) : null;
    return this.store
      .list('transactions', (t) =>
        (!s || t.occurredAt >= s) &&
        (t.type === TxType.TOLL || (t.type === TxType.PAYMENT && this.registry.get(t.provider).capabilities.billing === 'plate-postpaid')))
      .sort((a, b) => (a.occurredAt < b.occurredAt ? -1 : 1))
      .map((t) => {
        const veh = t.plate ? this.store.list('vehicles', (v) => v.plate === t.plate)[0] : t.cardId ? this.vehicleForCard(t.cardId) : null;
        return toExpense(t, { vehicleId: veh?.vehicleId ?? null, providerName: this.providerName });
      });
  }
  async pushExpenses(expensesPort, opts) {
    const list = this.exportExpenses(opts);
    for (const e of list) await expensesPort.upsertExpense(e);
    return list.length;
  }

  // ---------------- settings / snapshot ----------------
  async updateSettings(patch) {
    const s = this.state.settings;
    if ('lowBalanceTHB' in patch) s.lowBalanceTHB = assertNonNegative(patch.lowBalanceTHB, 'lowBalanceTHB');
    if ('dueSoonDays' in patch) {
      if (!Array.isArray(patch.dueSoonDays) || patch.dueSoonDays.some((d) => !Number.isInteger(d) || d < 0)) fail(ErrorCode.VALIDATION, 'dueSoonDays must be non-negative integers');
      s.dueSoonDays = [...patch.dueSoonDays];
    }
    if ('staleSyncDays' in patch) s.staleSyncDays = Math.max(1, Number(patch.staleSyncDays) || 7);
    if ('notifications' in patch) s.notifications = mergeNotificationSettings(s.notifications, patch.notifications);
    await this.#commit();
    this.#emit('settings:changed', this.getSettings());
    return this.getSettings();
  }
  getSettings() {
    return structuredClone(this.state.settings);
  }
  exportSnapshot() {
    return this.store.exportSnapshot();
  }
  async importSnapshot(snapshot) {
    this.store.importSnapshot(snapshot);
    this.#reindex();
    await this.#commit();
  }
  // ======================= Phase 2 =======================

  /** Public wrapper used by the Sync Manager to record attempts in LastSync. */
  recordSyncAttempt(provider, accountId, method, result, counts) {
    return this.#touchSync(provider, accountId, method, result, counts);
  }

  findVehicleByPlateSafe(plate) {
    try {
      return this.findVehicleByPlate(plate);
    } catch {
      return null;
    }
  }

  /** Card reported by a provider connector: identified by the provider's own card reference. */
  async upsertExternalCard({ accountId, externalRef, maskedNumber = null, kind = 'smartcard' }) {
    const acc = this.getAccount(accountId);
    if (!externalRef) fail(ErrorCode.VALIDATION, 'externalRef required');
    const ex = this.store.list('cards', (c) => c.accountId === accountId && c.externalRef === String(externalRef))[0];
    if (ex) return ex;
    const last4 = String(maskedNumber ?? externalRef).replace(/\D/g, '').slice(-4) || '????';
    const fingerprint = fnv1a64(`dashx-extcard|${acc.provider}|${externalRef}`);
    const card = { cardId: newId('card'), provider: acc.provider, accountId, kind, maskedNumber: `•••• ${last4}`, last4, fingerprint, externalRef: String(externalRef), label: '', lowBalanceTHB: null, archived: false, createdAt: this.clock() };
    this.store.put('cards', card.cardId, card);
    this.index.cardFp.set(`${acc.provider}|${fingerprint}`, card.cardId);
    this.#emit('card:added', card);
    return card;
  }

  /** Payment reported by the provider (read-only record of a payment the owner made). */
  async applyProviderPayment({ accountId, paymentId, billIds = [], paidAt, amountTHB, channel = 'provider' }) {
    const acc = this.getAccount(accountId);
    const items = this.store.list('outstanding', (o) => o.accountId === accountId && o.providerBillId && billIds.includes(o.providerBillId));
    for (const o of items) {
      o.status = OutstandingStatus.PAID;
      o.paymentId = o.paymentId ?? `ext:${paymentId}`;
    }
    if (this.store.get('payments', `ext:${paymentId}`)) return false;
    const plate = items[0]?.plate ?? null;
    this.store.put('payments', `ext:${paymentId}`, { paymentId: `ext:${paymentId}`, provider: acc.provider, accountId, plate, outstandingIds: items.map((o) => o.id), paidAt: toIso(paidAt), amountTHB: normAmount(amountTHB), channel, reference: paymentId, source: DataSource.API });
    if (plate) await this.addTransaction({ provider: acc.provider, accountId, plate, type: TxType.PAYMENT, occurredAt: paidAt, amountTHB, plazaName: items.map((o) => o.plazaName).join(', '), providerTxId: `pay-${paymentId}` }, { source: DataSource.API, commit: false });
    return true;
  }

  /**
   * Easy Pass Plus / M-Pass can pay M-Flow lanes. When a prepaid card's toll at an M-Flow plaza
   * matches an open M-Flow item of the same vehicle (±15 min), that item is settled by the card,
   * so the pass is counted once (card toll) and not again as an M-Flow payment.
   */
  #settleMFlowByCard(tx) {
    if (tx.type !== TxType.TOLL || !tx.cardId || !this.registry.has(Provider.M_FLOW)) return;
    const mf = this.registry.get(Provider.M_FLOW);
    if (!mf.isMFlowPlaza || !tx.plazaName || !mf.isMFlowPlaza(tx.plazaName)) return;
    const plate = this.vehicleForCard(tx.cardId)?.plate;
    if (!plate) return;
    const t = new Date(tx.occurredAt).getTime();
    for (const o of Object.values(this.state.outstanding)) {
      if (o.plate !== plate || o.status === OutstandingStatus.PAID) continue;
      if (normalizePlaza(o.plazaName).toLowerCase() !== normalizePlaza(tx.plazaName).toLowerCase()) continue;
      if (Math.abs(new Date(o.tripAt).getTime() - t) > 15 * 60e3) continue;
      o.status = OutstandingStatus.PAID;
      o.settledBy = { type: 'card-toll', txId: tx.id, provider: tx.provider };
      o.amountTHB ??= tx.amountTHB;
      o.updatedAt = this.clock();
      this.#emit('outstanding:settled', o);
    }
  }

  // ---------- providers / connections ----------
  listProvidersV2() {
    return this.providerManager.describeAll();
  }
  async setProviderEnabled(provider, enabled) {
    this.providerManager.setEnabled(provider, enabled);
    await this.updateSettings({ notifications: { providers: { [provider]: { enabled } } } });
  }
  connectAccount(accountId, opts) {
    return this.syncManager.beginConnect(accountId, opts);
  }
  completeAccountConnection(accountId, callback) {
    return this.syncManager.completeConnect(accountId, callback);
  }
  disconnectAccount(accountId) {
    return this.syncManager.disconnect(accountId);
  }
  syncAccount(accountId, opts) {
    return this.syncManager.syncAccount(accountId, opts);
  }
  getSyncStatus(accountId, now) {
    return this.syncManager.getStatus(accountId, now ? toIso(now) : undefined);
  }
  listSyncStatuses(now) {
    return this.syncManager.listStatuses(now ? toIso(now) : undefined);
  }
  planAutoSync(now) {
    return this.syncManager.planAutoSync(now ? toIso(now) : undefined);
  }

  // ---------- notification settings / history ----------
  getNotificationSettings() {
    return structuredClone(this.state.settings.notifications);
  }
  async updateNotificationSettings(patch) {
    const { lowBalanceTHB, dueSoonDays, staleSyncDays, ...rest } = patch ?? {};
    const p = { notifications: rest };
    if (lowBalanceTHB !== undefined) p.lowBalanceTHB = lowBalanceTHB;
    if (dueSoonDays !== undefined) p.dueSoonDays = dueSoonDays;
    if (staleSyncDays !== undefined) p.staleSyncDays = staleSyncDays;
    await this.updateSettings(p);
    return this.getNotificationSettings();
  }
  getNotificationHistory({ provider, ruleId, from, to, unreadOnly = false, limit = 100 } = {}) {
    const f = from ? toIso(from) : null;
    const t = to ? toIso(to) : null;
    return this.store
      .list('notifications', (x) => (!provider || x.data?.provider === provider) && (!ruleId || x.ruleId === ruleId) && (!f || x.sentAt >= f) && (!t || x.sentAt < t) && (!unreadOnly || !x.readAt))
      .sort((a, b) => (a.sentAt < b.sentAt ? 1 : a.sentAt > b.sentAt ? -1 : 0))
      .slice(0, limit);
  }
  async markNotificationRead(id) {
    const x = this.store.get('notifications', id);
    if (!x) fail(ErrorCode.NOT_FOUND, `Notification not found: ${id}`);
    x.readAt ??= this.clock();
    await this.#commit();
    return x;
  }
  #trimNotificationHistory() {
    const limit = this.state.settings.notifications?.historyLimit ?? 500;
    const all = this.store.list('notifications').sort((a, b) => (a.sentAt < b.sentAt ? 1 : -1));
    // keep ids of trimmed items so the same condition is still not re-sent
    for (const x of all.slice(limit)) this.store.put('notifications', x.id, { id: x.id, ruleId: x.ruleId, sentAt: x.sentAt, trimmed: true, dismissedAt: x.dismissedAt ?? x.sentAt, data: { provider: x.data?.provider } });
  }
  toPwaNotices(list) {
    return list.map(toPwaNotice);
  }

  // ---------- expenses ----------
  #vehicleOfTx = (tx) => {
    const v = tx.plate ? this.store.list('vehicles', (x) => x.plate === tx.plate)[0] : tx.cardId ? this.vehicleForCard(tx.cardId) : null;
    return v ? { vehicleId: v.vehicleId, plate: v.plate } : null;
  };
  #billingOf = (p) => (this.registry.has(p) ? this.registry.get(p).capabilities.billing : 'prepaid-card');

  /** period: day | week | month | year | lifetime */
  getExpenseReport({ period = 'month', at, provider, vehicleId, trips = [] } = {}) {
    const key = periodKey(at ? toIso(at) : this.clock(), period);
    return buildExpenseReport({ transactions: Object.values(this.state.transactions), billingOf: this.#billingOf, vehicleOf: this.#vehicleOfTx, period, key, provider, vehicleId, trips });
  }
  /** Daily/weekly/... totals between from..to (inclusive keys). */
  getExpenseSeries({ period = 'day', from, to, provider, vehicleId } = {}) {
    const f = from ? toIso(from) : null;
    const t = to ? toIso(to) : null;
    const buckets = {};
    for (const tx of Object.values(this.state.transactions)) {
      if (f && tx.occurredAt < f) continue;
      if (t && tx.occurredAt >= t) continue;
      if (provider && tx.provider !== provider) continue;
      if (vehicleId && this.#vehicleOfTx(tx)?.vehicleId !== vehicleId) continue;
      if (!isSpend(tx, this.#billingOf)) continue;
      const k = periodKey(tx.occurredAt, period);
      buckets[k] = (buckets[k] ?? 0) + toSatang(tx.amountTHB);
    }
    return Object.keys(buckets).sort().map((k) => ({ period, key: k, totalTHB: fromSatang(buckets[k]) }));
  }
  /** Team 1 PWA recordExpense() payloads (idempotent on tollId). */
  exportPwaExpenses(opts = {}) {
    return this.exportExpenses(opts).map((e) => toPwaExpense(e, { vehicleKeyOf: opts.vehicleKeyOf }));
  }

  // ---------- trips ----------
  /** v2 matching with confidence; only "matched" links are applied, nothing is invented. */
  async reconcileTrips(trips, { apply = true } = {}) {
    const vehOf = (t) => this.#vehicleOfTx(t);
    const results = reconcileTollsWithTrips(this.listTransactions({ type: TxType.TOLL }), trips, {
      plateOf: (t) => t.plate ?? vehOf(t)?.plate ?? null,
      vehicleIdOf: (t) => vehOf(t)?.vehicleId ?? null,
    });
    if (apply) {
      for (const r of results) {
        const tx = this.store.get('transactions', r.txId);
        if (tx.tripMatch?.status === MatchStatus.CONFIRMED) continue; // user decision wins
        tx.tripId = r.status === MatchStatus.MATCHED ? r.tripId : null;
        tx.tripMatch = { status: r.status, confidence: r.confidence, candidates: r.candidates, at: this.clock() };
      }
      await this.#commit();
    }
    return results;
  }
  /** User confirms (or clears with tripId=null) the trip for a toll. */
  async confirmTripMatch(txId, tripId) {
    const tx = this.store.get('transactions', txId);
    if (!tx) fail(ErrorCode.NOT_FOUND, `Transaction not found: ${txId}`);
    tx.tripId = tripId ?? null;
    tx.tripMatch = { status: tripId ? MatchStatus.CONFIRMED : MatchStatus.UNMATCHED, confidence: tripId ? 1 : 0, candidates: tx.tripMatch?.candidates ?? [], at: this.clock() };
    await this.#commit();
    return tx;
  }
  getTripMatches({ status } = {}) {
    return this.listTransactions({ type: TxType.TOLL })
      .filter((t) => !status || (t.tripMatch?.status ?? MatchStatus.UNMATCHED) === status)
      .map((t) => ({ txId: t.id, occurredAt: t.occurredAt, provider: t.provider, vehicleId: this.#vehicleOfTx(t)?.vehicleId ?? null, tripId: t.tripId, tollGate: t.plazaName, amountTHB: t.amountTHB, status: t.tripMatch?.status ?? MatchStatus.UNMATCHED, confidence: t.tripMatch?.confidence ?? 0 }));
  }

  // ---------- dashboard v2 ----------
  #dashboardV2(now) {
    const n = now ? toIso(now) : this.clock();
    const v1 = this.getDashboard({ now: n });
    const statuses = Object.fromEntries(this.listSyncStatuses(n).map((s) => [s.accountId, s]));
    const containsMock = Object.values(this.state.transactions).some((t) => t.source === DataSource.MOCK) || Object.values(this.state.balances).some((b) => b.source === DataSource.MOCK);
    return {
      ...v1,
      apiVersion: API_VERSION_V2,
      dataMode: this.dataMode,
      containsMockData: this.dataMode === DataMode.MOCK || containsMock,
      providers: v1.providers.map((p) => ({
        ...p,
        developmentPriority: this.providerManager.describeAll().find((d) => d.provider === p.provider || d.id === p.provider)?.developmentPriority ?? null,
        enabled: this.providerManager.isEnabled(p.provider),
        connection: this.providerManager.connector(p.provider).describe(),
        accounts: p.accounts.map((a) => ({ ...a, status: statuses[a.accountId] })),
      })),
      sync: { statuses: Object.values(statuses), plan: this.planAutoSync(n) },
      notificationSettings: this.getNotificationSettings(),
      expenses: {
        week: this.getExpenseReport({ period: 'week', at: n }),
        month: this.getExpenseReport({ period: 'month', at: n }),
      },
      tripMatching: {
        matched: this.getTripMatches({ status: MatchStatus.MATCHED }).length + this.getTripMatches({ status: MatchStatus.CONFIRMED }).length,
        candidate: this.getTripMatches({ status: MatchStatus.CANDIDATE }).length,
        unmatched: this.getTripMatches().filter((m) => [MatchStatus.UNMATCHED, MatchStatus.AMBIGUOUS].includes(m.status)).length,
      },
    };
  }

  /** PDPA: erase everything stored on this device. */
  async wipe() {
    await this.secretStore.clear();
    await this.store.clear();
    this.state.settings.notifications = defaultNotificationSettings();
    this.#reindex();
    this.#emit('store:wiped', {});
  }
}

export async function createTollEngine(opts) {
  return new TollEngine(opts).load();
}
