// Phase 4 — EXAT "รายการบัตร" (card list) parser.
//
// Column layout taken from a real Easy Pass card list page shown by the project owner (10 Dec 2026).
// No value from that page is stored in this repository.
//   header block: เลขบัตรประชาชน / ชื่อ - นามสกุล / ที่อยู่สำหรับติดต่อ / ที่อยู่สำหรับออกใบกำกับภาษี
//   table: ลำดับ | ชื่อบัตร | หมายเลข OBU | เลขสมาร์ทการ์ด (S/N) | ทะเบียนรถ | จำนวนเงิน
// Input is text copied / extracted from that page (or a PDF of it). The owner header block is
// personal data: it is recognised and DISCARDED, never returned.
// The page carries no "as of" time, so balances are stamped with the import time and flagged.

import { parseAmount, splitPlate } from './text-utils.js';

export const EXAT_CARD_LIST_PROFILE = Object.freeze({
  id: 'exat-card-list-v1',
  provider: 'easypass',
  columns: ['ลำดับ', 'ชื่อบัตร', 'หมายเลข OBU', 'เลขสมาร์ทการ์ด (S/N)', 'ทะเบียนรถ', 'จำนวนเงิน'],
  layoutSource: 'real owner page, 2026-12-10 (layout only)',
});

const HEADER_LABELS = ['เลขบัตรประชาชน', 'ชื่อ - นามสกุล', 'ชื่อ-นามสกุล', 'ที่อยู่สำหรับติดต่อ', 'ที่อยู่สำหรับออกใบกำกับภาษี'];
// synthetic example row: "1  Car A  1234  0700000001  1กข 1234 กรุงเทพมหานคร  100.00"
const ROW = /^\s*(\d{1,3})\s+(.+?)\s+(\d{3,8})\s+(\d{8,16})\s+(.+?)\s+(-?\d{1,3}(?:,\d{3})*\.\d{2})\s*$/;

/**
 * @param {string} text
 * @returns {{profile:string, cards:Array<{seq:number,label:string,obuRef:string,serial:string,plate:string|null,province:string|null,balanceTHB:number}>,
 *            totalTHB:number, droppedPersonalLines:number, unparsedLines:number, asOf:null, warnings:string[]}}
 */
export function parseExatCardList(text) {
  const lines = String(text ?? '').normalize('NFC').split(/\r?\n/).map((l) => l.replace(/\t/g, '  ').trimEnd());
  const cards = [];
  let droppedPersonalLines = 0;
  let unparsedLines = 0;
  let inHeader = false;
  let seenTable = false;
  for (const line of lines) {
    if (!line.trim()) continue;
    if (HEADER_LABELS.some((h) => line.includes(h))) {
      droppedPersonalLines++;
      inHeader = true;
      continue;
    }
    if (/ลำดับ/.test(line) && /ทะเบียน/.test(line)) {
      seenTable = true;
      inHeader = false;
      continue;
    }
    const m = ROW.exec(line);
    if (m) {
      const p = splitPlate(m[5]);
      cards.push({ seq: Number(m[1]), label: m[2].trim(), obuRef: m[3], serial: m[4], plate: p?.plate ?? null, province: p?.province ?? null, balanceTHB: parseAmount(m[6]) });
      inHeader = false;
      continue;
    }
    if (inHeader || !seenTable) droppedPersonalLines++; // address continuation lines etc.
    else unparsedLines++;
  }
  const warnings = ['balance as-of time is not printed on this page; using import time'];
  if (!cards.length) warnings.push('no card rows recognised');
  if (unparsedLines) warnings.push(`${unparsedLines} line(s) inside the table could not be parsed`);
  const totalTHB = Math.round(cards.reduce((s, c) => s + c.balanceTHB, 0) * 100) / 100;
  return { profile: EXAT_CARD_LIST_PROFILE.id, cards, totalTHB, droppedPersonalLines, unparsedLines, asOf: null, warnings };
}
