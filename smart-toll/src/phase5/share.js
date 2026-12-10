// Phase 5 — "Share to Dash X": one-step import from other apps.
//
//  - PWA: Web Share Target (manifest share_target, POST multipart/form-data). The service worker
//    receives the files and hands them to filesFromFormData() -> SmartStatementEngine.importFiles().
//  - Android (Hybrid / Native host): ACTION_SEND / ACTION_SEND_MULTIPLE; the host reads the shared
//    content:// URIs (with the temporary read grant the sender gives) and passes them to the WebView
//    as { files:[{name, mime, base64}], text } -> fromAndroidShare().
// Only what the owner explicitly shares is read. Nothing is fetched from the provider.

export const SHARE_TARGET_ACTION = '/smart-toll/share-target';
export const ACCEPTED_MIME = Object.freeze(['application/pdf', 'text/csv', 'text/plain', 'message/rfc822', 'text/html', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel']);
export const ACCEPTED_EXT = Object.freeze(['.pdf', '.csv', '.txt', '.eml', '.html', '.htm', '.xlsx']);
export const MAX_SHARE_FILES = 20;
export const MAX_SHARE_BYTES = 20 * 1024 * 1024;

/** manifest.json fragment for Team 1 (PWA). */
export function webShareTargetManifest(action = SHARE_TARGET_ACTION) {
  return {
    share_target: {
      action,
      method: 'POST',
      enctype: 'multipart/form-data',
      params: { title: 'title', text: 'text', url: 'url', files: [{ name: 'files', accept: [...ACCEPTED_MIME, ...ACCEPTED_EXT] }] },
    },
  };
}

const extOf = (n) => (/\.[a-z0-9]+$/i.exec(n ?? '')?.[0] ?? '').toLowerCase();
function accept(name, mime, size) {
  if (size > MAX_SHARE_BYTES) return 'file larger than 20 MB';
  if (ACCEPTED_MIME.includes(mime) || ACCEPTED_EXT.includes(extOf(name))) return null;
  return 'file type not supported';
}

/** Web Share Target: FormData (from the service worker fetch event) -> importable files. */
export async function filesFromFormData(formData) {
  const files = [];
  const rejected = [];
  for (const f of formData.getAll('files').slice(0, MAX_SHARE_FILES)) {
    if (typeof f === 'string') continue;
    const why = accept(f.name, f.type, f.size);
    if (why) { rejected.push({ name: f.name, reason: why }); continue; }
    files.push({ name: f.name, mime: f.type, bytes: new Uint8Array(await f.arrayBuffer()), source: 'web-share' });
  }
  const text = [formData.get('title'), formData.get('text')].filter((x) => typeof x === 'string' && x.trim()).join('\n');
  if (text) files.push({ name: 'shared-text.txt', mime: 'text/plain', text, source: 'web-share' });
  return { files, rejected };
}

const b64 = (s) => (typeof Buffer !== 'undefined' ? new Uint8Array(Buffer.from(s, 'base64')) : Uint8Array.from(atob(s), (c) => c.charCodeAt(0)));

/** Android host bridge payload -> importable files. */
export function fromAndroidShare(payload) {
  const p = typeof payload === 'string' ? JSON.parse(payload) : payload ?? {};
  const files = [];
  const rejected = [];
  for (const f of (p.files ?? []).slice(0, MAX_SHARE_FILES)) {
    const bytes = b64(f.base64 ?? '');
    const why = accept(f.name, f.mime, bytes.length);
    if (why) { rejected.push({ name: f.name, reason: why }); continue; }
    files.push({ name: f.name, mime: f.mime, bytes, source: 'android-share' });
  }
  if (typeof p.text === 'string' && p.text.trim()) files.push({ name: 'shared-text.txt', mime: 'text/plain', text: p.text, source: 'android-share' });
  return { files, rejected };
}

/** Pipeline: shared payload -> Smart Statement Engine. */
export class ShareImporter {
  constructor({ statementEngine }) {
    this.statementEngine = statementEngine;
  }
  async fromFormData(formData, opts) {
    const { files, rejected } = await filesFromFormData(formData);
    return { ...(await this.statementEngine.importFiles(files, opts)), rejected };
  }
  async fromAndroid(payload, opts) {
    const { files, rejected } = fromAndroidShare(payload);
    return { ...(await this.statementEngine.importFiles(files, opts)), rejected };
  }
}
