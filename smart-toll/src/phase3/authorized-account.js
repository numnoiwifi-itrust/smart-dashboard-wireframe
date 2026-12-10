// Phase 3 — Authorized Account connector (owner-in-the-loop, read-only).
//
// How it works (only once the provider has given written permission for this channel):
//   1. The host platform (Android WebView / Custom Tab / iOS ASWebAuthenticationSession) opens the
//      provider's OWN sign-in page through an `AccountBridge`. The owner types the password and solves
//      CAPTCHA / OTP there. Dash X never sees, stores or logs them.
//   2. The bridge returns an opaque session handle (and its expiry) — stored only in the SecretStore.
//   3. Data is read through a provider-approved read-only export (`bridge.exportData`). No page
//      scraping, no form automation, no CAPTCHA/OTP bypass, no payment or top-up.
//   4. When the provider session expires the connector reports SESSION_EXPIRED; the owner signs in
//      again. There is no silent re-login (that would need stored credentials).
//
// Without a valid authorization the connector refuses every call with PROVIDER_UNAVAILABLE.

import { ConnectorKind } from '../sync/connectors.js';
import { ProviderError, ProviderErrorCode, redact } from '../sync/errors.js';
import { Channel, checkAuthorization } from './channels.js';

export const AUTHORIZED_ACCOUNT_KIND = 'authorized-account';

const WRITE_METHOD = /^(pay|topup|topUp|top_up|transfer|charge|withdraw|debit|refund|purchase|autoPay|autoTopup|submitForm|fillForm|solveCaptcha|bypass)/;
const SECRET_KEY = /^(password|passwd|pwd|otp|pin|captcha|cookie|cookies|set-cookie|token|accessToken|refreshToken|access_token|refresh_token|session|sessionId|secret)$/i;

/** Throws if any object in the provider export carries a credential-like key. */
export function assertNoSecrets(value, path = 'snapshot') {
  if (value == null || typeof value !== 'object') return;
  for (const [k, v] of Object.entries(value)) {
    if (SECRET_KEY.test(k)) throw new ProviderError(ProviderErrorCode.INVALID_RESPONSE, `Provider export contains a credential field (${path}.${k}); rejected`);
    if (v && typeof v === 'object') assertNoSecrets(v, `${path}.${k}`);
  }
}

/**
 * @typedef {object} AccountBridge  implemented by the host platform, never by the engine
 * @property {(o:{providerId:string, accountId:string, officialUrl:string}) => Promise<{handle:string, expiresAt?:number, accountRef?:string}>} openOfficialSignIn
 * @property {(o:{handle:string}) => Promise<boolean>} isSessionValid
 * @property {(o:{handle:string, since?:string|null}) => Promise<object>} exportData  provider-approved read-only export
 * @property {(o:{handle:string}) => Promise<void>} [signOut]
 */

export class AuthorizedAccountConnector {
  /**
   * @param {{provider:any, authorization:object|null, bridge:AccountBridge, now?:()=>number}} o
   *   provider: an EasyPassProvider / MPassProvider / MFlowProvider (normalizes the export)
   */
  constructor({ provider, authorization, bridge, now = () => Date.now() }) {
    if (!provider?.id) throw new TypeError('AuthorizedAccountConnector: provider required');
    this.provider = provider;
    this.providerId = provider.id;
    this.kind = AUTHORIZED_ACCOUNT_KIND;
    this.isLive = true;
    this.authMethod = 'owner-sign-in-on-provider-page';
    this.authorization = authorization ?? null;
    this.now = now;
    this.bridge = bridge ?? null;
    if (this.bridge) {
      const names = [...Object.keys(this.bridge), ...Object.getOwnPropertyNames(Object.getPrototypeOf(this.bridge) ?? {})];
      const bad = names.filter((n) => WRITE_METHOD.test(n) && typeof this.bridge[n] === 'function');
      if (bad.length) throw new ProviderError(ProviderErrorCode.READ_ONLY_VIOLATION, `Account bridge exposes write/automation methods: ${bad.join(', ')}`);
    }
  }

  #auth() {
    const r = checkAuthorization(this.authorization, { providerId: this.providerId, channel: Channel.AUTHORIZED_ACCOUNT, now: this.now() });
    if (!r.ok) throw new ProviderError(ProviderErrorCode.PROVIDER_UNAVAILABLE, `${this.provider.displayName}: authorized account channel not permitted — ${r.reason}`);
    if (!this.bridge) throw new ProviderError(ProviderErrorCode.PROVIDER_UNAVAILABLE, `${this.provider.displayName}: no account bridge on this platform`);
  }

  describe() {
    const r = checkAuthorization(this.authorization, { providerId: this.providerId, channel: Channel.AUTHORIZED_ACCOUNT, now: this.now() });
    return {
      kind: this.kind, isLive: true, authMethod: this.authMethod, available: r.ok && !!this.bridge,
      reason: r.ok ? (this.bridge ? null : 'no account bridge on this platform') : r.reason,
      authorization: this.authorization ? { grantedBy: this.authorization.grantedBy, reference: this.authorization.reference, validUntil: this.authorization.validUntil ?? null } : null,
    };
  }

  async beginConnect({ accountId }) {
    this.#auth();
    return { step: 'owner-sign-in', providerId: this.providerId, accountId, officialUrl: this.provider.officialSignInUrl, note: 'เจ้าของบัญชีเข้าสู่ระบบ กรอก CAPTCHA และ OTP ด้วยตนเองบนหน้าของผู้ให้บริการ' };
  }

  async completeConnect({ accountId }) {
    this.#auth();
    let r;
    try {
      r = await this.bridge.openOfficialSignIn({ providerId: this.providerId, accountId, officialUrl: this.provider.officialSignInUrl });
    } catch (e) {
      throw new ProviderError(ProviderErrorCode.AUTH_FAILED, `Owner sign-in not completed: ${redact(e?.message)}`);
    }
    if (!r?.handle) throw new ProviderError(ProviderErrorCode.AUTH_FAILED, 'Owner sign-in returned no session');
    return { session: { handle: r.handle, expiresAt: r.expiresAt ?? null, channel: Channel.AUTHORIZED_ACCOUNT }, externalAccountRef: r.accountRef ?? null };
  }

  /** No silent re-login: an invalid provider session always needs the owner. */
  async refresh({ session }) {
    this.#auth();
    if (session?.handle && (await this.bridge.isSessionValid({ handle: session.handle }))) return session;
    throw new ProviderError(ProviderErrorCode.SESSION_EXPIRED, 'Provider session expired; owner must sign in again on the provider page');
  }

  async fetchSnapshot({ session, since = null }) {
    this.#auth();
    if (!session?.handle) throw new ProviderError(ProviderErrorCode.SESSION_EXPIRED, 'Not signed in');
    if (session.expiresAt && this.now() >= session.expiresAt) throw new ProviderError(ProviderErrorCode.SESSION_EXPIRED, 'Provider session expired; owner must sign in again');
    if (!(await this.bridge.isSessionValid({ handle: session.handle }))) throw new ProviderError(ProviderErrorCode.SESSION_EXPIRED, 'Provider session expired; owner must sign in again');
    let raw;
    try {
      raw = await this.bridge.exportData({ handle: session.handle, since });
    } catch (e) {
      if (e instanceof ProviderError) throw e;
      throw new ProviderError(ProviderErrorCode.NETWORK, `Provider export failed: ${redact(e?.message)}`);
    }
    assertNoSecrets(raw);
    try {
      return this.provider.normalizeSnapshot(raw);
    } catch (e) {
      if (e instanceof ProviderError) throw e;
      throw new ProviderError(ProviderErrorCode.INVALID_RESPONSE, `Provider export could not be read: ${redact(e?.message)}`);
    }
  }

  async disconnect({ session }) {
    if (session?.handle && this.bridge?.signOut) {
      try {
        await this.bridge.signOut({ handle: session.handle });
      } catch {
        /* best effort */
      }
    }
  }
}

export { ConnectorKind };
