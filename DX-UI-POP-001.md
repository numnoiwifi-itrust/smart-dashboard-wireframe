# DX-UI-POP-001 — Update 03
Parent: DX-DISPLAY-UI-V1.0 | 6 December 2026 | Wireframe Rev.361

## Geometry lock
- Reference Popup: 953 × 480 CSS px; responsive fit for smaller displays.
- Side cards: 244 × 50 px, five per side; footer: six 148 × 75 px cards in one row.
- TPMS: four 110 × 80 px reference areas, no visible border or fill.
- Top-view vehicle: maximum 176 × 320 px; transparent background, centered, front faces up, retain aspect ratio. Use the supplied photo for the white HYPTEC HT demo; other vehicles retain the schematic until corresponding assets exist.
- Reference wheel-axle anchors for this image: 22% front, 81% rear, both sides symmetric. Recalibrate for different vehicle assets. Maintain wheel labels, pressure and temperature.
- Borders 1 px, corner radius 8 px reference, inner padding 9 px; vertical gaps 5–12 px, footer gaps 4–8 px.
- Increase baseline icon size from 18 to 22 CSS px; labels from .78em to .90em, data values from 1em to 1.15em. Responsive reductions allowed to avoid clipping.

## Data and styling
Centered heading and model/color/ID subtitle, close button top right, no logo top left. Left: HV SOH, HV temperature, HV voltage, 12V voltage, 12V SOH. Right: doors, windows, hood, tailgate, sunroof. Bottom: lock, cabin temperature, air conditioning, charging, gear, vehicle status. Unavailable = —; no HV current/power.
Keep transparent UI backgrounds (alpha 0), including cards and TPMS, with an independent 953 × 480 wallpaper layer; theme controls color, materials, borders and graphics. All themes share geometry; Light/Dark according to theme. Single screen in car; responsive smartphone. Do not bake UI into wallpaper.
Source verification is not browser/device acceptance: exact bounding boxes, contrast, axle alignment, wallpaper separation and actual theme rendering must be verified before Native APK lock.
