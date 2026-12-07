(() => {
  "use strict";
  const origin = "https://hyptec-ht-dashboard.fleecybard.chatgpt.site";
  if (location.origin !== origin || globalThis.dashxStatusArchiveListener) return;
  globalThis.dashxStatusArchiveListener = true;
  window.addEventListener("message", event => {
    if (event.origin !== origin || event.source !== window || event.data?.kind !== "dashx-gac-status-archive-1") return;
    chrome.runtime.sendMessage(event.data).catch(() => {});
  });
})();
