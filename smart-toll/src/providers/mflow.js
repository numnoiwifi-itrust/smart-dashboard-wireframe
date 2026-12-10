import { ProviderAdapter } from './base.js';
import { Provider, DAY_MS, normalizePlaza } from '../model.js';

// M-Flow — กรมทางหลวง. Barrier-free, plate based. Pay within 7 days of the trip, otherwise fees are added.
// Phase 1: no account access. Outstanding items come from manual entry or are *inferred* from Smart Trip
// (trip passed an M-Flow plaza) with dueDate = tripAt + 7 days. The user verifies on the official page.
export const MFLOW_PAYMENT_WINDOW_DAYS = 7;

// Default M-Flow plazas (Motorway 9 eastern outer ring). CONFIG — verify against DOH before release;
// the host can override via createMFlowAdapter({ plazas }).
export const DEFAULT_MFLOW_PLAZAS = ['ทับช้าง 1', 'ทับช้าง 2', 'ธัญบุรี 1', 'ธัญบุรี 2'];

export function createMFlowAdapter({ plazas = DEFAULT_MFLOW_PLAZAS } = {}) {
  const plazaSet = new Set(plazas.map((p) => normalizePlaza(p).toLowerCase()));
  const adapter = new ProviderAdapter({
    id: Provider.M_FLOW,
    displayName: 'M-Flow',
    displayNameTh: 'เอ็มโฟลว์ (กรมทางหลวง)',
    operator: 'DOH',
    priority: 2,
    capabilities: { manualEntry: true, statementImport: false, officialLink: true, tripInference: true, liveSync: false, billing: 'plate-postpaid' },
    officialLinks: {
      portal: 'https://www.mflowthai.com/',
      // Opened by the user in the browser; Dash X never fetches or automates this page.
      lookup: 'https://www.mflowthai.com/mflowspf/search',
      app: 'MFlowThai (App Store / Google Play)',
      line: '@mflowthai',
      callCenter: '1586',
    },
    statementProfile: null,
    plazas: [...plazas],
    notes: 'Public plate lookup exists but automation needs written DOH permission. Balance may appear ~1 day after the trip.',
  });
  adapter.isMFlowPlaza = (name) => plazaSet.has(normalizePlaza(name).toLowerCase());
  adapter.dueDateFor = (tripAtIso) => new Date(new Date(tripAtIso).getTime() + MFLOW_PAYMENT_WINDOW_DAYS * DAY_MS).toISOString();
  return adapter;
}

export const mFlowAdapter = createMFlowAdapter();
