// SIMULATED partner API (test double). Not a real provider. Used only to exercise the
// read-only OAuth/PKCE connector, session expiry, retries and error handling.
import { PartnerApiConnector } from '../src/index.js';

export const SIM_CONFIG = Object.freeze({
  providerId: 'easypass',
  authorizeUrl: 'https://partner.example.test/oauth/authorize',
  tokenUrl: 'https://partner.example.test/oauth/token',
  apiBaseUrl: 'https://partner.example.test/api/',
  clientId: 'dashx-test-client',
  redirectUri: 'https://dashx.example.test/toll/callback',
});

export function createPartnerSim({ data, tokenTtlSec = 3600, now = () => Date.now() } = {}) {
  const sim = {
    data,
    requests: [],
    failPlan: [], // queue of { status, headers?, throw? } applied to the next API GET
    tokenFail: null, // status for token endpoint
    refreshFail: null,
    issued: new Map(),
    seq: 0,
    lastVerifierOk: null,
  };
  sim.transport = async (req) => {
    sim.requests.push({ method: req.method, url: req.url, headers: { ...req.headers }, body: req.body });
    if (req.url.startsWith(SIM_CONFIG.tokenUrl)) {
      const p = new URLSearchParams(req.body);
      const isRefresh = p.get('grant_type') === 'refresh_token';
      const fail = isRefresh ? sim.refreshFail : sim.tokenFail;
      if (fail) return { status: fail, body: { error: 'invalid_grant' } };
      if (!isRefresh) sim.lastVerifierOk = (p.get('code_verifier') ?? '').length >= 43;
      const access = `sim-access-${++sim.seq}-SECRET`;
      sim.issued.set(access, now() + tokenTtlSec * 1000);
      return { status: 200, body: { access_token: access, refresh_token: `sim-refresh-${sim.seq}-SECRET`, expires_in: tokenTtlSec, account_ref: 'ACC-REF-1' } };
    }
    if (req.url.startsWith(SIM_CONFIG.apiBaseUrl)) {
      const f = sim.failPlan.shift();
      if (f?.throw) throw new Error(f.throw);
      if (f) return { status: f.status, headers: f.headers ?? {}, body: {} };
      const token = (req.headers.authorization ?? '').replace(/^Bearer /, '');
      const exp = sim.issued.get(token);
      if (!exp || exp < now()) return { status: 401, body: { error: 'expired' } };
      const path = new URL(req.url).pathname.replace('/api/', '');
      if (path === 'v1/cards') return { status: 200, body: { cards: sim.data.cards, providerUpdatedAt: sim.data.providerUpdatedAt } };
      if (path === 'v1/transactions') return { status: 200, body: { transactions: sim.data.transactions } };
      if (path === 'v1/outstanding') return { status: 200, body: { items: sim.data.outstanding ?? [] } };
      if (path === 'v1/payments') return { status: 200, body: { payments: sim.data.payments ?? [] } };
      return { status: 404, body: {} };
    }
    return { status: 404, body: {} };
  };
  sim.connector = (overrides = {}) => new PartnerApiConnector({ ...SIM_CONFIG, now, ...overrides }, sim.transport);
  return sim;
}

/** Simulated Easy Pass account data (fake numbers). */
export function easyPassSimData() {
  return {
    providerUpdatedAt: '2026-12-09T02:30:00.000Z',
    cards: [
      { cardRef: 'EXT-CARD-A', maskedNumber: 'XXXX-XXXX-XXXX-3333', kind: 'smartcard', plate: '1กข1234', balanceTHB: 85, balanceAsOf: '2026-12-09T02:30:00.000Z' },
      { cardRef: 'EXT-CARD-B', maskedNumber: 'XXXX-XXXX-XXXX-4444', kind: 'obu', plate: '2ขค5678', balanceTHB: 640, balanceAsOf: '2026-12-09T02:30:00.000Z' },
    ],
    transactions: [
      { txId: 'EP-1001', cardRef: 'EXT-CARD-A', type: 'toll', occurredAt: '2026-12-08T01:05:00.000Z', plazaName: 'ด่านดินแดง', route: 'ทางพิเศษเฉลิมมหานคร', amountTHB: 50, balanceAfterTHB: 135 },
      { txId: 'EP-1002', cardRef: 'EXT-CARD-A', type: 'toll', occurredAt: '2026-12-08T10:40:00.000Z', plazaName: 'ด่านบางนา', amountTHB: 50, balanceAfterTHB: 85 },
      { txId: 'EP-1003', cardRef: 'EXT-CARD-B', type: 'topup', occurredAt: '2026-12-07T05:00:00.000Z', plazaName: 'เติมเงิน', amountTHB: 500, balanceAfterTHB: 685 },
      { txId: 'EP-1004', cardRef: 'EXT-CARD-B', type: 'toll', occurredAt: '2026-12-08T03:00:00.000Z', plazaName: 'ด่านประชาชื่น', amountTHB: 45, balanceAfterTHB: 640 },
    ],
    outstanding: [],
    payments: [],
  };
}
