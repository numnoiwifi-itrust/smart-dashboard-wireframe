# Integration Guide — Smart Toll for Team 1 (PWA) and the Hybrid app

This guide is a proposal: Team 2 has **not** changed `index.html`, `sw.js`, `version.json`,
Native Android or the Hybrid app. Team 1 decides when and how to wire it in.
Full method list: API-CONTRACT.md.

## 1. PWA (ES module)

```html
<script type="module">
  import { createTollEngine, WebStorageAdapter, EncryptedStorage, fromPwaCategories, toPwaCategories, PWA_CATEGORY_KEY }
    from './smart-toll/src/index.js';

  // 1) Data key: non-extractable AES key kept in IndexedDB (host code, not part of the engine)
  const dataKey = await loadOrCreateNonExtractableKey();            // Team 1 helper
  const live = dx365Live;                                            // PWA's existing live/test switch
  const toll = await createTollEngine({
    dataMode: live ? 'live' : 'mock',
    storage: new EncryptedStorage(new WebStorageAdapter(localStorage), dataKey),
    notificationCenter: { publish: (n) => enqueueNotice(toll.toPwaNotices([n])[0]) },
  });

  // 2) Keep Notification Settings in sync with the PWA categories (Rev.439)
  const cats = JSON.parse(localStorage.getItem(PWA_CATEGORY_KEY) || '{}');
  await toll.updateNotificationSettings(fromPwaCategories(cats));
  // when the PWA settings screen saves, call the same line again; to show engine values:
  // toPwaCategories(toll.getSettings())

  // 3) On app open / after import: evaluate alerts (no timers)
  await toll.evaluateAlerts();

  // 4) Statement import from <input type="file">
  fileInput.onchange = async () => {
    const text = await fileInput.files[0].text();
    const report = await toll.importStatement({ accountId, content: text, fileName: fileInput.files[0].name });
    if (report.provisional) showNote('รูปแบบไฟล์ยังเป็นแบบทดลอง กรุณาตรวจยอดกับ Statement');
  };

  // 5) Expenses: PWA recordExpense() is idempotent on tollId
  for (const e of toll.exportPwaExpenses({ vehicleKeyOf: () => chargeVehicleKey() })) {
    if (!expenses.some((x) => x.tollId === e.tollId)) recordExpense(e);
  }

  // 6) Dashboard
  const view = toll.getDashboard({ apiVersion: '2.0' });
  // view.containsMockData -> show "ข้อมูลจำลอง" badge (Rev.439 already labels its mock ledger "MOCK")
  // view.providers[].accounts[].status.status -> badge; .freshness.syncedAt -> "อัปเดตล่าสุด"
</script>
```

Notes for the PWA:
- The PWA cannot call provider websites (CORS) and must not. Live connections, when a provider authorizes one, go through the PartnerApiConnector with a host `transport` (fetch wrapper) to the provider's official API only.
- Service worker: no change needed for the engine itself; if Team 1 caches `smart-toll/src/*.js`, add them in their own revision.
- Rev.439 mock ledger (`dx439TollRows`) can be replaced by `toll.getDashboard()` in `dataMode: 'mock'` — same "MOCK" labelling.

## 2. Hybrid app (Android WebView)

The engine runs inside the WebView unchanged. Native code provides only storage and secrets through a JS bridge:

```js
// JS side (inside WebView)
const nativeStorage = {                                   // backed by Room / EncryptedSharedPreferences
  getItem: (k) => DashXNative.tollGet(k),
  setItem: (k, v) => DashXNative.tollSet(k, v),
  removeItem: (k) => DashXNative.tollRemove(k),
};
const nativeSecrets = {                                   // Android Keystore-backed
  get: async (k) => JSON.parse(DashXNative.secretGet(k) || 'null'),
  set: async (k, v) => DashXNative.secretSet(k, JSON.stringify(v)),
  delete: async (k) => DashXNative.secretDelete(k),
  clear: async () => DashXNative.secretClear(),
};
const toll = await createTollEngine({ dataMode: 'live', storage: nativeStorage, secretStore: nativeSecrets });
```
```kotlin
// Native side sketch (Team 1 / Native owners decide) — NOT implemented by Team 2
@JavascriptInterface fun tollGet(key: String): String? = prefs.getString("smarttoll.$key", null)
@JavascriptInterface fun secretSet(key: String, json: String) = encryptedPrefs.edit().putString(key, json).apply()
```
- Statement files: Android Share Intent → read text → `toll.importStatement(...)`.
- Account connection (future, once authorized): open `connectAccount().url` in a Custom Tab; deep link back → `completeAccountConnection(accountId, { state, code })`.
- Background sync: **not allowed in Phase 2.** A future WorkManager job would call `toll.planAutoSync()` then `toll.syncAccount()` for each due account, after owner approval.

## 3. Smart Trip
```js
const trips = await smartTrip.getTrips({ from, to });   // TripRecord[] incl. tollPlazasPassed, distanceKm, distanceVerified
await toll.reconcileTrips(trips);                        // only confident matches are linked
await toll.inferFromTrips(trips);                        // M-Flow "possible outstanding" alerts
toll.getTripMatches({ status: 'candidate' });            // ask the user to confirm
await toll.confirmTripMatch(txId, tripId);
```

## 4. Mock vs live checklist for the UI
1. Pass `dataMode` explicitly. Never use the default `dev` in the app.
2. If `getDashboard({apiVersion:'2.0'}).containsMockData` → show a persistent "ข้อมูลจำลอง" label.
3. Status `manual-import` / `provider-unavailable` → show the provider's `connection.reason` and the alternatives (import / manual / official link), not a "connect" button.
4. Always show `freshness.syncedAt`.
5. M-Flow items with `confidence: 'possible'` → "อาจมียอดค้าง — ตรวจสอบที่ลิงก์ทางการ", no amount.

## 5. Running locally
```
cd smart-toll
npm test                 # 53 unit/integration tests
npm run demo             # console demo (mock data)
npm run smoke:browser    # headless Chromium (needs Playwright)
```
