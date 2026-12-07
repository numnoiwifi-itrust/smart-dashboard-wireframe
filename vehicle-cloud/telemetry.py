"""Dash X read-only telemetry contract. Inputs must already have verified units."""
import math
from collections.abc import Mapping

NUMERIC = {
    "soc": (0, 100), "range_km": (0, 3000), "odometer_km": (0, 10000000),
    "battery_temp_c": (-50, 100), "pack_voltage_v": (0, 1500),
    "charge_current_a": (-1500, 1500), "charge_voltage_v": (0, 1500),
    "cabin_temp_c": (-50, 100), "updated_ms": (946684800000, 9999999999999),
    **{"tire_"+wheel+"_kpa": (0, 1000) for wheel in ("fl", "fr", "rl", "rr")},
    **{"tire_temp_"+wheel+"_c": (-50, 150) for wheel in ("fl", "fr", "rl", "rr")},
}
BOOLEAN = ("charging", "doors_locked", "door_fl_open", "door_fr_open",
           "door_rl_open", "door_rr_open", "ac_on")

def normalize(raw, fetched_ms, *, source="gac-cloud"):
    if not isinstance(raw, Mapping):
        raise ValueError("Provider must return a mapping")
    out = {"source": source, "fetched_ms": fetched_ms,
           "model": raw["model"][:80] if isinstance(raw.get("model"), str) else None}
    for key, (low, high) in NUMERIC.items():
        v = raw.get(key)
        out[key] = v if type(v) in (int, float) and low <= v <= high and math.isfinite(v) else None
    for key in BOOLEAN:
        v = raw.get(key)
        out[key] = v if type(v) is bool else None
    return out
