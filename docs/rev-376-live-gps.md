# Dash X Rev.376 — Shared live location

- Live GPS watch independent from Smart Routine. Learning remains opt-in; ODO recording requires calibration and consent. All existing location lookups share a recent live fix; Demo Mode retains its prior behavior.
- Home shows actual coordinates and accuracy, opens Google Maps on user action; no fabricated map in Live Mode. Navigation uses live origin. Weather, nearby charging and country lookup retain their existing permissions and APIs. Home displays recorded cost per GPS km only when there are real expense entries.
- Foreground PWA only. GPS does not supply BMS/SOC, charging detection, energy, traffic or ECU odometer. Do not infer vehicle ignition or charging. Automatic charging station detection awaits a real charging event; no simulated event is recorded in Live Mode.
- On Android Box: verify permission, fresh GPS while Routine off, calibrated ODO, speed when stationary/moving, no movement when GPS is lost, search nearby charging, weather/air, country consent, manual Google Maps, and Demo isolation. Browser/device road test remains required.
