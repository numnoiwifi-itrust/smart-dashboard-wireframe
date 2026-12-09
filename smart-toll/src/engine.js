// Dash X Universal Toll Engine — Phase 1 PoC core.
// Read-only toward providers: no payments, no top-ups, no provider credentials, no network.

import {
  DataSource, ErrorCode, OutstandingStatus, Provider, SyncMethod, SyncResult, TxType,
  assertEnum, assertNonNegative, assertProvider, fail, fnv1a64, fromSatang, maskCardNumber,
  newId, normAmount, normalizeCardNumber, normalizePlate, normalizePlaza, periodKey, toIso, toSatang,
} from './model.js';
import { computeDedupKey, dedupKeyForOutstanding } from './dedup.js';
import { TollStore } from './store.js';
import { defaultRegistry, MockProvider, ManualProvider } from './providers/index.js';
import { parseStatement } from './importer/statement-importer.js';
import { evaluateRules, latestBalances, effectiveStatus } from './alerts/alert-engine.js';
import { matchTollsToTrips, toExpense } from './integrations/index.js';

export const ENGINE_VERSION = '0.1.0-poc';
export const API_VERSION = '1.0';

export class TollEngine {
  /**
   * @param {{storage?:object, store?:TollStore, registry?:import('./providers/base.js').ProviderRegistry,
   *          mock?:MockProvider, clock?:()=>string, autosave?:boolean,
   *          notificationCenter?:import('./integrations/index.js').NotificationCenterPort}} opts
   */
  constructor(opts = {}) {
    this.store = opts.store ?? new TollStore({ storage: opts.storage });
    this.registry = opts.registry ?? defaultRegistry();
    this.mock = opts.mock ?? new MockProvider();
    this.clock = opts.clock ?? (() => new Date().toISOString());
    this.autosave = opts.autosave ?? true;
    this.notificationCenter = opts.notificationCenter ?? null;
    this.listeners = new Map();
    this.index = { tx: new Map(), txContent: new Map(), outstanding: new Map(), cardFp: new Map() };
    /** Manual Provider facade (user-entered data for any provider). */
    this.manual = new ManualProvider(this);
  }

  // ---------------- lifecycle ----------------
  async load() {
    await this.store.load();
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
    assertProvider(provider);
    this.registry.get(provider);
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
    let card = null;
    let provider = input.provider;
    let accountId = input.accountId ?? null;
    if (input.cardId) {
      card = this.getCard(input.cardId);
      provider = card.provider;
      accountId = card.accountId;
    }
    assertProvider(provider);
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
      // statement data outranks manual/mock for the same pass
      if (tx.source === DataSource.STATEMENT && ex.source !== DataSource.STATEMENT) {
        ex.source = DataSource.STATEMENT;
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
    this.#emit('transaction:added', rec);
    return { status: 'inserted', transaction: rec };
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
    const provider = assertProvider(input.provider ?? Provider.M_FLOW);
    const adapter = this.registry.get(provider);
    const plate = normalizePlate(input.plate);
    const tripAt = toIso(input.tripAt);
    const plazaName = normalizePlaza(input.plazaName ?? '');
    const source = assertEnum(input.source ?? DataSource.MANUAL, DataSource, 'source');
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
      const rec = { ...c, sentAt: n, readAt: null, dismissedAt: null };
      this.store.put('notifications', rec.id, rec);
      fresh.push(rec);
    }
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
  getDashboard({ now } = {}) {
    const n = now ? toIso(now) : this.clock();
    const balances = latestBalances(this.state);
    const settings = this.state.settings;
    const providers = this.registry.list().map((ad) => {
      const accounts = this.store.list('accounts', (a) => a.provider === ad.id).map((a) => {
        const cards = this.store.list('cards', (c) => c.accountId === a.accountId && !c.archived).map((c) => {
          const b = balances[c.cardId] ?? null;
          const threshold = c.lowBalanceTHB ?? settings.lowBalanceTHB;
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
    await this.#commit();
    return { ...s };
  }
  getSettings() {
    return { ...this.state.settings };
  }
  exportSnapshot() {
    return this.store.exportSnapshot();
  }
  async importSnapshot(snapshot) {
    this.store.importSnapshot(snapshot);
    this.#reindex();
    await this.#commit();
  }
  /** PDPA: erase everything stored on this device. */
  async wipe() {
    await this.store.clear();
    this.#reindex();
    this.#emit('store:wiped', {});
  }
}

export async function createTollEngine(opts) {
  return new TollEngine(opts).load();
}
