(() => {
  "use strict";
  const origin = "https://hyptec-ht-dashboard.fleecybard.chatgpt.site";
  if (location.origin !== origin || window.__dashxStatusArchiveAttached === true) return;
  window.__dashxStatusArchiveAttached = true;

  const sensitive = /token|password|passwd|otp|captcha|cookie|secret|credential|auth|ticket|signature|privatekey|accesskey|apikey|session|account|phone|email|plate|latitude|longitude|address|^vin/i;
  const excluded = new Set(["code", "nonce", "sid", "pin", "key", "id", "lat", "lon", "lng", "positioncoordinates"]);
  const safeName = /^[A-Za-z_][A-Za-z0-9_]{0,79}$/;
  const enumName = /flag$|(?:^|_)(?:status|state|mode|unit)$/i;

  function sanitize(node, name = "", depth = 0) {
    if (depth > 20) throw Error("maximum depth");
    if (Array.isArray(node)) return node.map(value => sanitize(value, name, depth + 1));
    if (node && typeof node === "object") {
      return Object.fromEntries(Object.entries(node)
        .filter(([key]) => safeName.test(key) && !sensitive.test(key) && !excluded.has(key.toLowerCase()))
        .map(([key, value]) => [key, sanitize(value, key, depth + 1)]));
    }
    if (typeof node === "string") {
      return enumName.test(name) && /^(?:true|false|-?\d{1,5})$/.test(node) ? node : "[redacted text]";
    }
    return node;
  }

  function collect(response) {
    let address;
    try { address = new URL(response.url); } catch { return; }
    if (!response.ok || address.origin !== origin || address.pathname !== "/api/gac/status") return;
    response.clone().json().then(body => {
      if (body?.vehicle?.model !== "HYPTEC HT" || !body.report || Array.isArray(body.report) ||
          !Number.isSafeInteger(body.updateTime)) return;
      const capture = {model:"HYPTEC HT", online:body.online ?? null, updateTime:body.updateTime, report:sanitize(body.report)};
      window.postMessage({kind:"dashx-gac-status-archive-1", capture}, origin);
    }).catch(() => {});
  }

  const fetchSource = window.fetch;
  window.fetch = new Proxy(fetchSource, {
    apply(target, receiver, args) {
      const request = Reflect.apply(target, receiver, args);
      request.then(collect, () => {}).catch(() => {});
      return request;
    }
  });
})();
