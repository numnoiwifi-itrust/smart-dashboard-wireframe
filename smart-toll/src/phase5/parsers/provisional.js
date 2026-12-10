// Phase 5 — PROVISIONAL parsers for provider documents that have not yet been seen as real files.
//
//  - M-Pass: thaim-pass.com "รายงานการใช้ทาง" / "พิมพ์ Statement" (PDF per card per month — per the
//    official customer-site manual). Layout unknown.
//  - M-Flow: member invoice / E-Bill (PDF from mflowthai.com / MFlowThai app). Layout unknown.
// Every result is flagged { provisional:true } and the Smart Statement Engine will NOT write it to the
// ledger until the owner confirms the preview (import validation). Replace with exact parsers once
// real samples are provided.

import { parseAmount, parseThaiDateTime, findPlate, splitPlate } from '../../phase4/parsers/text-utils.js';

const DATE_TIME = /(\d{1,2}\/\d{1,2}\/\d{2,4})(?:\s+(\d{1,2}:\d{2}(?::\d{2})?))?/;
const TRAILING_AMOUNT = /(-?\d{1,3}(?:,\d{3})*(?:\.\d{2})?|\d+(?:\.\d{2})?)\s*(?:บาท)?\s*$/;

/** Generic "date time … plaza … amount" row reader. */
export function readGenericRows(text, { typeHint = 'toll' } = {}) {
  const rows = [];
  for (const line of String(text ?? '').normalize('NFC').split(/\r?\n/)) {
    const dt = DATE_TIME.exec(line);
    const am = TRAILING_AMOUNT.exec(line);
    if (!dt || !am || am.index < dt.index + dt[0].length) continue;
    const occurredAt = parseThaiDateTime(dt[0]);
    if (!occurredAt) continue;
    let middle = line.slice(dt.index + dt[0].length, am.index).replace(/\s{2,}/g, '  ').trim();
    const type = /เติมเงิน|top ?up/i.test(middle) ? 'topup' : /ชำระ|payment/i.test(middle) ? 'payment' : typeHint;
    middle = middle.replace(/ผ่านทาง|เติมเงิน|ชำระ(?:เงิน)?/g, '').split(/\s{2,}/).filter((x) => x && !/^\d{1,3}$/.test(x))[0] ?? null;
    rows.push({ occurredAt, plazaName: middle?.trim() || null, type, amountTHB: Math.abs(parseAmount(am[1])) });
  }
  return rows;
}

export function parseMPassStatement(text) {
  const t = String(text ?? '');
  const serial = /(?:S\/N|Smart\s*Card|หมายเลขบัตร|เลขบัตร)[^0-9\n]{0,20}(\d{8,16})/i.exec(t)?.[1] ?? null;
  const balance = /(?:ยอดเงินคงเหลือ|คงเหลือ|balance)[^0-9\n]{0,20}([\d,]+\.\d{2})/i.exec(t)?.[1];
  const month = /(?:เดือน|month)\s*[:]?\s*([^\n]{3,30})/i.exec(t)?.[1]?.trim() ?? null;
  const rows = readGenericRows(t);
  return { provisional: true, provider: 'mpass', docType: 'mpass-statement', card: { serial, balanceTHB: balance ? parseAmount(balance) : null }, monthLabel: month, transactions: rows, warnings: ['M-Pass statement layout not yet verified with a real file — owner must confirm the preview'] };
}

export function parseMFlowBill(text) {
  const t = String(text ?? '');
  const plateLine = /ทะเบียน(?:รถ)?\s*[:]?\s*([^\n]{3,40})/.exec(t)?.[1] ?? '';
  const plate = splitPlate(plateLine.split(/\s{2,}/)[0])?.plate ?? findPlate(plateLine) ?? findPlate(t);
  const due = /(?:ครบกำหนด(?:ชำระ)?|ชำระภายใน(?:วันที่)?|due\s*date)\s*[:]?\s*([^\n]{6,30})/i.exec(t)?.[1];
  const items = readGenericRows(t, { typeHint: 'toll' }).filter((r) => r.type === 'toll');
  const total = /(?:ยอดรวม|รวมทั้งสิ้น|ยอดค้างชำระ|total)[^0-9\n]{0,20}([\d,]+(?:\.\d{2})?)/i.exec(t)?.[1];
  return { provisional: true, provider: 'mflow', docType: 'mflow-bill', plate, dueDate: due ? parseThaiDateTime(due) : null, totalTHB: total ? parseAmount(total) : null, items, warnings: ['M-Flow bill layout not yet verified with a real file — owner must confirm the preview'] };
}
