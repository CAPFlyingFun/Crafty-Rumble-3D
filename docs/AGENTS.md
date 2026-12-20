# Crafty Rumble 3D — v0.1.11 multi-agent batch (lead: Claude)

Core loop stays simple: **Build → Battle → Earn → Upgrade → Repeat.**
Inspirations: C.A.T.S., Craft Clash, RoverCraft 1 & 2, Prime Peaks (visuals) — but our own original gameplay and look.

## How we work
- Each agent works ONLY in its own git worktree + branch (`agent/<name>`), branched from `work-branch` @ v0.1.10.
- **Never push, never change remotes, never touch other worktrees.** Commit to your branch; the lead merges.
- Stay inside your OWNED files. If you must touch a shared file, keep the edit small and inside a clearly
  marked block: `// ── <agent-name>: … ──` … `// ── end <agent-name> ──` so the lead can merge it.
- Before you finish: `npx tsc --noEmit`, `npm test`, `npm run build` must all pass. Add tests for your area to
  `tests/game.test.ts` (or a new `tests/<area>.test.ts` and add it to the `test` script in package.json).
- Write a short report at `docs/agents/<name>.md`: what you added, files touched, hooks the lead must wire,
  known issues, and screenshot paths.
- Screenshots: build, then Playwright with `@sparticuz/chromium` (see `scripts/` or the snippet in your brief).
  Landscape 844×390 at deviceScaleFactor 2 (iPhone 15 Plus landscape is 932×430 — test both).

## Approved decisions that MUST be preserved
- Landscape-only, mobile-first. Liquid Glass "Midnight Toy" theme (v0.1.10): midnight glass panels,
  green = go/confirm, pale orange (#ffc48a) = tabs/accent, white = secondary. Exo 2 headings, Nunito body.
- Workshop: ghost placement (X/Y/Z nudges + ✓ Place / ✕), every edit (attach/move/remove/replace) confirms,
  axis gizmo, wheels can't touch each other, clear "locked / none left → Shop" messages.
- Battle (flat arena, Rapier): real wheel joints + traction assist, per-part HP + holding strength (bonds),
  weapon clash 25%, piercing, ram knockback, rammer crash rule, tools spin all battle at ATK/3 turns/s,
  parts fill red when hurt and crumble when destroyed, debris passes through machines, K.O. finish moment,
  floating damage numbers. **Win rule:** if one machine still has a damage-dealing weapon and the other
  has none, it wins; if neither has one it's a draw; core destroyed loses; else time decides.
  Mirror matches must stay fair (~50/50) and typical matches last ~30–90 s.
- Economy: no real money. Coins, gems (loss 1 / draw 2 / win 6), trophies (+25/+10/−8) unlock parts via
  Trophy Road. Chests from wins (parts, commander shards). Commanders with stats. Sandbox stays.
  No forced waiting walls, no paywalls: the player can always keep progressing by playing.
- **Saves must keep working** (localStorage `save`): add migrations, never drop fields.

## Ownership
| Agent | Owns | Shared-file hooks allowed |
|---|---|---|
| sky | `src/atmosphere/**` | `src/view.ts` sky/lights/fog setup only |
| env | `src/terrain.ts`, `src/environment/**` | `src/view.ts` ground/props/grass; a Settings toggle for the experimental arena in `src/main.ts` |
| parts | non-weapon parts: new section in `src/catalog.ts` + `src/parts.ts`, `src/collision.ts`, `src/sizeclass.ts` | `src/simulation.ts` only if a part needs new physics (springs, fuel) |
| weapons | `src/combat.ts`, `src/weapons/**`, `src/fx/**`, weapon entries in `src/catalog.ts`/`src/parts.ts` (TOOLS) | `src/simulation.ts` strike/tool code |
| ai | `src/ai.ts`, `src/rivals.ts`, `src/progression.ts` | `src/simulation.ts` rival-build code, economy/payout/chests in `src/main.ts` |
| ui | `src/style.css`, `index.html`, `src/perf.ts`, UI rendering in `src/main.ts` | `src/view.ts` renderer/quality settings |
