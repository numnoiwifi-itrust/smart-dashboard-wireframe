import unittest
from telemetry import normalize

class TestTelemetry(unittest.TestCase):
    def test_missing_is_not_demo(self):
        x = normalize({}, 1700000000000)
        for key in ("soc", "odometer_km", "tire_fl_kpa", "charging", "updated_ms"):
            self.assertIsNone(x[key])
    def test_valid_zero_and_false(self):
        x = normalize({"soc": 0, "charging": False, "tire_fl_kpa": 250}, 1700000000000)
        self.assertEqual(x["soc"], 0)
        self.assertIs(x["charging"], False)
        self.assertEqual(x["tire_fl_kpa"], 250)
    def test_invalid_and_private_fields(self):
        x = normalize({"soc": 101, "range_km": True, "tire_fl_kpa": "250",
                       "charging": 1, "updated_ms": 1234, "token": "synthetic",
                       "battery_temp_c": float("nan")}, 1700000000000)
        for key in ("soc", "range_km", "tire_fl_kpa", "charging", "updated_ms", "battery_temp_c"):
            self.assertIsNone(x[key])
        self.assertNotIn("token", x)
    def test_unknown_payload(self):
        with self.assertRaises(ValueError):
            normalize([], 1700000000000)

if __name__ == "__main__":
    unittest.main()
