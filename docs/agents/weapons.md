# Weapons agent report (v0.1.11)

## What I built
**8 new household weapons.** All are `Tool` parts with ATK, so the win rule counts them (`isTool`). They are deliberately NOT equal:

| Weapon | Unlock | Kind | Specialty | Weakness |
|---|---|---|---|---|
| Pencil lance | 1 | melee | Longest reach (1.42 m), pierces weapons by 60%, ignores 50% of armor | Low damage, brittle |
| Fork prongs | 1 | melee, per-ray | Each of 4 prongs lands its own hit, so it shreds wide bodies | Weak against narrow tips |
| Tape roller | 1 | melee | For 2 s after each hit, the rival's drive drops to 50% and its weapon reloads at 60% speed | Very low damage: a support pick |
| Egg-beater whisk | 2 | spin | 8 hits/s; ×2 damage on light parts, ×0.5 on armor | Bad against armored builds |
| Stapler smasher | 2 | smash | 16 ATK chomps with an animated jaw; knockback 3.2 and big bond shake | Slow (0.6/s), heavy, uses a lot of energy |
| Spring flipper | 3 | flipper | Launches the rival (4.2 m/s up plus a spin); a hard landing slams the part it lands on | Barely damages directly; slow; drains energy fast |
| Rubber-band shooter | 3 | projectile | Lobbed bands (ballistic aim at the core) often fly over the front weapon | Flimsy, costs energy per shot |
| Magnifier heat beam | 3 | beam | 3.2 m beam aimed at the core with a sweep; ignores armor completely | Fragile glass, low damage per hit |

ram, drill and saw are **unchanged**: same stats, pierce 0.3/0.4/0.3, ram knockback 3.2, dig, spin rule and AI reach 0.45. I only rewrote their descriptions so they explain what each is good at.

**Combat FX** (`src/fx/combatFx.ts`): two pooled `THREE.Points` (an additive glow pool and a matte pool) drawn with one small shader, so effects cost 2 draw calls. Caps are 180 + 260 particles at quality 1. `setQuality(0.3..1)` scales the caps and the particle counts. It covers:
- metal sparks, clash flashes, wood chips, heavy dust bursts
- chips in the hit part's own colour that tumble and bounce
- dirt from digging; tape blobs; heat embers
- gold "loot" sparkles on every real hit; orange fireballs on big hits and destroyed parts (for the lead's Craft Clash notes)
- smoke from parts below 40% HP
- band projectiles: one instanced mesh, with a grey smoke trail showing the arc, plus a muzzle flash
- magnifier beams (a core and a glow mesh)
- a light screen shake, capped at 0.09 world units

## Fairness fixes (found while probing)
- Before this change, **saw-vs-saw mirrors went 6-0 to the player**: the machines took identical damage, and the player's strike always ran first.
- Fix 1: the two machines now take turns striking first each step.
- Fix 2: added "hit luck", ±10% on each weapon hit and crash hit, seeded through `src/weapons/luck.ts`. Ties now break both ways.
- After the fix: ram mirror 12-10-18 over 40 runs, saw 10-3-7 over 20, drill 9-4-7 over 20.

## Matchup matrix (6 seeds per cell, row = player, column = rival, W-D-L (avg s))
```
rows=player cols=rival  cell = W-D-L (avg s)
                    ram        drill          saw       pencil         fork        whisk      stapler         tape      flipper       bander    magnifier
ram          0-3-3 (60)   0-0-6 (47)   0-0-6 (44)   0-0-6 (27)   0-0-6 (62)   0-0-6 (45)   0-0-6 (58)   0-0-6 (67)  6-0-0 (120)   1-1-4 (43)   0-0-6 (34)
drill        6-0-0 (42)   4-1-1 (74)   0-0-6 (31)   4-0-2 (63)   6-0-0 (35)   0-0-6 (77)   6-0-0 (35)   6-0-0 (45)  6-0-0 (120)   6-0-0 (42)   6-0-0 (40)
saw          6-0-0 (41)   6-0-0 (30)   4-1-1 (27)   6-0-0 (27)   0-0-6 (35)   6-0-0 (24)   0-0-6 (90)   6-0-0 (47)   1-0-5 (80)   6-0-0 (42)   5-0-1 (36)
pencil       6-0-0 (30)   4-0-2 (71)   6-0-0 (32)   2-0-4 (54)   0-0-6 (31)   0-0-6 (31)   6-0-0 (48)   0-0-6 (32)  3-0-3 (120)   1-0-5 (29)   6-0-0 (40)
fork         6-0-0 (53)   0-0-6 (35)   6-0-0 (34)   0-0-6 (32)   0-4-2 (30)   0-0-6 (51)  6-0-0 (113)   6-0-0 (59)  2-0-4 (110)   6-0-0 (50)   6-0-0 (40)
whisk        6-0-0 (49)   6-0-0 (71)   0-0-6 (24)   6-0-0 (31)   6-0-0 (48)   1-1-4 (29)   0-0-6 (68)   4-1-1 (49)  5-0-1 (120)   0-0-6 (36)   0-0-6 (32)
stapler      6-0-0 (84)   0-0-6 (38)   6-0-0 (72)   0-0-6 (48)  0-0-6 (114)   6-0-0 (82)  0-6-0 (120)   6-0-0 (77)   1-0-5 (77)   6-0-0 (52)   6-0-0 (44)
tape         6-0-0 (60)   0-0-6 (44)   0-0-6 (48)   0-0-6 (32)   0-0-6 (61)   3-2-1 (53)   0-0-6 (79)   0-4-2 (86)  2-0-4 (118)   0-1-5 (43)   0-1-5 (39)
flipper     0-0-6 (120)  0-0-6 (120)   6-0-0 (59)  4-0-2 (120)  6-0-0 (120)  2-1-3 (120)   6-0-0 (71)  5-0-1 (120)   1-0-5 (91)   0-0-6 (98)   3-0-3 (76)
bander       5-0-1 (43)   0-0-6 (43)   0-0-6 (44)   6-0-0 (33)   0-0-6 (51)   6-0-0 (41)   0-0-6 (49)   6-0-0 (45)   6-0-0 (87)   1-0-5 (58)   6-0-0 (85)
magnifier    6-0-0 (37)   0-0-6 (40)   0-0-6 (37)   0-0-6 (39)   0-0-6 (42)   6-0-0 (32)   0-2-4 (44)   6-0-0 (39)   4-0-2 (90)   0-0-6 (44)   2-0-4 (76)
```
Most matches take 25–90 s. Every new weapon wins some matchups and loses others (rock-paper-scissors). The starter ram is still the weakest weapon, as before (drill and saw already beat it 6-0). The same seeds are used for every cell, so results are strongly correlated; read each cell as a trend.

Re-run with: `node --import tsx scripts/weapon-matrix.ts 6` (full matrix, about 8 min) or `scripts/weapon-probe.ts "a,b;c,d" N`.

## Files
- **New:** `src/weapons/defs.ts` (WEAPONS specs, reachOf/maxReach/preferredRange), `src/weapons/luck.ts`, `src/fx/events.ts`, `src/fx/combatFx.ts`, `tests/weapons.test.ts` (added to `npm test`), `scripts/weapon-probe.ts`, `scripts/weapon-matrix.ts`
- **Changed (all in marked `── weapons ──` blocks or my own areas):**
  - `src/catalog.ts`: PartId union, 8 parts, HOLD entries, descriptions of the original three
  - `src/parts.ts`: TOOLS rays and 8 models (torus, hex and glass helpers)
  - `src/combat.ts`: PIERCE now comes from the weapon specs; `afterDefense` gained armorPierce; slam/projectile constants; `lightBonus`
  - `src/simulation.ts`:
    - weapon code: strike() rewritten with the weapon kinds; added launch(), slams(), moveProjectiles() and lobAngle()
    - Match state: fx/projectiles/beams lists and the fair strike order
    - Rover: sticky fields, the spin rule driven by the weapon spec, stapler/flipper arm animation
    - damage(): new armorPierce parameter plus FX notes; detach(): break FX
    - crashes(): luck plus FX style
  - `src/ai.ts` (small marked hook): tool-on distance comes from `maxReach()`; ranged weapons (preferredRange > 0.5) hold their preferred gap. No weapon names are in ai.ts.
  - `src/view.ts` (marked): the old 12-point spark cloud is replaced by CombatFX (update, quality = `detail`, shake offset added to the camera)
  - `package.json`: test script

## Hooks for the lead
1. **Merge conflicts to expect:**
   - the PartId union and the HOLD record in `catalog.ts` (the parts agent adds entries there too); keep both sets
   - `parts.ts` BUILD
   - `ai.ts` (the ai agent): keep my 2 marked blocks, or use `maxReach`/`preferredRange` from `weapons/defs.ts` in its new brain
   - `view.ts` render (ui/sky/env agents)
2. Rivals with new weapons: the ai agent can put any weapon id into rival builds; they need no extra wiring.
3. Optional: call `setLuckSeed(...)` next to `setAISalt(...)` in `main.ts` startMatch for replayable fights. Without it, the luck sequence simply continues from match to match, which is fine.
4. The Workshop could show `WEAPONS[id].role` (a one-line role) on Tool cards.
5. New Trophy Road tiers: the new weapons use only tiers 1–3, because `TROPHY_NEED` has nothing above 3. A tier-4 part would unlock for free.

## Known issues
- **Flipper:** matches against the ram, drill and fork often run to the 120 s time-up (HP decides), because flipped rivals spend a lot of time self-righting.
- **Stapler mirror:** always ends in a 120 s draw.
- **Tape:** weak when it is the only weapon; it is meant as a cheap support weapon next to a damage weapon.
- **Bander:** the band always fires along the machine's z = 0 line (fine for this side-view game).
- **Screenshots:** taken with software WebGL (~20 FPS, the timer runs slowly). Only 844×390 landscape was captured, not 932×430.

## Screenshots
`/home/claude/shots/weapons/`:
- `stapler+bander-{6,9,12,14}s.png` (band in flight, fireball and loot sparkles)
- `pencil+magnifier-{9,10,14,15}s.png` (heat beam, lens)
- `fork+tape-{10,15}s.png` (sparks)
- `flipper+whisk-{10,15}s.png`
