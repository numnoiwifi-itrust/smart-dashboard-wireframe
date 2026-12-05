# Vehicle asset standard — Rev.27

- Brand → Model → Asset / Variant; stable IDs, independent from display names.
- SVG viewBox 0 0 600 360 (equivalent to 1200 × 720); transparent background; consistent front three-quarter angle; monochrome stroke, no shading; safe margin 24 units. Use currentColor for light/dark adaptation. Keep all wheels inside canvas.
- Path: assets/vehicles/<brand-id>/<model-id>/front3q-line-mono.svg. Optional side/rear/top and variant overrides use separate files. Store source, rights, model year, review status and revision before production use.
- Resolve exact model + variant asset first, then model asset, body-style fallback, generic car icon. Never label generic art as exact model. Do not infer OBD/BMS/TPMS/12V compatibility from the catalog.
- Initial three model drawings are schematic draft illustrations, not traced or verified manufacturer artwork. Review against authorized reference before release. All other models use generic body-style drawings.
- Priority is editorial rollout order, not verified market-share ranking. Wuling Porta included for project testing. Sealion 6 is PHEV; keep separate from BEV compatibility claims.

## Transparent raster assets — Rev.231

- All embedded vehicle PNGs must use actual pixel transparency (alpha channel or PNG tRNS); opaque white backgrounds are prohibited. For monochrome one-bit line artwork, white samples are transparent and black strokes are preserved without resampling.
- Render monochrome PNGs through alpha masks using the active UI foreground color, with the Luxury Gold skin using its gold line color. Preserve original aspect ratio, placement and silhouette. Do not use mix-blend-mode to simulate vehicle transparency.
- Full-color variants such as HYPTEC HT Gold retain their original artwork and transparent silhouette clipping. SVG fallbacks must use a transparent canvas.
- For new artwork, verify transparency, dimensions and visibility across skins, wallpapers, and light/dark modes before release.
