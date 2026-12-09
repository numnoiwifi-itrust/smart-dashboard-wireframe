// Provider Manager — one place that knows, per provider: the adapter (rules, statement profile,
// official links), the connector (how to reach an account), whether it is enabled, and its
// development priority. Adding a provider = register adapter + connector; the core does not change.

import { ProviderRegistry } from '../providers/base.js';
import { UnavailableConnector, MockConnector, ConnectorKind } from '../sync/connectors.js';
import { ProviderError, ProviderErrorCode } from '../sync/errors.js';
import { ErrorCode, TollError } from '../model.js';

// Phase 2 development order set by the project owner (display order stays `adapter.priority`).
export const DEVELOPMENT_PRIORITY = Object.freeze({ easypass: 1, mpass: 2, mflow: 3 });

const UNAVAILABLE_REASONS = {
  easypass: 'Easy Pass (กทพ.) ยังไม่มีช่องทางเชื่อมต่อบัญชีที่อนุญาตให้บุคคลภายนอก — ใช้นำเข้า Statement หรือบันทึกเอง; รอความร่วมมือกับ กทพ.',
  mpass: 'M-Pass (กรมทางหลวง) ยังไม่มีช่องทางเชื่อมต่อบัญชีที่อนุญาตให้บุคคลภายนอก — ใช้ Statement จากแอป M-Pass หรือบันทึกเอง',
  mflow: 'M-Flow (กรมทางหลวง) ยังไม่มีช่องทางเชื่อมต่อบัญชีที่อนุญาต — ใช้การแจ้งเตือนจากทริป บันทึกยอดเอง และเปิดหน้าค้นหาทางการ',
};
const ALTERNATIVES = {
  easypass: ['statement-import', 'manual-entry', 'official-link'],
  mpass: ['statement-import', 'manual-entry'],
  mflow: ['trip-inference', 'manual-entry', 'official-link'],
};

// Any connector exposing a money-moving method is rejected (read-only integration).
const WRITE_METHOD = /^(pay|topup|topUp|top_up|transfer|charge|withdraw|debit|refund|purchase|autoPay|autoTopup)/;

export class ProviderManager {
  constructor({ registry, dataMode = 'dev' } = {}) {
    this.registry = registry ?? new ProviderRegistry();
    this.dataMode = dataMode;
    this.connectors = new Map();
    this.enabled = new Map();
    for (const a of this.registry.list()) this.#installDefault(a.id);
  }

  #installDefault(providerId) {
    if (this.dataMode === 'mock') this.connectors.set(providerId, new MockConnector({ providerId }));
    else this.connectors.set(providerId, new UnavailableConnector({ providerId, reason: UNAVAILABLE_REASONS[providerId] ?? `${providerId}: no authorized channel`, alternatives: ALTERNATIVES[providerId] ?? ['manual-entry'] }));
    if (!this.enabled.has(providerId)) this.enabled.set(providerId, true);
  }

  /** Register a new provider (adapter + optional connector) without touching the core. */
  registerProvider(adapter, connector = null) {
    this.registry.register(adapter);
    this.#installDefault(adapter.id);
    if (connector) this.setConnector(adapter.id, connector);
    return this;
  }

  setConnector(providerId, connector) {
    this.registry.get(providerId);
    if (connector.providerId !== providerId) throw new TollError(ErrorCode.VALIDATION, 'Connector providerId mismatch');
    const proto = Object.getOwnPropertyNames(Object.getPrototypeOf(connector)).concat(Object.keys(connector));
    const bad = proto.filter((m) => WRITE_METHOD.test(m) && typeof connector[m] === 'function');
    if (bad.length) throw new ProviderError(ProviderErrorCode.READ_ONLY_VIOLATION, `Connector exposes write methods: ${bad.join(', ')}`);
    if (this.dataMode === 'mock' && connector.isLive) throw new ProviderError(ProviderErrorCode.MODE_VIOLATION, 'Live connector not allowed in mock mode');
    if (this.dataMode === 'live' && connector.kind === ConnectorKind.MOCK) throw new ProviderError(ProviderErrorCode.MODE_VIOLATION, 'Mock connector not allowed in live mode');
    this.connectors.set(providerId, connector);
    return this;
  }

  connector(providerId) {
    this.registry.get(providerId);
    return this.connectors.get(providerId);
  }
  adapter(providerId) {
    return this.registry.get(providerId);
  }
  setEnabled(providerId, enabled) {
    this.registry.get(providerId);
    this.enabled.set(providerId, !!enabled);
  }
  isEnabled(providerId) {
    return this.enabled.get(providerId) !== false;
  }

  describeAll() {
    return this.registry.list().map((a) => ({
      ...a.describe(),
      developmentPriority: DEVELOPMENT_PRIORITY[a.id] ?? 99,
      enabled: this.isEnabled(a.id),
      connection: this.connectors.get(a.id).describe(),
    }));
  }
}
