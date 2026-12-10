// Phase 5 — Universal Smart Statement Engine.
//
// One entry point for every owner-provided file: PDF, CSV, Excel, e-mail (+ attachments), shared text.
//   - automatic format, provider, document-type and date-range detection;
//   - automatic account resolution (card S/N -> account; single account; or creates the first account);
//   - file-level dedup (SHA-256) + row-level dedup (engine) -> re-importing never adds expenses twice;
//   - provisional layouts (not yet verified with real files) need owner confirmation before writing;
//   - import history + coverage per card / plate (multi-month: shows gaps);
//   - error recovery: failed files are recorded and can be retried; every write is idempotent.
// The ledger stores metadata only (hash, type, counts, period) — never file content.

import { readDocument, DocType } from './classifier.js';
import { readMailParts } from './mail.js';
import { parseExatUsageReport } from '../phase4/parsers/exat-usage-report.js';
import { parseExatCardList } from '../phase4/parsers/exat-card-list.js';
import { parseNotification } from '../phase4/parsers/notification-parser.js';
import { parseProviderEmail } from '../phase4/parsers/email-parser.js';
import { parseMPassStatement, parseMFlowBill } from './parsers/provisional.js';
import { digest } from '../phase4/parsers/text-utils.js';
import { parseStatement } from '../importer/statement-importer.js';
import { ConnectorKind as K } from '../phase4/status.js';

const LEDGER_KEY = 'dashx.smarttoll.import-ledger.v1';
const PROVIDER_NAME = { easypass: 'Easy Pass', mpass: 'M-Pass', mflow: 'M-Flow' };
const DAY = 864e5;

export const ImportStatus = Object.freeze({
  IMPORTED: 'imported',
  DUPLICATE_FILE: 'duplicate-file',
  NEEDS_CONFIRMATION: 'needs-confirmation',
  NEEDS_ACCOUNT: 'needs-account',
  UNSUPPORTED: 'unsupported',
  ERROR: 'error',
});

async function sha256(bytes) {
  const h = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// calendar day in Bangkok (UTC+7) for full ISO timestamps
const day = (iso) => (!iso ? null : iso.length > 10 ? new Date(new Date(iso).getTime() + 7 * 3600e3).toISOString().slice(0, 10) : iso.slice(0, 10));
function mergeRanges(ranges) {
  const s = ranges.filter((r) => r.from && r.to).map((r) => ({ from: day(r.from), to: day(r.to) })).sort((a, b) => (a.from < b.from ? -1 : 1));
  const out = [];
  for (const r of s) {
    const last = out[out.length - 1];
    if (last && new Date(r.from) - new Date(last.to) <= DAY) last.to = r.to > last.to ? r.to : last.to;
    else out.push({ ...r });
  }
  return out;
}

export class SmartStatementEngine {
  /** @param {{engine:any, registry:any, storage?:{getItem:Function,setItem:Function}, now?:()=>string}} o */
  constructor({ engine, registry, storage = null, now = null }) {
    this.engine = engine;
    this.registry = registry;
    this.storage = storage;
    this.now = now ?? (() => engine.clock());
    this.ledger = { files: {}, coverage: {}, pending: {} };
    this.loaded = false;
  }

  async load() {
    if (this.storage) {
      try {
        const raw = await this.storage.getItem(LEDGER_KEY);
        if (raw) this.ledger = { files: {}, coverage: {}, pending: {}, ...JSON.parse(raw) };
      } catch {
        /* corrupt ledger -> start fresh; row-level dedup still protects the data */
      }
    }
    this.loaded = true;
    return this;
  }
  async #save() {
    if (this.storage) await this.storage.setItem(LEDGER_KEY, JSON.stringify(this.ledger));
  }

  // ------------------------------------------------------------------ accounts
  async #accountFor(provider, { serials = [], accountId = null, label = null } = {}) {
    if (accountId) return { accountId, how: 'given' };
    const votes = new Map();
    for (const s of serials) {
      const c = s ? this.engine.findCardByNumber(provider, s) : null;
      if (c) votes.set(c.accountId, (votes.get(c.accountId) ?? 0) + 1);
    }
    if (votes.size) return { accountId: [...votes.entries()].sort((a, b) => b[1] - a[1])[0][0], how: 'card-match' };
    const accs = this.engine.listAccounts({ provider });
    if (accs.length === 1) return { accountId: accs[0].accountId, how: 'single-account' };
    if (accs.length === 0) {
      const a = await this.engine.addAccount({ provider, label: label ?? PROVIDER_NAME[provider] });
      return { accountId: a.accountId, how: 'created' };
    }
    return { accountId: null, how: 'ambiguous', candidates: accs.map((a) => ({ accountId: a.accountId, label: a.label })) };
  }

  #cover(key, from, to) {
    if (!key || !from || !to) return;
    this.ledger.coverage[key] = mergeRanges([...(this.ledger.coverage[key] ?? []), { from, to }]);
  }

  // ------------------------------------------------------------------ import
  /**
   * @param {Array<{name?:string, mime?:string, bytes?:Uint8Array|ArrayBuffer, text?:string, source?:string}>} files
   * @param {{accountId?:string|null, confirm?:boolean}} [opts]
   */
  async importFiles(files, opts = {}) {
    if (!this.loaded) await this.load();
    const results = [];
    for (const f of files) {
      let r;
      try {
        r = await this.#importOne(f, opts);
      } catch (e) {
        r = { name: f.name ?? null, status: ImportStatus.ERROR, error: e.message };
      }
      results.push(r);
    }
    await this.#save();
    const sum = (k) => results.reduce((s, r) => s + (r[k] ?? 0), 0);
    return { files: results.length, imported: results.filter((r) => r.status === ImportStatus.IMPORTED).length, inserted: sum('inserted'), duplicates: sum('duplicates'), results };
  }

  async #importOne(f, opts) {
    const bytes = f.bytes ? (f.bytes instanceof Uint8Array ? f.bytes : new Uint8Array(f.bytes)) : new TextEncoder().encode(f.text ?? '');
    if (bytes.length > 20 * 1024 * 1024) return { name: f.name, status: ImportStatus.ERROR, error: 'file larger than 20 MB' };
    const hash = await sha256(bytes);
    const prev = this.ledger.files[hash];
    if (prev?.status === ImportStatus.IMPORTED) return { name: f.name, hash, status: ImportStatus.DUPLICATE_FILE, firstImportedAt: prev.importedAt, docType: prev.docType, inserted: 0, duplicates: prev.rows ?? 0 };
    const doc = await readDocument({ name: f.name, mime: f.mime, bytes, text: f.text });
    const base = { name: f.name ?? null, hash, format: doc.format, provider: doc.provider ?? null, docType: doc.docType ?? DocType.UNKNOWN, source: f.source ?? 'file' };
    if (doc.error) return this.#record({ ...base, status: ImportStatus.ERROR, error: doc.error });
    const out = await this.#dispatch(doc, bytes, base, opts);
    return this.#record({ ...base, ...out });
  }

  #record(entry) {
    const { preview, ...meta } = entry;
    if (entry.status !== ImportStatus.DUPLICATE_FILE) this.ledger.files[entry.hash] = { ...meta, importedAt: this.now(), attempts: (this.ledger.files[entry.hash]?.attempts ?? 0) + 1 };
    return entry;
  }

  async #dispatch(doc, bytes, base, opts) {
    switch (doc.docType) {
      case DocType.EXAT_USAGE_REPORT: {
        const parsed = parseExatUsageReport(doc.text);
        const acc = await this.#accountFor('easypass', { serials: [parsed.card.serial], accountId: opts.accountId });
        if (!acc.accountId) return { status: ImportStatus.NEEDS_ACCOUNT, candidates: acc.candidates };
        const r = await this.registry.get('easypass', K.STATEMENT).importExatUsageReport({ accountId: acc.accountId, text: doc.text });
        if (!r.ok) return { status: ImportStatus.ERROR, error: r.reason };
        const from = parsed.period.from ?? parsed.transactions.map((t) => t.occurredAt).sort()[0];
        const to = parsed.period.to ?? parsed.transactions.map((t) => t.occurredAt).sort().pop();
        this.#cover(`easypass|${parsed.card.serial ? digest(`exat-card|${parsed.card.serial}`) : 'unknown'}`, from, to);
        return { status: ImportStatus.IMPORTED, accountId: acc.accountId, account: acc.how, cardLast4: parsed.card.serial?.slice(-4) ?? null, period: { from, to }, rows: r.rows, inserted: r.inserted, duplicates: r.duplicates + r.merged, checks: r.checks, warnings: r.warnings };
      }
      case DocType.EXAT_CARD_LIST: {
        const parsed = parseExatCardList(doc.text);
        const acc = await this.#accountFor('easypass', { serials: parsed.cards.map((c) => c.serial), accountId: opts.accountId });
        if (!acc.accountId) return { status: ImportStatus.NEEDS_ACCOUNT, candidates: acc.candidates };
        const r = await this.registry.get('easypass', K.STATEMENT).importExatCardList({ accountId: acc.accountId, text: doc.text });
        return { status: ImportStatus.IMPORTED, accountId: acc.accountId, account: acc.how, rows: parsed.cards.length, inserted: 0, duplicates: 0, cardsAdded: r.cardsCreated, cardsMatched: r.cardsMatched, balances: r.balances, warnings: r.warnings };
      }
      case DocType.STATEMENT_CSV: {
        if (!doc.provider) return { status: ImportStatus.UNSUPPORTED, error: 'cannot tell which provider this CSV belongs to' };
        const pre = parseStatement({ content: doc.csv, profile: this.engine.registry.get(doc.provider).statementProfile });
        const numbers = [...new Set(pre.rows.map((r) => r.cardNumber).filter(Boolean))];
        const acc = await this.#accountFor(doc.provider, { serials: numbers, accountId: opts.accountId });
        if (!acc.accountId) return { status: ImportStatus.NEEDS_ACCOUNT, candidates: acc.candidates };
        // cards named in the owner's own statement are added to the resolved account (never moved between accounts)
        let cardsCreated = 0;
        for (const n of numbers) {
          if (!this.engine.findCardByNumber(doc.provider, n)) {
            await this.engine.addCard({ accountId: acc.accountId, cardNumber: n });
            cardsCreated++;
          }
        }
        const r = await this.engine.importStatement({ provider: doc.provider, accountId: acc.accountId, content: doc.csv, fileName: base.name });
        const dates = pre.rows.map((t) => t.occurredAt).filter(Boolean).sort();
        const from = dates[0] ?? null;
        const to = dates[dates.length - 1] ?? null;
        for (const n of numbers) this.#cover(`${doc.provider}|${digest(`card|${n}`)}`, from, to);
        return { status: r.errors?.length && !r.inserted && !r.duplicates && !r.merged ? ImportStatus.ERROR : ImportStatus.IMPORTED, accountId: acc.accountId, account: acc.how, cardsCreated, rows: r.totalRows, inserted: r.inserted, duplicates: r.duplicates + (r.merged ?? 0), errors: r.errors?.slice(0, 5).map((e) => ({ line: e.line, message: e.message })), provisionalProfile: !!r.provisional, period: { from, to } };
      }
      case DocType.EMAIL: {
        const mail = readMailParts(doc.text);
        const children = mail.attachments.length ? await this.importFiles(mail.attachments.map((a) => ({ name: a.filename, mime: a.contentType, bytes: a.bytes, source: 'email-attachment' })), opts) : null;
        const body = parseProviderEmail(doc.text);
        let bodyResult = null;
        if (body.accepted) bodyResult = await this.registry.get(body.record.provider, K.EMAIL).ingest([doc.text]);
        const inserted = (children?.inserted ?? 0) + (bodyResult?.inserted ?? 0);
        const recognised = children?.results.some((c) => c.status === ImportStatus.IMPORTED || c.status === ImportStatus.DUPLICATE_FILE || c.status === ImportStatus.NEEDS_CONFIRMATION);
        return { status: recognised || bodyResult ? ImportStatus.IMPORTED : ImportStatus.UNSUPPORTED, provider: body.sender?.provider ?? null, senderVerified: body.sender?.verified ?? false, attachments: children?.results ?? [], body: body.accepted ? bodyResult : { skipped: body.reason }, inserted, duplicates: children?.duplicates ?? 0 };
      }
      case DocType.NOTIFICATION_TEXT: {
        // the owner explicitly shared this text (e.g. an SMS via Android share) — no listener consent needed
        const p = parseNotification({ channel: 'sms', text: doc.text, appName: 'shared-text' });
        if (!p.accepted) return { status: ImportStatus.UNSUPPORTED, error: p.reason };
        const c = this.registry.get(p.record.provider, K.NOTIFICATION);
        const r = await c.ingestor.ingestRecords([p.record], { source: 'notification' });
        return { status: ImportStatus.IMPORTED, provider: p.record.provider, inserted: r.inserted, duplicates: r.duplicates + r.merged + r.repeatedMessage, queuedForReview: r.queuedForReview };
      }
      case DocType.MPASS_STATEMENT:
      case DocType.MFLOW_BILL:
      case DocType.EXAT_RECEIPT:
        return this.#provisional(doc, base, opts);
      default:
        return { status: ImportStatus.UNSUPPORTED, error: 'not a recognised toll statement' };
    }
  }

  async #provisional(doc, base, opts) {
    const parsed = doc.docType === DocType.MPASS_STATEMENT ? parseMPassStatement(doc.text) : doc.docType === DocType.MFLOW_BILL ? parseMFlowBill(doc.text) : { provisional: true, provider: 'easypass', docType: doc.docType, transactions: [], warnings: ['EXAT receipt layout not verified; preview only'] };
    const id = `pv_${base.hash.slice(0, 12)}`;
    const preview = { id, provider: parsed.provider, docType: parsed.docType, plate: parsed.plate ?? null, cardLast4: parsed.card?.serial?.slice(-4) ?? null, balanceTHB: parsed.card?.balanceTHB ?? null, dueDate: parsed.dueDate ?? null, totalTHB: parsed.totalTHB ?? null, rows: (parsed.transactions ?? parsed.items ?? []).length, sample: (parsed.transactions ?? parsed.items ?? []).slice(0, 5), warnings: parsed.warnings };
    this.ledger.pending[id] = { parsed, hash: base.hash, name: base.name, accountId: opts.accountId ?? null };
    if (!opts.confirm) return { status: ImportStatus.NEEDS_CONFIRMATION, pendingId: id, preview };
    return this.confirmPending(id, opts, true);
  }

  /** Owner looked at the preview and confirmed it. */
  async confirmPending(id, { accountId = null } = {}, internal = false) {
    const p = this.ledger.pending[id];
    if (!p) return { status: ImportStatus.ERROR, error: 'pending import not found' };
    const { parsed } = p;
    let inserted = 0;
    let duplicates = 0;
    if (parsed.provider === 'mpass') {
      const acc = await this.#accountFor('mpass', { serials: [parsed.card.serial], accountId: accountId ?? p.accountId });
      if (!acc.accountId) return { status: ImportStatus.NEEDS_ACCOUNT, candidates: acc.candidates };
      if (!parsed.card.serial) return { status: ImportStatus.ERROR, error: 'statement has no card number' };
      const card = this.engine.findCardByNumber('mpass', parsed.card.serial) ?? (await this.engine.addCard({ accountId: acc.accountId, cardNumber: parsed.card.serial }));
      for (const t of parsed.transactions) {
        const r = await this.engine.addTransaction({ cardId: card.cardId, type: t.type, occurredAt: t.occurredAt, plazaName: t.plazaName, amountTHB: t.amountTHB, providerTxId: `mpass:${digest(`${card.fingerprint}|${t.occurredAt}|${t.plazaName}|${t.type}|${t.amountTHB}`)}` }, { source: 'statement', commit: false });
        r.status === 'inserted' ? inserted++ : duplicates++;
      }
      if (parsed.card.balanceTHB != null) await this.engine.recordBalance({ cardId: card.cardId, amountTHB: parsed.card.balanceTHB, asOf: this.now(), source: 'statement' }, { commit: false });
      this.engine.recordSyncAttempt('mpass', acc.accountId, 'statement', 'ok', { transactions: inserted });
      await this.engine.save();
    } else if (parsed.provider === 'mflow') {
      if (!parsed.plate) return { status: ImportStatus.ERROR, error: 'bill has no plate' };
      for (const it of parsed.items) {
        const r = await this.engine.addOutstanding({ provider: 'mflow', plate: parsed.plate, tripAt: it.occurredAt, plazaName: it.plazaName ?? '', amountTHB: it.amountTHB, dueDate: parsed.dueDate ?? undefined, source: 'statement' });
        r.status === 'inserted' ? inserted++ : duplicates++;
      }
    } else return { status: ImportStatus.UNSUPPORTED, error: 'preview only for this document type' };
    delete this.ledger.pending[id];
    const entry = { ...(this.ledger.files[p.hash] ?? {}), status: ImportStatus.IMPORTED, confirmedAt: this.now(), inserted, duplicates, rows: inserted + duplicates };
    this.ledger.files[p.hash] = entry;
    if (!internal) await this.#save();
    return { status: ImportStatus.IMPORTED, inserted, duplicates, provisional: true };
  }

  // ------------------------------------------------------------------ history / coverage
  history({ limit = 100 } = {}) {
    return Object.entries(this.ledger.files).map(([hash, e]) => ({ ...e, hash: hash.slice(0, 12) })).sort((a, b) => (a.importedAt < b.importedAt ? 1 : -1)).slice(0, limit);
  }
  pending() {
    return Object.entries(this.ledger.pending).map(([id, p]) => ({ id, name: p.name, provider: p.parsed.provider, docType: p.parsed.docType }));
  }
  failed() {
    return this.history({ limit: 1000 }).filter((e) => e.status === ImportStatus.ERROR);
  }
  /** Imported date ranges per card/plate and the gaps between them (multi-month imports). */
  coverage() {
    return Object.entries(this.ledger.coverage).map(([key, ranges]) => {
      const gaps = [];
      for (let i = 1; i < ranges.length; i++) gaps.push({ from: new Date(new Date(ranges[i - 1].to).getTime() + DAY).toISOString().slice(0, 10), to: new Date(new Date(ranges[i].from).getTime() - DAY).toISOString().slice(0, 10) });
      return { key, provider: key.split('|')[0], ranges, gaps };
    });
  }
}
