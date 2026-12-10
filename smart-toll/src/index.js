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
  buildNotificationFeed, buildHomeWidget, bridgeMessage, parseBridgeMessage, buildConnectionStatus,
} from './integrations/dashx-v3.js';
// ---- Phase 4: Universal Toll Data Connector ----
export { ConnectorKind as UniversalConnectorKind, FALLBACK_ORDER, Verdict, DataStatus, DATA_STATUS_LABEL_TH, FEASIBILITY, MFLOW_PLAZAS_OFFICIAL, REAL_DATA_EVIDENCE, feasibilityOf } from './phase4/status.js';
export {
  OfficialAPIConnector, AuthorizedWebConnector, AndroidAppConnector, StatementConnector, NotificationConnector,
  EmailConnector, ManualConnector, MockConnector4, UniversalConnectorRegistry, createUniversalRegistry, assertReadOnlyBridge,
} from './phase4/connectors.js';
export { Ingestor } from './phase4/ingest.js';
export { SmartTollSyncEngine } from './phase4/sync-engine.js';
export { createPairingOffer, CompanionSender, CompanionReceiver, COMPANION_VERSION } from './phase4/companion.js';
export { parseNotification, NoticeKind, KNOWN_SOURCES } from './phase4/parsers/notification-parser.js';
export { parseProviderEmail, readMail, PROVIDER_MAIL_DOMAINS } from './phase4/parsers/email-parser.js';
export { parseExatCardList, EXAT_CARD_LIST_PROFILE } from './phase4/parsers/exat-card-list.js';
export { parseExatUsageReport, EXAT_USAGE_PROFILE, EXAT_TYPE_MAP } from './phase4/parsers/exat-usage-report.js';
export { extractPdfText } from './phase4/parsers/pdf-text.js';
// ---- Phase 5 ----
export { SmartStatementEngine, ImportStatus } from './phase5/statement-engine.js';
export { DocType, sniffFormat, classifyText, readDocument } from './phase5/classifier.js';
export { readZip, isZip } from './phase5/zip.js';
export { readXlsx, excelSerialToIso, rowsToCsv } from './phase5/xlsx.js';
export { readMailParts } from './phase5/mail.js';
export { parseMPassStatement, parseMFlowBill, readGenericRows } from './phase5/parsers/provisional.js';
export { ShareImporter, filesFromFormData, fromAndroidShare, webShareTargetManifest, SHARE_TARGET_ACTION, ACCEPTED_MIME } from './phase5/share.js';
export { SmartInbox, fileSystemAccessFolder, hostFolder } from './phase5/smart-inbox.js';
export { NotificationAccessManager, DEFAULT_ALLOWLIST, DropReason } from './phase5/notification-access.js';
export { CompanionOutbox, CompanionHub, LoopbackTransport, HostBridgeTransport, RelayTransport, backoffMs, DEFAULT_BACKOFF } from './phase5/companion-sync.js';
export { DataSourceManager, SourceKind, SOURCE_TRUST } from './phase5/data-source-manager.js';
// ---- Phase 6 ----
export { PairingHub, encodePairingLink, decodePairingLink, isPrivateAddress, PAIR_SCHEME, createPairKey, deriveDeviceSecret } from './phase6/pairing.js';
export { PhoneAgent } from './phase6/phone-agent.js';
export { createSmartTollIntegration, PLATFORMS } from './phase6/integration.js';
