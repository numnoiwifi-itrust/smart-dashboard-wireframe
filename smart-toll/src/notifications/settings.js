// Notification Settings — per provider on/off, per provider thresholds, per rule on/off,
// history retention. All values are user-editable; nothing is hard-coded for the user.
// Includes a compatibility layer with the Dash X PWA Rev.439 Notification Settings
// (localStorage "dashx-notification-categories-v1": { tollLow:{enabled,value}, tollDue:{enabled,value} }).

import { ErrorCode, PROVIDERS, fail, normAmount } from '../model.js';

export const RULES = Object.freeze(['low-balance', 'outstanding', 'due-soon', 'overdue', 'stale-sync']);

export function defaultNotificationSettings() {
  return {
    enabled: true,
    providers: {
      easypass: { enabled: true, lowBalanceTHB: null }, // null => global settings.lowBalanceTHB
      mpass: { enabled: true, lowBalanceTHB: null },
      mflow: { enabled: true, dueSoonDays: null }, // null => global settings.dueSoonDays
    },
    rules: Object.fromEntries(RULES.map((r) => [r, true])),
    historyLimit: 500,
  };
}

export function mergeNotificationSettings(current, patch) {
  const base = current ?? defaultNotificationSettings();
  const out = structuredClone(base);
  if (patch == null || typeof patch !== 'object') fail(ErrorCode.VALIDATION, 'notification settings patch must be an object');
  if ('enabled' in patch) out.enabled = !!patch.enabled;
  if ('historyLimit' in patch) {
    const n = Number(patch.historyLimit);
    if (!Number.isInteger(n) || n < 10 || n > 5000) fail(ErrorCode.VALIDATION, 'historyLimit must be an integer 10..5000');
    out.historyLimit = n;
  }
  for (const [rule, on] of Object.entries(patch.rules ?? {})) {
    if (!RULES.includes(rule)) fail(ErrorCode.VALIDATION, `Unknown rule: ${rule}`);
    out.rules[rule] = !!on;
  }
  for (const [p, cfg] of Object.entries(patch.providers ?? {})) {
    if (!PROVIDERS.includes(p) && !out.providers[p]) out.providers[p] = { enabled: true };
    const t = (out.providers[p] ??= { enabled: true });
    if ('enabled' in cfg) t.enabled = !!cfg.enabled;
    if ('lowBalanceTHB' in cfg) {
      if (cfg.lowBalanceTHB == null) t.lowBalanceTHB = null;
      else {
        const v = normAmount(cfg.lowBalanceTHB);
        if (v < 0 || v > 100000) fail(ErrorCode.VALIDATION, 'lowBalanceTHB must be 0..100000');
        t.lowBalanceTHB = v;
      }
    }
    if ('dueSoonDays' in cfg) {
      if (cfg.dueSoonDays == null) t.dueSoonDays = null;
      else {
        const arr = Array.isArray(cfg.dueSoonDays) ? cfg.dueSoonDays : [cfg.dueSoonDays];
        if (!arr.length || arr.some((d) => !Number.isInteger(d) || d < 0 || d > 365)) fail(ErrorCode.VALIDATION, 'dueSoonDays must be integers 0..365');
        t.dueSoonDays = [...new Set(arr)].sort((a, b) => b - a);
      }
    }
  }
  return out;
}

/** Resolve the effective low-balance threshold: card > provider > global. */
export function lowBalanceThreshold(settings, card) {
  return card?.lowBalanceTHB ?? settings.notifications?.providers?.[card?.provider]?.lowBalanceTHB ?? settings.lowBalanceTHB;
}
export function dueSoonDaysFor(settings, provider) {
  return settings.notifications?.providers?.[provider]?.dueSoonDays ?? settings.dueSoonDays;
}
/** Should a candidate notification be delivered under the user's settings? */
export function isAllowed(settings, candidate) {
  const n = settings.notifications;
  if (!n) return true;
  if (!n.enabled) return false;
  if (n.rules?.[candidate.ruleId] === false) return false;
  const p = candidate.data?.provider;
  if (p && n.providers?.[p]?.enabled === false) return false;
  return true;
}

// ---------------- Dash X PWA Rev.439 compatibility ----------------
export const PWA_CATEGORY_KEY = 'dashx-notification-categories-v1';
const PWA_CATEGORY = { 'low-balance': 'tollLow', outstanding: 'tollDue', 'due-soon': 'tollDue', overdue: 'tollDue', 'stale-sync': 'tollDue' };

/** PWA { tollLow:{enabled,value THB}, tollDue:{enabled,value days} } -> engine settings patch. */
export function fromPwaCategories(categories = {}) {
  const patch = { rules: {}, providers: {} };
  const low = categories.tollLow;
  if (low) {
    if ('enabled' in low) patch.rules['low-balance'] = !!low.enabled;
    if (Number.isFinite(low.value)) {
      patch.providers.easypass = { lowBalanceTHB: low.value };
      patch.providers.mpass = { lowBalanceTHB: low.value };
    }
  }
  const due = categories.tollDue;
  if (due) {
    if ('enabled' in due) for (const r of ['due-soon', 'overdue', 'outstanding']) patch.rules[r] = !!due.enabled;
    if (Number.isInteger(due.value)) patch.providers.mflow = { dueSoonDays: [due.value] };
  }
  return patch;
}

/** Engine settings -> PWA categories (single value per category, as the PWA UI shows). */
export function toPwaCategories(settings) {
  const n = settings.notifications ?? defaultNotificationSettings();
  const low = n.providers.easypass?.lowBalanceTHB ?? settings.lowBalanceTHB;
  const days = dueSoonDaysFor(settings, 'mflow');
  return {
    tollLow: { enabled: n.enabled && n.rules['low-balance'] !== false, value: low },
    tollDue: { enabled: n.enabled && n.rules['due-soon'] !== false, value: Math.max(...days) },
  };
}

/** Engine notification -> PWA enqueueNotice({ key, category, title, body }) payload. */
export function toPwaNotice(n) {
  return { key: `smarttoll:${n.id}`, category: PWA_CATEGORY[n.ruleId] ?? 'tollDue', title: n.title, body: n.body, severity: n.severity, source: 'smart-toll', isMock: !!n.data?.isMock };
}
