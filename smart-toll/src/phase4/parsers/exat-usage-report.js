// Phase 4 — EXAT E-Service "รายงานข้อมูลการใช้บัตร" (card usage report, PDF) parser.
//
// Layout taken from a REAL report downloaded by the project owner from EXAT E-Service (10 Dec 2026,
// pdfmake, A4, multi-page). No value from that report is stored in this repository.
//   Header (per card): ชื่อบัตร … เงินคงเหลือ <n> บาท / สถานะ / เลขบัตรประชาชน … วันที่ลงทะเบียน /
//                      ทะเบียนรถ / ชื่อเจ้าของบัตร / เลขบัญชี OBU / หมายเลข OBU / เลขสมาร์ทการ์ด (S/N) /
//                      ที่อยู่… / ช่วงวัน dd/mm/yyyy - dd/mm/yyyy
//   Table:  ลำดับ | สถานที่ | เครื่อง/เลน | วันที่เกิดรายการ (dd/mm/yyyy HH:MM:SS, CE, Bangkok) | ประเภท | จำนวนเงิน
//   Footer: จำนวนทั้งหมด <n>   หน้า x / y   (repeated per page, table header repeated per page)
// Input: text of the PDF (pdftotext -layout, a PDF viewer copy, or the host's PDF text extractor).
// Personal data (owner name, ID/tax number, addresses, OBU account number) is recognised and dropped.

import { parseAmount, parseThaiDateTime, splitPlate, digest } from './text-utils.js';

export const EXAT_USAGE_PROFILE = Object.freeze({
  id: 'exat-usage-report-v1',
  provider: 'easypass',
  columns: ['ลำดับ', 'สถานที่', 'เครื่อง/เลน', 'วันที่เกิดรายการ', 'ประเภท', 'จำนวนเงิน'],
  layoutSource: 'real EXAT E-Service PDF, 2026-12-10 (layout only)',
});

/** EXAT "ประเภท" -> engine TxType. Only "ผ่านทาง" has been seen in a real report so far. */
export const EXAT_TYPE_MAP = Object.freeze({ ผ่านทาง: 'toll', เติมเงิน: 'topup', ปรับปรุงยอด: 'adjustment', คืนเงิน: 'adjustment' });
export const EXAT_TYPES_SEEN_REAL = Object.freeze(['ผ่านทาง']);

const PERSONAL = /เลขบัตรประชาชน|เลขทะเบียนพาณิชย์|ชื่อเจ้าของบัตร|ที่อยู่สำหรับ|เลขบัญชี OBU/;
const ROW = /^\s*(\d{1,4})\s{2,}(.+?)\s{2,}(\d{1,3})\s{2,}(\d{1,2}\/\d{1,2}\/\d{4}\s+\d{1,2}:\d{2}(?::\d{2})?)\s{2,}(\S+)\s{2,}(-?[\d,]+(?:\.\d{1,2})?)\s*$/;

/**
 * @returns {{profile:string, card:object, period:{from:string|null,to:string|null}, transactions:object[],
 *            declaredCount:number|null, pages:number|null, droppedPersonalLines:number, unparsedLines:number,
 *            unknownTypes:string[], checks:object, warnings:string[]}}
 */
export function parseExatUsageReport(text) {
  const lines = String(text ?? '').normalize('NFC').split(/\r?\n/);
  const card = { label: null, balanceTHB: null, status: null, plate: null, province: null, serial: null, obuLast4: null, registeredAt: null };
  const transactions = [];
  const unknownTypes = new Set();
  let period = { from: null, to: null };
  let declaredCount = null;
  let pages = null;
  let droppedPersonalLines = 0;
  let unparsedLines = 0;
  let inTable = false;
  let lastHeaderWasPersonal = false;

  for (const raw of lines) {
    const line = raw.replace(/\t/g, '    ');
    if (!line.trim()) continue;
    let m;
    if ((m = /ชื่อบัตร\s+(.+?)\s{2,}เงินคงเหลือ\s+([\d,]+(?:\.\d{1,2})?)\s*บาท/.exec(line))) {
      card.label = m[1].trim();
      card.balanceTHB = parseAmount(m[2]);
      lastHeaderWasPersonal = false;
      continue;
    }
    if ((m = /^\s*สถานะ\s+(.+)$/.exec(line))) {
      card.status = m[1].trim();
      continue;
    }
    if ((m = /วันที่ลงทะเบียน\s+(\d{1,2}\/\d{1,2}\/\d{4}(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?)/.exec(line))) card.registeredAt = parseThaiDateTime(m[1]);
    if ((m = /ทะเบียนรถ\s+(.+)$/.exec(line))) {
      const p = splitPlate(m[1]);
      if (p) Object.assign(card, p);
    }
    if ((m = /^\s*หมายเลข OBU\s+(\S+)/.exec(line))) {
      card.obuLast4 = m[1].replace(/\D/g, '').slice(-4) || null; // full OBU number is not kept
      continue;
    }
    if ((m = /เลขสมาร์ทการ์ด \(S\/N\)\s+(\d{6,20})/.exec(line))) {
      card.serial = m[1]; // engine keeps only a fingerprint + last 4
      continue;
    }
    if ((m = /ช่วงวัน\s+(\d{1,2}\/\d{1,2}\/\d{4})\s*-\s*(\d{1,2}\/\d{1,2}\/\d{4})/.exec(line))) {
      period = { from: parseThaiDateTime(m[1]), to: parseThaiDateTime(m[2]) };
      continue;
    }
    if (PERSONAL.test(line) || (lastHeaderWasPersonal && /^\s{8,}\S/.test(line) && !inTable)) {
      droppedPersonalLines++;
      lastHeaderWasPersonal = true;
      continue;
    }
    if (/^\s*ลำดับ\s+สถานที่/.test(line)) {
      inTable = true;
      lastHeaderWasPersonal = false;
      continue;
    }
    if ((m = /จำนวนทั้งหมด\s+(\d+)/.exec(line))) {
      declaredCount = Number(m[1]);
      const pg = /หน้า\s+\d+\s*\/\s*(\d+)/.exec(line);
      if (pg) pages = Number(pg[1]);
      continue;
    }
    if (inTable && (m = ROW.exec(line))) {
      const typeLabel = m[5].trim();
      const type = EXAT_TYPE_MAP[typeLabel] ?? null;
      if (!type) unknownTypes.add(typeLabel);
      transactions.push({ seq: Number(m[1]), plazaName: m[2].trim(), lane: m[3], occurredAt: parseThaiDateTime(m[4]), typeLabel, type, amountTHB: Math.abs(parseAmount(m[6])) });
      continue;
    }
    if (inTable) unparsedLines++;
    else if (!/รายงานข้อมูลการใช้บัตร|ชื่อบัตร|สถานะ|ทะเบียนรถ/.test(line)) droppedPersonalLines++;
  }

  // stable per-row reference: the provider's own row identity (card, second-precision time, plaza, lane)
  const cardKey = card.serial ? digest(`exat-card|${card.serial}`) : 'unknown';
  for (const t of transactions) t.rowRef = `exat:${digest(`${cardKey}|${t.occurredAt}|${t.plazaName}|${t.lane}|${t.typeLabel}|${t.amountTHB}`)}`;

  const seqs = transactions.map((t) => t.seq);
  const checks = {
    countMatchesFooter: declaredCount == null ? null : declaredCount === transactions.length,
    sequenceContiguous: seqs.every((s, i) => s === i + 1),
    allDatesParsed: transactions.every((t) => !!t.occurredAt),
    insidePeriod: period.from && period.to ? transactions.every((t) => t.occurredAt >= period.from && t.occurredAt < new Date(new Date(period.to).getTime() + 864e5).toISOString()) : null,
    hasBalance: card.balanceTHB != null,
    hasSerial: !!card.serial,
  };
  const warnings = [];
  if (checks.countMatchesFooter === false) warnings.push(`footer says ${declaredCount} rows, parsed ${transactions.length}`);
  if (!checks.sequenceContiguous) warnings.push('row numbers are not contiguous (missing rows?)');
  if (unknownTypes.size) warnings.push(`unknown transaction type(s): ${[...unknownTypes].join(', ')} — not imported until confirmed`);
  if (unparsedLines) warnings.push(`${unparsedLines} table line(s) not parsed`);
  warnings.push('balance is the report-time balance; the report has no exact as-of time');
  return { profile: EXAT_USAGE_PROFILE.id, card, period, transactions, declaredCount, pages, droppedPersonalLines, unparsedLines, unknownTypes: [...unknownTypes], checks, warnings };
}
