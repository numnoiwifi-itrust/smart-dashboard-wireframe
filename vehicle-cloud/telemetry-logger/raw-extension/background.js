"use strict";
importScripts("local-raw-key.js");

const SOURCE = "https://hyptec-ht-dashboard.fleecybard.chatgpt.site";
const SINK = "http://127.0.0.1:18772/v1/gac/status-report";

chrome.action.onClicked.addListener(async tab => {
  if (!tab.id || !tab.url || new URL(tab.url).origin !== SOURCE) return;
  await chrome.scripting.executeScript({target:{tabId:tab.id}, files:["content.js"]});
  await chrome.scripting.executeScript({target:{tabId:tab.id}, files:["page-tap.js"], world:"MAIN"});
  await chrome.action.setBadgeText({tabId:tab.id, text:"RAW"});
});

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || sender.origin !== SOURCE || sender.frameId !== 0 ||
      message.kind !== "dashx-gac-status-archive-1") return;
  const payload = JSON.stringify(message.capture);
  if (typeof payload !== "string" || new TextEncoder().encode(payload).length > 262144) return;
  fetch(SINK, {
    method:"POST", credentials:"omit", redirect:"error", cache:"no-store",
    headers:{"Content-Type":"application/json", "X-DashX-Raw":DASHX_LOCAL_RAW_KEY},
    body:payload, signal:AbortSignal.timeout(7000)
  }).then(response => respond(response.ok), () => respond(false));
  return true;
});
