// Phase 5 — Smart Inbox: watch ONE folder the owner chose (e.g. Download/DashX or the folder where the
// E-Service / M-Pass site saves statements) and import new statement files automatically.
//
// The owner picks the folder once:
//   - PWA / Chrome: File System Access API showDirectoryPicker() -> fileSystemAccessFolder(handle)
//   - Android host: Storage Access Framework ACTION_OPEN_DOCUMENT_TREE (persistable read grant) ->
//     hostFolder(bridge) where bridge.list() / bridge.read(id) are implemented natively.
// Read-only: files are never moved, renamed or deleted. Only supported extensions are read.

const SUPPORTED = /\.(pdf|csv|xlsx|eml|txt|html?)$/i;
const SEEN_KEY = 'dashx.smarttoll.smart-inbox.v1';

/** Adapter for a FileSystemDirectoryHandle (Chrome / Edge, Android Chrome 132+ partial). */
export function fileSystemAccessFolder(dirHandle) {
  return {
    kind: 'file-system-access',
    async list() {
      const out = [];
      for await (const [name, h] of dirHandle.entries()) {
        if (h.kind !== 'file' || !SUPPORTED.test(name)) continue;
        const f = await h.getFile();
        out.push({ id: name, name, size: f.size, lastModified: f.lastModified, read: async () => new Uint8Array(await f.arrayBuffer()), mime: f.type });
      }
      return out;
    },
  };
}

/** Adapter for an Android host SAF bridge: { list(): [{id,name,size,lastModified,mime}], read(id): base64 }. */
export function hostFolder(bridge) {
  const b64 = (s) => (typeof Buffer !== 'undefined' ? new Uint8Array(Buffer.from(s, 'base64')) : Uint8Array.from(atob(s), (c) => c.charCodeAt(0)));
  return {
    kind: 'android-saf',
    async list() {
      const items = await bridge.list();
      return items.filter((i) => SUPPORTED.test(i.name)).map((i) => ({ ...i, read: async () => b64(await bridge.read(i.id)) }));
    },
  };
}

export class SmartInbox {
  /** @param {{statementEngine:any, folder:{list:Function}, storage?:any, enabled?:boolean}} o */
  constructor({ statementEngine, folder, storage = null, enabled = true }) {
    this.statementEngine = statementEngine;
    this.folder = folder;
    this.storage = storage;
    this.enabled = enabled;
    this.seen = {};
    this.loaded = false;
  }
  async #load() {
    if (this.loaded) return;
    try {
      const raw = this.storage ? await this.storage.getItem(SEEN_KEY) : null;
      if (raw) this.seen = JSON.parse(raw);
    } catch {
      this.seen = {};
    }
    this.loaded = true;
  }
  setEnabled(on) {
    this.enabled = !!on;
  }
  /** Import files that are new or changed since the last scan. Safe to call on app open / resume. */
  async scan(opts = {}) {
    if (!this.enabled) return { skipped: 'smart inbox is turned off', files: 0 };
    await this.#load();
    const items = await this.folder.list();
    const fresh = items.filter((i) => this.seen[i.id] !== `${i.size}:${i.lastModified}`);
    const files = [];
    const readErrors = [];
    for (const i of fresh) {
      try {
        files.push({ name: i.name, mime: i.mime, bytes: await i.read(), source: `smart-inbox:${this.folder.kind}` });
      } catch (e) {
        readErrors.push({ name: i.name, error: e.message }); // not marked seen -> retried next scan
      }
    }
    const r = files.length ? await this.statementEngine.importFiles(files, opts) : { files: 0, imported: 0, inserted: 0, duplicates: 0, results: [] };
    r.results.forEach((res, k) => {
      const item = fresh.find((i) => i.name === files[k].name);
      if (item && res.status !== 'error') this.seen[item.id] = `${item.size}:${item.lastModified}`;
    });
    if (this.storage) await this.storage.setItem(SEEN_KEY, JSON.stringify(this.seen));
    return { ...r, scanned: items.length, new: fresh.length, readErrors };
  }
}
