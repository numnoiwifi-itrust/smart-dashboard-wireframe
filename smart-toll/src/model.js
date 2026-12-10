// Dash X Universal Toll Engine — Common Data Model (Phase 1 PoC)
// Pure data helpers. No network, no UI, no provider credentials.

export const SCHEMA_VERSION = 1;

export const Provider = Object.freeze({
  EASY_PASS: 'easypass', // กทพ. (EXAT) — prepaid card / OBU
  M_PASS: 'mpass', // กรมทางหลวง — prepaid card / OBU
  M_FLOW: 'mflow', // กรมทางหลวง — barrier-free, plate based, pay within 7 days
});
export const PROVIDERS = Object.freeze(Object.values(Provider));

export const TxType = Object.freeze({ TOLL: 'toll', TOPUP: 'topup', PAYMENT: 'payment', ADJUSTMENT: 'adjustment' });
export const DataSource = Object.freeze({
  MANUAL: 'manual',
  STATEMENT: 'statement',
  MOCK: 'mock',
  TRIP_INFERRED: 'trip-inferred',
  API: 'api', // reserved for future partner APIs; not used in Phase 1
  NOTIFICATION: 'notification', // Phase 4: parsed from an official app notification / SMS the owner shared
  EMAIL: 'email', // Phase 4: parsed from a provider e-mail the owner forwarded / imported
});
/** Phase 4: when two sources describe the same pass, the higher rank wins (provenance + fields). */
export const SOURCE_RANK = Object.freeze({ api: 6, statement: 5, email: 4, notification: 3, manual: 2, 'trip-inferred': 1, mock: 0 });
/** Sources whose timestamps are approximate; same-pass matching tolerates a few minutes for them. */
export const APPROX_TIME_SOURCES = Object.freeze(['notification', 'email', 'manual']);
export const NEAR_MATCH_WINDOW_MS = 5 * 60e3;
export const OutstandingStatus = Object.freeze({ UNPAID: 'unpaid', PAID: 'paid', OVERDUE: 'overdue', UNKNOWN: 'unknown' });
export const SyncMethod = Object.freeze({ MANUAL: 'manual', STATEMENT: 'statement', MOCK: 'mock', API: 'api', NOTIFICATION: 'notification', EMAIL: 'email' });
export const SyncResult = Object.freeze({ OK: 'ok', PARTIAL: 'partial', ERROR: 'error' });

export class TollError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = 'TollError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

export const ErrorCode = Object.freeze({
  VALIDATION: 'E_VALIDATION',
  NOT_FOUND: 'E_NOT_FOUND',
  CONFLICT: 'E_CONFLICT',
  PROVIDER_UNSUPPORTED: 'E_PROVIDER_UNSUPPORTED',
  CAPABILITY_UNAVAILABLE: 'E_CAPABILITY_UNAVAILABLE',
  IMPORT_FORMAT: 'E_IMPORT_FORMAT',
  STORAGE: 'E_STORAGE',
});

export function fail(code, message, details) {
  throw new TollError(code, message, details);
}

// ---------- ids ----------
let idCounter = 0;
export function newId(prefix) {
  const rnd = globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${(idCounter++).toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rnd.replace(/-/g, '').slice(0, 20)}`;
}

// ---------- money (THB with 2 decimals, summed in satang) ----------
export function toSatang(amountTHB) {
  const n = typeof amountTHB === 'string' ? Number(amountTHB.replace(/[,\s฿]|บาท/g, '')) : amountTHB;
  if (!Number.isFinite(n)) fail(ErrorCode.VALIDATION, `Invalid amount: ${amountTHB}`);
  return Math.round(n * 100);
}
export const fromSatang = (s) => s / 100;
export const normAmount = (amountTHB) => fromSatang(toSatang(amountTHB));

// ---------- time (Thailand = UTC+7, no DST) ----------
export const TH_OFFSET_MS = 7 * 3600 * 1000;
export const DAY_MS = 24 * 3600 * 1000;

export function toIso(value) {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) fail(ErrorCode.VALIDATION, 'Invalid date');
    return value.toISOString();
  }
  if (typeof value === 'number') return new Date(value).toISOString();
  if (typeof value === 'string') {
    // Strings without zone are interpreted as Thailand local time.
    let v = value.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) v += 'T00:00:00';
    const hasZone = /([zZ]|[+-]\d{2}:?\d{2})$/.test(v);
    const d = new Date(hasZone ? v : `${v.replace(' ', 'T')}+07:00`);
    if (Number.isNaN(d.getTime())) fail(ErrorCode.VALIDATION, `Invalid date: ${value}`);
    return d.toISOString();
  }
  fail(ErrorCode.VALIDATION, `Invalid date: ${value}`);
}

/** Calendar parts in Thailand local time. */
export function thParts(iso) {
  const d = new Date(new Date(iso).getTime() + TH_OFFSET_MS);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() };
}
export function periodKey(iso, period) {
  const p = thParts(iso);
  const mm = String(p.m).padStart(2, '0');
  const dd = String(p.d).padStart(2, '0');
  if (period === 'day') return `${p.y}-${mm}-${dd}`;
  if (period === 'month') return `${p.y}-${mm}`;
  if (period === 'year') return `${p.y}`;
  if (period === 'week') return isoWeekKey(p);
  if (period === 'lifetime') return 'lifetime';
  fail(ErrorCode.VALIDATION, `Unknown period: ${period}`);
}

// ---------- identifiers that are personal data ----------
export function normalizeCardNumber(raw) {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (digits.length < 6 || digits.length > 20) fail(ErrorCode.VALIDATION, 'Card/OBU number must have 6-20 digits');
  return digits;
}
export function maskCardNumber(digits) {
  return `•••• ${digits.slice(-4)}`;
}

/** Thai plate: keep Thai letters and digits only, e.g. "1กข-1234" -> "1กข1234". */
export function normalizePlate(raw) {
  const p = String(raw ?? '').replace(/[\s\-.]/g, '').toUpperCase();
  if (!/^[0-9A-Zก-ฮ]{2,10}$/.test(p)) fail(ErrorCode.VALIDATION, `Invalid plate: ${raw}`);
  return p;
}

export function normalizePlaza(name) {
  return String(name ?? '').normalize('NFC').trim().replace(/\s+/g, ' ');
}

// ---------- hashing (deterministic, sync; FNV-1a 64-bit) ----------
const FNV_OFFSET = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;
const MASK64 = 0xffffffffffffffffn;
export function fnv1a64(str) {
  let h = FNV_OFFSET;
  const bytes = new TextEncoder().encode(str);
  for (const b of bytes) {
    h ^= BigInt(b);
    h = (h * FNV_PRIME) & MASK64;
  }
  return h.toString(16).padStart(16, '0');
}

// ---------- validators ----------
export function assertProvider(p) {
  if (!PROVIDERS.includes(p)) fail(ErrorCode.PROVIDER_UNSUPPORTED, `Unsupported provider: ${p}`);
  return p;
}
export function assertEnum(value, enumObj, field) {
  if (!Object.values(enumObj).includes(value)) fail(ErrorCode.VALIDATION, `Invalid ${field}: ${value}`);
  return value;
}
export function assertNonNegative(amountTHB, field = 'amountTHB') {
  const v = normAmount(amountTHB);
  if (v < 0) fail(ErrorCode.VALIDATION, `${field} must be >= 0`);
  return v;
}

const TH_MONTHS_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
/** "4 ธ.ค. 2569 09:00" (Bangkok time, Buddhist Era) for notification text. */
export function formatThaiDateTime(iso) {
  const d = new Date(new Date(iso).getTime() + TH_OFFSET_MS);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mi = String(d.getUTCMinutes()).padStart(2, '0');
  return `${d.getUTCDate()} ${TH_MONTHS_SHORT[d.getUTCMonth()]} ${d.getUTCFullYear() + 543} ${hh}:${mi}`;
}

/** ISO-8601 week (Monday start) of a Bangkok calendar date, e.g. "2026-W50". */
function isoWeekKey({ y, m, d }) {
  const date = new Date(Date.UTC(y, m - 1, d));
  const dow = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dow);
  const wy = date.getUTCFullYear();
  const week = Math.ceil(((date - Date.UTC(wy, 0, 1)) / DAY_MS + 1) / 7);
  return `${wy}-W${String(week).padStart(2, '0')}`;
}
