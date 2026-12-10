// Adapter over a Web Storage-like object (window.localStorage in the PWA,
// or any object with getItem/setItem/removeItem). Native Android can provide
// the same 3-method interface backed by EncryptedSharedPreferences / Room.
export class WebStorageAdapter {
  constructor(webStorage, { prefix = 'dashx.smarttoll.' } = {}) {
    if (!webStorage || typeof webStorage.getItem !== 'function') throw new TypeError('webStorage with getItem/setItem/removeItem required');
    this.s = webStorage;
    this.prefix = prefix;
  }
  async getItem(key) { return this.s.getItem(this.prefix + key); }
  async setItem(key, value) { this.s.setItem(this.prefix + key, String(value)); }
  async removeItem(key) { this.s.removeItem(this.prefix + key); }
}
