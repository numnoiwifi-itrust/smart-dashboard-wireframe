// Account connectors — how an adapter reaches a provider account.
//
// Phase 2 reality (see PROVIDER-RESEARCH.md): none of Easy Pass, M-Pass or M-Flow offers an
// authorized third-party channel. So the three real adapters use UnavailableConnector, and the
// only "live-capable" code is PartnerApiConnector: a read-only OAuth 2.0 (Authorization Code + PKCE)
// client that stays DISABLED until a provider issues real endpoints + client credentials.
// It is tested only against a simulated partner (tests/), never against a real provider.
//
// Rules enforced here:
//   - read-only: only GET requests to the provider API; no payment/top-up methods exist
//   - the owner signs in and confirms OTP on the PROVIDER's page; Dash X never sees password/OTP
//   - tokens go to the SecretStore only (never the Toll Store snapshot)
//   - no network code in this module: the host injects `transport`

import { ProviderError, ProviderErrorCode, redact } from './errors.js';

export const ConnectorKind = Object.freeze({ UNAVAILABLE: 'unavailable', PARTNER_API: 'partner-api', MOCK: 'mock' });

export class UnavailableConnector {
  constructor({ providerId, reason, alternatives = [] }) {
    this.providerId = providerId;
    this.kind = ConnectorKind.UNAVAILABLE;
    this.isLive = false;
    this.authMethod = 'none';
    this.reason = reason;
    this.alternatives = alternatives;
  }
  describe() {
    return { kind: this.kind, isLive: false, authMethod: 'none', available: false, reason: this.reason, alternatives: [...this.alternatives] };
  }
  #refuse() {
    throw new ProviderError(ProviderErrorCode.PROVIDER_UNAVAILABLE, this.reason);
  }
  async beginConnect() {
    this.#refuse();
  }
  async completeConnect() {
    this.#refuse();
  }
  async fetchSnapshot() {
    this.#refuse();
  }
  async refresh() {
    this.#refuse();
  }
  async disconnect() {}
}

// ---------- PKCE helpers (WebCrypto) ----------
const b64url = (bytes) => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
export function randomToken(n = 32) {
  return b64url(globalThis.crypto.getRandomValues(new Uint8Array(n)));
}
export async function pkceChallenge(verifier) {
  const d = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return b64url(new Uint8Array(d));
}

/**
 * Read-only partner API client (proposal for EXAT / DOH partnership — see PHASE-2-ARCHITECTURE.md §6).
 * @param {{providerId:string, authorizeUrl:string, tokenUrl:string, apiBaseUrl:string, clientId:string,
 *          redirectUri:string, scopes?:string[]}} config  issued by the provider; never committed to Git
 * @param {(req:{method:string,url:string,headers:object,body?:string})=>Promise<{status:number,headers?:object,body:any}>} transport  host-provided
 */
export class PartnerApiConnector {
  constructor(config, transport) {
    for (const k of ['providerId', 'authorizeUrl', 'tokenUrl', 'apiBaseUrl', 'clientId', 'redirectUri']) {
      if (!config?.[k]) throw new TypeError(`PartnerApiConnector: config.${k} required`);
    }
    if (typeof transport !== 'function') throw new TypeError('PartnerApiConnector: transport function required');
    for (const k of ['authorizeUrl', 'tokenUrl', 'apiBaseUrl']) {
      if (!/^https:\/\//.test(config[k])) throw new TypeError(`PartnerApiConnector: ${k} must be https`);
    }
    this.config = Object.freeze({ scopes: ['read'], ...config });
    this.now = typeof config.now === 'function' ? config.now : () => Date.now();
    this.transport = transport;
    this.providerId = config.providerId;
    this.kind = ConnectorKind.PARTNER_API;
    this.isLive = true;
    this.authMethod = 'oauth2-pkce';
    this.pending = new Map(); // state -> verifier (memory only, short-lived)
  }
  describe() {
    return { kind: this.kind, isLive: true, authMethod: this.authMethod, available: true, scopes: [...this.config.scopes] };
  }

  /** Step 1: returns the provider URL the OWNER opens to sign in + confirm OTP on the provider's own page. */
  async beginConnect({ accountId }) {
    const state = randomToken(16);
    const verifier = randomToken(48);
    this.pending.set(state, { verifier, accountId });
    const u = new URL(this.config.authorizeUrl);
    u.searchParams.set('response_type', 'code');
    u.searchParams.set('client_id', this.config.clientId);
    u.searchParams.set('redirect_uri', this.config.redirectUri);
    u.searchParams.set('scope', this.config.scopes.join(' '));
    u.searchParams.set('state', state);
    u.searchParams.set('code_challenge', await pkceChallenge(verifier));
    u.searchParams.set('code_challenge_method', 'S256');
    return { step: 'redirect', url: u.toString(), state };
  }

  /** Step 2: provider redirects back with ?code&state (or ?error). */
  async completeConnect({ state, code, error }) {
    const p = this.pending.get(state);
    this.pending.delete(state);
    if (!p) throw new ProviderError(ProviderErrorCode.AUTH_FAILED, 'Unknown or expired connect state');
    if (error || !code) throw new ProviderError(ProviderErrorCode.AUTH_FAILED, `Owner did not authorize: ${error ?? 'no code'}`);
    const res = await this.#send({
      method: 'POST',
      url: this.config.tokenUrl,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, code_verifier: p.verifier, client_id: this.config.clientId, redirect_uri: this.config.redirectUri }).toString(),
    }, 'token');
    return { session: this.#session(res.body), externalAccountRef: res.body.account_ref ?? null };
  }

  async refresh({ session }) {
    if (!session?.refreshToken) throw new ProviderError(ProviderErrorCode.SESSION_EXPIRED, 'Session expired; owner must reconnect');
    const res = await this.#send({
      method: 'POST',
      url: this.config.tokenUrl,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: session.refreshToken, client_id: this.config.clientId }).toString(),
    }, 'refresh');
    return this.#session(res.body);
  }

  /** Read-only fetch of cards, balances, transactions, outstanding bills and payments. */
  async fetchSnapshot({ session, since = null }) {
    const get = async (path) => {
      const u = new URL(path, this.config.apiBaseUrl.endsWith('/') ? this.config.apiBaseUrl : `${this.config.apiBaseUrl}/`);
      if (since) u.searchParams.set('since', since);
      return (await this.#send({ method: 'GET', url: u.toString(), headers: { authorization: `Bearer ${session.accessToken}`, accept: 'application/json' } }, 'api')).body;
    };
    const cards = await get('v1/cards');
    const tx = await get('v1/transactions');
    const out = await get('v1/outstanding');
    const pay = await get('v1/payments');
    if (!Array.isArray(cards?.cards) || !Array.isArray(tx?.transactions)) throw new ProviderError(ProviderErrorCode.INVALID_RESPONSE, 'Partner API response missing cards/transactions');
    return {
      providerUpdatedAt: cards.providerUpdatedAt ?? tx.providerUpdatedAt ?? null,
      cards: cards.cards,
      transactions: tx.transactions,
      outstanding: out?.items ?? [],
      payments: pay?.payments ?? [],
    };
  }

  async disconnect({ session }) {
    if (this.config.revokeUrl && session?.accessToken) {
      try {
        await this.#send({ method: 'POST', url: this.config.revokeUrl, headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: session.accessToken, client_id: this.config.clientId }).toString() }, 'revoke');
      } catch {
        /* best effort */
      }
    }
  }

  #session(b) {
    if (!b?.access_token) throw new ProviderError(ProviderErrorCode.INVALID_RESPONSE, 'Token response missing access_token');
    return { accessToken: b.access_token, refreshToken: b.refresh_token ?? null, expiresAt: b.expires_in ? this.now() + b.expires_in * 1000 : null, scope: b.scope ?? null };
  }

  async #send(req, phase) {
    // Read-only guard: the provider API may only be read. Token/revoke endpoints are the only POSTs.
    const isApi = req.url.startsWith(this.config.apiBaseUrl);
    if (isApi && req.method !== 'GET') throw new ProviderError(ProviderErrorCode.READ_ONLY_VIOLATION, `Blocked ${req.method} to provider API (read-only)`);
    let res;
    try {
      res = await this.transport(req);
    } catch (e) {
      throw new ProviderError(ProviderErrorCode.NETWORK, `Network error: ${redact(e?.message)}`);
    }
    const s = res?.status ?? 0;
    if (s >= 200 && s < 300) return res;
    if (s === 401 || s === 403) {
      throw new ProviderError(phase === 'api' || phase === 'refresh' ? ProviderErrorCode.SESSION_EXPIRED : ProviderErrorCode.AUTH_FAILED, `Provider rejected credentials (${s})`, { status: s });
    }
    if (s === 400 && phase !== 'api') throw new ProviderError(ProviderErrorCode.AUTH_FAILED, `Provider rejected ${phase} request (400)`, { status: s });
    if (s === 429) {
      const ra = Number(res.headers?.['retry-after']);
      throw new ProviderError(ProviderErrorCode.RATE_LIMITED, 'Rate limited by provider', { status: s, retryAfterMs: Number.isFinite(ra) ? ra * 1000 : null });
    }
    if (s === 503) throw new ProviderError(ProviderErrorCode.PROVIDER_ERROR, 'Provider temporarily unavailable (503)', { status: s });
    if (s >= 500) throw new ProviderError(ProviderErrorCode.PROVIDER_ERROR, `Provider error (${s})`, { status: s });
    throw new ProviderError(ProviderErrorCode.INVALID_RESPONSE, `Unexpected provider status ${s}`, { status: s });
  }
}

/** Simulated connector for MOCK mode only. Produces clearly-labelled fake data. */
export class MockConnector {
  constructor({ providerId, failPlan = [] }) {
    this.providerId = providerId;
    this.kind = ConnectorKind.MOCK;
    this.isLive = false;
    this.authMethod = 'mock';
    this.failPlan = [...failPlan]; // e.g. ['E_NETWORK', null] to simulate failures in tests/demo
  }
  describe() {
    return { kind: this.kind, isLive: false, authMethod: 'mock', available: true, note: 'ข้อมูลจำลอง — ไม่ใช่ข้อมูลจริง' };
  }
  #maybeFail() {
    const f = this.failPlan.shift();
    if (f) throw new ProviderError(f, `Simulated ${f}`);
  }
  async beginConnect({ accountId }) {
    return { step: 'mock', state: `mock-${accountId}` };
  }
  async completeConnect() {
    this.#maybeFail();
    return { session: { accessToken: 'mock-session', refreshToken: null, expiresAt: null, mock: true }, externalAccountRef: null };
  }
  async refresh({ session }) {
    return session;
  }
  /** The Sync Manager applies mock data through engine.syncMock(); this only simulates failures. */
  async fetchSnapshot() {
    this.#maybeFail();
    return { mock: true };
  }
  async disconnect() {}
}
