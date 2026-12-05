# Global UI Standard: Smooth Animation
Smart Dashboard | Approved design requirement | Wireframe baseline: UI Rev.217
Date: 2026-12-05

## Scope
Applies to all dynamic numeric telemetry and visual indicators across the in-car and smartphone wireframes, every page, layout, skin, theme, and locale. This is a design specification, not a production implementation. Preserve existing layout, card dimensions, typography, spacing and navigation.

## Motion tokens
| Metric | Transition duration |
|---|---:|
| Battery SOC and circular gauge | 1000 ms |
| Charging cost, cumulative kWh | 800 ms |
| Charging power (kW) | 500 ms |
| Remaining range (km) | 800 ms |
| Vehicle speed | 150–250 ms (wireframe demo only; production speed must not be misleading or delayed) |
| ODO / Today | 500 ms |
| Battery temperature | 800 ms |
| 12V voltage | 500 ms |
| Other noncritical numeric metrics | 500–800 ms |

## Behavior
- Interpolate from the currently displayed value toward the latest valid target; ease-out, monotonic, no overshoot, no flashing or artificial bouncing. If a new target arrives mid-animation, retarget from the current displayed value. Do not queue old readings.
- Maintain fixed numeric alignment (tabular numerals) and existing locale-specific units and precision. No card movement or text reflow.
- Keep the battery ring, progress bars and associated numeric values synchronized. Preserve current gauge direction and geometry.
- Charging timer follows elapsed time, displays HH:MM:SS, starts/stops with session state, and is not interpolated. Session totals and stored records always use actual readings, not intermediate animated values.
- Initial load, explicit reset, stale/disconnected state, safety alerts, charge-complete state and critical warnings update immediately. Never fabricate readings while disconnected. Keep animation independent from actual data and calculations.
- Respect reduced-motion preferences; use immediate value changes when reduced motion is enabled.
- Wireframe simulation may use demonstration values clearly identified as simulated. No claims of real telemetry or hardware integration.

## Acceptance checks
1. Rising and falling values animate smoothly, end at exact targets and preserve precision.
2. Rapid updates do not cause flicker, jumping, queued transitions or layout shifts.
3. SOC ring and text remain synchronized across layouts and themes.
4. Timer, resets, alerts and session records stay accurate.
5. Phone and car layouts remain unchanged; reduced motion and stale-data states are checked.
6. Existing functionality of Rev.217 remains intact.

## Status
Approved design standard; implementation and visual validation in a subsequent wireframe revision remain pending. Native Android/production development is out of scope.
