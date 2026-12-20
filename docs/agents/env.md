# env agent: backyard environment + experimental hills arena (v0.1.11)

## What I built
- **Data-driven environments** (`src/environment/defs.ts`): `EnvironmentDef` holds the soil palette, grass density, colours and heights, hand-placed and scattered props, creatures and backdrop. Two Earth locations: **Backyard** (the default) and **Garden Path**. Use `setEnvironment(id)` to pick one; nothing calls it yet.
- **Flat arena look** (`src/terrain.ts`): a back lawn strip, a worn dirt track, a front lawn strip with a very short fringe, and a front cut-away of soil showing roots, layers, stones and worm burrows. All textures are drawn on canvases in code (`environment/textures.ts`) and tile seamlessly in world space. Scuffs now darken a groove in the track only. Dirt clods fly when a tool scuffs the ground.
- **Swaying grass on the GPU** (`environment/wind.ts`, `plants.ts`): instanced blades, giant blades, clover and flower cards all share wind uniforms. `setWind(direction, strength)` defaults to a gentle breeze. The old code re-placed every blade on the CPU every 5 frames; that is gone.
- **Backyard backdrop** (`environment/backyard.ts`): about 5,000 lawn blades, giant grass tufts, clover, pebbles, a fallen leaf with nibble holes, a crimped bottle cap with an original star logo, a burnt match, and dandelion and daisy cards. Creatures: butterflies, a ladybug walking along the front lip, and dust motes that drift with the wind. Everything sits behind z < −2.2, and the lawn **ends at z = −6.9**, so a band of sky stays visible (sky agent's request). No fence, hills or trees are behind it.
- **Home diorama**: the Home screen now shows the machine on a round patch of backyard on the midnight table, with a grass ring, clover, giant blades at the back, pebbles, a bottle cap, a butterfly and a ladybug. The Workshop keeps its midnight plate.
- **Quality**: `setQuality('low'|'med'|'high')`. `View` maps `detail` to a quality step. Low thins grass to 35% and hides optional props, butterflies and motes.
- **EXPERIMENTAL hills & digging arena** (`environment/hills.ts`, opt-in in Settings → "Experimental: Hills & digging arena", saved in localStorage `cr-exp-hills`):
  - Three handmade, mirror-symmetric maps; one is picked at random per match: **Muddy Hollow**, **Mole Mound** and **Rolling Lawn**. Slopes are 12.5° or less. Every map keeps flat start pads at ±4.6, so spawn is unchanged.
  - The ground is drawn as voxel columns (0.2 blocks): grass-topped blocks, darker soil deeper down, and dark, moist blocks with a darker cut edge where it has been dug.
  - Physics: one Rapier **heightfield per 30-column chunk**, built from smoothed heights so wheels don't jam on block steps. A dig rebuilds only that chunk (plus at most a neighbour).
  - Digging: drill and saw tips that touch the dirt dig, and weapon rays that hit the ground also dig. Craters slump into bowls so no wall is steeper than about 27°, and no column goes more than 0.8 below where it started. Popped blocks fly out as chunks.
  - Hill assist: the approved motors can't climb slopes, so 85% of the downhill pull is cancelled. The rule is the same for both machines.

## Shared-file hooks (all marked `// ── env … ──`)
- `src/view.ts`
  - Imports. `backdrop` and `diorama` fields.
  - `buildEnv` keeps the sky plane and replaces the hills, trees, far plane and rocks with the backdrop. `texTree` is removed.
  - `setMode` gains `'home'`.
  - `render` calls `tickWind`, `setQuality` and the diorama update. In the arena it also calls `terrain.tick(dt)` and `backdrop.update`.
  - The sky agent removed `makeSky`/`back`; I didn't touch those lines. Resolve by keeping their version.
- `src/main.ts`
  - Settings select `data-setting="hills"` and its change handler.
  - `view.setMode(page==='home'?'home':'workshop')`.
- `src/simulation.ts`, 3 tiny hooks:
  - `createTerrain(world)` instead of `new Terrain(world)`.
  - `this.terrain.afterStep(player, enemy, dt)` after the strikes. This is a no-op on the flat arena.
  - The traction-assist height uses `_terrain?.assistHeight(x) ?? 0`. This is always 0 on the flat arena, so behaviour is identical.
- **Wind**: please connect `src/atmosphere/wind.ts` to `setWind()` (and optionally `tickWind`) from `src/environment/wind.ts`.

## Flat arena physics: unchanged
The flat arena uses the same floor box, walls and frictions as before. `tests/environment.test.ts` asserts this, and the existing game tests still pass.

## Tests
`tests/environment.test.ts` is added to `npm test`. It covers:
- flat colliders are identical, and scuffs are capped
- the default match uses the flat arena
- environment defs are complete and keep props inside the sky-band limits
- the wind and quality APIs
- every hill map is symmetric, has flat pads and gentle slopes
- digging changes the physics (checked with a ray) and rebuilds only local chunks
- holes have a depth limit
- full hills matches (tier 1 and 3) finish with no fall-through

## Known issues / limits
- Hills matches with drills often run to the time limit, because the machines dig and grind longer. Ram matches end in about 40–65 s.
- The drawn voxels can differ from the smoothed physics ground by up to half a block. Dug columns never refill. There are no tunnels or overhangs. The AI doesn't plan around hills.
- On the hills arena the ladybug walks at y = 0, so it can float a little over dips.
- In swiftshader the backdrop costs about 1 s per frame, mostly the lawn blades (about 40k triangles). Machines dominate there anyway (about 650 draws). On a real GPU it should be cheap, and the low tier thins it.

## Screenshots (/home/claude/shots/env/)
- Before: `base-home.png`, `base-arena2.png`
- After: `final-home.png`, `final-arena2.png`, `final-hills.png`, `final-hills2.png`
- Earlier iterations: `v3`–`v6`
- Script: `scripts/env-shots.mjs [tag] [--hills-only]`
