(function () {
  "use strict";

  const wheels = [1, 2, 3, 4];
  const freshMs = 125000;
  const units = {
    soc: "%", range_km: "km", odometer_km: "km", hv_soh_pct: "%",
    aux_voltage_v: "V", battery_temp_c: "°C", pack_voltage_v: "V",
    charge_voltage_v: "V", charge_current_a: "A", charge_power_kw: "kW",
    cabin_temp_c: "°C", cabin_pm25_ug_m3: "µg/m³", consumption_kwh_100km: "kWh/100 km"
  };
  const optional = {
    aux_voltage_v: [8, 18],
    cabin_temp_c: [-50, 85],
    cabin_pm25_ug_m3: [0, 1000],
    charging: "boolean",
    plugged_in: "boolean",
    ac_on: "boolean",
    doors_locked: "boolean",
    any_door_open: "boolean",
    vehicle_lat_deg: [-90, 90],
    vehicle_lon_deg: [-180, 180]
  };
  for (const id of wheels) {
    optional["tire_" + id + "_kpa"] = [0, 600];
    optional["tire_temp_" + id + "_c"] = [-50, 130];
    optional["door_" + id + "_open"] = "boolean";
    optional["door_" + id + "_locked"] = "boolean";
    units["tire_" + id + "_kpa"] = "kPa";
    units["tire_temp_" + id + "_c"] = "°C";
  }

  function valid(value, rule) {
    return rule === "boolean" ? typeof value === "boolean" :
      Array.isArray(rule) && Number.isFinite(value) && value >= rule[0] && value <= rule[1];
  }

  function validMetrics(metrics) {
    if (!metrics || typeof metrics !== "object" || Array.isArray(metrics)) return false;
    if (!Object.entries(metrics).every(([key, value]) => Object.hasOwn(optional, key) && valid(value, optional[key]))) {
      return false;
    }
    return Object.hasOwn(metrics, "vehicle_lat_deg") === Object.hasOwn(metrics, "vehicle_lon_deg");
  }

  function measured(reading, field, now = Date.now(), maxAge = 900000) {
    if (!reading || !Number.isSafeInteger(reading.updated_ms) || !Number.isSafeInteger(reading.fetched_ms) ||
        reading.updated_ms > now + 5000 || reading.fetched_ms > now + 5000 ||
        now - reading.fetched_ms >= maxAge || now - reading.updated_ms >= maxAge) return null;
    const value = Object.hasOwn(optional, field) ? reading.telemetry?.[field] : reading[field];
    if (Object.hasOwn(optional, field)) return valid(value, optional[field]) ? value : null;
    return Number.isFinite(value) ? value : null;
  }

  function chargeStatus(view, now = Date.now()) {
    const reading = view?.reading;
    if (view?.state === "unavailable" || measured(reading, "soc", now) === null) return "unavailable";
    if (view.state !== "live" || now - reading.updated_ms > freshMs || now - reading.fetched_ms > freshMs) return "stale";
    const plug = measured(reading, "plugged_in", now);
    const charging = measured(reading, "charging", now);
    if (plug === false) return charging === true ? "unknown" : "unplugged";
    if (plug !== true) return "unknown";
    if (charging === true) return "charging";
    return charging === false ? "plugged_idle" : "plugged_unknown";
  }

  function observeCharge(previous, view, now = Date.now()) {
    const status = chargeStatus(view, now);
    if (!["unplugged", "plugged_idle", "charging"].includes(status)) {
      return {status, reportedAt: null, startedAt: null, endedAt: null};
    }
    const reportedAt = view.reading.updated_ms;
    if (previous?.reportedAt >= reportedAt) return previous;
    const continuous = previous?.reportedAt != null && reportedAt - previous.reportedAt <= freshMs;
    const active = continuous && previous.status === "charging";
    const startedAt = status !== "charging" || !continuous ? null :
      active ? previous.startedAt : reportedAt;
    const endedAt = status !== "charging" && active ? reportedAt : null;
    return {status, reportedAt, startedAt, endedAt};
  }

  function mapGacRows(rows) {
    const metrics = {};
    function field(path, min, max) {
      const flag = rows.get(path + "Flag");
      const value = rows.get(path);
      const accepted = flag === undefined || flag === true || flag === 1;
      return accepted && valid(value, [min, max]) ? value : null;
    }
    function set(key, value) {
      if (value !== null && valid(value, optional[key])) metrics[key] = value;
    }
    function indexById(group, identifier) {
      const counts = new Map();
      const indexes = new Map();
      for (let index = 0; index < 16; index++) {
        const prefix = group + "." + index + ".";
        const id = field(prefix + identifier, 1, 4);
        if (!wheels.includes(id)) continue;
        counts.set(id, (counts.get(id) || 0) + 1);
        indexes.set(id, prefix);
      }
      return wheels.map(id => counts.get(id) === 1 ? indexes.get(id) : null);
    }

    // Only the HYPTEC HT low-voltage ID is mapped. It may appear at any array position.
    const batteries = Array.from({length:16}, (_, index) => "batteryAccessors." + index + ".")
      .filter(prefix => field(prefix + "battery", 1, 1) === 1);
    if (batteries.length === 1) set("aux_voltage_v", field(batteries[0] + "voltage", 8, 18));
    if (field("environmentAccessors.0.temperatureUnit", 0, 0) === 0) {
      set("cabin_temp_c", field("environmentAccessors.0.temperatureInsideCar", -50, 85));
    }
    set("cabin_pm25_ug_m3", field("environmentAccessors.0.pm25", 0, 1000));

    const plug = field("chargerAccessors.0.plug", 0, 1);
    if (plug === 0 || plug === 1) set("plugged_in", plug === 1);
    const chargingState = field("chargingAccessors.0.chargingStatus", 0, 255);
    if (chargingState === 0 && plug === 0) set("charging", false);
    // Energized charging codes, ranges and units need HYPTEC HT AC/DC observations.

    const compressor = field("airConditionAccessors.0.enableAirCompressor", 0, 1);
    const fan = field("airConditionAccessors.0.windStrength", 0, 10);
    if (compressor === 1) set("ac_on", true);
    else if (compressor === 0 && fan === 0) set("ac_on", false);

    const openings = [];
    const locks = [];
    const doors = indexById("doorAccessors", "door");
    const tyres = indexById("tyreAccessors", "tyre");
    for (const id of wheels) {
      const door = doors[id - 1];
      const tyre = tyres[id - 1];
      const opening = door ? field(door + "openMode", 0, 1) : null;
      const lock = door ? field(door + "lock", 0, 1) : null;
      openings.push(opening);
      locks.push(lock);
      if (opening === 0 || opening === 1) set("door_" + id + "_open", opening === 1);
      if (lock === 0 || lock === 1) set("door_" + id + "_locked", lock === 0);
      if (!tyre) continue;
      if (field(tyre + "pressureUnit", 0, 0) === 0) set("tire_" + id + "_kpa", field(tyre + "pressure", 0, 600));
      if (field(tyre + "temperatureUnit", 0, 0) === 0) {
        const rawTemperature = field(tyre + "temperature", -50, 130);
        if (!(rawTemperature === -1 && rows.get(tyre + "pressure") === -1)) {
          set("tire_temp_" + id + "_c", rawTemperature);
        }
      }
    }
    if (openings.includes(1)) set("any_door_open", true);
    else if (openings.every(value => value === 0)) set("any_door_open", false);
    if (locks.includes(1)) set("doors_locked", false);
    else if (locks.every(value => value === 0)) set("doors_locked", true);

    const lat = field("positionAccessors.0.latitude", -90, 90);
    const lon = field("positionAccessors.0.longitude", -180, 180);
    if (lat !== null && lon !== null && (lat !== 0 || lon !== 0)) {
      set("vehicle_lat_deg", lat);
      set("vehicle_lon_deg", lon);
    }
    return metrics;
  }

  function mapGacReport(report) {
    const fields = new Map();
    const groups = ["batteryAccessors", "environmentAccessors", "chargerAccessors", "chargingAccessors",
      "airConditionAccessors", "doorAccessors", "tyreAccessors", "positionAccessors"];
    for (const group of groups) {
      const entries = report?.[group];
      if (!Array.isArray(entries)) continue;
      for (const [index, item] of entries.slice(0, 16).entries()) {
        if (!item || typeof item !== "object") continue;
        for (const [key, value] of Object.entries(item)) {
          const path = group + "." + index + "." + key;
          if (typeof value === "number" || typeof value === "boolean") fields.set(path, value);
          else if (typeof value === "string" && /^-?\d+(?:\.\d+)?$/.test(value.trim())) fields.set(path, Number(value));
          else if (value === "false" || value === "true") fields.set(path, value === "true");
        }
      }
    }
    return mapGacRows(fields);
  }

  globalThis.DashXVehicleData = Object.freeze({
    units: Object.freeze(units), measured, validMetrics, mapGacRows, mapGacReport, chargeStatus, observeCharge
  });
})();
