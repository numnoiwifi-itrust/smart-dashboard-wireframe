// Phase 5 — Android Notification Connector: access manager (prototype).
//
// Host side (Android, NOT part of this repo): a NotificationListenerService that the owner enables in
// Settings > Notification access. The service MUST filter by package name natively and forward only
// allowlisted notifications to the WebView: { packageName, appName, title, text, postedAt, channel:'app' }.
// This module is the second gate (defence in depth) and the policy:
//   - package allowlist; everything else is dropped BEFORE its text is looked at, and never stored;
//   - OTP / password / verification messages are dropped and never stored (even from allowlisted apps);
//   - the owner can switch the whole connector, or one app, on and off at any time;
//   - parsed data is split into VERIFIED (complete, written to the ledger) and INCOMPLETE (review queue);
//   - duplicates against statements / e-mail are removed by the engine (near-match 5 min + plaza);
//   - raw notification text is never persisted; the activity log keeps counts and reasons only.
// Google Play: NotificationListenerService is allowed with user enablement; READ_SMS / RECEIVE_SMS are
// not used (default-SMS-app only). SMS texts can still be imported by the owner via Share.

import { parseNotification } from '../phase4/parsers/notification-parser.js';
import { looksSensitive } from '../phase4/parsers/text-utils.js';
import { ConnectorKind as K } from '../phase4/status.js';

const SETTINGS_KEY = 'dashx.smarttoll.notification-access.v1';

/**
 * Official provider apps. packageVerified:true = id seen on the official Google Play URL;
 * false = id from third-party app indexes only -> confirm on a real device (setAppPackage) before relying on it.
 */
export const DEFAULT_ALLOWLIST = Object.freeze([
  { provider: 'easypass', packageName: 'th.co.exat.android.exatportal', appName: 'EXAT Portal', packageVerified: true, enabled: true },
  { provider: 'mpass', packageName: 'th.co.smarttraffic.mpass', appName: 'M-Pass', packageVerified: false, enabled: true },
  { provider: 'mflow', packageName: 'th.go.doh.mflow', appName: 'MFlowThai', packageVerified: false, enabled: true },
]);

export const DropReason = Object.freeze({
  DISABLED: 'connector-disabled',
  NOT_ALLOWLISTED: 'package-not-allowlisted',
  APP_DISABLED: 'app-disabled-by-owner',
  SENSITIVE: 'otp-or-credential-dropped',
});

export class NotificationAccessManager {
  /** @param {{registry:any, storage?:any, now?:()=>string}} o */
  constructor({ registry, storage = null, now = () => new Date().toISOString() }) {
    this.registry = registry;
    this.storage = storage;
    this.now = now;
    this.settings = { enabled: false, grantedAt: null, apps: DEFAULT_ALLOWLIST.map((a) => ({ ...a })) };
    this.stats = { received: 0, dropped: {}, verified: 0, incomplete: 0, duplicates: 0 };
  }
  async load() {
    try {
      const raw = this.storage ? await this.storage.getItem(SETTINGS_KEY) : null;
      if (raw) this.settings = { ...this.settings, ...JSON.parse(raw) };
    } catch {
      /* keep defaults (disabled) */
    }
    this.#applyConsent();
    return this;
  }
  async #save() {
    if (this.storage) await this.storage.setItem(SETTINGS_KEY, JSON.stringify(this.settings));
  }
  #applyConsent() {
    for (const p of ['easypass', 'mpass', 'mflow']) {
      const c = this.registry.get(p, K.NOTIFICATION);
      if (c) c.consent = this.settings.enabled ? { grantedAt: this.settings.grantedAt, scope: 'toll-provider-notifications' } : null;
    }
  }

  /** Owner turned the connector on (after enabling Notification access in Android settings). */
  async enable() {
    this.settings.enabled = true;
    this.settings.grantedAt = this.now();
    this.#applyConsent();
    await this.#save();
    return this.describe();
  }
  async disable() {
    this.settings.enabled = false;
    this.settings.grantedAt = null;
    this.#applyConsent();
    await this.#save();
    return this.describe();
  }
  async setAppEnabled(packageName, on) {
    const a = this.settings.apps.find((x) => x.packageName === packageName);
    if (!a) throw new Error('package is not on the allowlist');
    a.enabled = !!on;
    await this.#save();
    return this.describe();
  }
  /** Owner confirms the package id seen on the device (Settings > Apps) or adds the official app. */
  async setAppPackage(provider, packageName, { appName = null } = {}) {
    if (!/^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/i.test(packageName)) throw new Error('invalid package name');
    const a = this.settings.apps.find((x) => x.provider === provider);
    if (a) Object.assign(a, { packageName, appName: appName ?? a.appName, packageVerified: true });
    else this.settings.apps.push({ provider, packageName, appName: appName ?? packageName, packageVerified: true, enabled: true });
    await this.#save();
    return this.describe();
  }
  /** Packages the Android host should listen to (the native filter). */
  packageFilter() {
    return this.settings.enabled ? this.settings.apps.filter((a) => a.enabled).map((a) => a.packageName) : [];
  }
  describe() {
    return { enabled: this.settings.enabled, grantedAt: this.settings.grantedAt, apps: this.settings.apps.map((a) => ({ ...a })), stats: { ...this.stats, dropped: { ...this.stats.dropped } } };
  }

  #drop(reason) {
    this.stats.dropped[reason] = (this.stats.dropped[reason] ?? 0) + 1;
    return { status: 'dropped', reason };
  }

  /** One notification event from the host. Returns a summary without any message text. */
  async handle(event) {
    this.stats.received++;
    if (!this.settings.enabled) return this.#drop(DropReason.DISABLED);
    const app = this.settings.apps.find((a) => a.packageName === event?.packageName);
    if (!app) return this.#drop(DropReason.NOT_ALLOWLISTED); // text not inspected
    if (!app.enabled) return this.#drop(DropReason.APP_DISABLED);
    if (looksSensitive(`${event.title ?? ''} ${event.text ?? ''}`)) return this.#drop(DropReason.SENSITIVE);
    const parsed = parseNotification({ ...event, channel: 'app' }, { extraSources: [{ provider: app.provider, packages: [app.packageName], appNames: [app.appName], keywords: [] }] });
    if (!parsed.accepted) return { status: 'ignored', reason: parsed.reason, provider: app.provider };
    const c = this.registry.get(parsed.record.provider, K.NOTIFICATION);
    const r = await c.ingestor.ingestRecords([parsed.record], { source: 'notification' });
    const dup = (r.duplicates ?? 0) + (r.merged ?? 0) + (r.repeatedMessage ?? 0);
    this.stats.duplicates += dup;
    if (r.queuedForReview) {
      this.stats.incomplete++;
      return { status: 'incomplete', provider: parsed.record.provider, kind: parsed.record.kind, confidence: parsed.record.confidence, missing: missingFields(parsed.record) };
    }
    if (dup) return { status: 'duplicate', provider: parsed.record.provider, kind: parsed.record.kind };
    this.stats.verified++;
    return { status: 'verified', provider: parsed.record.provider, kind: parsed.record.kind, inserted: r.inserted };
  }
}

function missingFields(rec) {
  const m = [];
  if (rec.amountTHB == null && rec.balanceTHB == null) m.push('amount');
  if (!rec.occurredAt) m.push('time');
  if (rec.kind === 'toll' && !rec.plazaName) m.push('plaza');
  if (!rec.cardLast4 && !rec.plate) m.push('card-or-plate');
  return m;
}
