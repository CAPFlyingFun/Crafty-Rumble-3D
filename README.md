# Crafty Rumble 3D — local playtest v0.1.2

An original mobile-first, side-view modular vehicle battle game. This is a review build, **not a published game**.

## Run
Requires Node 24 (see lockfile).
```sh
npm ci
npm run dev
npm test
npm run build
npm run test:browser
```
The build produces `dist/index.html`, a self-contained HTML with the bundled Three.js renderer and Rapier WASM physics. Open it directly for an offline playtest. When deployed to HTTPS, the build also has a manifest, service worker and icons; PWA install/offline behavior needs real-device verification. Browser test uses a Linux headless Chromium package; on other platforms adapt the launch configuration to locally installed Chrome.

## Gameplay
- 120-second single-lane battles. Central core destruction wins immediately; at timeout highest retained **fraction of starting structural HP** wins (within 0.1% is a draw). All parts restored and energy refilled after the match.
- Portrait defaults to Auto; landscape defaults to Manual. Manual: hold Forward or Reverse, Tool and Boost; keyboard A/D or arrows, Space, Shift. Camera follows both machines with adaptive orthographic zoom.
- Career uses coins and XP, local save, no real-money gate. A defeat still gives XP and coins. Sandbox provides unlimited unlocked parts and does not pay rewards or change career blueprints.
- Fixed chassis replaces existing slots by tapping the 3D mesh. Free builds use a 9×6×3 internal snap grid, with a central core and face-connected component network. Select a part and tap an exposed face, or drag a part up from the tray under the 3D view (it snaps to the nearest open face within reach; on touch the aim point sits just above the finger). Attach, Move, Remove, Replace and Orbit are separate tools. Move permits dragging an existing part to a new face, or tapping a source and then a destination. Green ghost = allowed; red = invalid. Remove and Move reject disconnected designs. Drag empty scene space to orbit; pinch or +/- to zoom. Starter inventory includes a drill: choose Tool → Twist drill, tap the toothpick ram in Fixed chassis to replace it.
- Actual scene uses Three.js, actual Rapier dynamic compound rigid bodies and constrained x/y translation + rotation about z. Separate physical debris is created when non-core blocks reach zero HP or disconnect from core.
- Terrain uses independently deformable height columns with actual updated colliders and instanced grass; drill/saw tips remove dirt when contacting terrain. No general 3D volumetric carving yet. Distant trees use procedural textured billboards; nearby grass and rocks use instancing. Rendered terrain surface is not yet fully smoothed.

## Source map
- `src/catalog.ts`: parts, starter build, validation, economy, unlocks, saved state, outcome.
- `src/editor.ts`: 3D raycast to snap-cell faces, validated direct attachment, move/replace/remove, preview ghost, pointer and pinch gestures.
- `src/parts.ts`: original procedural model definitions shared with the export script.
- `src/simulation.ts`: physics, attack contacts, energy, AI, core damage, debris, 120-second clock.
- `src/terrain.ts`: deformable surface columns / collider update and grass instances.
- `src/view.ts`: scene renderer, camera, adaptive quality, hybrid environment.
- `src/main.ts`, `src/style.css`: responsive UI and local storage.
- `public/assets/parts/`: 16 GLB models exported directly from the procedural geometry. Their local model scale is normalized to a 1-unit part cell; runtime uses 0.56 physics units per cell, nominally 1 cm in the Micro concept. This is not a calibrated physical mass/length scale.
- `public/assets/catalog.json`: component catalog for future GLB-loading integration; currently runtime creates its meshes from those shared source definitions.
- `public/assets/textures/`: original procedural material PNGs and transparent grass art for future integration. The active prototype uses a procedural dirt texture, simple materials, geometry detail and a procedural billboard tree; the PNG texture pack is not all integrated.
- `scripts/export-parts.ts`: regenerate assets with `node --import tsx scripts/export-parts.ts`.
- `tests/game.test.ts` / `scripts/browser-test.mjs`: headless simulation and browser checks.

## Deliberate prototype limits / next milestone
- Velocity-assisted drive across a compound wheel collider body; independent suspension, articulated wheel joints, true motors, axle/gear transmission and steering not yet implemented.
- Direct 3D interaction uses an internal grid for snapping; one-cell footprints and axis-aligned cell placement. Individual part rotations, arbitrary transforms and hinges are not yet implemented. Fixed chassis is a slot layout, not a separate rigid manufactured shell.
- Tool damage is approximated by tip/part proximity, not precise drill surface geometry. Mechanical contact is not calibrated. Gear and axle are structural adapters for now.
- Dirt destruction is a deformable height-column prototype rather than a full voxel volume. Need chunk meshing, editable 3D volume, smoother collision surfaces, richer effects, optimised distant billboards and mobile GPU profiling.
- Micro only. Size progression, other fuel types, expedition/salvage maps, pilots and space are future work.
- Core damage, detached parts and economy work; balance values are provisional. Initial symmetric vehicles may not be evenly matched due to slope and pose, and wins are not guaranteed.
- User review before any push. CI checks build and simulation only; no production publishing is enabled.
