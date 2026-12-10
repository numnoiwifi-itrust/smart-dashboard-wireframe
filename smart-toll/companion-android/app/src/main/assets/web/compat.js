// Classic script (ES5 only) that runs BEFORE the ES-module app: if the device's Android System WebView
// is too old for the engine (needs Chromium 103+: optional chaining, ??=, private methods,
// DecompressionStream 'deflate-raw'), show clear Thai instructions instead of a blank screen.
// No eval/new Function here: the page CSP (script-src 'self') forbids it, so a syntax probe via eval
// would fail on every WebView (bug found on emulator, r2). Instead:
//   1) feature checks that do not need eval (DecompressionStream 'deflate-raw' ships in Chromium 103+,
//      which also has every syntax feature the engine uses), plus the Chromium major from the UA;
//   2) a watchdog: app.js sets window.__dashxStarted on its first line; if the module failed to
//      parse/load, that flag never appears and the warning is shown.
(function () {
  var problems = [];
  var m = /Chrome\/(\d+)/.exec(navigator.userAgent);
  var ver = m ? m[1] : '?';
  if (m && parseInt(m[1], 10) < 103) problems.push('chromium<103');
  try { new DecompressionStream('deflate-raw'); } catch (e) { problems.push('deflate-raw'); }
  if (!window.crypto || !window.crypto.subtle) problems.push('webcrypto');
  window.__dashxCompat = { ok: problems.length === 0, chromium: ver, problems: problems };

  function showWarning(list) {
    var el = document.getElementById('app');
    if (!el) return;
    el.innerHTML =
      '<section><h2 class="bad">Android System WebView เก่าเกินไป (Chromium ' + ver + ')</h2>' +
      '<p>แอปนี้ต้องใช้ WebView เวอร์ชัน 103 ขึ้นไป</p>' +
      '<ol><li>เปิด Google Play Store ค้นหา "Android System WebView" แล้วกดอัปเดต</li>' +
      '<li>ถ้าเป็น Android Box ที่ไม่มี Play Store ให้ติดตั้ง WebView รุ่นใหม่จากผู้ผลิตกล่อง</li>' +
      '<li>เปิดแอปนี้อีกครั้ง</li></ol>' +
      '<p class="muted">ไม่พร้อมใช้: ' + list.join(', ') + '</p></section>';
  }

  if (problems.length) {
    document.addEventListener('DOMContentLoaded', function () { showWarning(problems); });
  } else {
    // Module scripts run before 'load'; give a slow device a little extra time.
    window.addEventListener('load', function () {
      setTimeout(function () {
        if (!window.__dashxStarted) {
          window.__dashxCompat.ok = false;
          window.__dashxCompat.problems = ['module-load'];
          showWarning(['module-load']);
        }
      }, 4000);
    });
  }
})();
