// Secret Store port — the ONLY place a provider session/token may live.
// Never part of the Toll Store snapshot, never exported, never synced to GitHub.
// Platform implementations (provided by the host app, not in this module):
//   - Android Hybrid: Android Keystore + EncryptedSharedPreferences via JS bridge
//   - PWA: non-extractable CryptoKey (IndexedDB) + EncryptedStorage, session-only by default
// Interface: async get(key) / set(key, value) / delete(key) / clear()
export class MemorySecretStore {
  #m = new Map();
  async get(key) {
    return this.#m.has(key) ? structuredClone(this.#m.get(key)) : null;
  }
  async set(key, value) {
    this.#m.set(key, structuredClone(value));
  }
  async delete(key) {
    this.#m.delete(key);
  }
  async clear() {
    this.#m.clear();
  }
  get size() {
    return this.#m.size;
  }
  toJSON() {
    return '[MemorySecretStore]'; // never serialize secrets by accident
  }
}

/** Wrap any {getItem,setItem,removeItem} storage with AES-GCM (see storage/encrypted.js). */
export class StorageSecretStore {
  constructor(storage, { prefix = 'secret.' } = {}) {
    this.storage = storage;
    this.prefix = prefix;
    this.keys = new Set();
  }
  async get(key) {
    const raw = await this.storage.getItem(this.prefix + key);
    return raw == null ? null : JSON.parse(raw);
  }
  async set(key, value) {
    this.keys.add(key);
    await this.storage.setItem(this.prefix + key, JSON.stringify(value));
  }
  async delete(key) {
    this.keys.delete(key);
    await this.storage.removeItem(this.prefix + key);
  }
  async clear() {
    for (const k of [...this.keys]) await this.delete(k);
  }
}
