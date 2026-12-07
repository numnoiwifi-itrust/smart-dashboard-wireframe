import {createHash, timingSafeEqual} from "node:crypto";
import "../vehicle-data.js";

const JWKS = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
const PROJECT = "dash-x-516908";
const METRICS = {soc: [0, 100], odometer_km: [0, 10_000_000], range_km: [0, 3000]};
const REASONS = new Set(["offline", "relay_paused", "report_too_old", "error", "unknown", null]);
const TTL = 15 * 60_000;
let firebaseKeyCache = {expires: 0, fetched: 0, keys: []};

async function firebaseKeys(kid) {
  const now = Date.now();
  const cached = firebaseKeyCache.keys.find(key => key.kid === kid);
  if (now < firebaseKeyCache.expires && (cached || now - firebaseKeyCache.fetched < 60_000)) {
    return cached;
  }
  const response = await fetchFirebaseKeys();
  let data;
  try { data = await response.json(); }
  catch { throw Error("jwks_invalid_json"); }
  const keys = Array.isArray(data?.keys) ? data.keys.filter(key =>
    key?.kty === "RSA" && key.alg === "RS256" && key.use === "sig" &&
    typeof key.n === "string" && typeof key.e === "string" && typeof key.kid === "string"
  ) : [];
  if (!keys.length) throw Error("jwks_invalid_keyset");
  const maxAge = Number(/(?:^|,)\s*max-age=(\d+)/i.exec(response.headers.get("Cache-Control") || "")?.[1] || 60);
  const age = Number(response.headers.get("Age") || 0);
  const remaining = Math.max(0, Math.min(21600, maxAge - (Number.isFinite(age) && age > 0 ? age : 0)));
  const fetched = Date.now();
  // Cache resolved data only. Cloudflare request I/O must stay in its own request.
  firebaseKeyCache = {keys, fetched, expires: fetched + remaining * 1000};
  return keys.find(key => key.kid === kid);
}

async function fetchFirebaseKeys() {
  for (let attempt = 0; attempt < 2; attempt++) {
    let response;
    try {
      // Workers require manual redirect handling. Never follow a response to another URL.
      response = await fetch(JWKS, {redirect: "manual", signal: AbortSignal.timeout(3500)});
    } catch {
      if (attempt) throw Error("jwks_network_or_timeout");
      continue;
    }
    if (response.ok) return response;
    if (response.status >= 300 && response.status < 400) throw Error("jwks_redirect_rejected");
    if (attempt || (response.status !== 429 && response.status < 500)) throw Error("jwks_http_error");
  }
  throw Error("jwks_network_or_timeout");
}

function bearer(request) {
  const header = request.headers.get("Authorization") || "";
  return header.startsWith("Bearer ") && header.length <= 8192 ? header.slice(7) : "";
}

function digest(value) {
  return createHash("sha256").update(value).digest();
}

async function ownerError(token, env) {
  if (!token) return [401, "owner_required"];
  if (typeof env.DASHX_OWNER_UID !== "string" || !env.DASHX_OWNER_UID) return [503, "owner_config_unavailable"];
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some(part => !/^[\w-]+$/.test(part))) return [401, "invalid_id_token"];
  let header, claims;
  try {
    header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch { return [401, "invalid_id_token"]; }
  const now = Math.floor(Date.now() / 1000);
  const minimumAuthTime = Number(env.OWNER_AUTH_NOT_BEFORE || 0);
  if (!header || !claims || header.alg !== "RS256" || typeof header.kid !== "string" ||
      !/^[a-zA-Z0-9_-]{1,128}$/.test(header.kid) ||
      claims.aud !== PROJECT || claims.iss !== "https://securetoken.google.com/" + PROJECT ||
      typeof claims.sub !== "string" || !claims.sub || claims.sub.length > 128 ||
      !Number.isInteger(claims.exp) ||
      !Number.isInteger(claims.iat) || claims.iat > now + 30 ||
      !Number.isInteger(claims.auth_time) || claims.auth_time > claims.iat) return [401, "invalid_id_token"];
  if (!Number.isSafeInteger(minimumAuthTime) || minimumAuthTime < 0) return [503, "owner_config_unavailable"];
  if (claims.exp <= now || claims.auth_time < minimumAuthTime) return [401, "refresh_google_signin"];
  let jwk;
  try { jwk = await firebaseKeys(header.kid); }
  catch (error) {
    console.warn("firebase_key_fetch_failed", error.message);
    return [503, "firebase_keys_unavailable"];
  }
  if (!jwk) return [401, "invalid_id_token"];
  try {
    const algorithm = {name: "RSASSA-PKCS1-v1_5", hash: "SHA-256"};
    const key = await crypto.subtle.importKey("jwk", jwk, algorithm, false, ["verify"]);
    const valid = await crypto.subtle.verify(algorithm, key, Buffer.from(parts[2], "base64url"),
      new TextEncoder().encode(parts[0] + "." + parts[1]));
    if (!valid) return [401, "invalid_id_token"];
  } catch {
    console.warn("firebase_signature_operation_failed");
    return [503, "firebase_verifier_unavailable"];
  }
  return claims.sub === env.DASHX_OWNER_UID ? null : [403, "owner_mismatch"];
}

function response(request, env, status, body) {
  const headers = {
    "Content-Type": "application/json", "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff", "Vary": "Origin",
  };
  if (request.headers.get("Origin") === env.DASHX_PWA_ORIGIN) {
    headers["Access-Control-Allow-Origin"] = env.DASHX_PWA_ORIGIN;
    headers["Access-Control-Allow-Methods"] = "GET, OPTIONS";
    headers["Access-Control-Allow-Headers"] = "Authorization";
  }
  return new Response(body === null ? null : JSON.stringify(body), {status, headers});
}

async function boundedJson(request) {
  if (request.headers.get("Content-Type")?.split(";")[0].trim() !== "application/json" || !request.body) return null;
  const reader = request.body.getReader();
  let length = 0;
  const chunks = [];
  while (true) {
    const {done, value} = await reader.read();
    if (done) break;
    length += value.length;
    if (length > 1024) {
      await reader.cancel();
      return null;
    }
    chunks.push(Buffer.from(value));
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { return null; }
}

function telemetry(input, now) {
  if (!input || typeof input !== "object" ||
      Object.keys(input).sort().join(",") !== "observed_ms,reading,reason,state" ||
      !Number.isSafeInteger(input.observed_ms) || input.observed_ms > now + 5000 || input.observed_ms < now - 60_000) return null;
  if (input.state === "unavailable" && input.reading === null &&
      (input.reason === null || input.reason === "session_expired")) return input;
  if (!["live", "stale"].includes(input.state) || !REASONS.has(input.reason) ||
      (input.state === "live" && input.reason !== null) || !input.reading ||
      Object.keys(input.reading).filter(key => key !== "telemetry").sort().join(",") !== "fetched_ms,odometer_km,range_km,soc,updated_ms") return null;
  if (Object.hasOwn(input.reading, "telemetry") && !DashXVehicleData.validMetrics(input.reading.telemetry)) return null;
  for (const [key, [min, max]] of Object.entries(METRICS)) {
    const value = input.reading[key];
    if (!Number.isFinite(value) || value < min || value > max) return null;
  }
  for (const key of ["updated_ms", "fetched_ms"]) {
    const value = input.reading[key];
    if (!Number.isSafeInteger(value) || value < 946684800000 || value > now + 5000) return null;
  }
  return input;
}

function publicView(row, now) {
  const result = {provider: "external_provider", state: "unavailable", reason: null, reading: null};
  if (!row || now - row.observed_ms > TTL) return result;
  if (row.state === "unavailable") {
    if (row.reason === "session_expired") result.reason = row.reason;
    return result;
  }
  if (!row.payload) return result;
  const payload = JSON.parse(row.payload);
  if (now - payload.updated_ms >= TTL || now - payload.fetched_ms >= TTL) return result;
  const age = now - payload.updated_ms;
  const paused = now - row.observed_ms > 45_000;
  result.state = row.state === "live" && !paused && age <= 125_000 ? "live" : "stale";
  result.reason = paused ? "relay_paused" : row.reason || (age > 125_000 ? "report_too_old" : null);
  result.reading = {...payload, model: "HYPTEC HT"};
  return result;
}

function detailReport(input, now) {
  if (!input || typeof input !== "object" ||
      Object.keys(input).sort().join(",") !== "odometer_km,range_km,soc,telemetry,updated_ms" ||
      !Number.isSafeInteger(input.updated_ms) || input.updated_ms > now + 5000 ||
      now - input.updated_ms > 125_000 || !DashXVehicleData.validMetrics(input.telemetry) ||
      !Object.keys(input.telemetry).length ||
      Object.hasOwn(input.telemetry, "vehicle_lat_deg")) return null;
  for (const [key, [low, high]] of Object.entries(METRICS)) {
    if (!Number.isFinite(input[key]) || input[key] < low || input[key] > high) return null;
  }
  return input;
}

async function withDetail(view, env, now) {
  if (!view.reading || !env.DETAIL_PUBLISH_KEY) return view;
  const reading = view.reading;
  try {
    const extra = await env.DB.prepare(
      "SELECT telemetry FROM latest_detail WHERE report_second=? AND soc=? AND odometer_km=? AND range_km=? AND observed_ms>=?"
    ).bind(Math.floor(reading.updated_ms / 1000), reading.soc, reading.odometer_km, reading.range_km,
      now - 45_000).first();
    if (extra) {
      const values = JSON.parse(extra.telemetry);
      if (DashXVehicleData.validMetrics(values)) reading.telemetry = {...values, ...reading.telemetry};
    }
  } catch {
    // The legacy relay's primary view remains available during a detail-channel failure.
  }
  return view;
}

export default {
  async fetch(request, env) {
    const send = (status, body) => response(request, env, status, body);
    const url = new URL(request.url);
    if (url.protocol !== "https:") return send(400, {error: "https_required"});
    const path = url.pathname;
    const now = Date.now();
    try {
      if (path === "/v1/gac/telemetry" && request.method === "OPTIONS") {
        return send(request.headers.get("Origin") === env.DASHX_PWA_ORIGIN ? 204 : 403, null);
      }
      if (path === "/v1/gac/telemetry" && request.method === "GET") {
        if (request.headers.has("Origin") && request.headers.get("Origin") !== env.DASHX_PWA_ORIGIN) {
          return send(403, {error: "origin_denied"});
        }
        const failure = await ownerError(bearer(request), env);
        if (failure) return send(failure[0], {error: failure[1]});
        const row = await env.DB.prepare("SELECT * FROM latest WHERE id = 1").first();
        return send(200, await withDetail(publicView(row, now), env, now));
      }
      if (path === "/v1/gac/publish-detail" && request.method === "POST") {
        const key = env.DETAIL_PUBLISH_KEY;
        if (typeof key !== "string" || key.length < 43 ||
            !timingSafeEqual(digest(key), digest(bearer(request)))) return send(401, {error:"publisher_required"});
        const report = detailReport(await boundedJson(request), now);
        if (!report) return send(422, {error:"invalid_telemetry"});
        await env.DB.prepare(
          "INSERT INTO latest_detail(report_second,soc,odometer_km,range_km,updated_ms,observed_ms,telemetry) VALUES(?,?,?,?,?,?,?) " +
          "ON CONFLICT(report_second,soc,odometer_km,range_km) DO UPDATE SET updated_ms=excluded.updated_ms, " +
          "observed_ms=excluded.observed_ms,telemetry=excluded.telemetry WHERE excluded.updated_ms>=latest_detail.updated_ms"
        ).bind(Math.floor(report.updated_ms / 1000),report.soc,report.odometer_km,report.range_km,
          report.updated_ms,now,JSON.stringify(report.telemetry)).run();
        return send(204, null);
      }
      if (path === "/v1/gac/publish" && request.method === "POST") {
        const key = env.PUBLISH_KEY;
        if (typeof key !== "string" || key.length < 43 ||
            !timingSafeEqual(digest(key), digest(bearer(request)))) return send(401, {error: "publisher_required"});
        const report = telemetry(await boundedJson(request), now);
        if (!report) return send(422, {error: "invalid_telemetry"});
        await env.DB.prepare(
          "INSERT INTO latest (id, observed_ms, state, reason, payload) VALUES (1, ?, ?, ?, ?) " +
          "ON CONFLICT (id) DO UPDATE SET observed_ms=excluded.observed_ms, state=excluded.state, " +
          "reason=excluded.reason, payload=excluded.payload WHERE excluded.observed_ms > latest.observed_ms"
        ).bind(report.observed_ms, report.state, report.reason, report.reading && JSON.stringify(report.reading)).run();
        return send(204, null);
      }
      return send(404, {error: "not_found"});
    } catch { return send(503, {error: "bridge_unavailable"}); }
  },
  async scheduled(_event, env) {
    const expiring = Date.now() - TTL;
    await env.DB.prepare("DELETE FROM latest WHERE observed_ms < ?").bind(expiring).run();
    if (env.DETAIL_PUBLISH_KEY) {
      await env.DB.prepare("DELETE FROM latest_detail WHERE observed_ms < ?").bind(expiring).run();
    }
  },
};
