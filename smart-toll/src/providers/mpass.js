import { ProviderAdapter } from './base.js';
import { Provider } from '../model.js';

// M-Pass — กรมทางหลวง (DOH). Prepaid card / OBU. Data mostly in the M-Pass app (can export a statement).
export const mPassAdapter = new ProviderAdapter({
  id: Provider.M_PASS,
  displayName: 'M-Pass',
  displayNameTh: 'เอ็มพาส (กรมทางหลวง)',
  operator: 'DOH',
  priority: 3,
  capabilities: { manualEntry: true, statementImport: true, officialLink: false, tripInference: false, liveSync: false, billing: 'prepaid-card' },
  officialLinks: {
    portal: null, // no verified public account portal (Phase 1 research)
    app: 'M-Pass (App Store / Google Play)',
    callCenter: '1586',
  },
  statementProfile: {
    id: 'mpass-provisional-v0',
    provisional: true,
    columns: {
      occurredAt: ['วันที่/เวลา', 'วันที่เวลา', 'วันเวลาผ่านทาง', 'date/time', 'datetime', 'date'],
      time: ['เวลา', 'time'],
      plazaName: ['ด่านทางเข้า-ออก', 'ด่าน', 'ด่านขาออก', 'plaza', 'exit plaza', 'location'],
      route: ['ทางหลวง', 'สายทาง', 'route', 'motorway'],
      amountTHB: ['ค่าผ่านทาง', 'จำนวนเงิน', 'amount', 'fee'],
      type: ['ประเภทรายการ', 'ประเภท', 'type'],
      providerTxId: ['เลขที่อ้างอิง', 'reference', 'ref', 'transaction id'],
      cardNumber: ['หมายเลขบัตร', 'obu', 'card no'],
      balanceAfterTHB: ['ยอดคงเหลือ', 'balance'],
    },
  },
  notes: 'Same agency as M-Flow (DOH) — one partnership request can cover both.',
});
