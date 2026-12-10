// Phase 6 — One-call integration facade for Team 1 (PWA, Hybrid Android, Android Box).
//
//   const toll = await createSmartTollIntegration({ storage, platform: 'pwa' });
//   await toll.importFiles(files);              // Smart Toll import (any statement file, many at once)
//   const b = toll.bundle();                    // everything the Dash X modules need, contract 3.2
//   b.home / b.smartToll / b.expenses / b.tripTolls / b.notifications / b.connection / b.balances / b.imports
//   toll.bridge('toll.bundle')                  // JSON message for the PWA <-> Hybrid bridge
//
// Read-only toward providers; no network, no timers, no payments. Team 1 decides how/where to render.

import { createTollEngine } from '../engine.js';
import { createPhase3Providers } from '../phase3/providers.js';
import { createUniversalRegistry } from '../phase4/connectors.js';
import { SmartTollSyncEngine } from '../phase4/sync-engine.js';
import { SmartStatementEngine } from '../phase5/statement-engine.js';
import { ShareImporter } from '../phase5/share.js';
import { NotificationAccessManager } from '../phase5/notification-access.js';
import { DataSourceManager } from '../phase5/data-source-manager.js';
import {
  CONTRACT_VERSION, buildSmartTollView, buildSmartExpenses, buildSmartTripTolls, buildNotificationFeed, buildHomeWidget,
  buildConnectionStatus, bridgeMessage,
} from '../integrations/dashx-v3.js';

export const PLATFORMS = Object.freeze(['pwa', 'hybrid', 'box', 'node']);

/**
 * @param {{storage:any, platform?:string, dataMode?:'live'|'dev'|'mock', clock?:()=>string, androidBridge?:any}} o
 */
export async function createSmartTollIntegration({ storage, platform = 'pwa', dataMode = 'live', clock, androidBridge = null } = {}) {
  if (!PLATFORMS.includes(platform)) throw new TypeError(`platform must be one of ${PLATFORMS.join(', ')}`);
  if (!storage) throw new TypeError('storage is required (use EncryptedStorage on devices)');
  const engine = await createTollEngine({ storage, dataMode, ...(clock ? { clock } : {}) });
  const registry = createUniversalRegistry({ engine, phase3Providers: createPhase3Providers(), notificationConsent: null, androidBridge });
  const statements = await new SmartStatementEngine({ engine, registry, storage }).load();
  const notifications = await new NotificationAccessManager({ registry, storage }).load();
  const sync = new SmartTollSyncEngine({ engine, registry });
  const dataSources = new DataSourceManager({ engine });
  const share = new ShareImporter({ statementEngine: statements });

  const balances = () => ({
    contractVersion: CONTRACT_VERSION,
    cards: engine.listAccounts({}).flatMap((a) => (a.cards ?? []).map((c) => {
      const b = dataSources.balanceOf(c.cardId);
      return { provider: a.provider, cardId: c.cardId, maskedNumber: c.maskedNumber ?? null, amountTHB: b.amountTHB, asOf: b.asOf, status: b.status, isCurrent: b.isCurrent, label: b.label, asOfNote: b.asOfNote ?? null, estimate: b.estimate };
    })),
  });
  const imports = () => ({ contractVersion: CONTRACT_VERSION, history: statements.history({ limit: 50 }), pending: statements.pending(), failed: statements.failed().length, coverage: statements.coverage() });

  const api = {
    platform,
    contractVersion: CONTRACT_VERSION,
    engine, registry, statements, notifications, sync, dataSources, share,
    importFiles: (files, opts) => statements.importFiles(files, opts),
    confirmImport: (pendingId, opts) => statements.confirmPending(pendingId, opts),
    balances,
    imports,
    /** All Dash X module payloads in one object (contract 3.2). */
    bundle({ now } = {}) {
      return {
        contractVersion: CONTRACT_VERSION,
        generatedAt: engine.clock(),
        platform,
        home: buildHomeWidget(engine, { now }),
        smartToll: buildSmartTollView(engine, { now }),
        expenses: buildSmartExpenses(engine),
        tripTolls: buildSmartTripTolls(engine),
        notifications: buildNotificationFeed(engine, { limit: 50 }),
        connection: buildConnectionStatus(sync),
        balances: balances(),
        imports: imports(),
      };
    },
    /** Bridge JSON for one module or the whole bundle. */
    bridge(type) {
      const payload = { 'toll.bundle': () => api.bundle(), 'toll.balances': balances, 'toll.imports': imports, 'toll.home': () => buildHomeWidget(engine), 'toll.connection': () => buildConnectionStatus(sync), 'toll.expenses': () => buildSmartExpenses(engine), 'toll.trip-tolls': () => buildSmartTripTolls(engine), 'toll.notifications': () => buildNotificationFeed(engine), 'toll.snapshot': () => buildSmartTollView(engine) }[type];
      if (!payload) throw new TypeError(`unsupported bridge type ${type}`);
      return bridgeMessage(type, payload());
    },
  };
  return api;
}
