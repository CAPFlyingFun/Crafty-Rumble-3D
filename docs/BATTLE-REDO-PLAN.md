# Crafty Rumble 3D — Battle redo plan (v0.1.7)

Approved by Joshua, Dec 19 2026. Live game is v0.1.6 (main). This work lands on `work-branch` as **v0.1.7**.

## Why
Playtests on v0.1.5/v0.1.6 showed:
- Machines still "float" and ride up onto each other. Cause: driving is fake — `Rover.drive()` sets the
  body's linear velocity directly every frame, so two machines both force full speed into each other and
  one gets shoved up and over.
- The stepped height-column ground tips machines over.
- A battery broke off but "health" stayed 100% — the HUD's main bar only shows the **core**; whole-machine
  damage is on a thin bar that's easy to miss.
- Parts only have HP; there are no attack/power/grip/defense stats.
- Workshop part cards: 2-line names push the "×2 · LV 1" line out of the card; top row clips when scrolled.

## What stays (do NOT rewrite)
- The UI shell and screens (`src/main.ts` Home/Workshop/Battle/Results/Shop, `src/style.css`), economy
  (coins, gems, trophies, chests, commanders), save format, Workshop editor (`src/editor.ts`).
- Part models (`src/parts.ts`) and per-part collision shapes (`src/collision.ts`), tool damage rays (`TOOLS`).
- Battles stay side-view: bodies move in x/y and rotate around z only.

## The redo

### 1. Flat test arena
- One flat, solid ground collider and a simple flat ground mesh (keep the dirt look). No steps, no hills.
- No rocks or tall grass between the camera and the machines (a few short grass tufts behind them are fine).
- Arena walls/limits at both ends so machines can't drive off.
- Hills and TCS voxel digging come back later, after battles feel right.

### 2. Real driving (wheels push the machine)
- Each round wheel (`WHEELS` in parts.ts: cap, tire) is its own dynamic rigid body, joined to the chassis
  body with a revolute joint whose axle is z. The joint motor spins the wheel; wheel friction with the
  ground moves the machine. **No direct setLinvel on the chassis for driving.**
- Tracks (`track`) can stay part of the chassis with high friction, or become wheels — agent's choice, keep it simple.
- Motor output comes from the machine's Motors (Power) and Wheels (Grip, Top speed); Boost raises target speed.
- Energy still drains while driving / boosting / using tools; no motor or no battery or no energy = no drive.
- Self-righting: only when tipped more than ~60° (or upside down) for over ~1 s, apply a gentle torque to
  flip back. No constant upright torque while upright.
- Wheels that lose their mount part (or reach 0 HP) detach as debris like other parts.

### 3. Stats on every part (`src/catalog.ts`)
Every part has **HP** and **Mass**. Extra stats by type (starting numbers — tune in testing):

| Part | Extra stats |
|---|---|
| Tools — ram / drill / saw | **ATK** per hit, **hits/s**, **energy per hit**. Keep current DPS: ram 4 × 2/s, drill 4.4 × 5/s, saw 9 × 3/s |
| Motor | **Power** (drive strength) |
| Battery | **Energy** capacity (current: 50 each, +50 base) |
| Wheels — cap / tire / track | **Grip** (friction) and **Top speed**: cap 0.9 / 3.1, tire 1.2 / 3.4, track 1.4 / 2.6 |
| Armor — can, wood, core | **Defense** = % of incoming damage blocked: can 30%, wood 10%, core 20% |

- Upgrades (existing LV system) keep raising HP; keep that, and let level also raise ATK for tools.
- Later (not now): upgradable grip/traction, power and structure strength (noted by Joshua).

### 4. Damage rules
- Tools: each tool hits with its ATK at its hit rate, only through its rays (existing ray system in
  `Match.strike`). Damage per hit is reduced by the hit part's Defense.
- Crashes: damage from real contact force between the two machines (Rapier contact force events /
  contact pairs), scaled by how hard they hit; gentle pushing does ~nothing. Defense applies.
- A part at 0 HP breaks off as debris, plus anything only attached through it (existing `connected()` rule).

### 5. Health, HUD and winning
- **Main health bar = whole-machine HP** (sum of current part HP ÷ starting total). Show the core as a
  small separate indicator (e.g. a little core icon with its %).
- Destroying the enemy **core** = instant win. At the 2:00 timer, the machine with more HP % left wins
  (within 0.1% = draw). (Keep `resultFor` behaviour; it already matches.)
- Floating damage numbers when a part is hit are welcome if cheap.

### 6. Battle AI (after 1–2 land)
- Drive in, attack with the tool facing the enemy, back off ~1–2 m and charge again instead of pushing
  nose to nose forever. Use boost to charge when energy allows. Same AI for the player's Auto mode.

### 7. Workshop text + stat cards
- Part cards: no overflow — 2-line names fit, "×N · LV n" stays inside the card; top row not clipped.
- Part cards / selected part show the part's key stats (HP plus its ATK / Power / Grip / Defense).
- Workshop top bar totals: HP, Mass, ATK (or DPS), Power, Grip — whatever reads clearly.

## Work split (parallel agents, each on its own branch off work-branch)
| Agent | Owns | Must not touch |
|---|---|---|
| **A — physics** | flat arena (`terrain.ts`), real wheel joints + self-righting in `Rover` (`simulation.ts` driving/construction), camera framing in `view.ts` arena mode | stats, damage, HUD, UI |
| **B — combat** | stats in `catalog.ts`, damage rules (new `src/combat.ts` + the `strike`/`damage`/crash hook in `simulation.ts`), battle HUD health bars in `main.ts` `arena()` + `hud()` + matching CSS | driving/joints, terrain, Workshop UI |
| **C — AI** (runs after A+B merge) | `Match.ai()` | everything else |
| **D — Workshop UI** | part card layout + stat display in `main.ts` `garage()`/`partCard()` + Workshop CSS | battle code |

Everyone: keep `npm test` and `npm run build` passing; update `tests/game.test.ts` if a rule changes on
purpose; write comments a learner can follow; bump nothing (Claude sets the version when merging).
