import math
import re

CORE = {"soc": (0, 100), "odometer_km": (0, 10_000_000), "range_km": (0, 3000)}
DETAILS = {
    "aux_voltage_v": (8, 18), "cabin_temp_c": (-50, 85), "cabin_pm25_ug_m3": (0, 1000),
    "vehicle_lat_deg": (-90, 90), "vehicle_lon_deg": (-180, 180),
    "charging": bool, "plugged_in": bool, "ac_on": bool, "doors_locked": bool, "any_door_open": bool,
}
for index in range(1, 5):
    DETAILS[f"tire_{index}_kpa"] = (0, 600)
    DETAILS[f"tire_temp_{index}_c"] = (-50, 130)
    DETAILS[f"door_{index}_open"] = bool
    DETAILS[f"door_{index}_locked"] = bool


def validated_metrics(metrics, rules):
    if type(metrics) is not dict or metrics.keys() - rules.keys():
        raise ValueError("invalid_metrics")
    for key, value in metrics.items():
        rule = rules[key]
        if rule is bool:
            valid = type(value) is bool
        else:
            low, high = rule
            valid = type(value) in (int, float) and low <= value <= high and math.isfinite(value)
        if not valid:
            raise ValueError("invalid_metric")
    if ("vehicle_lat_deg" in metrics) != ("vehicle_lon_deg" in metrics):
        raise ValueError("incomplete_coordinates")
    return metrics.copy()


def load_relay_key(path):
    value = path.read_text(encoding="ascii").strip()
    if not re.fullmatch(r"[A-Za-z0-9_-]{43,128}", value):
        raise ValueError("invalid_relay_key")
    return value
