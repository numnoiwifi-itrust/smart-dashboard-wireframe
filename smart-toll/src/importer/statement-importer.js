// Statement Importer — turns a user-supplied statement file (CSV / JSON) into normalized
// transaction rows. It never downloads anything: the user exports the file from the provider's
// own app/website and hands it to Dash X (file input, Web Share Target, Android Share Intent).
//
// Formats:
//   - "dashx-csv"    canonical Dash X toll CSV (stable; documented in API-CONTRACT.md)
//   - "dashx-json"   { rows: [...] } with canonical field names
//   - "provider-csv" provider profile with header aliases (PROVISIONAL until real samples arrive)
//   - "auto"         canonical CSV/JSON if headers match, else provider profile

import { parseCsv } from './csv.js';
import { ErrorCode, TollError, TxType, toIso } from '../model.js';

export const CANONICAL_COLUMNS = ['occurredAt', 'type', 'plazaName', 'route', 'amountTHB', 'providerTxId', 'cardNumber', 'plate', 'balanceAfterTHB'];

const THAI_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

const TYPE_ALIASES = [
  [TxType.TOPUP, ['topup', 'top-up', 'top up', 'เติมเงิน', 'reload', 'เติม']],
  [TxType.PAYMENT, ['payment', 'ชำระ', 'ชำระเงิน', 'pay']],
  [TxType.ADJUSTMENT, ['adjustment', 'ปรับปรุง', 'คืนเงิน', 'refund']],
  [TxType.TOLL, ['toll', 'ผ่านทาง', 'ค่าผ่านทาง', 'ใช้ทาง', 'pass', 'usage', 'debit']],
];

/** Parse Thai/International date strings. Buddhist Era years (> 2400) are converted to CE. Local time = Asia/Bangkok. */
export function parseStatementDate(dateStr, timeStr) {
  let s = String(dateStr ?? '').trim();
  if (timeStr && String(timeStr).trim()) s = `${s} ${String(timeStr).trim()}`;
  if (!s) throw new Error('empty date');

  // ISO first
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    const [d, t = '00:00:00'] = s.split(/[T ]/);
    const y = Number(d.slice(0, 4));
    return toIso(`${y > 2400 ? y - 543 : y}${d.slice(4)}T${t}`);
  }
  // Thai month abbreviation: 5 ธ.ค. 2569 14:05
  for (let i = 0; i < THAI_MONTHS.length; i++) {
    if (s.includes(THAI_MONTHS[i])) {
      const m = s.match(/(\d{1,2})\s*\S+\s*(\d{2,4})(?:\s+(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?)?/);
      if (!m) break;
      return build(m[1], i + 1, m[2], m[3], m[4], m[5]);
    }
  }
  // dd/mm/yyyy [hh:mm[:ss]]  (also dd-mm-yyyy, dd.mm.yyyy)
  const m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:[ T,]+(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?)?$/);
  if (m) return build(m[1], m[2], m[3], m[4], m[5], m[6]);
  throw new Error(`unrecognized date "${s}"`);
}

function build(d, mo, y, hh = '0', mm = '0', ss = '0') {
  let year = Number(y);
  if (year < 100) year += year > 50 ? 2500 : 2000; // 2-digit: 69 -> 2569 (BE), 26 -> 2026
  if (year > 2400) year -= 543;
  const pad = (v) => String(Number(v ?? 0)).padStart(2, '0');
  if (Number(mo) < 1 || Number(mo) > 12 || Number(d) < 1 || Number(d) > 31) throw new Error(`invalid date ${d}/${mo}/${y}`);
  return toIso(`${year}-${pad(mo)}-${pad(d)}T${pad(hh)}:${pad(mm)}:${pad(ss)}`);
}

function parseAmount(v) {
  if (v === undefined || v === null || String(v).trim() === '') return null;
  let s = String(v).trim().replace(/[,\s฿]|บาท|THB/gi, '');
  let neg = false;
  if (/^\(.*\)$/.test(s)) {
    neg = true;
    s = s.slice(1, -1);
  }
  const n = Number(s);
  if (!Number.isFinite(n)) throw new Error(`invalid amount "${v}"`);
  return neg ? -n : n;
}

function parseType(v) {
  const s = String(v ?? '').trim().toLowerCase();
  if (s) {
    for (const [type, aliases] of TYPE_ALIASES) if (aliases.some((a) => s.includes(a))) return type;
  }
  return TxType.TOLL; // statements without a type column list toll usage
}

function headerIndex(headers, aliases) {
  const norm = headers.map((h) => h.trim().toLowerCase());
  for (const a of aliases) {
    const i = norm.indexOf(a.toLowerCase());
    if (i >= 0) return i;
  }
  return -1;
}

function canonicalMap(headers) {
  const map = {};
  for (const c of CANONICAL_COLUMNS) map[c] = [c.toLowerCase()];
  map.time = ['time'];
  return map;
}

/**
 * @param {{content:string|object, format?:'auto'|'dashx-csv'|'dashx-json'|'provider-csv', profile?:object}} input
 * @returns {{format:string, profileId:string|null, provisional:boolean, rows:Array, errors:Array<{line:number,message:string}>}}
 */
export function parseStatement({ content, format = 'auto', profile = null }) {
  // JSON
  if (format === 'dashx-json' || (format === 'auto' && (typeof content === 'object' || /^\s*[[{]/.test(String(content))))) {
    let data;
    try {
      data = typeof content === 'object' ? content : JSON.parse(content);
    } catch (e) {
      throw new TollError(ErrorCode.IMPORT_FORMAT, `Invalid JSON statement: ${e.message}`);
    }
    const list = Array.isArray(data) ? data : data.rows;
    if (!Array.isArray(list)) throw new TollError(ErrorCode.IMPORT_FORMAT, 'JSON statement needs an array or { rows: [] }');
    const headers = CANONICAL_COLUMNS;
    const table = list.map((o) => headers.map((h) => (o[h] ?? '') + ''));
    return normalizeTable(headers, table, canonicalMap(headers), 'dashx-json', null, false, 1);
  }

  const rows = parseCsv(String(content));
  if (rows.length < 1) throw new TollError(ErrorCode.IMPORT_FORMAT, 'Statement file is empty');
  // Find header row (some exports have title lines first): first row that matches >= 2 known columns.
  const candidates = [];
  const canon = canonicalMap(CANONICAL_COLUMNS);
  const wantCanonical = format === 'dashx-csv' || format === 'auto';
  const wantProfile = (format === 'provider-csv' || format === 'auto') && profile;
  for (let i = 0; i < Math.min(rows.length, 10); i++) {
    if (wantCanonical && headerIndex(rows[i], canon.occurredAt) >= 0 && headerIndex(rows[i], canon.amountTHB) >= 0) {
      candidates.push(['dashx-csv', i, canon]);
      break;
    }
    if (wantProfile && headerIndex(rows[i], profile.columns.occurredAt) >= 0 && headerIndex(rows[i], profile.columns.amountTHB) >= 0) {
      candidates.push(['provider-csv', i, profile.columns]);
      break;
    }
  }
  if (!candidates.length) {
    throw new TollError(ErrorCode.IMPORT_FORMAT, 'Cannot find header row with a date and an amount column', {
      expected: profile ? { canonical: CANONICAL_COLUMNS, provider: profile.columns } : { canonical: CANONICAL_COLUMNS },
    });
  }
  const [fmt, hi, colMap] = candidates[0];
  return normalizeTable(rows[hi], rows.slice(hi + 1), colMap, fmt, fmt === 'provider-csv' ? profile.id : null, fmt === 'provider-csv' && !!profile.provisional, hi + 2);
}

function normalizeTable(headers, table, colMap, format, profileId, provisional, firstLine) {
  const idx = {};
  for (const [field, aliases] of Object.entries(colMap)) idx[field] = headerIndex(headers, aliases);
  const get = (r, f) => (idx[f] >= 0 ? (r[idx[f]] ?? '').trim() : '');
  const out = { format, profileId, provisional, rows: [], errors: [] };
  table.forEach((r, i) => {
    const line = firstLine + i;
    try {
      const amt = parseAmount(get(r, 'amountTHB'));
      if (amt === null) throw new Error('missing amount');
      const occurredAt = parseStatementDate(get(r, 'occurredAt'), get(r, 'time'));
      const bal = parseAmount(get(r, 'balanceAfterTHB'));
      out.rows.push({
        line,
        occurredAt,
        type: parseType(get(r, 'type')),
        plazaName: get(r, 'plazaName') || null,
        route: get(r, 'route') || null,
        amountTHB: Math.abs(amt),
        providerTxId: get(r, 'providerTxId') || null,
        cardNumber: get(r, 'cardNumber') || null,
        plate: get(r, 'plate') || null,
        balanceAfterTHB: bal,
      });
    } catch (e) {
      out.errors.push({ line, message: e.message });
    }
  });
  return out;
}
