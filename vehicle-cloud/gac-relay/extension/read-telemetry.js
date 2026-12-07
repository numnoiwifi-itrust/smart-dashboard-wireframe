"use strict";

const fields = {
  soc: "drivingOverviewAccessors.0.remainElectricityPercentage",
  odometer_km: "drivingOverviewAccessors.0.totalVoyageCourse",
  range_km: "drivingOverviewAccessors.0.remainVoyageCourse"
};
let selectedVehicle = null;
let sendTimer = null;
let inFlight = false;
let sessionExpired = false;

function visible(element) {
  return element && element.getClientRects().length > 0 && element.checkVisibility({
    checkVisibilityCSS: true
  });
}

function details() {
  const view = document.querySelector(".live-details");
  return visible(view) ? view : null;
}

function vehicleLabel(view) {
  const label = view?.querySelector(".live-banner span");
  const value = visible(label) ? label.innerText.trim() : "";
  return /^HYPTEC\s+HT(?:\s|$)/i.test(value) ? value : null;
}

function reportTime(text) {
  const match = /(?:รถรายงานเมื่อ|Vehicle reported at)\s+(\d{1,2})\/(\d{1,2})\/(\d{4})[,\s]+(\d{1,2}):(\d{2}):(\d{2})\s*(AM|PM)?$/i.exec(text);
  if (!match) return null;
  const [, dd, mm, yyyy, hh, min, sec, part] = match;
  const year = Number(yyyy) - (Number(yyyy) > 2400 ? 543 : 0);
  const hour = part ? Number(hh) % 12 + (part.toUpperCase() === "PM" ? 12 : 0) : Number(hh);
  const date = new Date(year, Number(mm) - 1, Number(dd), hour, Number(min), Number(sec));
  if (date.getDate() !== Number(dd) || date.getMonth() !== Number(mm) - 1 ||
      date.getHours() !== hour || date.getMinutes() !== Number(min) ||
      date.getSeconds() !== Number(sec)) return null;
  return date.getTime();
}

function readVisible() {
  const view = details();
  const errors = document.querySelectorAll(".live-banner .live-error, .live-banner-compact [role=status]");
  if (Array.from(errors).some(element => visible(element) &&
      /\bSESSION_EXPIRED\b/.test(element.getAttribute("title") || element.textContent))) {
    sessionExpired = true;
  }
  const missing = {source_status: sessionExpired ? "session_expired" : "unavailable"};
  if (!selectedVehicle || vehicleLabel(view) !== selectedVehicle) {
    return missing;
  }
  const banner = view.querySelector(".live-banner > div > small");
  const status = visible(banner) ? banner.innerText.trim() : "";
  // Let the existing dashboard complete its own request. No refresh is triggered here.
  if (/^(?:กำลังอ่านข้อมูล|Reading)/i.test(status)) return null;
  if (!status || /^(?:ยังอ่านข้อมูลไม่ได้|No readings available)/i.test(status)) {
    return missing;
  }
  const sourceStatus = /^(?:อ่านไม่สำเร็จ|Read failed)/i.test(status) ? "error" :
    /^(?:รถออฟไลน์|Offline)/i.test(status) ? "offline" :
    /^(?:รถออนไลน์|Vehicle online)/i.test(status) ? "online" : "unknown";
  const updated = reportTime(status);
  const rows = new Map();
  for (const row of view.querySelectorAll("tbody > tr")) {
    const [label, value] = row.cells;
    if (!visible(row) || !label || !value) continue;
    const name = label.textContent.trim();
    if (!/^(?:drivingOverview|battery|environment|charger|charging|airCondition|door|tyre|position)Accessors\.\d{1,2}\.[A-Za-z]+$/.test(name)) continue;
    const raw = value.innerText.trim();
    if (/^-?\d+(?:\.\d+)?$/.test(raw)) rows.set(name, Number(raw));
    else if (raw === "true" || raw === "false") rows.set(name, raw === "true");
  }
  const values = Object.fromEntries(Object.entries(fields).map(([name, path]) => [name, rows.get(path)]));
  if (updated === null || !Object.keys(fields).every(key => Number.isFinite(values[key]))) {
    return missing;
  }
  sessionExpired = false;
  return {
    soc: Math.round(values.soc * 1000) / 10,
    odometer_km: values.odometer_km,
    range_km: values.range_km,
    source_status: sourceStatus,
    updated_ms: updated,
    telemetry: DashXVehicleData.mapGacRows(rows)
  };
}

async function sendCurrent() {
  if (inFlight || !selectedVehicle || document.hidden) return;
  inFlight = true;
  try {
    const reading = readVisible();
    if (reading) {
      await chrome.runtime.sendMessage({kind: "phase10-reading", reading});
    }
  } catch {
    // The next local observation can retry. The website is never contacted here.
  } finally {
    inFlight = false;
  }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || message.kind !== "phase10-toggle") return;
  if (selectedVehicle) {
    selectedVehicle = null;
    sessionExpired = false;
    clearInterval(sendTimer);
    respond("stopped");
    return;
  }
  selectedVehicle = vehicleLabel(details());
  if (!selectedVehicle) {
    respond("open-vehicle-status");
    return;
  }
  sendTimer = setInterval(sendCurrent, 5000);
  respond("started");
});

document.addEventListener("visibilitychange", sendCurrent);
