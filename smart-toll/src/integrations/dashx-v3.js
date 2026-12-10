// Integration Contract v3.0 — adapters from the Universal Toll Engine to Dash X modules.
// Phase 3 delivers adapters + contract only. Nothing here writes to the PWA, Hybrid Android or any
// Team 1 storage: the host app calls these builders and stores/displays the results itself.
//
//   Smart Toll ............ buildSmartTollView(engine, { providers, orchestrator })
//   Smart Expenses ........ buildSmartExpenses(engine, { since })     (top-ups excluded: no double count)
//   Smart Trip ............ buildSmartTripTolls(engine)
//   Notification Center ... buildNotificationFeed(engine, { unreadOnly })
//   Home Dashboard ........ buildHomeWidget(engine)
//   PWA / Hybrid Android / Smartphone app: bridgeMessage(type, payload) + PLATFORM_PROFILES

import { toPwaExpense } from './pwa-compat.js';
import { provenanceOf, dataStateOf } from '../phase3/sync-orchestrator.js';
import { redact } from '../sync/errors.js';

export const CONTRACT_VERSION = '3.2'; // 3.1 (Phase 4): + buildConnectionStatus, toll.connection / toll.ingest · 3.2 (Phase 6): + toll.bundle, toll.balances, toll.imports (all backward compatible)
export const BRIDGE_SCHEMA = 'dashx.smarttoll';
export const BRIDGE_TYPES = Object.freeze(['toll.snapshot', 'toll.home', 'toll.expenses', 'toll.trip-tolls', 'toll.notifications', 'toll.status', 'toll.connection', 'toll.ingest', 'toll.bundle', 'toll.balances', 'toll.imports']);
const MAX_BRIDGE_BYTES = 512 * 1024;

/** Full Smart Toll view: dashboard v2 + per-card provenance + data state + channel matrix. */
export function buildSmartTollView(engine, { providers = null, orchestrator = null, now } = {}) {
  const d = engine.getDashboard({ apiVersion: '2.0', now });
  return {
    contractVersion: CONTRACT_VERSION,
    generatedAt: d.generatedAt,
    dataMode: d.dataMode,
    containsMockData: d.containsMockData,
    providers: d.providers.map((p) => ({
      provider: p.provider,
      displayName: p.displayName,
      displayNameTh: p.displayNameTh,
      billing: p.billing,
      enabled: p.enabled,
      totalBalanceTHB: p.totalBalanceTHB,
      dataState: orchestrator ? orchestrator.providerView(p.provider).dataState : worstState(engine, p.accounts),
      channels: providers?.[p.provider]?.channels({ dataMode: engine.dataMode }) ?? null,
      accounts: p.accounts.map((a) => ({
        accountId: a.accountId,
        ownerLabel: a.ownerLabel,
        status: a.status?.status ?? null,
        lastSyncAt: a.status?.freshness?.syncedAt ?? null,
        cards: a.cards.map((c) => ({ ...c, provenance: provenanceOf({ source: c.balanceSource }) })),
      })),
    })),
    outstanding: {
      ...d.outstanding,
      items: d.outstanding.items.map((o) => ({ ...o, provenance: provenanceOf(o) })),
    },
    vehicles: d.vehicles,
    expenses: d.expenses,
    notificationSettings: d.notificationSettings,
  };
}

function worstState(engine, accounts) {
  const states = accounts.map((a) => (a.status ? dataStateOf(engine, a.status) : 'no-data'));
  for (const s of ['offline-cache', 'stale', 'mock', 'user-provided', 'live']) if (states.includes(s)) return s;
  return 'no-data';
}

/**
 * Smart Expenses entries. Spend = prepaid toll usage + postpaid (M-Flow) payments.
 * Top-ups are NOT expenses (they only move money onto a card) -> never double counted.
 * Entries are idempotent on `tollId`.
 */
export function buildSmartExpenses(engine, { since, vehicleKeyOf } = {}) {
  return engine.exportPwaExpenses({ since, vehicleKeyOf }).map((e) => ({ ...e, contractVersion: CONTRACT_VERSION, isMock: e.source === 'mock' }));
}

/** Toll passages with their Smart Trip match status (only confirmed/matched links carry tripId). */
export function buildSmartTripTolls(engine, { status } = {}) {
  return engine.getTripMatches({ status }).map((m) => ({ ...m, contractVersion: CONTRACT_VERSION }));
}

/** Notification Center feed (PWA enqueueNotice shape + read state). */
export function buildNotificationFeed(engine, { unreadOnly = false, limit = 50 } = {}) {
  return engine.getNotificationHistory({ unreadOnly, limit }).filter((n) => !n.trimmed).map((n) => ({ ...engine.toPwaNotices([n])[0], id: n.id, sentAt: n.sentAt, readAt: n.readAt ?? null, provider: n.data?.provider ?? null }));
}

/** Compact Home Dashboard widget: one line per provider + the most urgent item. */
export function buildHomeWidget(engine, { now } = {}) {
  const d = engine.getDashboard({ apiVersion: '2.0', now });
  const n = d.generatedAt;
  const rows = d.providers.map((p) => {
    const cards = p.accounts.flatMap((a) => a.cards);
    const out = d.outstanding.items.filter((o) => o.provider === p.provider);
    const overdue = out.filter((o) => o.effectiveStatus === 'overdue').length;
    const nextDue = out.filter((o) => o.effectiveStatus !== 'overdue').map((o) => o.dueDate).sort()[0] ?? null;
    const low = cards.filter((c) => c.lowBalance).length;
    const severity = overdue ? 'critical' : low || (nextDue && new Date(nextDue) - new Date(n) < 3 * 864e5) ? 'warning' : 'ok';
    return {
      provider: p.provider,
      displayName: p.displayName,
      billing: p.billing,
      balanceTHB: p.totalBalanceTHB,
      lowBalanceCards: low,
      outstandingTHB: p.billing === 'plate-postpaid' ? out.reduce((s, o) => s + (o.amountTHB ?? 0), 0) : null,
      outstandingCount: out.length,
      overdueCount: overdue,
      nextDueAt: nextDue,
      severity,
      dataState: worstState(engine, p.accounts),
      isMock: d.dataMode === 'mock' || cards.some((c) => c.balanceSource === 'mock') || out.some((o) => o.source === 'mock'),
    };
  });
  const rank = { critical: 0, warning: 1, ok: 2 };
  return { contractVersion: CONTRACT_VERSION, generatedAt: n, monthSpendTHB: d.expenses.month.totalTHB, unreadNotifications: engine.getNotificationHistory({ unreadOnly: true, limit: 500 }).filter((x) => !x.trimmed).length, top: [...rows].sort((a, b) => rank[a.severity] - rank[b.severity])[0] ?? null, providers: rows };
}

/**
 * Phase 4: per-provider connection + data status for the UI (chip, tooltip, "how to get real data").
 * @param {import('../phase4/sync-engine.js').SmartTollSyncEngine} syncEngine
 */
export function buildConnectionStatus(syncEngine) {
  return {
    contractVersion: CONTRACT_VERSION,
    generatedAt: syncEngine.engine.clock(),
    providers: syncEngine.registry.providers().map((p) => {
      const s = syncEngine.statusOf(p);
      return {
        provider: p,
        dataStatus: s.status,
        label: s.label,
        stale: s.stale,
        lastSyncAt: s.lastSyncAt,
        ageMinutes: s.ageMinutes,
        newestSource: s.newestSource,
        isRealData: s.provenance?.isReal ?? false,
        providerVerified: s.provenance?.providerVerified ?? false,
        liveChannel: s.liveChannel,
        ownerInputs: s.ownerInputs,
        connectors: syncEngine.registry.describe(p).map((c) => ({ kind: c.kind, enabled: c.enabled, available: c.available, verdict: c.verdict, reason: c.reason ?? null })),
      };
    }),
  };
}

/** Envelope for the PWA <-> Hybrid Android / smartphone JS bridge. JSON only, size capped, secrets refused. */
export function bridgeMessage(type, payload, { now = new Date().toISOString() } = {}) {
  if (!BRIDGE_TYPES.includes(type)) throw new TypeError(`Unknown bridge message type: ${type}`);
  const msg = { schema: BRIDGE_SCHEMA, version: CONTRACT_VERSION, type, sentAt: now, payload };
  const json = JSON.stringify(msg);
  if (json.length > MAX_BRIDGE_BYTES) throw new RangeError(`Bridge message too large (${json.length} bytes)`);
  if (redact(json) !== json || /"(password|otp|accessToken|refreshToken|handle|cookie)"\s*:/i.test(json)) throw new Error('Bridge message must not carry credentials or session handles');
  return json;
}

export function parseBridgeMessage(json) {
  const m = JSON.parse(json);
  if (m?.schema !== BRIDGE_SCHEMA) throw new TypeError('Not a Smart Toll bridge message');
  if (String(m.version).split('.')[0] !== CONTRACT_VERSION.split('.')[0]) throw new TypeError(`Unsupported contract version ${m.version}`);
  if (!BRIDGE_TYPES.includes(m.type)) throw new TypeError(`Unknown bridge message type: ${m.type}`);
  return m;
}

/** What each Dash X platform provides to the engine (host responsibilities). */
export const PLATFORM_PROFILES = Object.freeze({
  pwa: {
    storage: 'WebStorageAdapter(localStorage) or IndexedDB adapter — Toll Store only',
    secretStore: 'none: the PWA must not hold provider sessions; use statement import / manual entry, or delegate to the native host',
    liveChannels: [],
    notes: 'Runs the engine in-page; reads PWA settings via fromPwaCategories(); writes nothing to Team 1 storage itself.',
  },
  'hybrid-android': {
    storage: 'WebView localStorage (Toll Store) or a native Room adapter exposing getItem/setItem/removeItem',
    secretStore: 'native SecretStore backed by Android Keystore / EncryptedSharedPreferences via the JS bridge',
    liveChannels: ['official-api', 'authorized-account (AccountBridge = Custom Tab / WebView on the provider page)'],
    notes: 'Bridge messages use bridgeMessage(); WebView needs JavaScript + DOM storage; assets via WebViewAssetLoader.',
  },
  smartphone: {
    storage: 'app database adapter',
    secretStore: 'iOS Keychain / Android Keystore',
    liveChannels: ['official-api', 'authorized-account (ASWebAuthenticationSession / Custom Tab)'],
    notes: 'Same contract; push notifications come from the Notification Center feed.',
  },
});
