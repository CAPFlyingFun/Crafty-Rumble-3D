# Agent ui — UI polish, mobile layouts, performance, QA (v0.1.11)

Branch `agent/ui` (work-branch with parts + sky + weapons is already merged in, conflicts resolved).

## What I built
**Performance (`src/perf.ts`, new)**
- `FpsMeter`: 5-second rolling FPS average (ring buffer, no per-frame garbage, ignores >0.5 s gaps). Replaces the old 2.5 s instant counter.
- Presets `low / medium / high`: pixel-ratio cap (1 / 1.35 / 1.75), shadows (off / 1024 PCF every 2nd frame / 1024 PCFSoft), antialias (startup only), `particles`, `grass`.
- `AutoQuality`: steps down when the 5 s average < 45 FPS, up when > 58 FPS (≥12 s after the last change; doubles the wait, up to 120 s, when a raise has to be undone → no ping-pong). The level Auto settles on is remembered for next launch.
- API: `getQuality()`, `onQualityChange(cb)` (called immediately + on change, returns unsubscribe), `onFps(cb)`, `getGraphics()/setGraphics()`, `perfFrame(now)` (called in main loop).
- Settings live in their own localStorage key `crafty-rumble-graphics` (main save untouched; old `save.quality` adopted once).
- `View.setQuality(q)` applies pixel ratio + shadows and drives **`fx.setQuality(q.particles)`** (weapons) and **`atmosphere.setQuality(low|med|high)`** (sky). `view.detail` kept as a getter (= q.grass) for terrain/env.

**Rendering optimizations (`src/view.ts`, ui blocks)**
- Workshop/home machine: rebuilt only when the blueprint changes (was rebuilt on every UI redraw) and merged into one mesh per material across parts; parts with `userData.spin` (partkit gears) or `userData.noMerge` stay whole.
- Shadow map redrawn on demand in Workshop/home (+ every 10th frame), every `shadowEvery` frames in the arena.
- Background colours / fogs pre-made (setMode ran on every UI redraw and allocated).
- Gizmo SVG built once and only its coordinates updated; damage numbers reuse one Vector3 and clean up on animationend.
- Draw calls measured with `?debug` (`window.__cr.view.renderer.info`): home 36, arena 128 after the merge (arena was ~660 before parts' merged models).

**UI / mobile (932×430 and 667×375)**
- Bug: the unlocking chest slot had class `timer` = the battle clock style (huge "7m" spilling out). Renamed `.slot.unlocking`.
- Workshop at 667: top bar overflowed (gem pill off-screen), Reset/Core only squashed, "Test drive"/"Fixed chassis" wrapped. Now: gems hidden in the Workshop on narrow screens, compact totals, Reset/Core only moved to the top-left of the build area (hidden while the ghost panel is open), one-column part cards with stats on one line, short "Fixed/Free" labels.
- Tap targets: ghost nudges 32×28 → 42×36, pause 36 → 44, AUTO chip 44, seg buttons 40, selects 40, settings close 44.
- FPS badge moved to top-centre (it sat under the TANK button / Test drive). Shows `57 FPS · M` (preset letter while Auto).
- Battle plates: names hide on narrow screens (YOU/BOT badges remain) so "Rival bot" no longer wraps into the AUTO chip.
- Shop: bottom fade instead of a hard cut; 44 px buy buttons.
- Settings: two columns (Game / Graphics), fits 375 px height without scrolling: Battle driving, Sandbox, Collision shapes, **Quality Auto/Low/Medium/High**, **Glass effects On/Off** (`no-glass` class removes backdrop-filter), **FPS counter On/Off**, plus How to play / Export / Import save code. Modal itself no longer blurs (a blurred area over the animating canvas was costly).
- Workshop grid now matches blocks: squares were 0.5 wide while CELL = 0.56 and lines ran through block centres. Now one square per block, lines on block edges.
- Workshop/home camera frames the machine inside the space not covered by panels (`View.setInsets`, eased; main's `frameInsets()` measures the overlays). Long builds (tested 9 blocks + tower) never sit under the ghost panel, gizmo, view buttons or bottom bar.

**Lead requests (review feedback + Craft Clash flow)**
1. First-time guide: 4 tips (Home → Workshop ×2 → Battle), pointing at their button, skippable, stored in `save.guide` (optional field; players with wins/losses skip it). Settings → How to play replays it. The arena tip waits for the intro and sits under the clock.
2. Save code: Export (base64 UTF-8 of the save JSON, copied + shown in a box) / Import (prompt → validated with the same `upgradeSave()` used at load → confirm → reload). QA round-trip OK.
3. Layout: see grid + framing + 667 fixes above.
4. Service worker: on `controllerchange` (not first install) a "New version available · Tap to reload" pill appears; `reg.update()` on every return to foreground. If physics fails to start, RUMBLE shows **Reload** instead of an endless "Loading…".
5. Results keep the reason ("Your machine has no weapons left") as a chip under the title; rows slide in one after another.
6. Battle intro (~3.7 s, tap to skip, match doesn't tick meanwhile): "Finding opponent…" → "Opponent found!" + VS cards (name + ⚡ POWER) → 3 · 2 · 1 · RUMBLE!. Test drive gets the countdown only.
7. Boost button: ring = battery energy; dims below 15 %; tapping then shakes it + "Boost not ready: battery too low". (The sim has no boost cooldown — boost spends energy — so the ring shows energy.)
8. Workshop upgrade: green ↑ badge on parts you can upgrade right now (owned, unlocked, < LV 10, enough coins; Shop price rule). Tapping the badge opens a card: Health / Holding / key stat now → next, Upgrade · cost. Tapping the card itself still selects/drags as before.

## Files touched
`src/perf.ts` (new), `src/view.ts` (ui blocks + merge resolution), `src/main.ts` (UI rendering, settings, guide, save code, intro, SW), `src/style.css` (v0.1.11 block at the end), `index.html` (status-bar meta), `tests/perf.test.ts` (new), `scripts/ui-qa.mjs` (new Playwright click-through).

## Hooks / decisions for the lead
- `powerOf()` in main.ts is a stand-in POWER number → swap for the ai agent's `machinePower()` (TODO comment there). Rival name uses `match.enemy.name` if the ai agent adds one.
- env agent: subscribe grass/props with `onQualityChange(q => …q.grass)` (or keep using `view.detail`).
- `public/sw.js` CACHE name must be bumped with the version (still `crafty-rumble-v0.1.10`); `VERSION` in main.ts too.
- The ai agent's reward bars on results: the stagger animation applies to `.reward-list>*` automatically.

## Tests
`tests/perf.test.ts`: 5 s averaging, window eviction, ring wrap, ignored gaps, Auto down/up thresholds, back-off after a failed raise, settings storage/legacy migration, preset ordering. All suites pass (`npm test`), `tsc`, `npm run build` OK.

QA: `npm run build && node scripts/ui-qa.mjs <outDir> 932x430 667x375` (`QA_FAST=1` skips the full slow-motion software-rendered match). One page for everything; reports off-screen elements, <40 px buttons and clipped text; draw calls via `?debug`.

## Known issues / noticed elsewhere (not mine)
- `scripts/browser-test.mjs` (`npm run test:browser`) is stale: it expects the old portrait UI ("▶ Rumble · 2 min", `header .currency`) and fails.
- Part category tabs and Parts/Commander tabs are 32–38 px tall (sidebar height on 375 px phones); everything else ≥ 40.
- Under software WebGL the full match runs in slow motion (4–5 FPS); real phones are fine but this makes CI screenshots slow.
- Fixed-chassis mode: tip 2 talks about attaching (Fixed only swaps) — wording could branch.
- Google Fonts are blocked in the sandbox, so screenshots use fallback fonts.

## Screenshots
`/home/claude/shots/ui/before/` (v0.1.10 baseline), `/home/claude/shots/ui/after/` (both sizes, pre-merge), `/home/claude/shots/ui/merged/` (932×430 after merging work-branch). Key: `*-1-home`, `*-2-settings`, `*-3-workshop` (guide tip), `*-3b-long-build`, `*-4-ghost`, `*-6c-upgrade-card`, `*-10a/b-intro`, `settings-export`, `932x430-11-results` (before).
