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
