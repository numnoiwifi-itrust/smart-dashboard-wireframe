// Phase 4 — Ingestor: turns parsed owner-provided documents / notifications into engine records.
//
// - Resolves card (by S/N, or by unique last-4) and plate; creates cards/vehicles only from
//   official documents (card list / usage report), never from a notification.
// - Low-confidence or unresolvable records go to a review queue; nothing is guessed.
// - Raw-message digests are remembered so the same notification is never ingested twice;
//   cross-source duplicates (notification vs statement) are merged by the engine's near-match.

import { ProviderError, ProviderErrorCode } from '../sync/errors.js';
import { ErrorCode, fail } from '../model.js';

const SRC = { statement: 'statement', notification: 'notification', email: 'email' };

export class Ingestor {
  constructor({ engine, maxDigests = 5000 }) {
    this.engine = engine;
    this.seen = new Set();
    this.maxDigests = maxDigests;
    this.review = []; // { id, record, reason, source, at }
    this.summaries = new Map(); // `${provider}|${plate}` -> latest outstanding summary (M-Flow aggregate notices)
  }

  #remember(d) {
    this.seen.add(d);
    if (this.seen.size > this.maxDigests) this.seen.delete(this.seen.values().next().value);
  }

  #findCard(provider, { serial, last4 }) {
    if (serial) return this.engine.findCardByNumber(provider, serial);
    if (!last4) return null;
    const hits = this.engine.listAccounts({ provider }).flatMap((a) => a.cards ?? []).filter((c) => c.last4 === last4 && !c.archived);
    if (hits.length === 1) return hits[0];
    return this.engine.findCardByNumber(provider, `xxxx${last4}`);
  }

  async #ensureCard({ accountId, serial, label, kind = 'obu' }) {
    const acc = this.engine.getAccount(accountId);
    const ex = this.engine.findCardByNumber(acc.provider, serial);
    if (ex) {
      if (ex.accountId !== accountId) fail(ErrorCode.VALIDATION, 'card belongs to another account');
      if (label && !ex.label) await this.engine.updateCard(ex.cardId, { label });
      return { card: ex, created: false };
    }
    return { card: await this.engine.addCard({ accountId, cardNumber: serial, label: label ?? '', kind }), created: true };
  }

  async #ensurePlateLink({ plate, province, accountId, cardId }) {
    if (!plate) return null;
    let v = this.engine.findVehicleByPlateSafe(plate);
    if (!v) v = await this.engine.addVehicle({ plate, province: province ?? '', label: '' });
    if (!v.links.some((l) => l.accountId === accountId && l.cardId === cardId)) await this.engine.linkVehicle({ vehicleId: v.vehicleId, accountId, cardId });
    return v;
  }

  /** EXAT card list -> cards + plates + balances (as of import time). */
  async ingestCardList({ accountId, parsed, importedAt }) {
    const out = { cardsCreated: 0, cardsMatched: 0, balances: 0, vehiclesLinked: 0 };
    for (const c of parsed.cards) {
      const { card, created } = await this.#ensureCard({ accountId, serial: c.serial, label: c.label });
      created ? out.cardsCreated++ : out.cardsMatched++;
      if (await this.#ensurePlateLink({ plate: c.plate, province: c.province, accountId, cardId: card.cardId })) out.vehiclesLinked++;
      await this.engine.recordBalance({ cardId: card.cardId, amountTHB: c.balanceTHB, asOf: importedAt, source: SRC.statement }, { commit: false });
      out.balances++;
    }
    const acc = this.engine.getAccount(accountId);
    this.engine.recordSyncAttempt(acc.provider, accountId, 'statement', 'ok', { balances: out.balances });
    await this.engine.save();
    return out;
  }

  /** EXAT usage report -> card (+plate) + balance + passages. */
  async ingestUsageReport({ accountId, parsed, importedAt }) {
    if (!parsed.card.serial) fail(ErrorCode.VALIDATION, 'report has no smart-card S/N');
    const { card, created } = await this.#ensureCard({ accountId, serial: parsed.card.serial, label: parsed.card.label });
    await this.#ensurePlateLink({ plate: parsed.card.plate, province: parsed.card.province, accountId, cardId: card.cardId });
    const out = { cardCreated: created, inserted: 0, merged: 0, duplicates: 0, skippedUnknownType: 0, balanceRecorded: false };
    for (const t of parsed.transactions) {
      if (!t.type) {
        out.skippedUnknownType++;
        this.review.push({ id: `rv_${this.review.length + 1}`, source: SRC.statement, reason: `unknown type "${t.typeLabel}"`, record: { provider: 'easypass', ...t, cardId: card.cardId }, at: importedAt });
        continue;
      }
      const r = await this.engine.addTransaction({ cardId: card.cardId, type: t.type, occurredAt: t.occurredAt, plazaName: t.plazaName, amountTHB: t.amountTHB, providerTxId: t.rowRef, note: t.lane ? `lane ${t.lane}` : null }, { source: SRC.statement, commit: false });
      out[r.status === 'inserted' ? 'inserted' : r.status === 'merged' ? 'merged' : 'duplicates']++;
    }
    if (parsed.card.balanceTHB != null) {
      await this.engine.recordBalance({ cardId: card.cardId, amountTHB: parsed.card.balanceTHB, asOf: importedAt, source: SRC.statement }, { commit: false });
      out.balanceRecorded = true;
    }
    this.engine.recordSyncAttempt('easypass', accountId, 'statement', parsed.warnings.some((w) => /not parsed|footer|missing/.test(w)) ? 'partial' : 'ok', { transactions: out.inserted, balances: out.balanceRecorded ? 1 : 0 });
    await this.engine.save();
    return { ...out, cardId: card.cardId, checks: parsed.checks };
  }

  /** Parsed notification / e-mail records. */
  async ingestRecords(records, { source }) {
    const out = { inserted: 0, merged: 0, duplicates: 0, balances: 0, outstanding: 0, summaries: 0, queuedForReview: 0, repeatedMessage: 0 };
    const touched = new Set();
    for (const rec of records) {
      if (this.seen.has(rec.digest)) {
        out.repeatedMessage++;
        continue;
      }
      this.#remember(rec.digest);
      const queue = (reason) => {
        this.review.push({ id: `rv_${this.review.length + 1}`, source, reason, record: rec, at: this.engine.clock() });
        out.queuedForReview++;
      };
      if (rec.needsReview) {
        queue(rec.senderVerified === false ? 'sender not verified' : 'low confidence');
        continue;
      }
      if (rec.provider === 'mflow') {
        await this.#mflow(rec, source, out, queue, touched);
        continue;
      }
      const card = this.#findCard(rec.provider, { last4: rec.cardLast4 });
      if (!card) {
        queue(rec.cardLast4 ? 'card not found / ambiguous' : 'no card reference');
        continue;
      }
      if (rec.kind === 'toll' || rec.kind === 'topup') {
        if (rec.amountTHB == null || !rec.occurredAt) {
          queue('missing amount or time');
          continue;
        }
        const r = await this.engine.addTransaction({ cardId: card.cardId, type: rec.kind, occurredAt: rec.occurredAt, plazaName: rec.plazaName, amountTHB: rec.amountTHB, balanceAfterTHB: rec.balanceTHB }, { source, commit: false });
        out[r.status === 'inserted' ? 'inserted' : r.status === 'merged' ? 'merged' : 'duplicates']++;
      }
      if (rec.balanceTHB != null && rec.occurredAt) {
        await this.engine.recordBalance({ cardId: card.cardId, amountTHB: rec.balanceTHB, asOf: rec.occurredAt, source }, { commit: false });
        out.balances++;
      }
      touched.add(`${card.provider}|${card.accountId}`);
    }
    for (const k of touched) {
      const [provider, accountId] = k.split('|');
      this.engine.recordSyncAttempt(provider, accountId, source, 'ok', { transactions: out.inserted, balances: out.balances });
    }
    await this.engine.save();
    return out;
  }

  async #mflow(rec, source, out, queue, touched) {
    if (!rec.plate) return queue('no plate');
    if (rec.kind === 'outstanding' || rec.kind === 'due') {
      // single passage with a time -> an outstanding item; aggregate reminders -> summary only
      if (rec.occurredAt && (rec.itemCount == null || rec.itemCount === 1) && rec.amountTHB != null && rec.plazaName) {
        const r = await this.engine.addOutstanding({ provider: 'mflow', plate: rec.plate, tripAt: rec.occurredAt, plazaName: rec.plazaName, amountTHB: rec.amountTHB, dueDate: rec.dueDate ?? undefined, source }, { commit: false });
        out.outstanding++;
        if (r.outstanding?.accountId) touched.add(`mflow|${r.outstanding.accountId}`);
        return;
      }
      this.summaries.set(`mflow|${rec.plate}`, { plate: rec.plate, totalTHB: rec.amountTHB, itemCount: rec.itemCount, dueDate: rec.dueDate, reportedAt: rec.occurredAt ?? this.engine.clock(), source });
      out.summaries++;
      return;
    }
    if (rec.kind === 'payment') return queue('payment notice: confirm which items were paid');
    return queue(`unsupported M-Flow notice "${rec.kind}"`);
  }

  pendingReview() {
    return this.review.map(({ record, ...r }) => ({ ...r, provider: record.provider, kind: record.kind ?? record.type, amountTHB: record.amountTHB ?? null, occurredAt: record.occurredAt ?? null }));
  }
  /** Owner confirmed (and optionally corrected) a queued record. */
  async confirmReview(id, patch = {}) {
    const i = this.review.findIndex((r) => r.id === id);
    if (i < 0) fail(ErrorCode.NOT_FOUND, 'review item not found');
    const [item] = this.review.splice(i, 1);
    const rec = { ...item.record, ...patch, needsReview: false, digest: `${item.record.digest ?? item.id}:confirmed` };
    if (item.source === SRC.statement && rec.type) {
      const r = await this.engine.addTransaction({ cardId: rec.cardId, type: rec.type, occurredAt: rec.occurredAt, plazaName: rec.plazaName, amountTHB: rec.amountTHB, providerTxId: rec.rowRef }, { source: SRC.statement });
      return { status: r.status };
    }
    return this.ingestRecords([rec], { source: item.source });
  }
  dismissReview(id) {
    this.review = this.review.filter((r) => r.id !== id);
  }
}
