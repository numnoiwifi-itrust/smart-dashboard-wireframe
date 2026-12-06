# Dash X — Home Theme Geometry Standard v1.0 (DX-HOME-UI-V1.0)
Source: index.html, Rev.329. Design contract only; does not change existing layout.

## Reference coordinate system
- Car display preview: 1920 × 976 CSS px.
- The OEM control strip is preview-only, excluded from APK and theme files. At default 96 CSS px/in (96/2.54 px/cm), its 1.5 cm height is 56.69 px. Round to 57 px for the reference.
- Theme master (app-only): 1920 × 919 px (x=0, y=0 at top-left). No simulated bezel or OEM strip.
- Top bar: (0,0) 1920 × 70.
- Body: (0,70) 1920 × 796.
- Bottom navigation: (0,866) 1920 × 53.
- Home main content inset: 5 px all sides; content rect (5,75) 1910 × 786.
- Main frame gap / splitter: 5 px. Inner panel padding and card gap: 5 px.
- Reference assumes bezel preview on (app frame border 0); bezel-off preview adds a 1px border. Actual pixel positions can differ with calibration, window resizing, OS display density and rounding.

## Home layouts
Widths use CSS fractional grid tracks after subtracting splitter widths. All panels in this table have y=75 and height=786. Coordinates are app-relative.

| Layout | Panel 1 x/w | Panel 2 x/w | Panel 3 x/w |
|---|---|---|---|
| 30:70 | 5 / 571.5 | 581.5 / 1333.5 | — |
| 30:45:25 | 5 / 570 | 580 / 855 | 1440 / 475 |
| 40:60 | 5 / 762 | 772 / 1143 | — |

Other supported ratios follow the same formula: available width = content width − 5 × (panel count − 1); track width = available width × ratio / sum(ratios). Panel order depends on the selected template. Do not hard-code artwork positions to one split.

## Theme design requirements
- 8 themes: Standard Minimal, Sport, Liquid Glass, Luxury, Carbon, Luxury Gold, Cyber Neon, Arctic White.
- Each theme must support Light, Dark and Auto (follows OS appearance). Accent comes from the theme, not an independent user color selector.
- Theme may change fill, stroke, color, gradient, texture, shadow, and artwork, but not dimensions, split, text position, functional layout or hit targets.
- Preserve original Luxury Gold dark artwork; any new light variant is separate.
- Master artwork: 1920 × 919; use clean background without live values, text, car UI, map, buttons or OEM controls baked in. Use scalable borders and corner-safe graphics rather than a fixed image of all cards. Keep central map area clean.
- Existing 1672 × 941 wallpaper artwork is a legacy 16:9 image size, not this app-frame coordinate system. Do not stretch it to represent exact frame geometry.
- Smartphone uses separate responsive layout; never squeeze the car geometry into portrait.
- Existing responsive resize and template selection stay functional.
- Visual QA required on all eight themes, both light and dark, and each layout. This document records source-derived design targets, not browser-measured screenshot coordinates.

Companion standard: [DX-THEME-UI-V1.0 — Theme Graphic Design Standard](theme-graphic-design-v1.md).
