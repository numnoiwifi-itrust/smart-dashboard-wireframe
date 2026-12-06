# DX-NAV-UI-V1.0 — Universal Bottom Navigation Standard

Status: Approved by project owner, 6 December 2026.
Effective: Dash X Rev.343.
Related standards: [DX-HOME-UI-V1.0](home-theme-geometry-v1.md) and [DX-THEME-UI-V1.0](theme-graphic-design-v1.md).

## Mandatory rules
1. Applies to all user-facing themes, including Standard Minimal, Sport, Liquid Glass, Luxury, Carbon, Luxury Gold, Cyber Neon, Arctic White, and future themes. Admin preview excluded.
2. Bottom navigation UI is transparent (zero background alpha) over an independent theme-owned opaque backing layer. Main content wallpaper must not bleed through the bottom navigation; the backing may contain theme-specific bar artwork, subject to legibility.
3. The backing is page-independent: Home, Trip, Battery Health, Charging, Expense, Service/Renewal, Media, Apps and Settings share the same paint rule at a given theme, appearance and viewport.
4. Preserve existing geometry, hit areas, responsive behavior, fonts, icons and button states. Active/hover/focus/disabled states remain theme-specific. Do not apply overall opacity to text or icons.
5. Use the current non-Home Sport bar as the readability reference. Keep bright body-wallpaper graphics out of the bottom bar. Use the original dedicated Luxury Gold bottom-strip SVG and preserve its gold palette, effects and Dark-only lock.
6. Theme designers set --dx343-nav-base (opaque backing color), --dx343-nav-art (optional dedicated bar artwork) and --dx343-nav-shadow (optional edge finish); do not introduce page-dependent nav backgrounds. Provide readable day/night contrast (target WCAG AA where applicable).
7. Top bar and main wallpaper artwork are not changed by this standard. Do not bake live UI into artwork.

## Acceptance checks
At identical viewport, theme, appearance, language and text scale, switch Home / Trip / Battery / Charging / Expense / Service / Media / Apps / Settings. The navigation backing, position and dimensions must remain constant, except selected menu and intentional state changes. Verify that body graphics do not enter the bottom bar. Verify all eight themes, both supported appearances (Luxury Gold Dark only), standard and ultra-wide car view, fullscreen and smartphone view. Inspect icon/text contrast and Gold strip continuity in a real browser and in-car display.

## Rev.343 implementation
Shared isolated #nav::before backing layer; main nav background remains transparent. Existing Luxury Gold bottom artwork reused unchanged. Existing geometry rules and JavaScript behavior unchanged except revision label. Source/syntax checked; browser visual QA, actual in-car verification and Pages deployment verification remain outstanding.
