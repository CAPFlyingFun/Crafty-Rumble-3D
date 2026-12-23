# Agent: parts — household construction parts (v0.1.11)

## What I built
- **22 new everyday-object parts** (`HOUSEHOLD` in `src/catalog.ts`), each with a clear strength *and* weakness:
  - Frame: Popsicle-stick crib, Rubber-band bundle (+30% bond strength around it), Toy brick (strongest hold),
    Cork block, Eraser block, Sponge bumper (−65% crash dmg, weapons not reduced), Spring block (bouncy + soaks 35%).
  - Armor: Cardboard armor (15%), Coin-mail plate (40%, heavy), Tin-can bulwark (45%, very heavy).
  - Wheels: Button (r .52, fast, slippery, low clearance), Thread spool (wide), Small / Large rubber tire,
    Jar lid (r .90, fastest, slippery). Treads: Toy tank tread (chains into one long track), Heavy tank tread.
  - Power: AA pack (32), 9V (80), Fuel bottle (150, heavy + fragile), Wind-up motor (drives with NO energy, weak),
    Toy-car engine (power 58, burns +0.4 energy/s while driving).
- **New optional Part fields**: `drive`, `selfPowered`, `energyUse`, `absorb`, `bounce`, `bondBonus` (+ `hold` via `p()`).
  Helpers `isMotor()` / `isBattery()`; `wheel()` also accepts `drive`. `UNLOCK_TROPHIES` = {1:0,2:100,3:250,4:450,5:700}.
- **Models** (`src/household.ts`): original procedural models + shared canvas textures (cork, sponge, corrugated,
  coin face, eraser sleeve, can label). Textures are skipped in Node.
- **`src/partkit.ts`** — model toolkit used by `createPart()` for ALL parts:
  - each part type is built once, then **merged per material** and **cloned** (clones share geometry/materials).
    Sugar cube 61 meshes → 3; every part ≤ 16 meshes. Named groups (drill/saw `rotor`, spinners) are kept, merged inside.
  - tiny animations: `spinner()` groups (motor pinion gear, wind-up key + gear, engine flywheel) and pulsing `ledMat()`
    (battery / AA / 9V LEDs). `tickPartAnimations(now)` — one call per frame, wired in `view.ts render()`.
- **Wheel sizes** (`HOUSEHOLD_WHEELS`, spread into `WHEELS`). Spacing rule (`wheelTouch` in `editor.ts`) is now
  size-aware: two wheels in one row may not be closer than radiusA + radiusB (caps/tires behave exactly as before:
  side-by-side refused, diagonal ok). **Big wheels** (radius > `BIG_WHEEL` 0.7: jar lid, large tire) also need the
  8 cells around them in their row empty. Ground clearance = radius − 0.5 cell; big wheels lift the chassis.
  `Rover` spawns the machine higher only when a low/big wheel would otherwise start inside the floor (starter unchanged).
- **Size classes** (`src/sizeclass.ts`): Micro (10 parts, 5×4×3 grid, bulky parts banned), Small (= today's FIELD,
  no new limit → every save valid), Medium playable since v0.1.31 (same real-size parts, bigger grid); Large / Monster defined (budgets, grids,
  trophies 1200/2500/4500) with `comingSoon: true`. API: `validateClass`, `classPlayable`, `partAllowed`, `smallestClass`.

## Physics hooks added in `src/simulation.ts` (all in `// ── parts` blocks)
- drive(): motors = any part with Power; batteries = any part with energyCap; wind-up motors run without energy;
  engines add `energyUse` drain. STARTER behaviour is identical.
- Rover: collider restitution from `bounce`; spawn height for big/low wheels.
- buildBonds(): `bondBonus` from rubber bands (bond touches the band or a neighbour of it; capped at +100%).
- crashes(): `absorb` reduces crash HP damage and bond shake on that part (weapon hits unaffected).

## Files touched
New: `src/household.ts`, `src/partkit.ts`, `src/sizeclass.ts`, `tests/parts.test.ts`, this doc.
Shared (marked blocks): `src/catalog.ts` (PartId union, Part fields, Extra type, HOUSEHOLD section, HOLD `??=`, wheel(), ready()),
`src/parts.ts` (imports, WHEELS spread, BUILD spread, motor gear, battery LED, createPart → partTemplate),
`src/simulation.ts` (above), `src/editor.ts` (wheelTouch rewrite + import), `src/view.ts` (1 line: tickPartAnimations),
`src/main.ts` (TROPHY_NEED = UNLOCK_TROPHIES + import), `package.json` (test script).

## For the lead to wire / decide
- **Merge order with weapons**: both of us add to the `PartId` union, `Extra`, and `BUILD`. My ids come in via
  `| HouseholdId` and `...HOUSEHOLD_BUILD`, so conflicts should be one-liners.
- **Size class UI**: nothing in main.ts picks a class yet. Suggested: a Micro/Small toggle in the Workshop that runs
  `validateClass(cells, cls)` before Test drive / Rumble; Medium+ shown locked "Coming soon".
- **Trophy tiers 4–5** need the ai/progression agent's Trophy Road to show them (I only extended TROPHY_NEED).
- **Frame tab is long** (5 old + 10 new). An "Armor" tab (cardarmor/coin/tin/can) would help — UI agent's call.
- Existing saves: new parts start at 0 owned (buy in Shop); nothing removed or renamed.
- The rival paint rule recolours red-ish wheel materials blue, so button/lid wheels also turn blue on rivals (intended).

## Known issues
- Button wheel's low clearance makes it slower than its top speed suggests (blocks scrape) — intended weakness, tunable.
- Tread units are chassis colliders (like the old mini track): they only push on their own when the machine has no round wheels.
- Fuel bottle has no explosion on destruction (weapons/fx territory).

## Screenshots (`/home/claude/shots/parts/`)
`workshop-machine.png` (jar-lid machine built from new parts), `gallery.png` / `gallery-zoom.png` (every new part on one rig),
`tab-Frame.png` `tab-Drive.png` `tab-Power.png` (category tabs), `battle.png` `battle2.png` `battle-932.png` (in the arena).
