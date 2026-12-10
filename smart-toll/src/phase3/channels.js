// Phase 3 — data acquisition channels and the authorization register.
//
// A provider can be reached through up to five channels. Every channel that reaches a REAL account
// (official-api, authorized-account) needs a written authorization from the provider itself
// (EXAT / DOH) — the owner's consent alone is not enough to automate a provider's member site.
// Until such an authorization exists the channel reports `needs-provider-permission` and refuses to run.

export const Channel = Object.freeze({
  OFFICIAL_API: 'official-api', // provider-issued API (OAuth2 + PKCE, read-only scopes)
  AUTHORIZED_ACCOUNT: 'authorized-account', // owner signs in on the provider's own page; provider-approved read-only export
  STATEMENT_IMPORT: 'statement-import', // file the owner downloaded from an official channel
  MANUAL_ENTRY: 'manual-entry', // owner types the values
  MOCK: 'mock', // simulated data for development and automated tests only
});

export const ChannelState = Object.freeze({
  AVAILABLE: 'available',
  NEEDS_PROVIDER_PERMISSION: 'needs-provider-permission',
  NOT_OFFERED: 'not-offered', // provider has no such channel
  DISABLED_IN_MODE: 'disabled-in-mode', // e.g. mock channel in live mode
});

/** Channels that touch a real provider account. */
export const LIVE_CHANNELS = Object.freeze([Channel.OFFICIAL_API, Channel.AUTHORIZED_ACCOUNT]);

/**
 * Validate an authorization record. Shape (kept OUT of Git; loaded from the host's secure config):
 * { providerId, channel, grantedBy, reference, scopes:['read', ...], validFrom, validUntil }
 * @returns {{ok:boolean, reason?:string}}
 */
export function checkAuthorization(auth, { providerId, channel, now = Date.now() } = {}) {
  if (!auth) return { ok: false, reason: 'no written authorization from the provider' };
  if (auth.providerId !== providerId) return { ok: false, reason: 'authorization is for another provider' };
  if (auth.channel !== channel) return { ok: false, reason: `authorization does not cover channel ${channel}` };
  if (!auth.grantedBy || !auth.reference) return { ok: false, reason: 'authorization must name the granting organisation and its reference' };
  const scopes = Array.isArray(auth.scopes) ? auth.scopes : [];
  if (!scopes.includes('read')) return { ok: false, reason: 'authorization must include the read scope' };
  const bad = scopes.filter((s) => /pay|topup|top-up|transfer|write|charge/i.test(s));
  if (bad.length) return { ok: false, reason: `write scopes are never accepted: ${bad.join(', ')}` };
  const t = typeof now === 'number' ? now : new Date(now).getTime();
  if (auth.validFrom && t < new Date(auth.validFrom).getTime()) return { ok: false, reason: 'authorization not yet valid' };
  if (auth.validUntil && t >= new Date(auth.validUntil).getTime()) return { ok: false, reason: 'authorization expired' };
  return { ok: true };
}

/** In-memory register of provider authorizations (host loads it from secure config, never from Git). */
export class AuthorizationRegister {
  constructor(records = []) {
    this.records = new Map();
    for (const r of records) this.add(r);
  }
  add(r) {
    this.records.set(`${r.providerId}|${r.channel}`, Object.freeze({ ...r, scopes: [...(r.scopes ?? [])] }));
    return this;
  }
  get(providerId, channel) {
    return this.records.get(`${providerId}|${channel}`) ?? null;
  }
  check(providerId, channel, now) {
    return checkAuthorization(this.get(providerId, channel), { providerId, channel, now });
  }
}
