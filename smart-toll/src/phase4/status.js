// Phase 4 — data status vocabulary + the research-backed feasibility matrix (10 Dec 2026).
//
// Verdicts are evidence levels, not wishes: VERIFIED_WORKING requires a real-data test record
// (see docs/phase4/PROVIDER-CONNECTIVITY-MATRIX.md). Nothing in code can promote a verdict; only
// `verifiedWith` evidence entries written after a real test can.

export const ConnectorKind = Object.freeze({
  OFFICIAL_API: 'official-api',
  AUTHORIZED_WEB: 'authorized-web',
  ANDROID_APP: 'android-app',
  STATEMENT: 'statement',
  NOTIFICATION: 'notification',
  EMAIL: 'email',
  MANUAL: 'manual',
  MOCK: 'mock',
});

/** Default fallback order: most authoritative first. Mock is never a fallback for real data. */
export const FALLBACK_ORDER = Object.freeze([
  ConnectorKind.OFFICIAL_API,
  ConnectorKind.AUTHORIZED_WEB,
  ConnectorKind.ANDROID_APP,
  ConnectorKind.STATEMENT,
  ConnectorKind.EMAIL,
  ConnectorKind.NOTIFICATION,
  ConnectorKind.MANUAL,
]);

export const Verdict = Object.freeze({
  VERIFIED_WORKING: 'VERIFIED WORKING',
  SUPPORTED_NOT_TESTED: 'SUPPORTED BUT NOT TESTED',
  REQUIRES_PROVIDER_APPROVAL: 'REQUIRES PROVIDER APPROVAL',
  NOT_SUPPORTED: 'NOT SUPPORTED',
  UNKNOWN: 'UNKNOWN',
});

/** What the UI shows per provider/record. */
export const DataStatus = Object.freeze({
  LIVE: 'live', // fresh, from an authorized provider channel (api / authorized-web)
  CACHED: 'cached', // last good data, provider not reachable now or data older than policy
  IMPORTED: 'imported', // statement / e-mail / notification the owner brought in
  MANUAL: 'manual',
  MOCK: 'mock',
  UNAVAILABLE: 'unavailable', // no data and no usable channel
});

export const DATA_STATUS_LABEL_TH = Object.freeze({
  live: 'ข้อมูลล่าสุดจากผู้ให้บริการ',
  cached: 'ข้อมูลที่บันทึกไว้ (ยังไม่อัปเดต)',
  imported: 'นำเข้าโดยเจ้าของบัญชี',
  manual: 'กรอกเอง',
  mock: 'ข้อมูลจำลอง — ไม่ใช่ข้อมูลจริง',
  unavailable: 'ยังไม่มีข้อมูล',
});

const v = (verdict, data, notes, extra = {}) => Object.freeze({ verdict, data: Object.freeze(data), notes, ...extra });
const PREPAID = ['balance', 'cards', 'toll-history', 'topup-history', 'last-update'];

/**
 * Feasibility per provider × connector. `needs`: developer/partner registration, provider approval,
 * owner account. `platforms`: where it can run. Evidence = public sources checked 10 Dec 2026.
 */
export const FEASIBILITY = Object.freeze({
  easypass: Object.freeze({
    [ConnectorKind.OFFICIAL_API]: v(Verdict.REQUIRES_PROVIDER_APPROVAL, PREPAID, 'No public/developer API. Banks (ttb, Krungthai) are private EXAT partners. Needs an EXAT partnership.', { needs: ['partner', 'provider-approval', 'owner-consent'], platforms: ['pwa', 'android', 'companion'], autoUpdate: true }),
    [ConnectorKind.AUTHORIZED_WEB]: v(Verdict.REQUIRES_PROVIDER_APPROVAL, PREPAID, 'Owner web/app login exists (EXAT Portal / E-Service). Automated use of the session needs written EXAT permission; owner must enter CAPTCHA/OTP.', { needs: ['provider-approval', 'owner-account'], platforms: ['android'], autoUpdate: 'limited' }),
    [ConnectorKind.ANDROID_APP]: v(Verdict.NOT_SUPPORTED, [], 'EXAT Portal (th.co.exat.android.exatportal) publishes no intent/content-provider data contract. Only "open the official app" deep link is possible.', { needs: ['owner-account'], platforms: ['android'], autoUpdate: false }),
    [ConnectorKind.STATEMENT]: v(Verdict.SUPPORTED_NOT_TESTED, ['balance', 'cards', 'plates', 'toll-history', 'topup-history', 'last-update'], 'EXAT E-Service exports "รายงานข้อมูลการใช้บัตร" (PDF) and "รายการบัตร". Verified with the owner\'s real documents on 2026-12-10 (see REAL_DATA_EVIDENCE). Top-up rows not yet seen.', { needs: ['owner-account'], platforms: ['pwa', 'android', 'companion'], autoUpdate: false }),
    [ConnectorKind.NOTIFICATION]: v(Verdict.SUPPORTED_NOT_TESTED, ['toll-history', 'topup-history', 'balance'], 'EXAT Portal shows passage/top-up notifications (Prachachat, Sep 2024). Text template not yet seen; parser is provisional. Needs explicit Android notification-access consent.', { needs: ['owner-consent'], platforms: ['android', 'companion'], autoUpdate: true }),
    [ConnectorKind.EMAIL]: v(Verdict.UNKNOWN, ['topup-history'], 'No public evidence of per-passage e-mail. Top-up receipts may arrive by e-mail; unconfirmed.', { needs: ['owner-consent'], platforms: ['pwa', 'android', 'companion'], autoUpdate: false }),
    [ConnectorKind.MANUAL]: v(Verdict.VERIFIED_WORKING, PREPAID, 'Owner types values; verified by automated tests (no provider involved).', { needs: [], platforms: ['pwa', 'android', 'companion'], autoUpdate: false }),
    [ConnectorKind.MOCK]: v(Verdict.VERIFIED_WORKING, PREPAID, 'Development only; always labelled mock.', { needs: [], platforms: ['pwa', 'android'], autoUpdate: false }),
  }),
  mpass: Object.freeze({
    [ConnectorKind.OFFICIAL_API]: v(Verdict.REQUIRES_PROVIDER_APPROVAL, PREPAID, 'No public API from DOH. Krungthai is the M-Pass bank partner.', { needs: ['partner', 'provider-approval', 'owner-consent'], platforms: ['pwa', 'android', 'companion'], autoUpdate: true }),
    [ConnectorKind.AUTHORIZED_WEB]: v(Verdict.REQUIRES_PROVIDER_APPROVAL, PREPAID, 'Owner login via M-Pass app/web. Needs DOH permission for automated read.', { needs: ['provider-approval', 'owner-account'], platforms: ['android'], autoUpdate: 'limited' }),
    [ConnectorKind.ANDROID_APP]: v(Verdict.NOT_SUPPORTED, [], 'M-Pass app (DOH) has no published data contract.', { needs: ['owner-account'], platforms: ['android'], autoUpdate: false }),
    [ConnectorKind.STATEMENT]: v(Verdict.SUPPORTED_NOT_TESTED, ['toll-history', 'topup-history'], 'M-Pass app v6.1.1 has a "statement report" menu (App Store notes). File format not yet seen.', { needs: ['owner-account'], platforms: ['pwa', 'android', 'companion'], autoUpdate: false }),
    [ConnectorKind.NOTIFICATION]: v(Verdict.UNKNOWN, ['toll-history', 'balance'], 'Store listing does not mention push notifications.', { needs: ['owner-consent'], platforms: ['android', 'companion'], autoUpdate: true }),
    [ConnectorKind.EMAIL]: v(Verdict.UNKNOWN, [], 'No public evidence.', { needs: ['owner-consent'], platforms: ['pwa', 'android', 'companion'], autoUpdate: false }),
    [ConnectorKind.MANUAL]: v(Verdict.VERIFIED_WORKING, PREPAID, 'Owner types values.', { needs: [], platforms: ['pwa', 'android', 'companion'], autoUpdate: false }),
    [ConnectorKind.MOCK]: v(Verdict.VERIFIED_WORKING, PREPAID, 'Development only.', { needs: [], platforms: ['pwa', 'android'], autoUpdate: false }),
  }),
  mflow: Object.freeze({
    [ConnectorKind.OFFICIAL_API]: v(Verdict.REQUIRES_PROVIDER_APPROVAL, ['outstanding', 'plates', 'history', 'payments', 'due-date'], 'No public API. DOH official channels: mflowthai.com, MFlowThai app, LINE @mflowthai.', { needs: ['partner', 'provider-approval', 'owner-consent'], platforms: ['pwa', 'android', 'companion'], autoUpdate: true }),
    [ConnectorKind.AUTHORIZED_WEB]: v(Verdict.REQUIRES_PROVIDER_APPROVAL, ['outstanding', 'plates', 'history', 'payments', 'due-date'], 'Owner account on mflowthai.com (new version 6 Jan 2026, OTP login). Public plate lookup exists but automating it needs DOH permission.', { needs: ['provider-approval', 'owner-account'], platforms: ['android'], autoUpdate: 'limited' }),
    [ConnectorKind.ANDROID_APP]: v(Verdict.NOT_SUPPORTED, [], 'MFlowThai app has no published data contract.', { needs: ['owner-account'], platforms: ['android'], autoUpdate: false }),
    [ConnectorKind.STATEMENT]: v(Verdict.UNKNOWN, ['history', 'payments'], 'No confirmed export of history; payment receipts exist.', { needs: ['owner-account'], platforms: ['pwa', 'android', 'companion'], autoUpdate: false }),
    [ConnectorKind.NOTIFICATION]: v(Verdict.SUPPORTED_NOT_TESTED, ['outstanding', 'due-date', 'payments'], 'App / LINE OA reminders of unpaid tolls (DOH warnings, Feb 2026). DOH: no SMS links are sent, so SMS with links is treated as phishing.', { needs: ['owner-consent'], platforms: ['android', 'companion'], autoUpdate: true }),
    [ConnectorKind.EMAIL]: v(Verdict.UNKNOWN, ['payments'], 'Payment e-receipts possible; unconfirmed.', { needs: ['owner-consent'], platforms: ['pwa', 'android', 'companion'], autoUpdate: false }),
    [ConnectorKind.MANUAL]: v(Verdict.VERIFIED_WORKING, ['outstanding', 'plates', 'history', 'payments', 'due-date'], 'Owner types values / Smart Trip inference.', { needs: [], platforms: ['pwa', 'android', 'companion'], autoUpdate: false }),
    [ConnectorKind.MOCK]: v(Verdict.VERIFIED_WORKING, ['outstanding', 'plates', 'history'], 'Development only.', { needs: [], platforms: ['pwa', 'android'], autoUpdate: false }),
  }),
});

/** Official M-Flow plazas (sources: Dailynews 2023 for M9, Thairath Jan 2026 for M81). */
export const MFLOW_PLAZAS_OFFICIAL = Object.freeze({
  M9: Object.freeze({ route: 'มอเตอร์เวย์ M9 (บางปะอิน – บางพลี)', since: '2022-02-15', plazas: Object.freeze(['ทับช้าง 1', 'ทับช้าง 2', 'ธัญบุรี 1', 'ธัญบุรี 2']) }),
  M81: Object.freeze({ route: 'มอเตอร์เวย์ M81 (บางใหญ่ – กาญจนบุรี)', since: '2026-01-16', plazas: Object.freeze(['บางใหญ่', 'นครชัยศรี', 'ศีรษะทอง', 'นครปฐมฝั่งตะวันออก', 'นครปฐมฝั่งตะวันตก', 'ท่ามะกา', 'ท่าม่วง', 'กาญจนบุรี']) }),
  expanding: Object.freeze(['M7', 'M6', 'M82']),
});

/**
 * Real-data evidence log (no values recorded — counts and checks only).
 * Only entries with passed:true can promote a verdict to VERIFIED WORKING.
 */
export const REAL_DATA_EVIDENCE = Object.freeze([
  Object.freeze({
    provider: 'easypass',
    kind: 'statement',
    passed: true,
    at: '2026-12-10',
    document: 'EXAT E-Service "รายงานข้อมูลการใช้บัตร" (PDF, 2 pages) + "รายการบัตร" (4 cards)',
    obtainedBy: 'the account owner signed in to EXAT E-Service and exported the documents',
    result: 'PDF read on device without dependencies; 16/16 rows = footer count; balance in report equals card list; re-import 0 new; restart keeps data; same rows as pdftotext; Chromium in-browser import 16/16',
    notVerified: 'top-up rows (none in period), comparison with the EXAT Portal app screen',
  }),
]);

export function feasibilityOf(provider, kind) {
  const f = FEASIBILITY[provider]?.[kind];
  if (!f) return v(Verdict.UNKNOWN, [], 'not studied');
  const evidence = REAL_DATA_EVIDENCE.filter((e) => e.provider === provider && e.kind === kind && e.passed);
  return evidence.length && f.verdict !== Verdict.VERIFIED_WORKING ? { ...f, verdict: Verdict.VERIFIED_WORKING, evidence } : f;
}
