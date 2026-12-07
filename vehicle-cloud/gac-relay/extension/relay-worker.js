"use strict";

importScripts("local-relay-key.js");

const SOURCE = "https://hyptec-ht-dashboard.fleecybard.chatgpt.site";
const TARGET = "http://127.0.0.1:18770/phase10/reading";

async function badge(tabId, text, title) {
  await chrome.action.setBadgeText({tabId, text});
  await chrome.action.setTitle({tabId, title});
}

async function send(reading) {
  const response = await fetch(TARGET, {
    method: "POST",
    headers: {"Content-Type": "application/json", "X-DashX-Relay": DASHX_LOCAL_RELAY_KEY},
    body: JSON.stringify(reading),
    cache: "no-store",
    credentials: "omit",
    redirect: "error",
    signal: AbortSignal.timeout(3000)
  });
  return response.ok;
}

chrome.action.onClicked.addListener(async tab => {
  try {
    const result = await chrome.tabs.sendMessage(tab.id, {kind: "phase10-toggle"});
    const {activeTabId} = await chrome.storage.session.get("activeTabId");
    if (result === "started") {
      if (activeTabId !== undefined && activeTabId !== tab.id) {
        await send({source_status: "unavailable"});
      }
      await chrome.storage.session.set({activeTabId: tab.id});
      await badge(tab.id, "ON", "Dash X relay active for the selected HYPTEC HT");
    } else if (result === "stopped") {
      try {
        if (activeTabId === tab.id) {
          await chrome.storage.session.remove("activeTabId");
          await send({source_status: "unavailable"});
        }
      } finally {
        await badge(tab.id, "", "Dash X relay stopped");
      }
    } else {
      await badge(tab.id, "VIEW", "Open HYPTEC HT vehicle status, then click this icon again");
    }
  } catch {
    await badge(tab.id, "VIEW", "Open the HYPTEC HT Dashboard vehicle status page");
  }
});

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || sender.origin !== SOURCE ||
      sender.frameId !== 0 || !sender.tab || message.kind !== "phase10-reading") return;
  chrome.storage.session.get("activeTabId").then(async ({activeTabId}) => {
    if (activeTabId !== sender.tab.id) {
      respond(false);
      return;
    }
    const accepted = await send(message.reading);
    if (accepted && message.reading?.source_status === "session_expired") {
      await badge(sender.tab.id, "AUTH", "GAC session expired. Reconnect in the office dashboard.");
    } else {
      await badge(sender.tab.id, accepted ? "ON" : "ERR",
        accepted ? "Dash X relay active for the selected HYPTEC HT" : "Dash X local receiver rejected the reading");
    }
    respond(accepted);
  }).catch(async () => {
    await badge(sender.tab.id, "ERR", "Dash X local receiver is unavailable");
    respond(false);
  });
  return true;
});
