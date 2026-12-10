// Phase 5 — e-mail attachments (RFC 822 / MIME multipart, nested), zero dependencies.
// Used for "Email Statement Import": the owner forwards or exports a provider e-mail (.eml);
// Dash X never logs in to a mailbox.

const latin1Bytes = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);

function splitHead(raw) {
  const i = raw.search(/\r?\n\r?\n/);
  const head = i < 0 ? raw : raw.slice(0, i);
  const body = i < 0 ? '' : raw.slice(i).replace(/^\r?\n\r?\n/, '');
  const headers = {};
  for (const line of head.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const k = line.indexOf(':');
    if (k > 0) headers[line.slice(0, k).trim().toLowerCase()] = line.slice(k + 1).trim();
  }
  return { headers, body };
}

function decodeWord(s) {
  return String(s ?? '').replace(/=\?([^?]+)\?([bq])\?([^?]*)\?=/gi, (_, cs, enc, txt) => {
    try {
      const bytes = enc.toLowerCase() === 'b' ? Uint8Array.from(atob(txt), (c) => c.charCodeAt(0)) : latin1Bytes(txt.replace(/_/g, ' ').replace(/=([0-9a-f]{2})/gi, (__, h) => String.fromCharCode(parseInt(h, 16))));
      return new TextDecoder(cs).decode(bytes);
    } catch {
      return txt;
    }
  });
}

function decodeBody(body, enc) {
  if (/base64/i.test(enc)) {
    const bin = atob(body.replace(/\s+/g, ''));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  }
  if (/quoted-printable/i.test(enc)) return latin1Bytes(body.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))));
  return new TextEncoder().encode(body);
}

/**
 * @param {string} raw RFC 822 message (read as latin1/binary string or UTF-8 text)
 * @returns {{headers:object, text:string, attachments:Array<{filename:string, contentType:string, bytes:Uint8Array}>}}
 */
export function readMailParts(raw, { maxAttachments = 20, maxBytes = 15 * 1024 * 1024 } = {}) {
  const top = splitHead(String(raw ?? ''));
  const attachments = [];
  let text = '';
  const walk = (headers, body, depth) => {
    if (depth > 5) return;
    const ct = headers['content-type'] ?? 'text/plain';
    const boundary = /boundary="?([^";]+)"?/i.exec(ct)?.[1];
    if (/^multipart\//i.test(ct) && boundary) {
      for (const part of body.split(`--${boundary}`).slice(1)) {
        if (part.startsWith('--')) break;
        const p = splitHead(part.replace(/^\r?\n/, ''));
        walk(p.headers, p.body, depth + 1);
      }
      return;
    }
    const disp = headers['content-disposition'] ?? '';
    const filename = decodeWord(/filename\*?="?([^";]+)"?/i.exec(disp)?.[1] ?? /name="?([^";]+)"?/i.exec(ct)?.[1] ?? '');
    const bytes = decodeBody(body, headers['content-transfer-encoding'] ?? '');
    if (filename || /attachment/i.test(disp) || /application\/(pdf|vnd|octet|zip)|text\/csv/i.test(ct)) {
      if (attachments.length < maxAttachments && bytes.length <= maxBytes) attachments.push({ filename: filename || 'attachment', contentType: ct.split(';')[0].trim().toLowerCase(), bytes });
      return;
    }
    if (/text\/(plain|html)/i.test(ct) && !text) {
      const cs = /charset="?([^";]+)"?/i.exec(ct)?.[1] ?? 'utf-8';
      let t;
      try {
        t = new TextDecoder(cs).decode(bytes);
      } catch {
        t = new TextDecoder().decode(bytes);
      }
      text = /text\/html/i.test(ct) ? t.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>|<\/p>|<\/tr>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ') : t;
    }
  };
  walk(top.headers, top.body, 0);
  return { headers: { ...top.headers, subject: decodeWord(top.headers.subject) }, text: text.trim(), attachments };
}
