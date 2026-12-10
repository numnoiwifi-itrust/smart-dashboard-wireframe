// Simulated AccountBridge (host platform side) for automated tests. NOT a provider integration:
// it never contacts any provider and returns the SIMULATED exports in fixtures/phase3/.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const simExport = (name) => JSON.parse(readFileSync(fileURLToPath(new URL(`../fixtures/phase3/${name}.sim.json`, import.meta.url)), 'utf8'));

export const TEST_AUTH = (providerId, extra = {}) => ({
  providerId, channel: 'authorized-account', grantedBy: 'TEST ONLY — simulated provider', reference: 'SIM-AUTH-001',
  scopes: ['read'], validFrom: '2026-01-01T00:00:00Z', validUntil: '2027-12-31T00:00:00Z', ...extra,
});

/**
 * @param {{data:object, now:()=>number, ttlMs?:number, ownerCompletes?:boolean}} o
 */
export function createBridgeSim({ data, now, ttlMs = 30 * 60e3, ownerCompletes = true }) {
  const sessions = new Map();
  const log = [];
  let n = 0;
  const bridge = {
    offline: false,
    failWith: null, // e.g. new Error('boom') to simulate a connector bug
    async openOfficialSignIn({ providerId, accountId, officialUrl }) {
      log.push({ op: 'sign-in', providerId, officialUrl });
      if (!bridge.ownerCompletes) throw new Error('owner cancelled on provider page');
      const handle = `sim-handle-${providerId}-${++n}`;
      sessions.set(handle, { exp: now() + ttlMs, revoked: false });
      return { handle, expiresAt: now() + ttlMs, accountRef: `SIM-${accountId.slice(-4)}` };
    },
    async isSessionValid({ handle }) {
      const s = sessions.get(handle);
      return !!s && !s.revoked && now() < s.exp;
    },
    async exportData({ handle }) {
      log.push({ op: 'export', handle: '[opaque]' });
      if (bridge.failWith) throw bridge.failWith;
      if (bridge.offline) throw new Error('net::ERR_INTERNET_DISCONNECTED');
      return structuredClone(bridge.data);
    },
    async signOut({ handle }) {
      const s = sessions.get(handle);
      if (s) s.revoked = true;
    },
    expireAll() {
      for (const s of sessions.values()) s.exp = 0;
    },
  };
  bridge.data = data;
  bridge.ownerCompletes = ownerCompletes;
  bridge.log = log;
  return bridge;
}
