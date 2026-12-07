"""Inspect and restart local VTL workers without restarting the Relay or the PWA."""

import argparse
from contextlib import closing
from datetime import datetime, timedelta
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import time

from daily_review import atomic_json, read_day, snapshot
from logger import BANGKOK, now_ms

START = datetime.fromisoformat("2026-12-08T00:00:00+07:00")
STOP = datetime.fromisoformat("2026-12-15T00:00:00+07:00")
POWERSHELL = Path(os.environ["WINDIR"]) / "System32/WindowsPowerShell/v1.0/powershell.exe"


def observed_pid(marker, script):
    try:
        pid = int(marker.read_text(encoding="ascii").strip())
    except (OSError, ValueError):
        return False
    if not 0 < pid < 2**31:
        return False
    inspected = subprocess.run(
        [POWERSHELL, "-NoProfile", "-NonInteractive", "-Command",
         f"(Get-CimInstance -ClassName Win32_Process -Filter 'ProcessId={pid}').CommandLine"],
        capture_output=True, text=True, timeout=8, creationflags=subprocess.CREATE_NO_WINDOW)
    return inspected.returncode == 0 and str(script.resolve()).casefold() in inspected.stdout.casefold()


def protected(base, name, marker_name, script, arguments, event):
    marker = base / marker_name
    if observed_pid(marker, script):
        return "running"
    event(name, "PROCESS_GAP")
    with (base / f"{name}-watchdog.log").open("ab") as stream:
        process = subprocess.Popen([sys.executable, "-B", script, *map(str, arguments)],
                                   stdout=stream, stderr=stream, stdin=subprocess.DEVNULL,
                                   creationflags=subprocess.CREATE_NO_WINDOW | subprocess.DETACHED_PROCESS)
    time.sleep(0.4)
    if process.poll() is not None:
        event(name, "RESTART_FAILED")
        return "failed"
    marker.write_text(str(process.pid), encoding="ascii")
    event(name, "PROCESS_RESTARTED")
    return "restarted"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", required=True, type=Path)
    args = parser.parse_args()
    base = args.base.resolve(strict=True)
    now = datetime.now(BANGKOK)
    normalized_dir = base / "archive"
    raw_dir = base / "raw-archive"
    normalized = normalized_dir / "telemetry.sqlite3"
    raw = raw_dir / "raw.sqlite3"
    release = base / "published-pwa.json"
    def event(name, value):
        with (base / "watchdog.log").open("a", encoding="utf-8") as logfile:
            logfile.write(f"{now.isoformat()} {name} {value}\n")
    if now < STOP:
        normal_status = protected(base, "normalized", "logger.pid", base/"runtime-v1.0"/"logger.py", [
            "--data-dir", normalized_dir, "--profile", "phase10",
            "--pwa-release-file", release, "--start-at", START.isoformat(), "--stop-at", STOP.isoformat()
        ], event)
        raw_runtime = base/"raw-runtime-v1.0"
        raw_status = protected(base, "raw", "raw.pid", raw_runtime/"raw_archive.py", [
            "--data-dir", raw_dir, "--relay-marker", release, "--key-file", raw_runtime/"local-raw.key",
            "--start-ms", int(START.timestamp()*1000), "--stop-ms", int(STOP.timestamp()*1000)
        ], event)
        pulse = raw_dir/"raw.pulse"
        if pulse.exists() and time.time()-pulse.stat().st_mtime > 90:
            event("raw", "HEARTBEAT_STALE")
            raw_status = "heartbeat_stale"
    else:
        normal_status = raw_status = "window_ended"

    status_path = base/"watchdog-status.json"
    try:
        previous = json.loads(status_path.read_text(encoding="utf-8")).get("raw_source")
    except (OSError, ValueError):
        previous = None
    source_state = "waiting"
    if START <= now < STOP and raw.exists():
        with closing(sqlite3.connect(raw.as_uri()+"?mode=ro",uri=True,timeout=5)) as db:
            last = db.execute("SELECT MAX(received_ms) FROM reports").fetchone()[0]
        elapsed = now_ms()-(last if last is not None else int(START.timestamp()*1000))
        source_state = "gap" if elapsed >= 180000 else "recent_or_starting"
        if source_state == "gap" and previous != "gap":
            event("raw", "SOURCE_GAP")
        elif previous == "gap" and source_state != "gap":
            event("raw", "SOURCE_RECOVERED")
    atomic_json(status_path,dict(checked_at=now.isoformat(), normalized=normal_status, raw=raw_status,
                                 raw_source=source_state))

    summaries, backups = base/"daily", base/"recovery"
    summaries.mkdir(exist_ok=True)
    backups.mkdir(exist_ok=True)
    if now >= START:
        current = min(now.date(), STOP.date()-timedelta(days=1))
        atomic_json(summaries/f"{current}.json", read_day(normalized,raw,current))
    day = START.date()
    last_closed = min(now.date(), STOP.date())-timedelta(days=1)
    while day <= last_closed:
        raw_target, normal_target = backups/f"raw-{day}.sqlite3", backups/f"normalized-{day}.sqlite3"
        if not raw_target.exists() or not normal_target.exists():
            snapshot(raw,raw_target)
            snapshot(normalized,normal_target)
            atomic_json(summaries/f"{day}.json",read_day(normalized,raw,day))
        day += timedelta(days=1)


if __name__ == "__main__":
    main()
