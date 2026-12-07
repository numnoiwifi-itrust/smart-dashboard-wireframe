"""Development receiver for the owner's HYPTEC report. No upstream network calls."""

import argparse
from functools import partial
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import hmac
import json
from pathlib import Path
from threading import Lock
import time

from contract import CORE, DETAILS, load_relay_key, validated_metrics

PORT = 18770
ROUTE = "/phase10/reading"
STATES = {"online", "offline", "unknown", "error"}


def now_ms():
    return time.time_ns() // 1_000_000


class Relay:
    def __init__(self, clock=now_ms):
        self.clock = clock
        self.lock = Lock()
        self.reading = None
        self.status = None
        self.seen = 0

    def accept(self, body):
        if type(body) is not dict:
            raise ValueError("invalid_body")
        status = body.get("source_status")
        now = self.clock()
        with self.lock:
            if status in ("unavailable", "session_expired") and set(body) == {"source_status"}:
                self.reading, self.status, self.seen = None, status, now
                return
            if type(status) is not str or status not in STATES or (
                set(body) - {"telemetry"} != CORE.keys() | {"source_status", "updated_ms"}
            ):
                raise ValueError("invalid_body")
            observed = body["updated_ms"]
            if type(observed) is not int or not 946684800000 <= observed <= now + 5000:
                raise ValueError("invalid_report_time")
            report = validated_metrics({key: body[key] for key in CORE}, CORE)
            if "telemetry" in body:
                report["telemetry"] = validated_metrics(body["telemetry"], DETAILS)
            if self.reading and observed <= self.reading["updated_ms"]:
                if observed < self.reading["updated_ms"] or any(self.reading.get(key) != value for key, value in report.items()):
                    raise ValueError("conflicting_report")
            else:
                self.reading = {**report, "model": "HYPTEC HT", "origin": "hyptec-owner-dashboard",
                                "updated_ms": observed, "fetched_ms": now}
            self.status, self.seen = status, now

    def view(self):
        with self.lock:
            if self.reading is None:
                reason = "session_expired" if self.status == "session_expired" else None
                return {"state": "unavailable", "reason": reason, "reading": None}
            now = self.clock()
            reason = "relay_paused" if now - self.seen > 30_000 else self.status if self.status != "online" else None
            if now - self.reading["updated_ms"] > 125_000 and reason is None:
                reason = "report_too_old"
            reading = dict(self.reading)
            return {"state": "stale" if reason else "live", "reason": reason, "reading": reading}


class Handler(BaseHTTPRequestHandler):
    def __init__(self, *args, relay, key, **kwargs):
        self.relay = relay
        self.key = key
        super().__init__(*args, **kwargs)

    def log_message(self, _format, *_args):
        return

    def respond(self, status, payload=None):
        content = b"" if payload is None else json.dumps(payload, allow_nan=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        if content:
            self.wfile.write(content)

    def do_GET(self):
        if self.path != ROUTE or self.headers.get("Host") != f"127.0.0.1:{PORT}":
            return self.respond(404)
        if not hmac.compare_digest(self.headers.get("X-DashX-Relay", "").encode(), self.key.encode()):
            return self.respond(403)
        return self.respond(200, self.relay.view())

    def do_POST(self):
        if self.path != ROUTE or self.headers.get("Host") != f"127.0.0.1:{PORT}":
            return self.respond(404)
        if not hmac.compare_digest(self.headers.get("X-DashX-Relay", "").encode(), self.key.encode()):
            return self.respond(403)
        if self.headers.get_content_type() != "application/json":
            return self.respond(415)
        try:
            size = int(self.headers["Content-Length"])
            if not 0 < size <= 1024:
                return self.respond(413)
            self.relay.accept(json.loads(self.rfile.read(size)))
        except (ValueError, TypeError):
            return self.respond(400)
        return self.respond(204)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--relay-key-file", required=True, type=Path)
    args = parser.parse_args()
    handler = partial(Handler, relay=Relay(), key=load_relay_key(args.relay_key_file))
    with ThreadingHTTPServer(("127.0.0.1", PORT), handler) as server:
        server.serve_forever()


if __name__ == "__main__":
    main()
