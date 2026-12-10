// Provider Adapter contract + registry.
// The engine core only talks to adapters through this shape, so a provider can move from
// "manual / statement" to a partner API later without changing the core.
import { ErrorCode, TollError } from '../model.js';

/**
 * @typedef {Object} ProviderCapabilities
 * @property {boolean} manualEntry      user can type balances / transactions
 * @property {boolean} statementImport  a statement file profile exists
 * @property {boolean} officialLink     an official page/app the user can open themselves
 * @property {boolean} tripInference    can derive "possible outstanding" from Smart Trip
 * @property {boolean} liveSync         automatic fetch from provider (false for all real providers in Phase 1)
 * @property {'prepaid-card'|'plate-postpaid'} billing
 */

export class ProviderAdapter {
  constructor(def) {
    Object.assign(this, def);
    Object.freeze(this.capabilities);
  }
  /** Phase 1: no official API exists. Real providers must not be called. */
  async fetchRemote() {
    throw new TollError(
      ErrorCode.CAPABILITY_UNAVAILABLE,
      `${this.displayName}: ยังไม่มี API ทางการ — ใช้การบันทึกเองหรือนำเข้า Statement (live sync disabled in Phase 1)`,
    );
  }
  /** Due date rule for outstanding items; null = provider has no due date (prepaid). */
  dueDateFor() {
    return null;
  }
  describe() {
    return {
      id: this.id,
      displayName: this.displayName,
      displayNameTh: this.displayNameTh,
      operator: this.operator,
      capabilities: { ...this.capabilities },
      officialLinks: { ...this.officialLinks },
      priority: this.priority,
      notes: this.notes,
    };
  }
}

export class ProviderRegistry {
  constructor(adapters = []) {
    this.map = new Map();
    for (const a of adapters) this.register(a);
  }
  register(adapter) {
    if (!adapter?.id) throw new TypeError('adapter.id required');
    this.map.set(adapter.id, adapter);
    return this;
  }
  get(id) {
    const a = this.map.get(id);
    if (!a) throw new TollError(ErrorCode.PROVIDER_UNSUPPORTED, `No adapter registered for provider "${id}"`);
    return a;
  }
  has(id) {
    return this.map.has(id);
  }
  list() {
    return [...this.map.values()].sort((a, b) => a.priority - b.priority);
  }
}
