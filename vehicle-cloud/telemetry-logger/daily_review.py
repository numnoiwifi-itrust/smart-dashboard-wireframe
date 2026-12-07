"""Create field coverage, gap summaries and recoverable snapshots of both stores."""

import argparse
from contextlib import closing
from datetime import date, datetime, timedelta
import json
import os
from pathlib import Path
import sqlite3
import tempfile

from logger import BANGKOK


def atomic_json(target, document):
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=target.parent,
                                     suffix=".partial", delete=False) as handle:
        temporary = Path(handle.name)
        json.dump(document, handle, ensure_ascii=False, indent=2)
        handle.write("\n")
    try:
        os.replace(temporary, target)
    finally:
        temporary.unlink(missing_ok=True)


def snapshot(source, target):
    if not source.exists() or target.exists():
        return
    with tempfile.NamedTemporaryFile(dir=target.parent, suffix=".partial", delete=False) as handle:
        temporary = Path(handle.name)
    try:
        with closing(sqlite3.connect(source.as_uri()+"?mode=ro", uri=True)) as original:
            with closing(sqlite3.connect(temporary)) as copy:
                original.backup(copy)
                if copy.execute("PRAGMA quick_check").fetchone() != ("ok",):
                    raise OSError("backup_integrity_check")
        os.replace(temporary, target)
    finally:
        temporary.unlink(missing_ok=True)


def epoch(day):
    return int(datetime.combine(day, datetime.min.time(), tzinfo=BANGKOK).timestamp()*1000)


def watchdog_gaps(path, low, high):
    if not path.exists():
        return []
    types = {"PROCESS_GAP":("process",True), "PROCESS_RESTARTED":("process",False),
             "SOURCE_GAP":("source",True), "SOURCE_RECOVERED":("source",False)}
    opened, gaps = {}, []
    with path.open(encoding="utf-8") as file:
        for line in file:
            chunks = line.split()
            if len(chunks) != 3 or chunks[2] not in types:
                continue
            time_text, name, kind = chunks
            try:
                instant = int(datetime.fromisoformat(time_text).timestamp()*1000)
            except ValueError:
                continue
            if instant >= high:
                continue
            group, opening = types[kind]
            key = (name,group)
            if opening:
                opened.setdefault(key,instant)
            elif key in opened:
                since = opened.pop(key)
                if instant >= low:
                    gaps.append({"source":name,"start_ms":since,"end_ms":instant,"reason":group+"_gap"})
    gaps.extend({"source":name,"start_ms":since,"end_ms":None,"reason":group+"_gap"}
                for (name,group),since in opened.items())
    return gaps


def read_day(normalized, raw, day):
    low, high = epoch(day), epoch(day+timedelta(days=1))
    record = {"day_bangkok":day.isoformat(), "normalized_reports":0, "raw_reports":0,
              "first_normalized_report_ms":None, "last_normalized_report_ms":None,
              "new_raw_field_paths":[], "gaps":[]}
    if normalized.exists():
        with closing(sqlite3.connect(normalized.as_uri()+"?mode=ro", uri=True)) as db:
            count, first, last = db.execute("""SELECT count(*),min(vehicle_report_ms),max(vehicle_report_ms)
              FROM samples WHERE logger_observed_ms>=? AND logger_observed_ms<?""",(low,high)).fetchone()
            record.update(normalized_reports=count, first_normalized_report_ms=first, last_normalized_report_ms=last)
            opened = {}
            for source, kind, ms, reason in db.execute("""SELECT source,kind,observed_ms,reason FROM events
               WHERE observed_ms<? AND kind IN ('gap','recovered') ORDER BY id""",(high,)):
                if kind == "gap":
                    opened[source] = (ms,reason)
                elif source in opened:
                    since, cause = opened.pop(source)
                    if ms >= low:
                        record["gaps"].append({"source":source,"start_ms":since,"end_ms":ms,"reason":cause})
            record["gaps"].extend({"source":source,"start_ms":since,"end_ms":None,"reason":cause}
                                  for source,(since,cause) in opened.items())
    if raw.exists():
        with closing(sqlite3.connect(raw.as_uri()+"?mode=ro", uri=True)) as db:
            record["raw_reports"] = db.execute("SELECT count(*) FROM reports WHERE received_ms>=? AND received_ms<?",
                                               (low,high)).fetchone()[0]
            record["new_raw_field_paths"] = [{"path":path,"type":kind} for path,kind in db.execute(
                "SELECT path,data_type FROM fields WHERE first_seen_ms>=? AND first_seen_ms<? ORDER BY path",(low,high))]
    record["gaps"].extend(watchdog_gaps(raw.parent.parent/"watchdog.log",low,high))
    return record


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--base",required=True,type=Path)
    parser.add_argument("--day",type=date.fromisoformat)
    parser.add_argument("--backup",action="store_true")
    args=parser.parse_args()
    base=args.base.resolve()
    day=args.day or datetime.now(BANGKOK).date()
    normalized=base/"archive"/"telemetry.sqlite3"
    raw=base/"raw-archive"/"raw.sqlite3"
    output=base/"daily"
    output.mkdir(exist_ok=True)
    atomic_json(output/f"{day}.json",read_day(normalized,raw,day))
    if args.backup:
        backups=base/"recovery"
        backups.mkdir(exist_ok=True)
        snapshot(normalized,backups/f"normalized-{day}.sqlite3")
        snapshot(raw,backups/f"raw-{day}.sqlite3")


if __name__=="__main__":
    main()
