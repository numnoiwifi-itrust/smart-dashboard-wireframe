# Dash X Vehicle Cloud API

## Read the vehicle

`GET /v1/vehicle/status` uses the server's GAC Thailand default. Authorized integration code can request an explicitly registered provider with `?provider=<provider-key>`. The server selects the vehicle from the owner-bound reader configuration.

Send a Firebase ID token in the `Authorization: Bearer <Firebase ID token>` header. The backend checks revocation and compares the authenticated UID with the configured owner. The production Wireframe uses its existing HTTPS connector configuration and remains limited to responses labeled `gac-cloud`.

| Result | Status |
|---|---|
| Missing, invalid or revoked identity | `401` |
| Authenticated identity does not own the configured connection | `403` |
| Explicit provider is unknown | `404` |
| GAC disabled, the service is unconfigured, or the provider failed | `503` |
| A failed read is still within the provider's cooldown | `429` |
| Successful read from a registered provider | `200` |

All responses use `Cache-Control: no-store`. Successful reads can be reused within the server's 60-second provider cooldown. Reused responses retain their original fetch timestamp. There are no account login or vehicle-command routes in this production API.

## Telemetry shape

| Field | Meaning |
|---|---|
| `source` | Server-assigned provider label |
| `model` | Display model, up to 80 characters |
| `soc` | Battery state of charge in percent |
| `range_km`, `odometer_km` | Distance in kilometers |
| `charging` | Charging status as a boolean |
| `battery_temp_c`, `cabin_temp_c` | Temperature in Celsius |
| `pack_voltage_v`, `charge_voltage_v`, `charge_current_a` | Electrical measurements in volts or amps |
| `updated_ms`, `fetched_ms` | Vehicle report time and backend fetch time in Unix milliseconds |
| `tire_{fl,fr,rl,rr}_kpa`, `tire_temp_{fl,fr,rl,rr}_c` | Per-wheel pressure in kPa and temperature in Celsius |
| `doors_locked`, `door_{fl,fr,rl,rr}_open`, `ac_on` | State flags as booleans |

The normalization allowlist in `telemetry.py` defines the numerical bounds and exact field names. Missing or invalid values are JSON `null`. Valid zero and false values are preserved. The reader must verify vehicle ownership, units, and report semantics before passing data to the normalizer.
