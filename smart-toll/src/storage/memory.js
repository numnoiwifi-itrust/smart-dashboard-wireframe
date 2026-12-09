// In-memory key/value storage (tests, Node, fallback when no persistent storage).
export class MemoryStorage {
  constructor() { this.map = new Map(); }
  async getItem(key) { return this.map.has(key) ? this.map.get(key) : null; }
  async setItem(key, value) { this.map.set(key, String(value)); }
  async removeItem(key) { this.map.delete(key); }
}
