# DX-THEME-UI-V1.0 — Theme Graphic Design Standard
Status: Approved by project owner, 6 December 2026.
Reference: existing Luxury Gold source, Rev.333. Apply together with [DX-HOME-UI-V1.0](home-theme-geometry-v1.md).

## Geometry lock
- Use current functional Wireframe as master; no additions, removals, movement, or resizing of live UI, fonts, icons, logos, controls or hit targets.
- Reference artwork 1920 × 919 CSS px, excludes OEM strip. Keep all existing split ratios, responsive behavior and separate smartphone layout.
- Light and Dark use identical layout and artwork coordinates. Paint only; no global automatic color inversion for a new theme.
- Preserve original Luxury Gold Dark and all unrelated themes.

## Graphic design
Use Luxury Gold techniques, not its color palette. Each theme has its own identity.
- Wallpaper: realistic material, metallic reflections, soft shadows, tapered/fading graphic tips. Keep map region uncluttered; no baked live text, values, vehicles, map or controls.
- Icons: preserve shapes and dimensions, high contrast, coherent material/lighting; preserve semantic status colors and third-party brand colors.
- Cards: use existing borders and radius, paint-only specular highlights and inner/outer shadows. Avoid changes to border widths or layout.
- Menus: clear normal, selected, pressed, focus, disabled states; selected button has coherent depth and material without changing geometry.
- Logo: preserve original aspect and outline, subtle raised metallic surface and reflections.
- Text: primary/secondary/numeric/accent tokens; readable day/night, target WCAG AA contrast where applicable. Preserve warning/error/success meaning.
- Gauges/charts: depth and materials without changing live data, chart geometry or semantics.
- Apply across pages, popups and navigation with separate Light/Dark tokens. Auto follows system appearance.

## Review and delivery
1. Show Light/Dark examples based on current UI before implementation/commit.
2. Owner approval required for theme design. 
3. Deliver artwork, theme tokens and assets separately. No static image in place of functional UI.
4. Verify geometry using browser-measured bounding boxes at same viewport, locale, template and data for both modes. Verify all layouts, mobile, text legibility, status colors, map and interactions. Record limitations honestly.
5. Commit after approval; report deployment and validation separately.

## Sport Performance — approved design
Black/graphite/red (Dark) and pearl/silver/red (Light). Red metallic active menu and SOC ring, subtle chrome icons/logo, brushed metal edge graphics with fading red highlights. Approved visual examples are mockups, not browser screenshots. Rev.334 uses recreated scalable SVG wallpaper rather than the original PNG because the connector cannot transfer local binary files. Exact visual equivalence and runtime geometry are pending browser QA.
