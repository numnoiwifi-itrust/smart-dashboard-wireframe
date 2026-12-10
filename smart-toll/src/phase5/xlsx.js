// Phase 5 — minimal XLSX reader (first or named worksheet -> rows of strings), zero dependencies.
// Handles shared strings, inline strings, numbers and Excel date serials (opt-in per column by caller).

import { readZip } from './zip.js';

const decodeXml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&amp;/g, '&');
const text = async (zip, name) => (zip.has(name) ? new TextDecoder().decode(await zip.get(name)()) : null);
const colIndex = (ref) => [...ref.replace(/\d+/g, '')].reduce((n, c) => n * 26 + (c.charCodeAt(0) - 64), 0) - 1;

/** @returns {Promise<{sheets:string[], rows:string[][]}>} */
export async function readXlsx(bytes, { sheet = null } = {}) {
  const zip = await readZip(bytes);
  const wb = await text(zip, 'xl/workbook.xml');
  if (!wb) throw new Error('not an xlsx workbook');
  const sheets = [...wb.matchAll(/<sheet\b[^>]*name="([^"]*)"[^>]*r:id="([^"]*)"/g)].map((m) => ({ name: decodeXml(m[1]), rid: m[2] }));
  const rels = (await text(zip, 'xl/_rels/workbook.xml.rels')) ?? '';
  const target = (rid) => {
    const t = new RegExp(`<Relationship\\b[^>]*Id="${rid}"[^>]*Target="([^"]*)"`).exec(rels)?.[1] ?? new RegExp(`<Relationship\\b[^>]*Target="([^"]*)"[^>]*Id="${rid}"`).exec(rels)?.[1];
    return t ? (t.startsWith('/') ? t.slice(1) : `xl/${t}`) : null;
  };
  const pick = (sheet ? sheets.find((s) => s.name === sheet) : sheets[0]) ?? sheets[0];
  const path = (pick && target(pick.rid)) ?? 'xl/worksheets/sheet1.xml';
  const sst = [];
  const ss = await text(zip, 'xl/sharedStrings.xml');
  if (ss) for (const si of ss.matchAll(/<si>([\s\S]*?)<\/si>/g)) sst.push(decodeXml([...si[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')));
  const xml = await text(zip, path);
  if (!xml) throw new Error('worksheet not found');
  const rows = [];
  for (const r of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const row = [];
    for (const c of r[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1];
      const ref = /r="([A-Z]+\d+)"/.exec(attrs)?.[1];
      const t = /t="([^"]+)"/.exec(attrs)?.[1];
      const body = c[2] ?? '';
      let v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1] ?? '';
      if (t === 's') v = sst[Number(v)] ?? '';
      else if (t === 'inlineStr') v = [...body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join('');
      v = decodeXml(String(v));
      const i = ref ? colIndex(ref) : row.length;
      while (row.length < i) row.push('');
      row[i] = v;
    }
    rows.push(row);
  }
  return { sheets: sheets.map((s) => s.name), rows };
}

/** Excel serial date (1900 system) -> ISO in Asia/Bangkok wall time. */
export function excelSerialToIso(serial) {
  const n = Number(serial);
  if (!Number.isFinite(n) || n < 1) return null;
  const ms = Math.round((n - 25569) * 864e5); // days since 1970-01-01 as if UTC wall clock
  return new Date(ms - 7 * 3600e3).toISOString(); // wall clock is Bangkok
}

/** rows -> CSV text (RFC 4180 quoting) for the Phase 1 statement importer. */
export function rowsToCsv(rows) {
  return rows.filter((r) => r.some((c) => String(c).trim())).map((r) => r.map((c) => (/[",\n]/.test(c) ? `"${String(c).replace(/"/g, '""')}"` : c)).join(',')).join('\n');
}
