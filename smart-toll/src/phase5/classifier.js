// Phase 5 — Automatic file / provider / document-type detection for the Smart Statement Engine.

import { extractPdfText } from '../phase4/parsers/pdf-text.js';
import { readXlsx, rowsToCsv } from './xlsx.js';
import { isZip } from './zip.js';

export const DocType = Object.freeze({
  EXAT_USAGE_REPORT: 'exat-usage-report',
  EXAT_CARD_LIST: 'exat-card-list',
  EXAT_RECEIPT: 'exat-receipt', // e-Receipt / e-Tax (top-up) — provisional
  STATEMENT_CSV: 'statement-csv', // Phase 1 CSV profiles (+ EXAT corporate CSV, provisional mapping)
  MPASS_STATEMENT: 'mpass-statement', // provisional
  MFLOW_BILL: 'mflow-bill', // provisional
  EMAIL: 'email',
  NOTIFICATION_TEXT: 'notification-text',
  UNKNOWN: 'unknown',
});

const head = (b, n = 8) => (b ? String.fromCharCode(...b.subarray(0, n)) : '');

/** Container format from bytes / name / mime. */
export function sniffFormat({ name = '', mime = '', bytes = null, text = null }) {
  const ext = (/\.([a-z0-9]+)$/i.exec(name)?.[1] ?? '').toLowerCase();
  if (bytes && head(bytes, 5) === '%PDF-') return 'pdf';
  if (bytes && isZip(bytes)) return ext === 'xlsx' || /spreadsheet/.test(mime) ? 'xlsx' : 'zip';
  if (ext === 'eml' || mime === 'message/rfc822') return 'eml';
  const t = text ?? (bytes ? new TextDecoder().decode(bytes.subarray(0, 4096)) : '');
  if (/^(?:from|received|return-path|mime-version|date|subject):/im.test(t.slice(0, 600)) && /\r?\n\r?\n/.test(t)) return 'eml';
  if (ext === 'csv' || mime === 'text/csv') return 'csv';
  if (ext === 'html' || ext === 'htm' || /^\s*<(!doctype|html)/i.test(t)) return 'html';
  return 'text';
}

/** Provider + document type from extracted text. */
export function classifyText(text, format) {
  const t = String(text ?? '').normalize('NFC');
  if (/รายงานข้อมูลการใช้บัตร/.test(t) && /ลำดับ\s+สถานที่/.test(t)) return { provider: 'easypass', docType: DocType.EXAT_USAGE_REPORT, confidence: 0.98 };
  if (/รายการบัตร/.test(t) && /เลขสมาร์ทการ์ด/.test(t) && /ทะเบียนรถ/.test(t)) return { provider: 'easypass', docType: DocType.EXAT_CARD_LIST, confidence: 0.95 };
  if (/(การทางพิเศษ|EXAT|Easy\s*Pass)/i.test(t) && /(ใบเสร็จรับเงิน|ใบกำกับภาษี|e-?Receipt|e-?Tax)/i.test(t)) return { provider: 'easypass', docType: DocType.EXAT_RECEIPT, confidence: 0.6 };
  if (/M-?Flow|MFLOW|mflowthai/i.test(t) && /(ใบแจ้งหนี้|E-?Bill|invoice|ค้างชำระ|ครบกำหนด)/i.test(t)) return { provider: 'mflow', docType: DocType.MFLOW_BILL, confidence: 0.6 };
  if (/M-?PASS/i.test(t) && /(รายงานการใช้ทาง|Statement|ประวัติ)/i.test(t)) return { provider: 'mpass', docType: DocType.MPASS_STATEMENT, confidence: 0.6 };
  if (format === 'csv') {
    const first = t.split(/\r?\n/, 1)[0] ?? '';
    const provider = /m-?flow|ทะเบียน.*ครบกำหนด/i.test(first) ? 'mflow' : /m-?pass/i.test(t.slice(0, 2000)) ? 'mpass' : /easy\s*pass|exat|obu|สมาร์ทการ์ด|หมายเลขบัตร|ด่าน/i.test(t.slice(0, 2000)) ? 'easypass' : null;
    return { provider, docType: DocType.STATEMENT_CSV, confidence: provider ? 0.7 : 0.3 };
  }
  if (t.length < 1000 && /บาท|THB/.test(t) && /(Easy\s*Pass|M-?Pass|M-?Flow|EXAT|ผ่านด่าน|ค่าผ่านทาง)/i.test(t)) return { provider: null, docType: DocType.NOTIFICATION_TEXT, confidence: 0.5 };
  return { provider: null, docType: DocType.UNKNOWN, confidence: 0 };
}

/**
 * Normalise any supported file into { format, text, csv?, classification }.
 * @param {{name?:string, mime?:string, bytes?:Uint8Array, text?:string}} file
 */
export async function readDocument(file) {
  const format = sniffFormat(file);
  if (format === 'pdf') {
    const r = await extractPdfText(file.bytes);
    if (!r.ok) return { format, error: r.reason };
    return { format, text: r.text, pages: r.pages, ...classifyText(r.text, format) };
  }
  if (format === 'xlsx') {
    try {
      const x = await readXlsx(file.bytes);
      const csv = rowsToCsv(x.rows);
      return { format, text: csv, csv, sheets: x.sheets, ...classifyText(csv, 'csv') };
    } catch (e) {
      return { format, error: `xlsx: ${e.message}` };
    }
  }
  if (format === 'zip') return { format, error: 'zip archives are not imported; extract the statement file first' };
  const text = file.text ?? new TextDecoder().decode(file.bytes ?? new Uint8Array());
  if (format === 'eml') return { format, text, provider: null, docType: DocType.EMAIL, confidence: 1 };
  if (format === 'html') {
    const plain = text.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<\/(td|th)>/gi, '  ').replace(/<\/tr>|<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/[ \t]*\n[ \t]*/g, '\n');
    return { format, text: plain, ...classifyText(plain, 'text') };
  }
  return { format, text, ...(format === 'csv' ? { csv: text } : {}), ...classifyText(text, format) };
}
