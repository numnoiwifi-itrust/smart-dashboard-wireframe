// Mock scenarios for the Smart Toll UI mockup. All data is simulated (engine dataMode = 'mock').
// Every scenario is built only through the Universal Toll Engine public API (Integration Contract).

export const SIM_NOW = '2026-12-09T10:00:00+07:00';
const H = 3600e3;
const D = 24 * H;
const at = (base, ms) => new Date(new Date(base).getTime() + ms).toISOString();

export const SCENARIOS = [
  { id: 'normal', th: 'ปกติ', desc: 'ยอดเงินเพียงพอ ไม่มีค้างชำระ' },
  { id: 'low-balance', th: 'ยอดเงินต่ำ', desc: 'Easy Pass ต่ำกว่า 100 บาท และ M-Pass ต่ำกว่า 200 บาท' },
  { id: 'outstanding', th: 'ยอดค้างชำระ', desc: 'M-Flow มีรายการค้างชำระ ยังไม่ถึงกำหนด' },
  { id: 'due-soon', th: 'ใกล้ครบกำหนด', desc: 'M-Flow ครบกำหนดภายใน 3 วัน และภายใน 1 วัน' },
  { id: 'overdue', th: 'เกินกำหนด', desc: 'M-Flow เลยกำหนดชำระ 7 วันแล้ว' },
  { id: 'stale', th: 'ข้อมูลไม่อัปเดต', desc: 'อัปเดตล่าสุดเมื่อ 9 วันก่อน' },
  { id: 'all', th: 'รวมทุกกรณี', desc: 'ยอดต่ำ + ค้างชำระ + ใกล้ครบกำหนด + เกินกำหนด' },
];

/** Default notification settings for the mockup = owner's test examples. */
export const DEFAULT_NOTIFICATION_SETTINGS = {
  enabled: true,
  providers: { easypass: { enabled: true, lowBalanceTHB: 100 }, mpass: { enabled: true, lowBalanceTHB: 200 }, mflow: { enabled: true, dueSoonDays: [3, 1] } },
  rules: { 'low-balance': true, outstanding: true, 'due-soon': true, overdue: true, 'stale-sync': true },
};

/**
 * @param {import('../src/engine.js').TollEngine} engine  must be dataMode 'mock'
 * @param {{ set:(iso:string)=>void }} clock
 */
export async function buildScenario(engine, scenarioId, clock) {
  if (engine.dataMode !== 'mock') throw new Error('Mockup scenarios require dataMode "mock"');
  const now = SIM_NOW;
  const dataTime = scenarioId === 'stale' ? at(now, -9 * D) : now;
  clock.set(dataTime);

  const ep = await engine.addAccount({ provider: 'easypass', ownerLabel: 'บัญชีส่วนตัว (จำลอง)' });
  const mp = await engine.addAccount({ provider: 'mpass', ownerLabel: 'บัญชีส่วนตัว (จำลอง)' });
  const mf = await engine.addAccount({ provider: 'mflow', ownerLabel: 'บัญชีส่วนตัว (จำลอง)' });
  const epA = await engine.addCard({ accountId: ep.accountId, cardNumber: '0000-1111-2222-3333', label: 'Aion V' });
  const epB = await engine.addCard({ accountId: ep.accountId, cardNumber: '0000-1111-2222-4444', label: 'รถครอบครัว', kind: 'obu' });
  const mpA = await engine.addCard({ accountId: mp.accountId, cardNumber: '5555-6666-7777-8888', label: 'Aion V' });
  const car1 = await engine.addVehicle({ plate: '1กข 1234', province: 'กรุงเทพมหานคร', label: 'Aion V' });
  const car2 = await engine.addVehicle({ plate: '2ขค 5678', province: 'นนทบุรี', label: 'รถครอบครัว' });
  await engine.linkVehicle({ vehicleId: car1.vehicleId, accountId: ep.accountId, cardId: epA.cardId });
  await engine.linkVehicle({ vehicleId: car2.vehicleId, accountId: ep.accountId, cardId: epB.cardId });
  await engine.linkVehicle({ vehicleId: car1.vehicleId, accountId: mp.accountId, cardId: mpA.cardId });
  await engine.linkVehicle({ vehicleId: car1.vehicleId, accountId: mf.accountId });
  await engine.linkVehicle({ vehicleId: car2.vehicleId, accountId: mf.accountId });

  // 45 days of simulated history (tolls + top-ups) for the prepaid providers
  await engine.syncMock({ accountId: ep.accountId, days: 45 });
  await engine.syncMock({ accountId: mp.accountId, days: 45 });

  const low = scenarioId === 'low-balance' || scenarioId === 'all';
  const bal = { [epA.cardId]: low ? 85 : 860, [epB.cardId]: 1240, [mpA.cardId]: low ? 150 : 640 };
  for (const [cardId, amountTHB] of Object.entries(bal)) await engine.recordBalance({ cardId, amountTHB, asOf: dataTime, source: 'mock' });

  // M-Flow: paid history (always) + scenario bills
  const paidItems = [
    { plate: '1กข1234', tripAt: at(dataTime, -20 * D - 2 * H), plazaName: 'ทับช้าง 1', amountTHB: 30 },
    { plate: '1กข1234', tripAt: at(dataTime, -14 * D - 5 * H), plazaName: 'ธัญบุรี 1', amountTHB: 25 },
    { plate: '2ขค5678', tripAt: at(dataTime, -11 * D - 3 * H), plazaName: 'ทับช้าง 2', amountTHB: 30 },
  ];
  for (const p of paidItems) {
    const r = await engine.addOutstanding({ provider: 'mflow', accountId: mf.accountId, source: 'mock', ...p });
    await engine.recordPayment({ outstandingIds: [r.outstanding.id], paidAt: at(p.tripAt, 2 * D), channel: 'MFlowThai (จำลอง)', reference: `SIM-PAY-${r.outstanding.id.slice(-4)}` });
  }
  // due = tripAt + 7 days; daysLeft is computed against `now`
  const bill = (plate, daysLeftFromNow, plazaName, amountTHB) => engine.addOutstanding({ provider: 'mflow', accountId: mf.accountId, source: 'mock', plate, tripAt: at(now, daysLeftFromNow - 7 * D), plazaName, amountTHB });
  if (scenarioId === 'outstanding' || scenarioId === 'all') {
    await bill('1กข1234', 5.5 * D, 'ทับช้าง 1', 30);
    await bill('2ขค5678', 6 * D, 'ธัญบุรี 2', 25);
  }
  if (scenarioId === 'due-soon' || scenarioId === 'all') {
    await bill('1กข1234', 2.5 * D, 'ธัญบุรี 1', 25);
    await bill('2ขค5678', 20 * H, 'ทับช้าง 2', 30);
  }
  if (scenarioId === 'overdue' || scenarioId === 'all') {
    await bill('1กข1234', -1.5 * D, 'ทับช้าง 1', 30);
  }
  // M-Flow has no mock statement feed: record the simulated refresh time so freshness is shown consistently
  clock.set(dataTime);
  engine.recordSyncAttempt('mflow', mf.accountId, 'mock', 'ok', { outstanding: engine.listOutstanding({ provider: 'mflow' }).length });
  await engine.save();
  clock.set(now);
  return { ep, mp, mf, cards: { epA, epB, mpA }, vehicles: { car1, car2 } };
}

/** Sample statement (simulated) offered in the import tab. */
export const SAMPLE_STATEMENT_CSV = `รายงานการใช้บัตร Easy Pass (ข้อมูลจำลอง)
วันที่เวลา,หมายเลขบัตร,ด่าน,สายทาง,ประเภท,จำนวนเงิน,ยอดคงเหลือ
08/12/2569 08:15,0000-1111-2222-3333,ด่านดินแดง,ทางพิเศษเฉลิมมหานคร,ผ่านทาง,50.00,810.00
08/12/2569 18:40,0000-1111-2222-3333,ด่านบางนา,ทางพิเศษบูรพาวิถี,ผ่านทาง,55.00,755.00
09/12/2569 07:55,0000-1111-2222-3333,ด่านประชาชื่น,ทางพิเศษศรีรัช,ผ่านทาง,50.00,705.00
`;
