"""Archive owner-approved reports from the office Relay without using the PWA or GAC credentials."""

import argparse
from contextlib import closing
from datetime import datetime, timedelta, timezone
import http.client
import json
import logging
import os
from pathlib import Path
import sqlite3
import tempfile
import time

BANGKOK = timezone(timedelta(hours=7))
ROUTE = "/phase10/reading"
SCHEMA = 2
POLL_SECONDS = 15
GAP_MS = 180_000
MAX_BYTES = 4096
PROFILES = {
    "phase10": (18767, "phase10", "hyptec-core-v1"),
    "rev434-dev": (18770, "rev434-development", "hyptec-detail-v1"),
}
log = logging.getLogger("dashx-telemetry-logger")


def now_ms():
    return time.time_ns() // 1_000_000


def migrate(db):
    with db:
        db.execute("BEGIN IMMEDIATE")
        version = db.execute("PRAGMA user_version").fetchone()[0]
        if version not in (0, 1, SCHEMA):
            raise ValueError("unsupported archive schema")
        if version == 0:
            db.execute("""CREATE TABLE samples (
              source TEXT NOT NULL, vehicle_report_ms INTEGER NOT NULL, relay_received_ms INTEGER NOT NULL,
              logger_observed_ms INTEGER NOT NULL, values_json TEXT NOT NULL,
              PRIMARY KEY (source, vehicle_report_ms)
            )""")
        if version < SCHEMA:
            for definition in ("relay_version TEXT", "mapping_version TEXT",
                               "pwa_release_revision INTEGER", "schema_version INTEGER NOT NULL DEFAULT 1"):
                db.execute("ALTER TABLE samples ADD COLUMN " + definition)
            db.execute("""CREATE TABLE events (
              id INTEGER PRIMARY KEY, source TEXT NOT NULL, observed_ms INTEGER NOT NULL,
              kind TEXT NOT NULL, reason TEXT NOT NULL
            )""")
            db.execute("PRAGMA user_version=2")


def poll(profile, relay_key):
    port, _, _ = PROFILES[profile]
    with closing(http.client.HTTPConnection("127.0.0.1", port, timeout=4)) as connection:
        headers = {"X-DashX-Relay": relay_key} if relay_key else {}
        connection.request("GET", ROUTE, headers=headers)
        response = connection.getresponse()
        if response.status != 200:
            raise OSError("relay_http_" + str(response.status))
        body = response.read(MAX_BYTES + 1)
        if len(body) > MAX_BYTES:
            raise ValueError("oversized_payload")
        return json.loads(body)


def extract(view, profile, observed_ms):
    reading = view.get("reading")
    if view.get("state") not in ("live", "stale") or type(reading) is not dict:
        return None
    if reading.get("origin") != "hyptec-owner-dashboard" or reading.get("model") != "HYPTEC HT":
        raise ValueError("unexpected_source")
    report_ms, relay_ms = (reading.get(key) for key in ("updated_ms", "fetched_ms"))
    if any(type(stamp) is not int or not 946684800000 <= stamp <= observed_ms + 5000
           for stamp in (report_ms, relay_ms)):
        raise ValueError("invalid_timestamp")
    values = {}
    for key, limit in {"soc": 100, "odometer_km": 10_000_000, "range_km": 3000}.items():
        value = reading.get(key)
        if type(value) not in (float, int) or not 0 <= value <= limit:
            raise ValueError("invalid_core_metric")
        values[key] = value
    # Only versioned, allowlisted metrics are eligible. The archive excludes precise coordinates.
    if profile == "rev434-dev" and "telemetry" in reading:
        from contract import DETAILS, validated_metrics
        values["telemetry"] = {key: value for key, value in validated_metrics(reading["telemetry"], DETAILS).items()
                               if key not in ("vehicle_lat_deg", "vehicle_lon_deg")}
    return report_ms, relay_ms, values


def store_observation(db, profile, pwa_release, view, observed_ms):
    _, relay_version, mapping_version = PROFILES[profile]
    source = "hyptec-ht:" + relay_version
    observation = extract(view, profile, observed_ms)
    with db:
        db.execute("BEGIN IMMEDIATE")
        prior_latest = db.execute("SELECT MAX(vehicle_report_ms) FROM samples WHERE source=?", (source,)).fetchone()[0]
        inserted = False
        if observation:
            report_ms, relay_ms, values = observation
            inserted = db.execute(
                """INSERT INTO samples
                (source, vehicle_report_ms, relay_received_ms, logger_observed_ms, values_json,
                 relay_version, mapping_version, pwa_release_revision, schema_version)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING""",
                (source, report_ms, relay_ms, observed_ms, json.dumps(values, allow_nan=False),
                 relay_version, mapping_version, pwa_release, SCHEMA),
            ).rowcount == 1
        latest = db.execute("SELECT MAX(vehicle_report_ms) FROM samples WHERE source=?", (source,)).fetchone()[0]
        last = db.execute("SELECT kind, observed_ms FROM events WHERE source=? ORDER BY id DESC LIMIT 1",
                          (source,)).fetchone()
        previous = last[0] if last else "monitoring"
        first = db.execute("SELECT MIN(observed_ms) FROM events WHERE source=?", (source,)).fetchone()[0]
        if first is None:
            first = observed_ms
            db.execute("INSERT INTO events(source, observed_ms, kind, reason) VALUES (?, ?, 'monitoring', 'started')",
                       (source, observed_ms))
        reason = view.get("reason")
        if reason not in ("session_expired", "relay_unreachable", "invalid_payload", "relay_paused", "offline"):
            reason = "no_new_vehicle_report"
        age_base = latest if latest is not None else first
        gap = (reason == "session_expired" or observed_ms - age_base >= GAP_MS)
        if (inserted and prior_latest is not None and report_ms - prior_latest >= GAP_MS and
                previous != "gap" and not gap and view.get("state") == "live"):
            db.execute("INSERT INTO events(source, observed_ms, kind, reason) VALUES (?, ?, 'gap', 'between_reports')",
                       (source, observed_ms))
            previous = "gap"
        if gap and previous != "gap":
            db.execute("INSERT INTO events(source, observed_ms, kind, reason) VALUES (?, ?, 'gap', ?)",
                       (source, observed_ms, reason))
            return inserted, "gap", reason
        if previous == "gap" and not gap and latest is not None and view.get("state") == "live":
            db.execute("INSERT INTO events(source, observed_ms, kind, reason) VALUES (?, ?, 'recovered', 'fresh_report')",
                       (source, observed_ms))
            return inserted, "recovered", "fresh_report"
    return inserted, None, None


def backup(db, directory, day):
    folder = directory / "backups"
    folder.mkdir(exist_ok=True)
    target = folder / f"telemetry-{day}.sqlite3"
    if target.exists():
        return
    with tempfile.NamedTemporaryFile(prefix="backup-", suffix=".partial", dir=folder, delete=False) as handle:
        temporary = Path(handle.name)
    try:
        with closing(sqlite3.connect(temporary)) as snapshot:
            db.backup(snapshot)
            if snapshot.execute("PRAGMA quick_check").fetchone() != ("ok",):
                raise OSError("backup_integrity_check")
        if not target.exists():
            os.replace(temporary, target)
    finally:
        temporary.unlink(missing_ok=True)


def release_at(marker, pinned):
    if marker is None:
        return pinned
    try:
        revision = json.loads(marker.read_text(encoding="utf-8-sig")).get("revision")
        if type(revision) is int and revision > 0:
            return revision
    except (OSError, ValueError, AttributeError):
        pass
    return None


def run(directory, profile, pwa_release, release_marker, relay_key, once, stop):
    directory.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(directory / "telemetry.sqlite3", timeout=5)) as db:
        db.execute("PRAGMA journal_mode=WAL")
        migrate(db)
        last_day = None
        while stop is None or now_ms() < stop:
            observed = now_ms()
            (directory / "logger.pulse").touch()
            release = release_at(release_marker, pwa_release)
            try:
                view = poll(profile, relay_key)
            except (OSError, http.client.HTTPException):
                view = {"state": "unavailable", "reason": "relay_unreachable"}
            except (ValueError, TypeError):
                view = {"state": "unavailable", "reason": "invalid_payload"}
            try:
                inserted, state, reason = store_observation(db, profile, release, view, observed)
            except (ValueError, TypeError, AttributeError):
                inserted, state, reason = store_observation(
                    db, profile, release, {"state": "unavailable", "reason": "invalid_payload"}, observed)
            if state == "gap":
                log.warning("TELEMETRY_GAP %s", reason)
            elif state == "recovered":
                log.info("TELEMETRY_RECOVERED")
            day = datetime.fromtimestamp(observed / 1000, BANGKOK).date()
            if day != last_day:
                try:
                    backup(db, directory, last_day or day)
                    last_day = day
                except (OSError, sqlite3.Error):
                    log.error("TELEMETRY_BACKUP_FAILED")
            if once:
                log.info("source=%s, inserted=%s, schema=%d", view.get("state"), inserted, SCHEMA)
                return
            (directory / "logger.pulse").touch()
            time.sleep(POLL_SECONDS)
        if not once:
            backup(db, directory, datetime.now(BANGKOK).strftime("%Y-%m-%d-final"))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--data-dir", type=Path, required=True)
    parser.add_argument("--profile", choices=PROFILES, default="phase10")
    parser.add_argument("--relay-key-file", type=Path)
    parser.add_argument("--pwa-release", type=int)
    parser.add_argument("--pwa-release-file", type=Path)
    parser.add_argument("--once", action="store_true")
    parser.add_argument("--start-at", help="ISO timestamp with an explicit time zone")
    parser.add_argument("--stop-at", help="ISO timestamp with an explicit time zone")
    args = parser.parse_args()
    runtime = Path(__file__).resolve().parent
    repo = next((parent for parent in runtime.parents if (parent / ".git").exists()), None)
    directory = args.data_dir.resolve()
    if directory.is_relative_to(runtime) or (repo is not None and directory.is_relative_to(repo)):
        parser.error("Archive directory must be outside the runtime and repository")
    if args.profile == "rev434-dev" and not args.relay_key_file:
        parser.error("Development Relay requires its existing local relay key file")
    if args.relay_key_file and repo is not None and args.relay_key_file.resolve().is_relative_to(repo):
        parser.error("Relay key file must be outside the repository")
    def schedule(value):
        if value is None:
            return None
        stamp = datetime.fromisoformat(value)
        if stamp.tzinfo is None:
            parser.error("Scheduling needs an explicit time zone")
        return int(stamp.timestamp() * 1000)
    start, stop = schedule(args.start_at), schedule(args.stop_at)
    if start is not None and stop is not None and stop <= start:
        parser.error("Stop time must follow start time")
    relay_key = args.relay_key_file.read_text(encoding="ascii").strip() if args.relay_key_file else None
    if args.profile == "rev434-dev":
        import sys
        sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "gac-relay"))
    directory.mkdir(parents=True, exist_ok=True)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s",
                        handlers=[logging.StreamHandler(), logging.FileHandler(directory / "logger.log", encoding="utf-8")])
    if start is not None and now_ms() < start:
        log.info("TELEMETRY_WAITING_FOR_WINDOW %s", datetime.fromtimestamp(start / 1000, BANGKOK).isoformat())
    while start is not None:
        remaining = (start - now_ms()) / 1000
        if remaining <= 0:
            break
        (directory / "logger.pulse").touch()
        time.sleep(min(POLL_SECONDS, remaining))
    run(directory, args.profile, args.pwa_release, args.pwa_release_file, relay_key, args.once, stop)


if __name__ == "__main__":
    main()
