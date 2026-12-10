// Phase 4 — shared Thai/English text helpers for statement, notification and e-mail parsers.

/** Thai plate + optional province: "1กข 1234 กรุงเทพมหานคร" -> { plate:'1กข1234', province:'กรุงเทพมหานคร' } */
export function splitPlate(raw) {
  const s = String(raw ?? '').normalize('NFC').trim().replace(/\s+/g, ' ');
  const m = /^(\d{0,2}\s?[ก-ฮ]{1,3})\s?-?\s?(\d{1,4})(?:\s+([ก-๙A-Za-z ]+))?$/.exec(s);
  if (!m) return null;
  return { plate: `${m[1]}${m[2]}`.replace(/\s/g, ''), province: (m[3] ?? '').trim() || null };
}

/** Find a Thai plate anywhere in free text. */
export function findPlate(text) {
  const m = /(?:^|[^0-9ก-ฮ])(\d{0,2}[ก-ฮ]{1,3})\s?-?\s?(\d{1,4})(?![0-9])/.exec(String(text ?? ''));
  return m ? `${m[1]}${m[2]}` : null;
}

export function parseAmount(s) {
  if (s == null) return null;
  const n = Number(String(s).replace(/[,\s]/g, ''));
  return Number.isFinite(n) ? n : null;
}

/** All "<number> บาท|THB" amounts in order. */
export function amountsIn(text) {
  const out = [];
  const re = /(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)\s*(?:บาท|฿|THB|baht)/gi;
  let m;
  while ((m = re.exec(text))) out.push({ value: parseAmount(m[1]), index: m.index });
  return out;
}

/** Amount following one of the given labels, e.g. ["คงเหลือ", "balance"]. */
export function amountAfter(text, labels) {
  const num = '(\\d{1,3}(?:,\\d{3})*(?:\\.\\d{1,2})?|\\d+(?:\\.\\d{1,2})?)';
  // first pass: the amount must carry a currency unit (avoids "3 รายการ"); second pass: any number
  for (const unit of ['\\s*(?:บาท|฿|THB|baht)', '(?![\\d/:])']) {
    for (const l of labels) {
      const m = new RegExp(`${l}[^0-9\\n]{0,20}?(?:\\d+\\s*รายการ[^0-9\\n]{0,10})?${num}${unit}`, 'i').exec(text);
      if (m) return parseAmount(m[1]);
    }
  }
  return null;
}

/**
 * Date/time in Thai notifications: "10/12/2569 08:15", "10/12/69 08:15", "2026-12-10 08:15", "10 ธ.ค. 69 08:15".
 * Buddhist years are converted. Local time is Asia/Bangkok (UTC+7). Returns ISO or null.
 */
const TH_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
export function parseThaiDateTime(text) {
  const s = String(text ?? '');
  let d, mo, y, hh = '00', mm = '00', ss = '00';
  let m = /(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})/.exec(s);
  if (m) [, y, mo, d, hh, mm] = m;
  else if ((m = /(\d{1,2})\/(\d{1,2})\/(\d{2,4})(?:\s*(?:เวลา)?\s*(\d{1,2})[:.](\d{2})(?::(\d{2}))?)?/.exec(s))) [, d, mo, y, hh = '00', mm = '00', ss = '00'] = m;
  else {
    const mi = TH_MONTHS.findIndex((t) => s.includes(t));
    if (mi < 0) return null;
    m = new RegExp(`(\\d{1,2})\\s*${TH_MONTHS[mi].replace(/\./g, '\\.')}\\s*(\\d{2,4})(?:\\s*(?:เวลา)?\\s*(\\d{1,2})[:.](\\d{2}))?`).exec(s);
    if (!m) return null;
    [, d, y, hh = '00', mm = '00'] = m;
    mo = String(mi + 1);
  }
  let year = Number(y);
  if (year < 100) year += year >= 60 ? 2500 : 2000; // 69 -> 2569 (BE), 26 -> 2026 (CE)
  if (year > 2400) year -= 543;
  const iso = `${year}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}T${String(hh).padStart(2, '0')}:${mm}:${ss}+07:00`;
  const t = new Date(iso);
  return Number.isNaN(t.getTime()) ? null : t.toISOString();
}

/** Anything that looks like a credential: such messages are dropped, never parsed or stored. */
export function looksSensitive(text) {
  return /\bOTP\b|รหัส\s*OTP|รหัสผ่าน|password|passcode|\bPIN\b|รหัสยืนยัน|verification code/i.test(String(text ?? ''));
}

/** Links inside SMS are a phishing signal (DOH: M-Flow never sends SMS links). */
export function hasLink(text) {
  return /https?:\/\/|www\.|bit\.ly|\b[a-z0-9-]+\.(?:com|net|xyz|top|cc|info|co)\b/i.test(String(text ?? ''));
}

/** Non-reversible digest for dedup of raw messages (raw text itself is never stored). */
export function digest(text) {
  let h = 0xcbf29ce484222325n;
  for (const ch of String(text)) {
    h ^= BigInt(ch.codePointAt(0));
    h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return h.toString(16).padStart(16, '0');
}
