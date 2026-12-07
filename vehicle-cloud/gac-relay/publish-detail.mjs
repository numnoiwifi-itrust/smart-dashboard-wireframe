import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {pathToFileURL} from "node:url";
import {setTimeout as wait} from "node:timers/promises";
import "../vehicle-data.js";

export function detailReading(row, now = Date.now()) {
  if (!row || !Number.isSafeInteger(row.vehicle_report_ms) || now - row.vehicle_report_ms > 125000 ||
      row.vehicle_report_ms > now + 5000) return null;
  const raw = JSON.parse(row.report_json);
  if (raw.online !== true && raw.online !== 1) return null;
  const report = raw.report;
  const overview = report?.drivingOverviewAccessors?.[0];
  const {remainElectricityPercentage:charge, totalVoyageCourse:odo, remainVoyageCourse:range} = overview || {};
  const rangeFlag = overview?.remainVoyageCourseFlag;
  if (!Number.isFinite(charge) || charge < 0 || charge > 1 || !Number.isFinite(odo) || odo < 0 ||
      odo > 10_000_000 || !Number.isFinite(range) || range < 0 || range > 3000 ||
      (rangeFlag !== undefined && ![true, 1, "1"].includes(rangeFlag))) return null;
  const telemetry = DashXVehicleData.mapGacReport(report);
  delete telemetry.vehicle_lat_deg;
  delete telemetry.vehicle_lon_deg;
  if (!Object.keys(telemetry).length) return null;
  return {soc:Math.round(charge*1000)/10,odometer_km:odo,range_km:range,updated_ms:row.vehicle_report_ms,telemetry};
}

async function main() {
  const [database, url, keyPath, option] = process.argv.slice(2);
  if (!database) throw Error("raw archive path is required");
  const db = new DatabaseSync(resolve(database), {readOnly:true});
  db.exec("PRAGMA busy_timeout=2000");
  const latest = db.prepare("SELECT vehicle_report_ms,report_json FROM reports ORDER BY vehicle_report_ms DESC,id DESC LIMIT 1");
  if (option === "--check-source") {
    const reading = detailReading(latest.get());
    console.log(JSON.stringify({ready:!!reading,fields:Object.keys(reading?.telemetry || {}).sort(),updated_ms:reading?.updated_ms}));
    db.close();
    if (!reading) process.exitCode=1;
    return;
  }
  const endpoint = new URL(url);
  if (endpoint.protocol !== "https:" || endpoint.pathname !== "/v1/gac/publish-detail" ||
      endpoint.username || endpoint.password || endpoint.search || endpoint.hash) throw Error("invalid HTTPS detail endpoint");
  const key = readFileSync(resolve(keyPath), "ascii").trim();
  if (!/^[A-Za-z0-9_-]{43,128}$/.test(key)) throw Error("invalid publisher key");
  let last;
  for (;;) {
    let status;
    try {
      const reading = detailReading(latest.get());
      if (!reading) status = "waiting_for_fresh_raw";
      else {
        const result = await fetch(endpoint, {method:"POST",redirect:"error",signal:AbortSignal.timeout(8000),
          headers:{"Content-Type":"application/json",Authorization:"Bearer "+key},body:JSON.stringify(reading)});
        status = result.status === 204 ? "published" : "http_" + result.status;
      }
    } catch { status = "detail_unavailable"; }
    if (status !== last) console.log(new Date().toISOString(), status);
    last = status;
    if (option === "--once") {
      db.close();
      if (status !== "published") process.exitCode=1;
      return;
    }
    await wait(15000);
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  await main();
}
