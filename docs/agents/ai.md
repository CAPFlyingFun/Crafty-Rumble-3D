# Agent `ai` — rivals, fighting styles, progression (v0.1.11)

## What I built
- **`src/ai.ts`** — fighting styles on top of the existing CHARGE/FIGHT/BACKOFF/RIGHTING brain. Styles: `balanced`,
  `rammer`, `cautious`, `feinter` (Trickster), `turtle`, `saver`, `berserker`. Knobs: aggression, backoff distance,
  boost appetite, retreat line, rage line, feint chance, cruise speed. `setStyle(rover, style)` / `styleOf(rover)`.
  `balanced` = exactly the old numbers and draws no extra random numbers, so the player's Auto and every mirror
  match behave exactly as in v0.1.10 (verified: identical 16-seed probe before/after).
- **`src/rivals.ts`** — roster of 12 original named rivals (Sugar Rush, Cardboard Carl, Pencil Pusher, Penny Pincher,
  Twin Pick, Tin Turtle, Drill Sergeant, Gear Grinder, Copycat (copies YOUR machine), Buzzsaw Betty, Can Crusher,
  Rumble Royale) as data (cells + style + trophy range + taunt + colour).
  - **Fair play** (from the review list): every rival uses only parts unlocked for the player at its first trophy level,
    block count ≤ `maxBlocks(t)` (11 + 1 per 100 trophies, max 16), one weapon below 150 trophies (no early
    insta-kill combos), rival level ≤ player's average part level + 1, and level only rises 1 per 250 trophies.
  - **POWER rating** `machinePower(cells, levels)` = Σ part HP × (1+defense) + 15 × DPS (starter ≈ 1,577).
    **`matchRival()`** (used by the game) picks a rival in the trophy band within ±15% of the player's power
    (fielding a rival at a lower level if that fits better, never higher); after 2+ losses it aims ~12% under and never
    above the player. If nothing fits it takes the closest (in practice: weaker).
  - Loss-streak helper, `practiceRival()` (easy rival at LV 1), `STYLE_TIPS` shown after a loss.
- **`src/progression.ts`** — all economy rules (moved GEMS/TROPHIES/TROPHY_NEED/CHEST_SLOTS here from main.ts):
  - **No real-time timers anywhere.** Wooden chest opens instantly, Silver after 1 more battle, Golden after 2 (any
    battle counts, practice too), or "Open now" for 2 gems per battle left. Old timer chests migrate to ready.
  - Visible chest odds, guaranteed useful part (one you don't own, else one on your machine), parts you own 8+ of
    become coins, one reroll for 3 gems, loot waits in `save.pendingChest` until Collect (survives app close).
  - Chest cycle wood/wood/silver/…/gold, full slots → coins. Win streak coins, **5-win streak bonus chest**,
    First Win of the Day (+100 coins +5 gems), losses still pay (35 coins + 1 gem), **Practice** battles (40/20/10 coins,
    no trophies at stake), 3 daily missions (7 kinds), complete-all → Silver chest + 5 gems, daily gem deals
    (300 coins / part bundle / +1 LV for a part on your machine), commander shards + levels,
    **endless Trophy Road** (fixed steps to 1000, then every +100: Silver + 5 gems, every 500: Gold + 10 gems).
  - `migrateProgress()` adds every new field with defaults, never drops anything, idempotent; passed road steps count
    as claimed (no reward flood).
- **`src/progress-ui.ts` + `src/progress.css`** — HTML builders for chest slots, chest sheet with odds, loot reveal
  (cards pop one by one, coins last), daily missions grid, Daily sheet (first win, streak, deals, shards),
  Trophy Road list (with "New: part — description" cards), and results rows (rival + POWER for both sides,
  coin/gem/trophy chips, bonus chips, chest line, loss tip, "Next reward" bar + "Win streak 3/5" bar; rows slide in
  one by one). All on the shared Liquid Glass classes; my extras live in progress.css (no style.css edits).
- **`scripts/ai-probe.ts`** — headless probes: `mirror [seeds]`, `rivals [seeds] [lv|match] [ram|drill]`,
  `match [seeds] [trophies] [ram|drill]`.

## Shared files touched (all inside `// ── ai … ──` markers)
- `src/simulation.ts`: Match constructor gets optional 5th param `rivalLevelsIn` (rival's own part levels).
- `src/main.ts`: imports; economy constants removed (now from progression.ts); `FullSave` extends `ProgressFields`;
  `migrateProgress` on load; chest slots / Daily / Missions / Trophy Road buttons use `data-prog`; `progAction()`
  replaces `chest()`; `payout()` → `applyMatch()`; `start(test, practice)` uses `matchRival`/`practiceRival` +
  `setStyle`; rival name + avatar colour + POWER tags on the battle plates; results use `resultRows`;
  Practice button on home (and on results after a loss); upgrade counts for the mission; sheet rendered in `render()`.
- `package.json`: test script runs `tests/progression.test.ts`.

## Tests (`tests/progression.test.ts`)
Rival builds valid/ready/wheel rule/unlocked parts/fairness caps; tier selection + variety + seeded picks; loss-streak
helper; practice; level cap; POWER matchmaking never >15% above you and never above you on a loss streak; styles
default; quick mirror probe for 3 styles (6 seeds); determinism per seed; rewards math (first win, streak, trophies ≥ 0,
loss pay); chest cycle + overflow; streak bonus chest; Trophy Road once + endless; practice; no-timer chests + open-now
cost + reroll once + collect; odds + guaranteed part + duplicates → coins; missions/claims/bonus chest/day reset; deals;
commander levels; save migration (old timer chests → ready, idempotent); a full rival match with rival levels.

Probe results (16 seeds, starter mirror per style): balanced 7/3/6 · rammer 3/8/5 · cautious 5/4/7 · feinter 5/4/7 ·
turtle 7/1/8 · saver 6/4/6 · berserker 8/2/6 (W/D/L), all averages 49–62 s, all matches 38–86 s.

## Lead: please wire / decide
- Battle plates now show rival name and POWER; the UI agent may want to restyle `.power-tag` or show a VS card before
  the fight (`rival.power`, `rival.playerPower` are on the `rival` object in main.ts).
- No "second chance" revive (Craft Clash uses ads for it; we have no ads). Easy to add later as once-per-battle free.
- Tracks drive differently (force on chassis, not joints); a tracked rival ("Tread Tank") pushed forever without
  hitting, so I left tracks out of the roster until tracks drive like wheels (parts agent).
- Two-weapon rivals are strong because of the approved weapon rule (losing your only weapon = loss). They only appear
  at 150+ trophies and are kept inside the POWER band.
- Commander shards/levels are tracked and shown; perks are still not applied in battle (unchanged).

## Screenshots (`/home/claude/shots/ai/`)
844x390 and 932x430: `-home`, `-missions`, `-daily`, `-road`, `-chest-gold`, `-chest-wood`, `-loot`, `-battle`, `-results`.

## Merge notes
- `node_modules` symlink removed from the index (`git rm --cached`); earlier commits on this branch contained it, so
  squash or check on merge.
- work-branch's new weapons (pencil, fork, tape, whisk, stapler, flipper, bander, magnifier) aren't in this branch.
  The roster is data: add rivals using them (the tests check unlock tier, block/weapon caps and POWER automatically).
  Keep the `── weapons ──` maxReach/preferredRange blocks in ai.ts; my style knobs don't touch those lines.
- Playwright screenshot script used: `/home/claude/probe-ai/shots.mjs` (copy into `scripts/` to run; not committed).
