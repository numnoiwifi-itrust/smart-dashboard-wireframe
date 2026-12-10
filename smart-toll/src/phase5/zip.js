// Phase 5 — minimal ZIP reader (central directory + stored / deflate entries), zero dependencies.
// Used for XLSX statements. Runs in browsers / Android WebView (DecompressionStream 'deflate-raw',
// Chromium 103+) and Node 18+.

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

async function inflateRaw(bytes) {
  const ds = new DecompressionStream('deflate-raw');
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(ds)).arrayBuffer());
}

export function isZip(bytes) {
  return bytes?.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

/** @returns {Promise<Map<string, () => Promise<Uint8Array>>>} entry name -> lazy reader */
export async function readZip(input, { maxEntries = 2000, maxEntryBytes = 50 * 1024 * 1024 } = {}) {
  const b = input instanceof Uint8Array ? input : new Uint8Array(input);
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (u32(b, i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('not a zip file');
  const count = u16(b, eocd + 10);
  if (count > maxEntries) throw new Error('zip has too many entries');
  let p = u32(b, eocd + 16);
  const out = new Map();
  for (let n = 0; n < count; n++) {
    if (u32(b, p) !== 0x02014b50) throw new Error('corrupt zip directory');
    const method = u16(b, p + 10);
    const csize = u32(b, p + 20);
    const usize = u32(b, p + 24);
    const nlen = u16(b, p + 28);
    const elen = u16(b, p + 30);
    const clen = u16(b, p + 32);
    const local = u32(b, p + 42);
    const name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nlen));
    p += 46 + nlen + elen + clen;
    if (usize > maxEntryBytes) continue;
    const start = local + 30 + u16(b, local + 26) + u16(b, local + 28);
    const data = b.subarray(start, start + csize);
    out.set(name, async () => (method === 0 ? data : method === 8 ? inflateRaw(data) : Promise.reject(new Error(`zip method ${method} unsupported`))));
  }
  return out;
}
