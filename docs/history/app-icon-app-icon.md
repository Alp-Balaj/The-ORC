# app-icon (lead: app-icon)

New app icon: dark rounded tile + the owner's orc glyph in the accent color (default #6fae3a).

## Brief
- **Conventions seen** (Mobbin app-icon screens): one bold glyph centered on a rounded tile, strong silhouette, dark/light/color variants of the same mark.
  [stoic.](https://mobbin.com/screens/542660f7-72ae-4047-88bc-4d503185a6df), [Slack](https://mobbin.com/screens/a02be250-9104-45b1-b50c-5a18496b182f), [Partiful](https://mobbin.com/screens/f8d64533-c620-49a4-804e-f17a1dc80e6b), [Phantom](https://mobbin.com/screens/ab1b36b0-9f99-4449-882b-59561c26c0c4), [Savee](https://mobbin.com/screens/46139262-80c2-424e-80e4-0b0dec1bcdbe), [Trainline](https://mobbin.com/screens/6a4c26ac-2120-4da3-b42a-5fa0231521bf). Dev tools (Linear, Raycast, Warp; from memory) use a near-black tile with one bright mark.
- **Best ones**: Phantom/Savee keep the glyph simple and the tile neutral so the mark carries identity and recoloring is cheap.
- **Direction**: near-black green-tinted tile (subtle vertical gradient), crowned orc glyph in accent green: the crown is the coordinator, horns/jaw the orc. No outlines/glow/gradients on the glyph so it stays recolorable.
- **Small sizes**: for <=32px the glyph is scaled up (0.54 vs 0.46, `data-small` on `#orc-icon`); verified legible at 16px.

## Accent tinting
Icon is no longer one flat color. `make-icons.mjs` also writes `build/icon-glyph.png` (white glyph mask, alpha only) and `build/icon-tile.png` (tile only). `src/main/icon-color.ts` tints the glyph by alpha and composites it over the tile in premultiplied BGRA (transparent corners stay 0,0,0,0; see icon-glyph-only-lead.md). Not run in Electron by me (no windowed run).

## Regenerate
`node build/make-icons.mjs` (no deps, ~30s). Outputs: `icon.png` (512), `icons/<n>x<n>.png` (16,24,32,48,64,128,256,512,1024), `icon.ico` (16-256), `icon.icns` (PNG-based, 16-1024), layer PNGs. Linux: `.desktop` uses `build/icon.png`; `icons/` follows the hicolor size set if an installer wants to copy them.

## Revision 2: "The-ORC = orchestrator" + Warcraft-orc hint
Owner glyph kept (crowned chief) and evolved inside the same single-color glyph layer (still the only accent-tinted part):
- **Tusks**: two separate upward-curving tusk slivers flanking the jaw (`tusk-l/r`) = fantasy-orc cue (with the existing heavy slit brow, horns and braided beard).
- **The team**: three diamond nodes in a row under the chief (`node-c/l/r`, `data-detail`) = leader over a team. Dropped at <=32px (small variant keeps tusks, larger glyph).
- Glyph scale 0.44 / offset (36,14) to fit the taller composition. No Horde emblem, logo, characters or art-style tracing; only generic tusks/brow/horns.
Regenerate unchanged: `node build/make-icons.mjs`.
