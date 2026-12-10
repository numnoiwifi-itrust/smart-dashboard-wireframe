// Phase 4 — minimal, dependency-free PDF text extractor for provider reports (EXAT E-Service PDFs).
//
// Scope: unencrypted PDFs with FlateDecode content streams and Type0/CID fonts that carry a
// ToUnicode CMap (what pdfmake produces). Output mimics `pdftotext -layout` closely enough for the
// statement parsers: one line per baseline, separate text objects joined by two spaces.
// Works in browsers / Android WebView (DecompressionStream) and Node 18+. Not a general PDF reader:
// unsupported input returns { ok:false, reason } so the UI can ask for the text or another format.

const latin1 = (u8) => {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return s;
};

async function inflate(bytes) {
  const ds = new DecompressionStream('deflate');
  const buf = await new Response(new Blob([bytes]).stream().pipeThrough(ds)).arrayBuffer();
  return new Uint8Array(buf);
}

function readObjects(u8) {
  const s = latin1(u8);
  const objs = new Map();
  const re = /(\d+)\s+0\s+obj\b/g;
  let m;
  while ((m = re.exec(s))) {
    const start = m.index + m[0].length;
    const end = s.indexOf('endobj', start);
    if (end < 0) break;
    const body = s.slice(start, end);
    const si = body.indexOf('stream');
    let dict = body;
    let stream = null;
    if (si >= 0) {
      dict = body.slice(0, si);
      let ds = start + si + 6;
      if (s[ds] === '\r') ds++;
      if (s[ds] === '\n') ds++;
      const len = Number(/\/Length\s+(\d+)(?!\s+0\s+R)/.exec(dict)?.[1] ?? NaN);
      const de = Number.isFinite(len) ? ds + len : s.lastIndexOf('endstream', start + body.length);
      stream = u8.subarray(ds, de);
    }
    objs.set(Number(m[1]), { dict, stream });
    re.lastIndex = end;
  }
  return objs;
}

async function streamOf(o) {
  if (!o?.stream) return '';
  if (/\/Encrypt\b/.test(o.dict)) throw new Error('encrypted');
  const data = /\/FlateDecode/.test(o.dict) ? await inflate(o.stream) : o.stream;
  return latin1(data);
}

function hexToCodes(hex, bytesPerCode) {
  const out = [];
  for (let i = 0; i + bytesPerCode * 2 <= hex.length; i += bytesPerCode * 2) out.push(parseInt(hex.slice(i, i + bytesPerCode * 2), 16));
  return out;
}
const utf16hex = (h) => {
  const cu = hexToCodes(h, 2);
  return String.fromCharCode(...cu);
};

function parseCMap(text) {
  const map = new Map();
  let bytes = 2;
  const cs = /begincodespacerange\s*<([0-9a-fA-F]+)>/.exec(text);
  if (cs) bytes = cs[1].length / 2;
  for (const block of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) for (const p of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) map.set(parseInt(p[1], 16), utf16hex(p[2]));
  for (const block of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const p of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(\[[^\]]*\]|<[0-9a-fA-F]+>)/g)) {
      const lo = parseInt(p[1], 16);
      const hi = parseInt(p[2], 16);
      if (p[3].startsWith('[')) [...p[3].matchAll(/<([0-9a-fA-F]+)>/g)].forEach((d, i) => map.set(lo + i, utf16hex(d[1])));
      else {
        const base = hexToCodes(p[3].slice(1, -1), 2);
        for (let c = lo; c <= hi; c++) map.set(c, String.fromCharCode(...base.slice(0, -1), base[base.length - 1] + (c - lo)));
      }
    }
  }
  return { map, bytes };
}

/** CID widths: /W [c [w w ...] c1 c2 w ...], default /DW (1000). */
function parseWidths(objs, fontDict) {
  const dRef = /\/DescendantFonts\s*\[\s*(\d+)\s+0\s+R/.exec(fontDict)?.[1];
  const cid = dRef ? objs.get(Number(dRef))?.dict ?? '' : fontDict;
  const dw = Number(/\/DW\s+([\d.]+)/.exec(cid)?.[1] ?? 1000);
  const widths = new Map();
  let wSrc = /\/W\s*\[([\s\S]*)\]/.exec(cid)?.[1] ?? '';
  const wRef = /\/W\s+(\d+)\s+0\s+R/.exec(cid)?.[1];
  if (wRef) wSrc = (objs.get(Number(wRef))?.dict ?? '').replace(/^\s*\[|\]\s*$/g, '');
  const toks = [...wSrc.matchAll(/\[([^\]]*)\]|([\d.]+)/g)];
  for (let i = 0; i < toks.length; ) {
    const c = Number(toks[i][2]);
    if (toks[i + 1]?.[1] != null) {
      toks[i + 1][1].trim().split(/\s+/).filter(Boolean).forEach((w, k) => widths.set(c + k, Number(w)));
      i += 2;
    } else if (toks[i + 2]) {
      for (let k = c; k <= Number(toks[i + 1][2]); k++) widths.set(k, Number(toks[i + 2][2]));
      i += 3;
    } else break;
  }
  return { dw, widths };
}

const ref = (dict, key) => Number(new RegExp(`/${key}\\s+(\\d+)\\s+0\\s+R`).exec(dict)?.[1] ?? NaN);

/**
 * @param {Uint8Array|ArrayBuffer} input
 * @returns {Promise<{ok:true, text:string, pages:number} | {ok:false, reason:string}>}
 */
export async function extractPdfText(input) {
  try {
    const u8 = input instanceof Uint8Array ? input : new Uint8Array(input);
    if (latin1(u8.subarray(0, 5)) !== '%PDF-') return { ok: false, reason: 'not a PDF' };
    if (/\/Encrypt\b/.test(latin1(u8.subarray(Math.max(0, u8.length - 4096))))) return { ok: false, reason: 'encrypted PDF' };
    if (typeof DecompressionStream === 'undefined') return { ok: false, reason: 'DecompressionStream not available on this platform' };
    const objs = readObjects(u8);
    const pageIds = [...objs.entries()].filter(([, o]) => /\/Type\s*\/Page\b(?!s)/.test(o.dict)).map(([id]) => id);
    // keep document order: Pages /Kids order
    const kids = [...objs.values()].map((o) => /\/Type\s*\/Pages\b[\s\S]*?\/Kids\s*\[([^\]]*)\]/.exec(o.dict)?.[1]).find(Boolean);
    const ordered = kids ? [...kids.matchAll(/(\d+)\s+0\s+R/g)].map((k) => Number(k[1])).filter((id) => pageIds.includes(id)) : pageIds;
    const cmapCache = new Map();
    const pagesText = [];
    for (const pid of ordered) {
      const page = objs.get(pid);
      let res = page.dict;
      const resRef = ref(page.dict, 'Resources');
      if (Number.isFinite(resRef)) res = objs.get(resRef)?.dict ?? res;
      const fontDict = /\/Font\s*<<([\s\S]*?)>>/.exec(res)?.[1] ?? (() => {
        const fr = ref(res, 'Font');
        return Number.isFinite(fr) ? objs.get(fr)?.dict ?? '' : '';
      })();
      const fonts = new Map();
      for (const f of fontDict.matchAll(/\/([\w.+-]+)\s+(\d+)\s+0\s+R/g)) {
        const fid = Number(f[2]);
        if (!cmapCache.has(fid)) {
          const tu = ref(objs.get(fid)?.dict ?? '', 'ToUnicode');
          const cm = Number.isFinite(tu) ? parseCMap(await streamOf(objs.get(tu))) : null;
          if (cm) Object.assign(cm, parseWidths(objs, objs.get(fid)?.dict ?? ''));
          cmapCache.set(fid, cm);
        }
        fonts.set(f[1], cmapCache.get(fid));
      }
      const contentRefs = (() => {
        const arr = /\/Contents\s*\[([^\]]*)\]/.exec(page.dict)?.[1];
        if (arr) return [...arr.matchAll(/(\d+)\s+0\s+R/g)].map((x) => Number(x[1]));
        const one = ref(page.dict, 'Contents');
        return Number.isFinite(one) ? [one] : [];
      })();
      let content = '';
      for (const c of contentRefs) content += `${await streamOf(objs.get(c))}\n`;
      // flip detection: pdfmake writes "1 0 0 -1 0 H cm" then text with y growing downward
      const runs = [];
      let font = null;
      for (const bt of content.matchAll(/BT([\s\S]*?)ET/g)) {
        const body = bt[1];
        let x = 0;
        let y = 0;
        let text = '';
        let size = 10;
        let w = 0; // advance in text space units (1/1000 em)
        for (const tok of body.matchAll(/([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+Tm|\/([\w.+-]+)\s+([-\d.]+)\s+Tf|([-\d.]+)\s+([-\d.]+)\s+Td|\[((?:[^\]\\]|\\.)*)\]\s*TJ|<([0-9a-fA-F]*)>\s*Tj/g)) {
          if (tok[1] != null) [x, y] = [Number(tok[5]), Number(tok[6])];
          else if (tok[7] != null) [font, size] = [fonts.get(tok[7]) ?? null, Number(tok[8])];
          else if (tok[9] != null) [x, y] = [x + Number(tok[9]), y + Number(tok[10])];
          else {
            const parts = tok[11] != null ? [...tok[11].matchAll(/<([0-9a-fA-F]*)>|(-?[\d.]+)/g)] : [[null, tok[12]]];
            for (const p of parts) {
              if (p[1] != null) {
                if (!font) return { ok: false, reason: 'font without ToUnicode map' };
                for (const code of hexToCodes(p[1], font.bytes)) {
                  text += font.map.get(code) ?? '';
                  w += font.widths?.get(code) ?? font.dw ?? 1000;
                }
              } else if (p[2] != null) {
                w -= Number(p[2]);
                if (Number(p[2]) < -250) text += ' ';
              }
            }
          }
        }
        if (text.trim()) runs.push({ x, y, text, width: (w / 1000) * size, size });
      }
      // group into lines by baseline, then order by x; separate text objects get two spaces
      // PDF y grows upward: top line first
      runs.sort((a, b) => b.y - a.y || a.x - b.x);
      const lines = [];
      for (const r of runs) {
        const last = lines[lines.length - 1];
        if (last && Math.abs(last.y - r.y) <= 2.5) last.runs.push(r);
        else lines.push({ y: r.y, runs: [r] });
      }
      // join runs: a small gap is a word space, a wide gap is a column break (two spaces)
      pagesText.push(lines.map((l) => l.runs.sort((a, b) => a.x - b.x).reduce((acc, r, i, arr) => {
        if (i === 0) return r.text.trim();
        const prev = arr[i - 1];
        const gap = r.x - (prev.x + prev.width);
        const spaced = /\s$/.test(prev.text) || /^\s/.test(r.text) || gap >= prev.size * 0.15;
        const sep = gap >= prev.size * 0.9 ? '  ' : spaced ? ' ' : '';
        return acc + sep + r.text.trim();
      }, '')).join('\n'));
    }
    const text = pagesText.join('\n\f\n').normalize('NFC');
    if (!text.trim()) return { ok: false, reason: 'no extractable text (scanned image?)' };
    return { ok: true, text, pages: ordered.length };
  } catch (e) {
    return { ok: false, reason: `unsupported PDF (${e.message})` };
  }
}
