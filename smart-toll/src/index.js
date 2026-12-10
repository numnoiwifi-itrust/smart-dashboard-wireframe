// Public entry point — Dash X Universal Toll Engine (Phase 1 PoC)
export { TollEngine, createTollEngine, ENGINE_VERSION, API_VERSION } from './engine.js';
export * from './model.js';
export { computeDedupKey } from './dedup.js';
export { TollStore } from './store.js';
export { MemoryStorage } from './storage/memory.js';
export { WebStorageAdapter } from './storage/web-storage.js';
export { EncryptedStorage, generateStorageKey } from './storage/encrypted.js';
export * from './providers/index.js';
export { parseStatement, parseStatementDate, CANONICAL_COLUMNS } from './importer/statement-importer.js';
export { parseCsv } from './importer/csv.js';
export { AlertRule, Severity, evaluateRules } from './alerts/alert-engine.js';
export { matchTollsToTrips, toExpense } from './integrations/index.js';
// ---- Phase 2 ----
export { DataMode, API_VERSION_V2 } from './engine.js';
export { ProviderManager, DEVELOPMENT_PRIORITY } from './core/provider-manager.js';
export { SyncManager, ConnectionStatus, Freshness, DEFAULT_SYNC_POLICY, backoffDelay } from './sync/sync-manager.js';
export { UnavailableConnector, PartnerApiConnector, MockConnector, ConnectorKind, pkceChallenge } from './sync/connectors.js';
export { ProviderError, ProviderErrorCode, redact, isTransient } from './sync/errors.js';
export { MemorySecretStore, StorageSecretStore } from './sync/secret-store.js';
export { defaultNotificationSettings, fromPwaCategories, toPwaCategories, toPwaNotice, PWA_CATEGORY_KEY, RULES as NOTIFICATION_RULES } from './notifications/settings.js';
export { buildExpenseReport } from './expenses/expense-report.js';
export { reconcileTollsWithTrips, MatchStatus, MATCH_THRESHOLDS } from './trips/trip-matcher.js';
export { toPwaExpense } from './integrations/pwa-compat.js';
// ---- Phase 3 ----
export { Channel, ChannelState, LIVE_CHANNELS, AuthorizationRegister, checkAuthorization } from './phase3/channels.js';
export { AuthorizedAccountConnector, AUTHORIZED_ACCOUNT_KIND, assertNoSecrets } from './phase3/authorized-account.js';
export { EasyPassProvider, MPassProvider, MFlowProvider, createPhase3Providers, DataType, PROVIDER_RESEARCH } from './phase3/providers.js';
export { SyncOrchestrator, DataState, dataStateOf, provenanceOf } from './phase3/sync-orchestrator.js';
export {
  CONTRACT_VERSION, BRIDGE_SCHEMA, BRIDGE_TYPES, PLATFORM_PROFILES, buildSmartTollView, buildSmartExpenses, buildSmartTripTolls,
  buildNotificationFeed, buildHomeWidget, bridgeMessage, parseBridgeMessage,
} from './integrations/dashx-v3.js';
