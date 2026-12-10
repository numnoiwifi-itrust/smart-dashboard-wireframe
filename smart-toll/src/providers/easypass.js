import { ProviderAdapter } from './base.js';
import { Provider } from '../model.js';

// Easy Pass — การทางพิเศษแห่งประเทศไทย (EXAT). Prepaid smartcard / OBU.
export const easyPassAdapter = new ProviderAdapter({
  id: Provider.EASY_PASS,
  displayName: 'Easy Pass',
  displayNameTh: 'อีซี่พาส (กทพ.)',
  operator: 'EXAT',
  priority: 1,
  capabilities: { manualEntry: true, statementImport: true, officialLink: true, tripInference: false, liveSync: false, billing: 'prepaid-card' },
  officialLinks: {
    portal: 'https://www.thaieasypass.com/',
    app: 'EXAT Portal (App Store / Google Play)',
    callCenter: '1543',
  },
  // PROVISIONAL: header aliases until a real (redacted) statement sample is provided by the owner.
  statementProfile: {
    id: 'easypass-provisional-v0',
    provisional: true,
    columns: {
      occurredAt: ['วันที่เวลา', 'วันเวลา', 'วันที่ผ่านทาง', 'date time', 'datetime', 'transaction date', 'date'],
      time: ['เวลา', 'time'],
      plazaName: ['ด่าน', 'ชื่อด่าน', 'ด่านเก็บเงิน', 'plaza', 'toll plaza', 'location'],
      route: ['สายทาง', 'ทางพิเศษ', 'route', 'expressway'],
      amountTHB: ['จำนวนเงิน', 'ค่าผ่านทาง', 'amount', 'toll amount', 'amount (thb)'],
      type: ['ประเภท', 'รายการ', 'type', 'transaction type'],
      providerTxId: ['เลขที่รายการ', 'รหัสรายการ', 'transaction id', 'txid', 'ref'],
      cardNumber: ['หมายเลขบัตร', 'smart card no', 'card no', 'obu', 'obu no'],
      balanceAfterTHB: ['ยอดคงเหลือ', 'คงเหลือ', 'balance'],
    },
  },
  notes: 'No public API. ttb touch / Krungthai are private EXAT partners. Easy Pass Postpaid planned (Apr 2027) — adapter is isolated so billing can change without touching the core.',
});
