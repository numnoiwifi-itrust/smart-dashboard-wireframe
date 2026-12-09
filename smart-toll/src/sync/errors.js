// Provider error taxonomy used by connectors and the Sync Manager.
import { TollError } from '../model.js';

export const ProviderErrorCode = Object.freeze({
  AUTH_FAILED: 'E_AUTH_FAILED', // owner cancelled / wrong credentials at provider page / consent denied
  SESSION_EXPIRED: 'E_SESSION_EXPIRED', // token expired and could not be refreshed -> owner must reconnect
  PROVIDER_UNAVAILABLE: 'E_PROVIDER_UNAVAILABLE', // no authorized channel exists, or provider down for maintenance
  RATE_LIMITED: 'E_RATE_LIMITED',
  NETWORK: 'E_NETWORK',
  PROVIDER_ERROR: 'E_PROVIDER_ERROR', // 5xx / malformed response
  INVALID_RESPONSE: 'E_INVALID_RESPONSE',
  MODE_VIOLATION: 'E_MODE_VIOLATION', // mock data in live mode or live connector in mock mode
  READ_ONLY_VIOLATION: 'E_READ_ONLY_VIOLATION',
});

const TRANSIENT = new Set([ProviderErrorCode.RATE_LIMITED, ProviderErrorCode.NETWORK, ProviderErrorCode.PROVIDER_ERROR]);

export class ProviderError extends TollError {
  constructor(code, message, { retryAfterMs = null, status = null } = {}) {
    super(code, redact(message));
    this.name = 'ProviderError';
    this.transient = TRANSIENT.has(code);
    this.retryAfterMs = retryAfterMs;
    if (status != null) this.status = status;
  }
}

export const isTransient = (e) => !!e?.transient;

// Remove anything that looks like a credential before it reaches logs, errors or storage.
const SECRET_PATTERNS = [
  /(bearer\s+)[a-z0-9._~+/=-]+/gi,
  /((?:access|refresh|id)_?token["'=:\s]+)[^\s"',&}]+/gi,
  /((?:password|passwd|pwd|otp|pin|secret|code_verifier|client_secret|code)["'=:\s]+)[^\s"',&}]+/gi,
  /(eyJ[a-z0-9_-]{8,}\.[a-z0-9_-]{8,}\.)[a-z0-9_-]+/gi, // JWT
];
export function redact(text) {
  let s = String(text ?? '');
  for (const re of SECRET_PATTERNS) s = s.replace(re, (m, p1) => `${p1}[REDACTED]`);
  return s;
}
