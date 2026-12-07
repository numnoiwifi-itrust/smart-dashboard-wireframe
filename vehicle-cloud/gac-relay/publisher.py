"""Publish owner-approved Phase 10 fields from Windows over outbound HTTPS."""

import argparse
import http.client
import json
from pathlib import Path
import time
from urllib.parse import urlsplit

from contract import CORE, DETAILS, load_relay_key, validated_metrics

REASONS = {"offline", "relay_paused", "report_too_old", "error", "unknown", None}
INTERVAL = 15


def read_relay(relay_key):
    connection = http.client.HTTPConnection("127.0.0.1", 18770, timeout=3)
    try:
        connection.request("GET", "/phase10/reading", headers={"X-DashX-Relay": relay_key})
        response = connection.getresponse()
        if response.status != 200:
            raise OSError("Relay unavailable")
        payload = json.loads(response.read(4096))
    finally:
        connection.close()
    now = time.time_ns() // 1_000_000
    state = payload["state"]
    if state not in ("live", "stale"):
        reason = "session_expired" if payload.get("reason") == "session_expired" else None
        return {"state": "unavailable", "reason": reason, "observed_ms": now, "reading": None}
    reading = payload["reading"]
    if reading.get("origin") != "hyptec-owner-dashboard" or reading.get("model") != "HYPTEC HT":
        raise ValueError("Unexpected source")
    report = validated_metrics({key: reading[key] for key in CORE}, CORE)
    if "telemetry" in reading:
        report["telemetry"] = validated_metrics(reading["telemetry"], DETAILS)
    for key in ("updated_ms", "fetched_ms"):
        value = reading.get(key)
        if type(value) is not int or not 946684800000 <= value <= now + 5000:
            raise ValueError("Invalid time")
        report[key] = value
    reason = payload.get("reason")
    if reason not in REASONS or (state == "live" and reason is not None):
        raise ValueError("Invalid state")
    return {"state": state, "reason": reason, "observed_ms": now, "reading": report}


def send(target, key, reading):
    connection = http.client.HTTPSConnection(target.hostname, target.port or 443, timeout=8)
    try:
        connection.request("POST", "/v1/gac/publish", json.dumps(reading, allow_nan=False), {
            "Authorization": "Bearer " + key, "Content-Type": "application/json",
        })
        return connection.getresponse().status
    finally:
        connection.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--check-source", action="store_true", help="Inspect local source only")
    parser.add_argument("--origin", help="Approved HTTPS origin of the dedicated Cloud Bridge")
    parser.add_argument("--key-file", type=Path, help="External file containing the publisher key only")
    parser.add_argument("--relay-key-file", required=True, type=Path)
    options = parser.parse_args()
    local_key = load_relay_key(options.relay_key_file)
    if options.check_source:
        current = read_relay(local_key)
        reading = current["reading"] or {}
        print(json.dumps({"state": current["state"], "fields": sorted(reading),
                          "telemetry_fields": sorted(reading.get("telemetry", {}))}))
        return
    if not options.origin or options.key_file is None:
        parser.error("Publishing requires an approved origin and a private key file")
    target = urlsplit(options.origin)
    if (target.scheme != "https" or not target.hostname or target.username or target.password or
            target.path not in ("", "/") or target.query or target.fragment):
        parser.error("Origin must be an HTTPS origin without credentials, path, query or fragment")
    source = options.key_file.resolve(strict=True)
    workspace = Path(__file__).resolve().parents[2]
    if source.is_relative_to(workspace) or source.is_relative_to(Path("C:/DashX-Backend")):
        parser.error("Keep the key file outside the project workspace and repository")
    key = source.read_text(encoding="ascii").strip()
    if len(key) < 43 or not key.isascii() or any(ch.isspace() for ch in key):
        parser.error("Use a high-entropy, separate Cloud Bridge key")
    previous = None
    while True:
        try:
            reading = read_relay(local_key)
            status = send(target, key, reading)
            if status in (401, 403, 404):
                raise SystemExit(f"Cloud Bridge rejected publisher (HTTP {status})")
            label = (reading["reason"] or reading["state"]) if status == 204 else f"HTTP {status}"
        except (OSError, ValueError, KeyError, http.client.HTTPException):
            label = "unavailable"
        if label != previous:
            print("Cloud Bridge publisher:", label, flush=True)
            previous = label
        time.sleep(INTERVAL)


if __name__ == "__main__":
    main()
