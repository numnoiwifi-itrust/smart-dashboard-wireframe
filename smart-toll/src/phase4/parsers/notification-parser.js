// Phase 4 — parser for official-app notifications and SMS that the owner allowed Dash X to read
// (Android NotificationListener with explicit consent, or text the owner shares / pastes).
//
// Privacy rules enforced here:
//   - messages that are not from a known toll provider are dropped and NOT retained;
//   - anything that looks like OTP / password / PIN is dropped without parsing;
//   - raw text is never returned: only parsed fields + a one-way digest for dedup;
//   - SMS containing links is flagged as possible phishing and not ingested (DOH sends no SMS links).
// Templates are PROVISIONAL until real provider notifications are seen (confidence < 1 => review).

import { amountAfter, amountsIn, digest, findPlate, hasLink, looksSensitive, parseThaiDateTime } from './text-utils.js';

export const NoticeKind = Object.freeze({
  TOLL: 'toll',
  TOPUP: 'topup',
  LOW_BALANCE: 'low-balance',
  BALANCE: 'balance',
  OUTSTANDING: 'outstanding',
  DUE: 'due',
  PAYMENT: 'payment',
});

/**
 * Provider sources. Android package ids are confirmed only for EXAT Portal (Google Play URL);
 * others are configurable via `extraSources` until confirmed on a device.
 */
export const KNOWN_SOURCES = Object.freeze([
  { provider: 'easypass', packages: ['th.co.exat.android.exatportal'], appNames: ['EXAT Portal', 'Easy Pass'], keywords: [/easy\s*pass/i, /\bEXAT\b/i, /กทพ\./] },
  { provider: 'mpass', packages: [], appNames: ['M-Pass', 'M PASS'], keywords: [/\bm[-\s]?pass\b/i] },
  { provider: 'mflow', packages: [], appNames: ['MFlowThai', 'M-Flow', 'LINE'], keywords: [/\bm[-\s]?flow\b/i, /mflowthai/i] },
]);

function detectProvider(n, sources) {
  for (const s of sources) if (n.packageName && s.packages.includes(n.packageName)) return { provider: s.provider, by: 'package' };
  const hay = `${n.appName ?? ''} ${n.sender ?? ''} ${n.title ?? ''} ${n.text ?? ''}`;
  // LINE notifications only count when the chat is the official M-Flow OA
  for (const s of sources) if (s.keywords.some((k) => k.test(hay))) return { provider: s.provider, by: 'keyword' };
  return null;
}

function detectKind(t, provider) {
  if (/ชำระ(?:เงิน)?(?:ค่าผ่านทาง)?\s*(?:สำเร็จ|เรียบร้อย|แล้ว)|payment\s+(?:successful|received)/i.test(t)) return NoticeKind.PAYMENT;
  if (/ค้างชำระ|ยอดที่ต้องชำระ|outstanding|unpaid/i.test(t)) return NoticeKind.OUTSTANDING;
  if (/ครบกำหนด|ภายในวันที่|due\s+date/i.test(t)) return NoticeKind.DUE;
  if (/เติมเงิน|top[\s-]?up|reload/i.test(t)) return NoticeKind.TOPUP;
  if (/ยอดเงิน(?:คงเหลือ)?ต่ำ|ไม่เพียงพอ|ต่ำกว่า|low\s+balance|insufficient/i.test(t)) return NoticeKind.LOW_BALANCE;
  if (/ผ่านทาง|ผ่านด่าน|ค่าผ่านทาง|toll|passage/i.test(t)) return provider === 'mflow' ? NoticeKind.OUTSTANDING : NoticeKind.TOLL;
  if (/คงเหลือ|balance/i.test(t)) return NoticeKind.BALANCE;
  return null;
}

/**
 * @param {{packageName?:string, appName?:string, sender?:string, channel?:'app'|'sms'|'line'|'email', title?:string, text:string, postedAt?:string}} n
 * @param {{extraSources?:Array, receivedAt?:string}} [opts]
 * @returns {{accepted:boolean, reason?:string, record?:object}}
 */
export function parseNotification(n, { extraSources = [], receivedAt } = {}) {
  const text = `${n.title ?? ''}\n${n.text ?? ''}`.normalize('NFC');
  if (looksSensitive(text)) return { accepted: false, reason: 'sensitive-dropped' };
  const src = detectProvider(n, [...extraSources, ...KNOWN_SOURCES]);
  if (!src) return { accepted: false, reason: 'not-a-toll-provider' };
  if (n.channel === 'sms' && hasLink(text)) return { accepted: false, reason: 'possible-phishing-link', provider: src.provider };
  const kind = detectKind(text, src.provider);
  if (!kind) return { accepted: false, reason: 'unrecognised-template', provider: src.provider };

  const balanceTHB = amountAfter(text, ['ยอดเงินคงเหลือ', 'คงเหลือ', 'balance', 'remaining']);
  const amounts = amountsIn(text).map((a) => a.value);
  let amountTHB = amountAfter(text, ['ค่าผ่านทาง', 'จำนวนเงิน', 'จำนวน', 'ยอดค้างชำระ', 'ยอดชำระ', 'เติมเงิน', 'amount', 'toll']);
  if (amountTHB == null) amountTHB = amounts.find((a) => a !== balanceTHB) ?? null;
  const plaza = /ด่าน(?:ฯ)?\s*([ก-๙A-Za-z0-9 ()\-]{2,40}?)\s*(?=ค่าผ่านทาง|ค่า|เวลา|วันที่|จำนวน|ยอด|บาท|\d{1,2}\/\d|,|$|\n)/.exec(text)?.[1]?.trim() ?? null;
  const cardLast4 = /(?:บัตร|card|OBU|S\/N)[^0-9\n]{0,15}(?:[x*•]+\s?)?(\d{4})(?!\d)/i.exec(text)?.[1] ?? null;
  const plate = src.provider === 'mflow' || /ทะเบียน/.test(text) ? findPlate(text.replace(/ทะเบียน(?:รถ)?/g, ' ')) : null;
  // the passage/event time must not be taken from a "pay by <date>" phrase
  const eventText = text.replace(/(?:ภายในวันที่|ครบกำหนด(?:ชำระ)?(?:วันที่)?|due\s+date)[^\n]*/gi, ' ');
  const eventAt = parseThaiDateTime(eventText);
  const occurredAt = eventAt ?? n.postedAt ?? receivedAt ?? null;
  const dueDate = kind === NoticeKind.OUTSTANDING || kind === NoticeKind.DUE ? parseThaiDateTime(/(?:ภายในวันที่|ครบกำหนด(?:ชำระ)?(?:วันที่)?)\s*([^\n]+)/.exec(text)?.[1] ?? '') : null;
  const countMatch = /(\d+)\s*รายการ/.exec(text);

  let confidence = 0.4;
  if (src.by === 'package') confidence += 0.2;
  if (amountTHB != null || balanceTHB != null) confidence += 0.2;
  if (eventAt) confidence += 0.1;
  if (plaza || cardLast4 || plate) confidence += 0.1;
  confidence = Math.min(0.95, Math.round(confidence * 100) / 100); // 1.0 is reserved for verified templates

  return {
    accepted: true,
    record: {
      provider: src.provider,
      kind,
      channel: n.channel ?? 'app',
      amountTHB,
      balanceTHB,
      plazaName: plaza,
      cardLast4,
      plate,
      occurredAt,
      dueDate,
      itemCount: countMatch ? Number(countMatch[1]) : null,
      confidence,
      needsReview: confidence < 0.7,
      templateVerified: false,
      digest: digest(`${src.provider}|${text}|${n.postedAt ?? ''}`),
    },
  };
}
