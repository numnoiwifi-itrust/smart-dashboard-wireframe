// Phase 4 — provider e-mail parser (owner forwards / exports an e-mail; Dash X never logs in to a mailbox).
//
// Sender trust: the From header can be forged, so a sender is "verified" only when the host's
// mail system reports DKIM pass for an allow-listed provider domain (Authentication-Results).
// Unverified mail is parsed but always needs owner review before it is used.

import { parseNotification } from './notification-parser.js';
import { looksSensitive } from './text-utils.js';

export const PROVIDER_MAIL_DOMAINS = Object.freeze({
  easypass: ['exat.co.th', 'thaieasypass.com'],
  mpass: ['doh.go.th', 'motorway.go.th', 'thaim-pass.com'],
  mflow: ['mflowthai.com', 'doh.go.th', 'motorway.go.th'],
});

function decodeQP(s) {
  const bytes = [];
  const src = s.replace(/=\r?\n/g, '');
  for (let i = 0; i < src.length; i++) {
    if (src[i] === '=' && /^[0-9A-F]{2}$/i.test(src.slice(i + 1, i + 3))) {
      bytes.push(parseInt(src.slice(i + 1, i + 3), 16));
      i += 2;
    } else bytes.push(...new TextEncoder().encode(src[i]));
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}
function decodeB64(s) {
  const bin = atob(s.replace(/\s+/g, ''));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}
function stripHtml(h) {
  return h.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>|<\/p>|<\/tr>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/[ \t]+/g, ' ');
}

/** Minimal RFC 822 split: headers + first text/plain (or text/html) part. */
export function readMail(raw) {
  const s = String(raw ?? '');
  const sep = s.search(/\r?\n\r?\n/);
  const head = sep < 0 ? s : s.slice(0, sep);
  let body = sep < 0 ? '' : s.slice(sep).replace(/^\r?\n\r?\n/, '');
  const headers = {};
  for (const line of head.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i > 0) headers[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
  }
  const ct = headers['content-type'] ?? 'text/plain';
  const boundary = /boundary="?([^";]+)"?/i.exec(ct)?.[1];
  let enc = headers['content-transfer-encoding'] ?? '';
  let isHtml = /text\/html/i.test(ct);
  if (boundary) {
    const parts = body.split(`--${boundary}`).map((p) => p.trim()).filter((p) => p && p !== '--');
    const pick = parts.find((p) => /content-type:\s*text\/plain/i.test(p)) ?? parts.find((p) => /content-type:\s*text\/html/i.test(p));
    if (pick) {
      const ps = pick.search(/\r?\n\r?\n/);
      const ph = pick.slice(0, ps);
      enc = /content-transfer-encoding:\s*([\w-]+)/i.exec(ph)?.[1] ?? '';
      isHtml = /text\/html/i.test(ph);
      body = pick.slice(ps).trim();
    }
  }
  if (/quoted-printable/i.test(enc)) body = decodeQP(body);
  else if (/base64/i.test(enc)) body = decodeB64(body);
  if (isHtml) body = stripHtml(body);
  return { headers, body: body.trim() };
}

export function senderOf(headers, providerDomains = PROVIDER_MAIL_DOMAINS) {
  const from = headers.from ?? '';
  const addr = (/<([^>]+)>/.exec(from)?.[1] ?? from).trim().toLowerCase();
  const domain = addr.split('@')[1] ?? '';
  const provider = Object.entries(providerDomains).find(([, ds]) => ds.some((d) => domain === d || domain.endsWith(`.${d}`)))?.[0] ?? null;
  const ar = headers['authentication-results'] ?? '';
  const dkimDomain = /dkim=pass[^;]*header\.d=([\w.-]+)/i.exec(ar)?.[1]?.toLowerCase() ?? null;
  const verified = !!provider && !!dkimDomain && providerDomains[provider].some((d) => dkimDomain === d || dkimDomain.endsWith(`.${d}`));
  return { domain, provider, verified };
}

/**
 * @returns {{accepted:boolean, reason?:string, record?:object, sender?:object}}
 */
export function parseProviderEmail(raw, opts = {}) {
  const { headers, body } = readMail(raw);
  const sender = senderOf(headers, opts.providerDomains);
  if (!sender.provider) return { accepted: false, reason: 'sender-not-a-toll-provider' };
  if (looksSensitive(`${headers.subject ?? ''}\n${body}`)) return { accepted: false, reason: 'sensitive-dropped' };
  const r = parseNotification({ channel: 'email', appName: sender.provider, title: headers.subject ?? '', text: body, postedAt: headers.date ? new Date(headers.date).toISOString() : undefined }, opts);
  if (!r.accepted) return { ...r, sender };
  if (r.record.provider !== sender.provider) return { accepted: false, reason: 'provider-mismatch', sender };
  const record = { ...r.record, channel: 'email', senderVerified: sender.verified };
  if (!sender.verified) record.needsReview = true;
  return { accepted: true, record, sender };
}
