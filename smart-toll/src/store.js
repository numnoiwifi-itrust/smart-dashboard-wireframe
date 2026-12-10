// Toll Store — offline-first local state, persisted as one versioned snapshot.
// Works offline: the dashboard always renders from here, together with LastSync times.

import { MemoryStorage } from './storage/memory.js';
import { SCHEMA_VERSION, ErrorCode, TollError } from './model.js';

const COLLECTIONS = ['accounts', 'cards', 'vehicles', 'balances', 'transactions', 'outstanding', 'payments', 'notifications', 'lastSync', 'connections'];

export function emptyState() {
  const s = { schemaVersion: SCHEMA_VERSION, savedAt: null, settings: { lowBalanceTHB: 200, dueSoonDays: [3, 1], staleSyncDays: 7 } };
  for (const c of COLLECTIONS) s[c] = {};
  return s;
}

export class TollStore {
  constructor({ storage = new MemoryStorage(), key = 'state.v1' } = {}) {
    this.storage = storage;
    this.key = key;
    this.state = emptyState();
    this.loaded = false;
  }

  async load() {
    let raw;
    try {
      raw = await this.storage.getItem(this.key);
    } catch (e) {
      throw new TollError(ErrorCode.STORAGE, `Cannot read toll store: ${e.message}`);
    }
    if (raw) {
      const parsed = JSON.parse(raw);
      this.state = migrate(parsed);
    }
    this.loaded = true;
    return this.state;
  }

  async save(now = new Date().toISOString()) {
    this.state.savedAt = now;
    try {
      await this.storage.setItem(this.key, JSON.stringify(this.state));
    } catch (e) {
      throw new TollError(ErrorCode.STORAGE, `Cannot write toll store: ${e.message}`);
    }
  }

  async clear() {
    this.state = emptyState();
    await this.storage.removeItem(this.key);
  }

  col(name) {
    return this.state[name];
  }
  list(name, pred = () => true) {
    return Object.values(this.state[name]).filter(pred);
  }
  get(name, id) {
    return this.state[name][id] ?? null;
  }
  put(name, id, value) {
    this.state[name][id] = value;
    return value;
  }
  delete(name, id) {
    delete this.state[name][id];
  }

  exportSnapshot() {
    return JSON.parse(JSON.stringify(this.state));
  }
  importSnapshot(snapshot) {
    this.state = migrate(JSON.parse(JSON.stringify(snapshot)));
  }
}

function migrate(s) {
  if (!s || typeof s !== 'object') throw new TollError(ErrorCode.STORAGE, 'Corrupt toll store snapshot');
  if ((s.schemaVersion ?? 0) > SCHEMA_VERSION) {
    throw new TollError(ErrorCode.STORAGE, `Snapshot schema ${s.schemaVersion} is newer than engine schema ${SCHEMA_VERSION}`);
  }
  const base = emptyState();
  const out = { ...base, ...s, settings: { ...base.settings, ...(s.settings ?? {}) } };
  for (const c of COLLECTIONS) out[c] = s[c] ?? {};
  out.schemaVersion = SCHEMA_VERSION;
  return out;
}
