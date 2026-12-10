// Test helper: builds a SYNTHETIC PDF shaped like pdfmake output (Type0 font + ToUnicode + /W,
// FlateDecode content, one BT/Tm/Tf/TJ per word, y growing upward) from layout lines.
// Columns are separated by 2+ spaces in the input; words inside a column by one space.
import { deflateSync } from 'node:zlib';

export function buildSyntheticPdf(pages, { size = 10, glyphWidth = 500 } = {}) {
  const chars = [...new Set(pages.join('').replace(/\s/g, ''))];
  chars.push(' ');
  const code = new Map(chars.map((c, i) => [c, i + 1]));
  const hex = (s) => [...s].map((c) => code.get(c).toString(16).padStart(4, '0')).join('');
  const contents = pages.map((page) => {
    let ops = '';
    page.split('\n').forEach((line, li) => {
      const y = 800 - li * 14;
      let x = 40;
      for (const col of line.split(/\s{2,}/)) {
        if (!col.trim()) {
          x += 60;
          continue;
        }
        const words = col.trim().split(' ');
        words.forEach((w, wi) => {
          const t = wi < words.length - 1 ? `${w} ` : w; // trailing space like pdfmake
          ops += `BT\n1 0 0 1 ${x.toFixed(2)} ${y} Tm\n/F1 ${size} Tf\n[<${hex(t)}>] TJ\nET\n`;
          x += ([...t].length * glyphWidth * size) / 1000;
        });
        x += 40; // column gap
      }
    });
    return ops;
  });
  const objs = [];
  const add = (s) => objs.push(s) && objs.length;
  const cmapBody = `/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n1 begincodespacerange\n<0000> <ffff>\nendcodespacerange\n${chars.length} beginbfchar\n${chars.map((c) => `<${code.get(c).toString(16).padStart(4, '0')}> <${c.charCodeAt(0).toString(16).padStart(4, '0')}>`).join('\n')}\nendbfchar\nendcmap\nend\nend`;
  const cmapZ = deflateSync(Buffer.from(cmapBody, 'latin1'));
  const catalog = add(null);
  const pagesId = add(null);
  const cmapId = add({ dict: `<< /Length ${cmapZ.length} /Filter /FlateDecode >>`, stream: cmapZ });
  const cidId = add({ dict: `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Synthetic /DW 1000 /W [1 [${chars.map(() => glyphWidth).join(' ')}]] >>` });
  const fontId = add({ dict: `<< /Type /Font /Subtype /Type0 /BaseFont /Synthetic /Encoding /Identity-H /DescendantFonts [${cidId} 0 R] /ToUnicode ${cmapId} 0 R >>` });
  const pageIds = [];
  for (const c of contents) {
    const z = deflateSync(Buffer.from(c, 'latin1'));
    const cid = add({ dict: `<< /Length ${z.length} /Filter /FlateDecode >>`, stream: z });
    pageIds.push(add({ dict: `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 595.28 841.89] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${cid} 0 R >>` }));
  }
  objs[catalog - 1] = { dict: `<< /Type /Catalog /Pages ${pagesId} 0 R >>` };
  objs[pagesId - 1] = { dict: `<< /Type /Pages /Count ${pageIds.length} /Kids [${pageIds.map((p) => `${p} 0 R`).join(' ')}] >>` };
  const parts = [Buffer.from('%PDF-1.3\n', 'latin1')];
  const offsets = [];
  let len = parts[0].length;
  objs.forEach((o, i) => {
    offsets.push(len);
    const head = Buffer.from(`${i + 1} 0 obj\n${o.dict}\n`, 'latin1');
    const chunk = o.stream ? Buffer.concat([head, Buffer.from('stream\n'), o.stream, Buffer.from('\nendstream\nendobj\n')]) : Buffer.concat([head, Buffer.from('endobj\n')]);
    parts.push(chunk);
    len += chunk.length;
  });
  const xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${len}\n%%EOF\n`;
  parts.push(Buffer.from(xref, 'latin1'));
  return new Uint8Array(Buffer.concat(parts));
}
