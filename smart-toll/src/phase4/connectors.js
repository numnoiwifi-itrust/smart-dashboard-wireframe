// Phase 4 — Universal Toll Data Connector: eight independent connectors + a registry that picks a
// source per provider by capability and permission, with fallback.
//
// Every connector:
//   - is enabled/disabled on its own (per provider) and can never affect another provider;
//   - reports availability() BEFORE doing anything; unavailable connectors are skipped by the registry;
//   - returns an IngestReport-like result and never fabricates data: Mock is never used as a fallback
//     for real data and its output is always labelled mock;
//   - is read-only: no connector exposes top-up / payment / write operations.

import { ProviderError, ProviderErrorCode } from '../sync/errors.js';
import { ErrorCode, fail } from '../model.js';
import { ConnectorKind, FALLBACK_ORDER, feasibilityOf, Verdict } from './status.js';
import { Channel, ChannelState } from '../phase3/channels.js';
import { parseNotification } from './parsers/notification-parser.js';
import { parseProviderEmail } from './parsers/email-parser.js';
import { parseExatCardList } from './parsers/exat-card-list.js';
import { parseExatUsageReport } from './parsers/exat-usage-report.js';
import { extractPdfText } from './parsers/pdf-text.js';
import { Ingestor } from './ingest.js';

const FORBIDDEN_METHODS = ['topUp', 'pay', 'payBill', 'transfer', 'submitPayment', 'readAppData', 'readOtherAppStorage', 'accessibilityScrape', 'solveCaptcha', 'readOtp', 'readSms'];
export function assertReadOnlyBridge(bridge, what) {
  if (!bridge) return;
  for (const m of FORBIDDEN_METHODS) if (typeof bridge[m] === 'function') throw new ProviderError(ProviderErrorCode.READ_ONLY_VIOLATION, `${what} must not expose ${m}()`);
}

class BaseConnector {
  constructor({ kind, provider, enabled = true }) {
    this.kind = kind;
    this.provider = provider;
    this.enabled = enabled;
  }
  get feasibility() {
    return feasibilityOf(this.provider, this.kind);
  }
  /** @returns {{available:boolean, reason?:string, verdict:string}} */
  availability() {
    if (!this.enabled) return { available: false, reason: 'disabled', verdict: this.feasibility.verdict };
    return this._availability();
  }
  _availability() {
    return { available: true, verdict: this.feasibility.verdict };
  }
  /** Pull-style refresh. Push-style connectors (notification / e-mail / statement) return { pushOnly:true }. */
  async refresh() {
    return { ok: true, pushOnly: true, kind: this.kind, provider: this.provider };
  }
  describe() {
    const a = this.availability();
    return { kind: this.kind, provider: this.provider, enabled: this.enabled, ...a, data: this.feasibility.data, notes: this.feasibility.notes };
  }
}

/** Live channels reuse the Phase 3 gate (written provider authorization) and the engine's sync. */
class LiveChannelConnector extends BaseConnector {
  constructor({ kind, provider, engine, phase3Provider, authorizations = null, hasBridge = false, channel }) {
    super({ kind, provider });
    this.engine = engine;
    this.p3 = phase3Provider;
    this.authorizations = authorizations;
    this.hasBridge = hasBridge;
    this.channel = channel;
  }
  _availability() {
    const ch = this.p3?.channels({ authorizations: this.authorizations, dataMode: this.engine.dataMode, now: new Date(this.engine.clock()).getTime(), hasBridge: this.hasBridge }).find((c) => c.channel === this.channel);
    if (!ch || ch.state !== ChannelState.AVAILABLE) return { available: false, reason: ch?.reason ?? 'not offered', verdict: this.feasibility.verdict };
    return { available: true, verdict: this.feasibility.verdict };
  }
  async refresh({ trigger = 'manual' } = {}) {
    const a = this.availability();
    if (!a.available) return { ok: false, kind: this.kind, provider: this.provider, skipped: a.reason };
    const accounts = [];
    for (const acc of this.engine.listAccounts({ provider: this.provider })) accounts.push(await this.engine.syncAccount(acc.accountId, { trigger }));
    return { ok: accounts.every((r) => r.ok || r.skipped), kind: this.kind, provider: this.provider, accounts };
  }
}

export class OfficialAPIConnector extends LiveChannelConnector {
  constructor(o) {
    super({ ...o, kind: ConnectorKind.OFFICIAL_API, channel: Channel.OFFICIAL_API });
  }
}

export class AuthorizedWebConnector extends LiveChannelConnector {
  constructor(o) {
    super({ ...o, kind: ConnectorKind.AUTHORIZED_WEB, channel: Channel.AUTHORIZED_ACCOUNT });
  }
}

/**
 * Android: only contracts the provider app PUBLISHES (intents / content providers / app links).
 * Reading another app's storage, accessibility scraping or credential extraction is refused.
 * bridge: { publishedContracts(pkg) -> string[], openOfficialApp(pkg) -> Promise<boolean>, query?(pkg, contract) }
 */
export class AndroidAppConnector extends BaseConnector {
  constructor({ provider, bridge = null, packageName = null }) {
    super({ kind: ConnectorKind.ANDROID_APP, provider });
    assertReadOnlyBridge(bridge, 'AndroidAppBridge');
    this.bridge = bridge;
    this.packageName = packageName;
  }
  contracts() {
    return this.bridge && this.packageName ? this.bridge.publishedContracts?.(this.packageName) ?? [] : [];
  }
  _availability() {
    if (!this.bridge) return { available: false, reason: 'no Android host bridge', verdict: this.feasibility.verdict };
    if (!this.contracts().length) return { available: false, reason: 'provider app publishes no data contract', verdict: Verdict.NOT_SUPPORTED };
    return { available: true, verdict: this.feasibility.verdict };
  }
  /** Always allowed: hand the owner over to the official app (no data read). */
  async openOfficialApp() {
    if (!this.bridge?.openOfficialApp || !this.packageName) return false;
    return !!(await this.bridge.openOfficialApp(this.packageName));
  }
}

/** Push connector base: owner-provided content -> parse -> ingest. */
class PushConnector extends BaseConnector {
  constructor({ kind, provider, engine, ingestor = null }) {
    super({ kind, provider });
    this.engine = engine;
    this.ingestor = ingestor ?? new Ingestor({ engine });
  }
  _availability() {
    if (this.engine.dataMode === 'mock') return { available: false, reason: 'real data is refused in mock mode', verdict: this.feasibility.verdict };
    return { available: true, verdict: this.feasibility.verdict };
  }
  #guard() {
    const a = this.availability();
    if (!a.available) throw new ProviderError(ProviderErrorCode.MODE_VIOLATION, `${this.kind}/${this.provider}: ${a.reason}`);
  }
  async _ingestParsed(results, meta) {
    this.#guard();
    const accepted = results.filter((r) => r.accepted && r.record.provider === this.provider);
    const rejected = results.length - accepted.length;
    const rep = await this.ingestor.ingestRecords(accepted.map((r) => r.record), meta);
    return { ...rep, rejected, reasons: results.filter((r) => !r.accepted).map((r) => r.reason) };
  }
}

export class StatementConnector extends PushConnector {
  constructor(o) {
    super({ ...o, kind: ConnectorKind.STATEMENT });
  }
  /** Generic CSV / JSON statements (Phase 1 importer). */
  async importStatement({ accountId, cardId = null, content, format = 'auto', fileName = null }) {
    const a = this.availability();
    if (!a.available) throw new ProviderError(ProviderErrorCode.MODE_VIOLATION, a.reason);
    return this.engine.importStatement({ provider: this.provider, accountId, cardId, content, format, fileName });
  }
  /**
   * EXAT E-Service "รายงานข้อมูลการใช้บัตร": PDF bytes (extracted on device, no upload) or its text.
   * @param {{accountId:string, pdf?:Uint8Array|ArrayBuffer, text?:string, importedAt?:string}} o
   */
  async importExatUsageReport({ accountId, pdf = null, text = null, importedAt = this.engine.clock() }) {
    if (this.provider !== 'easypass') fail(ErrorCode.VALIDATION, 'EXAT usage report is an Easy Pass document');
    const a = this.availability();
    if (!a.available) throw new ProviderError(ProviderErrorCode.MODE_VIOLATION, a.reason);
    let src = text;
    if (pdf) {
      const r = await extractPdfText(pdf);
      if (!r.ok) return { ok: false, reason: r.reason };
      src = r.text;
    }
    const parsed = parseExatUsageReport(src);
    if (!parsed.transactions.length && parsed.card.balanceTHB == null) return { ok: false, reason: 'not an EXAT usage report', warnings: parsed.warnings };
    const rep = await this.ingestor.ingestUsageReport({ accountId, parsed, importedAt });
    return { ok: true, ...rep, profile: parsed.profile, period: parsed.period, rows: parsed.transactions.length, declaredCount: parsed.declaredCount, warnings: parsed.warnings, droppedPersonalLines: parsed.droppedPersonalLines };
  }

  /** EXAT card list (รายการบัตร) text: cards, OBU, plates and balances. */
  async importExatCardList({ accountId, text, importedAt = this.engine.clock() }) {
    if (this.provider !== 'easypass') fail(ErrorCode.VALIDATION, 'EXAT card list is an Easy Pass document');
    const a = this.availability();
    if (!a.available) throw new ProviderError(ProviderErrorCode.MODE_VIOLATION, a.reason);
    const parsed = parseExatCardList(text);
    const rep = await this.ingestor.ingestCardList({ accountId, parsed, importedAt });
    return { ...rep, profile: parsed.profile, warnings: parsed.warnings, droppedPersonalLines: parsed.droppedPersonalLines, totalTHB: parsed.totalTHB };
  }
}

export class NotificationConnector extends PushConnector {
  constructor(o) {
    super({ ...o, kind: ConnectorKind.NOTIFICATION });
    this.consent = o.consent ?? null; // { grantedAt, scope:'toll-provider-notifications' } from the host
  }
  _availability() {
    if (!this.consent?.grantedAt) return { available: false, reason: 'owner has not granted notification access', verdict: this.feasibility.verdict };
    return super._availability();
  }
  /** @param {Array<object>} notifications raw notification events from the host */
  async ingest(notifications, opts = {}) {
    const results = notifications.map((n) => parseNotification(n, opts));
    return this._ingestParsed(results, { source: 'notification' });
  }
}

export class EmailConnector extends PushConnector {
  constructor(o) {
    super({ ...o, kind: ConnectorKind.EMAIL });
  }
  /** @param {string[]} rawMessages RFC 822 messages the owner exported / forwarded */
  async ingest(rawMessages, opts = {}) {
    const results = rawMessages.map((m) => parseProviderEmail(m, opts));
    return this._ingestParsed(results, { source: 'email' });
  }
}

export class ManualConnector extends PushConnector {
  constructor(o) {
    super({ ...o, kind: ConnectorKind.MANUAL });
  }
  _availability() {
    return { available: true, verdict: this.feasibility.verdict };
  }
  async addTransaction(input) {
    return this.engine.addTransaction({ ...input, provider: this.provider }, { source: 'manual' });
  }
  async recordBalance(input) {
    return this.engine.recordBalance({ ...input, source: 'manual' });
  }
  async addOutstanding(input) {
    return this.engine.addOutstanding({ ...input, provider: this.provider, source: 'manual' });
  }
}

export class MockConnector4 extends BaseConnector {
  constructor({ provider, engine }) {
    super({ kind: ConnectorKind.MOCK, provider, enabled: engine.dataMode !== 'live' });
    this.engine = engine;
  }
  _availability() {
    if (this.engine.dataMode === 'live') return { available: false, reason: 'mock refused in live mode', verdict: this.feasibility.verdict };
    return { available: true, verdict: this.feasibility.verdict, isMock: true };
  }
  async refresh({ days = 30 } = {}) {
    const a = this.availability();
    if (!a.available) return { ok: false, kind: this.kind, provider: this.provider, skipped: a.reason };
    const out = [];
    for (const acc of this.engine.listAccounts({ provider: this.provider })) out.push(await this.engine.syncMock({ accountId: acc.accountId, days }));
    return { ok: true, kind: this.kind, provider: this.provider, isMock: true, accounts: out };
  }
}

/**
 * Registry: one set of connectors per provider. Selection walks FALLBACK_ORDER (or a custom order)
 * and returns the first AVAILABLE pull connector; push connectors are listed as "owner inputs".
 */
export class UniversalConnectorRegistry {
  constructor({ order = FALLBACK_ORDER } = {}) {
    this.order = order;
    this.byProvider = new Map();
  }
  register(connector) {
    if (!this.byProvider.has(connector.provider)) this.byProvider.set(connector.provider, new Map());
    this.byProvider.get(connector.provider).set(connector.kind, connector);
    return connector;
  }
  get(provider, kind) {
    return this.byProvider.get(provider)?.get(kind) ?? null;
  }
  setEnabled(provider, kind, enabled) {
    const c = this.get(provider, kind);
    if (!c) fail(ErrorCode.NOT_FOUND, `No ${kind} connector for ${provider}`);
    c.enabled = !!enabled;
    return c.describe();
  }
  providers() {
    return [...this.byProvider.keys()];
  }
  describe(provider) {
    return this.order.concat(ConnectorKind.MOCK).map((k) => this.get(provider, k)?.describe() ?? { kind: k, provider, enabled: false, available: false, reason: 'not installed', verdict: feasibilityOf(provider, k).verdict });
  }
  /** The plan the sync engine follows: primary pull source + fallbacks + owner inputs. */
  plan(provider) {
    const rows = this.describe(provider);
    const pull = rows.filter((r) => r.available && [ConnectorKind.OFFICIAL_API, ConnectorKind.AUTHORIZED_WEB, ConnectorKind.ANDROID_APP].includes(r.kind));
    const ownerInputs = rows.filter((r) => r.available && [ConnectorKind.STATEMENT, ConnectorKind.EMAIL, ConnectorKind.NOTIFICATION, ConnectorKind.MANUAL].includes(r.kind)).map((r) => r.kind);
    const mock = rows.find((r) => r.kind === ConnectorKind.MOCK && r.available);
    return { provider, primary: pull[0]?.kind ?? null, fallbacks: pull.slice(1).map((r) => r.kind), ownerInputs, mockAvailable: !!mock, unavailable: rows.filter((r) => !r.available).map((r) => ({ kind: r.kind, reason: r.reason })) };
  }
  /** Try pull connectors in order; stop at the first success. Never falls back to mock. */
  async refresh(provider, opts = {}) {
    const attempts = [];
    for (const kind of this.order) {
      const c = this.get(provider, kind);
      if (!c || ![ConnectorKind.OFFICIAL_API, ConnectorKind.AUTHORIZED_WEB, ConnectorKind.ANDROID_APP].includes(kind)) continue;
      const a = c.availability();
      if (!a.available) {
        attempts.push({ kind, skipped: a.reason });
        continue;
      }
      try {
        const r = await c.refresh(opts);
        attempts.push({ kind, ok: r.ok });
        if (r.ok) return { provider, ok: true, usedKind: kind, attempts };
      } catch (e) {
        attempts.push({ kind, ok: false, error: e.code ?? 'ERROR', transient: !!e.transient });
      }
    }
    return { provider, ok: false, usedKind: null, attempts, needsOwnerInput: this.plan(provider).ownerInputs };
  }
}

/** Build the standard registry for the three providers. */
export function createUniversalRegistry({ engine, phase3Providers = {}, authorizations = null, accountBridgeAvailable = false, androidBridge = null, notificationConsent = null, packages = {} } = {}) {
  const reg = new UniversalConnectorRegistry();
  const ingestor = new Ingestor({ engine });
  for (const provider of ['easypass', 'mpass', 'mflow']) {
    const p3 = phase3Providers[provider] ?? null;
    reg.register(new OfficialAPIConnector({ provider, engine, phase3Provider: p3, authorizations }));
    reg.register(new AuthorizedWebConnector({ provider, engine, phase3Provider: p3, authorizations, hasBridge: accountBridgeAvailable }));
    reg.register(new AndroidAppConnector({ provider, bridge: androidBridge, packageName: packages[provider] ?? (provider === 'easypass' ? 'th.co.exat.android.exatportal' : null) }));
    reg.register(new StatementConnector({ provider, engine, ingestor }));
    reg.register(new NotificationConnector({ provider, engine, ingestor, consent: notificationConsent }));
    reg.register(new EmailConnector({ provider, engine, ingestor }));
    reg.register(new ManualConnector({ provider, engine, ingestor }));
    reg.register(new MockConnector4({ provider, engine }));
  }
  return reg;
}
