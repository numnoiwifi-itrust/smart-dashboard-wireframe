"""Store the dashboard's authorized report separately, before numeric normalization."""

import argparse
from contextlib import closing
import hashlib
import hmac
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import math
from pathlib import Path
import re
import sqlite3
import time

from logger import now_ms, release_at

PORT = 18772
ROUTE = "/v1/gac/status-report"
MAX_BYTES = 262144
SCHEMA = 1
REDACT = re.compile(
    r"token|password|passwd|otp|captcha|cookie|secret|credential|auth|ticket|signature|privatekey|"
    r"accesskey|apikey|session|account|phone|email|plate|latitude|longitude|address|^vin", re.IGNORECASE
)
NAME = re.compile(r"[A-Za-z_][A-Za-z0-9_]{0,79}\Z")
ENUM_VALUE = re.compile(r"(?:true|false|-?\d{1,5})\Z")
ENUM_FIELD = re.compile(r"flag$|(?:^|_)(?:status|state|mode|unit)$", re.IGNORECASE)


def sanitize(node, name="", depth=0):
    if depth > 20:
        raise ValueError("maximum_depth")
    if isinstance(node, dict):
        return {key: sanitize(value, key, depth + 1) for key, value in node.items()
                if NAME.fullmatch(key) and not REDACT.search(key)
                and key.lower() not in {"code", "nonce", "sid", "pin", "key", "id", "lat", "lon", "lng", "positioncoordinates"}}
    if isinstance(node, list):
        return [sanitize(value, name, depth + 1) for value in node]
    if node is None or type(node) in (bool, int):
        return node
    if isinstance(node, float) and math.isfinite(node):
        return node
    if isinstance(node, str):
        if ENUM_FIELD.search(name) and ENUM_VALUE.fullmatch(node):
            return node
        return "[redacted text]"
    raise ValueError("invalid_value")


def paths(node, prefix="report"):
    yield prefix, type(node).__name__
    if isinstance(node, dict):
        for key, value in node.items():
            yield from paths(value, prefix + "." + key)
    elif isinstance(node, list):
        for value in node:
            yield from paths(value, prefix + "[]")


def open_db(directory):
    db = sqlite3.connect(directory / "raw.sqlite3", timeout=5)
    try:
        db.execute("PRAGMA journal_mode=WAL")
        with db:
            db.execute("BEGIN IMMEDIATE")
            version = db.execute("PRAGMA user_version").fetchone()[0]
            if version not in (0, SCHEMA):
                raise ValueError("unsupported_raw_schema")
            if version == 0:
                db.execute("""CREATE TABLE reports(
                  id INTEGER PRIMARY KEY, vehicle_report_ms INTEGER NOT NULL, received_ms INTEGER NOT NULL,
                  digest TEXT NOT NULL, report_json TEXT NOT NULL,
                  collector_version TEXT NOT NULL, relay_version TEXT, mapping_version TEXT,
                  pwa_release_revision INTEGER, schema_version INTEGER NOT NULL,
                  UNIQUE(vehicle_report_ms,digest)
                )""")
                db.execute("""CREATE TABLE fields(
                  path TEXT NOT NULL, data_type TEXT NOT NULL, first_seen_ms INTEGER NOT NULL,
                  PRIMARY KEY(path,data_type)
                )""")
                db.execute("CREATE INDEX reports_received ON reports(received_ms)")
                db.execute("PRAGMA user_version=1")
        return db
    except Exception:
        db.close()
        raise


def archive(db, body, received, release):
    if type(body) is not dict or set(body) != {"model", "online", "updateTime", "report"}:
        raise ValueError("invalid_envelope")
    if body["model"] != "HYPTEC HT" or type(body["report"]) is not dict:
        raise ValueError("invalid_vehicle")
    updated = body["updateTime"]
    online = body["online"]
    if type(updated) is not int or not 946684800000 <= updated <= received + 5000:
        raise ValueError("invalid_timestamp")
    if online is not None and (type(online) not in (int, bool) or online not in (0, 1)):
        raise ValueError("invalid_online_state")
    report = sanitize(body["report"])
    text = json.dumps({"online": online, "report": report}, ensure_ascii=False, allow_nan=False,
                      sort_keys=True, separators=(",", ":"))
    digest = hashlib.sha256(text.encode("utf-8")).hexdigest()
    with db:
        changed = db.execute("""INSERT INTO reports
          (vehicle_report_ms,received_ms,digest,report_json,collector_version,relay_version,
           mapping_version,pwa_release_revision,schema_version)
          VALUES (?, ?, ?, ?, 'gac-status-capture-1', NULL, NULL, ?, ?) ON CONFLICT DO NOTHING""",
          (updated, received, digest, text, release, SCHEMA)).rowcount
        if changed:
            db.executemany("INSERT INTO fields VALUES (?, ?, ?) ON CONFLICT DO NOTHING",
                           ((path, kind, received) for path, kind in paths(report)))
    return bool(changed)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, _format, *_args):
        return

    def do_POST(self):
        self.connection.settimeout(5)
        if self.path != ROUTE or self.headers.get("Host") != f"127.0.0.1:{PORT}":
            return self.finish_request(404)
        auth = self.headers.get("X-DashX-Raw", "").encode("utf-8")
        if not hmac.compare_digest(auth, self.server.secret):
            return self.finish_request(403)
        if self.headers.get_content_type() != "application/json":
            return self.finish_request(415)
        received = now_ms()
        if not self.server.start_ms <= received < self.server.stop_ms:
            return self.finish_request(409)
        try:
            size = int(self.headers["Content-Length"])
            if not 0 < size <= MAX_BYTES:
                return self.finish_request(413)
            archive(self.server.db, json.loads(self.rfile.read(size)), received,
                    release_at(self.server.marker, None))
        except (ValueError, TypeError, KeyError, OverflowError, OSError):
            return self.finish_request(422)
        except sqlite3.Error:
            return self.finish_request(503)
        return self.finish_request(204)

    def finish_request(self, status):
        self.send_response(status)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", "0")
        self.end_headers()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--data-dir", required=True, type=Path)
    parser.add_argument("--relay-marker", required=True, type=Path)
    parser.add_argument("--key-file", required=True, type=Path)
    parser.add_argument("--start-ms", required=True, type=int)
    parser.add_argument("--stop-ms", required=True, type=int)
    options = parser.parse_args()
    key = options.key_file.read_bytes().strip()
    if not re.fullmatch(rb"[A-Za-z0-9_-]{43,128}", key):
        parser.error("key file is invalid")
    options.data_dir.mkdir(parents=True, exist_ok=True)
    with closing(open_db(options.data_dir)) as db, HTTPServer(("127.0.0.1", PORT), Handler) as server:
        server.timeout = 3
        server.db, server.secret, server.marker = db, key, options.relay_marker
        server.start_ms, server.stop_ms = options.start_ms, options.stop_ms
        while now_ms() < options.stop_ms:
            (options.data_dir / "raw.pulse").touch()
            server.handle_request()


if __name__ == "__main__":
    main()
