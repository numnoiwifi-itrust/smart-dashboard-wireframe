// AES-GCM encryption wrapper (WebCrypto; available in browsers and Node >= 19).
// The host app owns the key (e.g. derived from Android Keystore or a
// non-extractable CryptoKey kept in IndexedDB). The engine never sees provider secrets;
// this protects the toll history/plates at rest (PDPA).
const enc = new TextEncoder();
const dec = new TextDecoder();

const b64 = (buf) => {
  let s = '';
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  return btoa(s);
};
const unb64 = (str) => Uint8Array.from(atob(str), (c) => c.charCodeAt(0));

export async function generateStorageKey() {
  return globalThis.crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export class EncryptedStorage {
  /** @param {{getItem,setItem,removeItem}} inner  @param {CryptoKey} key */
  constructor(inner, key) {
    this.inner = inner;
    this.key = key;
  }
  async setItem(k, value) {
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const ct = await globalThis.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, this.key, enc.encode(String(value)));
    await this.inner.setItem(k, JSON.stringify({ v: 1, alg: 'AES-GCM', iv: b64(iv), ct: b64(ct) }));
  }
  async getItem(k) {
    const raw = await this.inner.getItem(k);
    if (raw == null) return null;
    const env = JSON.parse(raw);
    const pt = await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(env.iv) }, this.key, unb64(env.ct));
    return dec.decode(pt);
  }
  async removeItem(k) { return this.inner.removeItem(k); }
}
