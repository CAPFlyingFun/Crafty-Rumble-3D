/**
 * Weapons agent tests (v0.1.11): weapon data, the special behaviours and the effect notes.
 * Run: node --import tsx tests/weapons.test.ts   (part of `npm test`)
 */
import assert from 'node:assert/strict';
import * as R from '@dimforge/rapier3d-compat';
import { Match, STEP, lobAngle } from '../src/simulation';
import { CLASSIC_STARTER as STARTER, copyCells, BY_ID, PARTS, partStats, type PartId, type Cell } from '../src/catalog';
import { afterDefense, isTool, lightBonus, MAX_PROJECTILES } from '../src/combat';
import { wearSplit, toughness, materialMass } from '../src/materials';
import { WEAPONS, reachOf, maxReach, preferredRange } from '../src/weapons/defs';
import { setLuckSeed, hitLuck, HIT_LUCK } from '../src/weapons/luck';
import { pushFx, MAX_FX_EVENTS, type FxEvent } from '../src/fx/events';
import { TOOLS } from '../src/parts';
import { setAISalt } from '../src/ai';
await R.init();

// ── data: every weapon is a real, buildable Tool with rays, a spec and a mount strength ──
const NEW: PartId[] = ['pencil', 'fork', 'whisk', 'stapler', 'tape', 'flipper', 'bander', 'magnifier'];
for (const id of [...NEW, 'ram', 'drill', 'saw'] as PartId[]) {
  const p = BY_ID[id];
  assert(p, `${id} is in the catalog`);
  assert.equal(p.category, 'Tool', `${id} is a Tool`);
  assert(isTool(id), `${id} counts as a weapon for the win rule`);
  assert(WEAPONS[id], `${id} has a behaviour spec`);
  assert(TOOLS[id]?.rays.length, `${id} has damage rays / a muzzle`);
  assert((p.hold || 0) > 0, `${id} has holding strength`);
  assert(p.unlock >= 1 && p.unlock <= 3, `${id} unlocks on the existing Trophy Road tiers`);
  assert(p.desc.length > 20, `${id} explains its strengths`);
}
assert.equal(PARTS.filter((p) => p.category === 'Tool').length, 11, 'three old + eight new weapons');
// not all equal: damage per second spans a wide range on purpose
const dps = NEW.map((id) => partStats(id).dps);
// (lead v0.1.12: the flipper's direct hit went up, so the spread is a bit narrower than the original 3×)
assert(Math.max(...dps) / Math.min(...dps) > 2.5, 'weapons are deliberately different, not equal');

// ── the original three are untouched (approved v0.1.7 rules) ──
assert.equal(partStats('ram').dps, 10); // v0.1.21: 1 toothpick × 5 ATK × 2 hits/s (was 4 ATK)
assert.equal(partStats('drill').dps, 22);
assert.equal(partStats('saw').dps, 27);
// v0.1.18 materials replace pierce + clash: only the softer material wears
assert.deepEqual(wearSplit('ram', 'drill'), { target: 0, tool: 1 }, 'toothpicks cannot cut a steel drill: they fray');
assert.deepEqual(wearSplit('drill', 'ram'), { target: 1, tool: 0 }, 'a steel drill eats toothpicks');
assert.deepEqual(wearSplit('drill', 'saw'), { target: 0.5, tool: 0.5 }, 'steel on steel: both wear');
assert(toughness('sugar') > toughness('wood') && toughness('wood') > toughness('tin'), 'weak materials take more damage');
// v0.1.27 real sizes: a 1.6 cm sugar cube is dense, but tiny next to a 3 cm wood block
  assert.ok(BY_ID.sugar.mass < BY_ID.wood.mass * 0.5 && BY_ID.sugar.mass / 0.176 > BY_ID.cardboard.mass, 'a sugar cube is far lighter than a wood block, but denser than cardboard');
assert.equal(WEAPONS.ram!.knockback, 3.2, 'ram knockback unchanged');
for (const id of ['ram', 'drill', 'saw'] as PartId[]) assert.equal(reachOf(id), 0.45, `${id} AI reach = old TOOL_ON_GAP`);

// ── rules helpers ──
assert.equal(afterDefense('can', 10), 7, 'normal hits: armor blocks 30%');
assert(Math.abs(afterDefense('can', 10, 0.5) - 8.5) < 1e-9, 'pencil ignores half of the armor');
assert.equal(afterDefense('can', 10, 1), 10, 'heat beam ignores armor completely');
assert.equal(lightBonus('cardboard', WEAPONS.whisk!.lightBonus), 2, 'whisk shreds light parts');
assert.equal(lightBonus('can', WEAPONS.whisk!.lightBonus), 0.5, 'whisk is poor against armor');
assert.equal(lightBonus('motor', WEAPONS.whisk!.lightBonus), 1);
assert.equal(lightBonus('sugar', undefined), 1, 'other weapons have no bonus');
assert(reachOf('pencil') > reachOf('ram') * 2, 'the pencil lance reaches much further');
assert(maxReach(['core', 'bander']) >= 4, 'ranged weapons switch on from far away');
assert.equal(preferredRange(['ram', 'core']), 0);
assert(preferredRange(['bander']) > 1, 'shooters like to hang back');
// a lobbed band really lands where it was aimed
{
  const g = 9.81, v = 6.8, dx = 3, dy = 0.3, a = lobAngle(dx, dy, v, g), t = dx / (v * Math.cos(a));
  assert(Math.abs(v * Math.sin(a) * t - 0.5 * g * t * t - dy) < 1e-6, 'lob angle hits the target point');
  assert.equal(lobAngle(50, 0, v, g), Math.PI / 4, 'out of range → 45°');
}
// luck stays inside ±10% and is repeatable
setLuckSeed(5);
const l1 = Array.from({ length: 50 }, hitLuck);
setLuckSeed(5);
assert.deepEqual(Array.from({ length: 50 }, hitLuck), l1, 'seeded luck repeats');
assert(l1.every((x) => x >= 1 - HIT_LUCK && x <= 1 + HIT_LUCK));
// fx list never grows past its cap
{
  const list: FxEvent[] = [];
  for (let i = 0; i < 300; i++) pushFx(list, { kind: 'hit', x: i, y: 0, z: 0, dir: 1, power: 1, color: 0 });
  assert.equal(list.length, MAX_FX_EVENTS);
  assert.equal(list[list.length - 1].x, 299, 'newest kept, oldest dropped');
}

// ── behaviours in a real match: the player's starter carries weapon `id`, the rival is the starter ──
const withTool = (id: PartId): Cell[] => copyCells(STARTER).map((c) => (c.id === 'ram' ? { ...c, id } : c));
/** Run auto-vs-auto until `done` says so (or `seconds` pass). Returns the match (caller disposes). */
function fight(id: PartId, done: (m: Match) => boolean, seconds = 40) {
  setAISalt(11);
  setLuckSeed(11);
  const m = new Match(withTool(id), {}, 1, copyCells(STARTER));
  m.auto = true;
  for (let i = 0; i < 60 * seconds && !m.result && !done(m); i++) m.tick(STEP);
  return m;
}
const kinds = (m: Match) => new Set(m.fx.map((e) => e.kind));
{
  // tape: a hit gums up the rival's wheels
  const m = fight('tape', (m) => m.enemy.sticky > 0);
  assert(m.enemy.sticky > 0 && m.enemy.stickyFactor === 0.5, 'tape slows the rival');
  m.dispose();
}
{
  // flipper: a hit throws the rival up
  let launched = false;
  const m = fight('flipper', (m) => (launched ||= m.fx.some((e) => e.kind === 'launch')));
  assert(launched, 'flipper launches the rival');
  assert(m.enemy.flung > 0, 'the flung rival is watched for its landing');
  // (lead v0.1.11: the flipper now fires every ~2 s, so the rival may be flung AGAIN — check it landed in between)
  let landed = false;
  for (let i = 0; i < 60 * 3 && !landed; i++) { m.tick(STEP); landed = m.enemy.flung === 0; }
  assert(landed, 'the rival lands again');
  m.dispose();
}
{
  // rubber-band shooter: bands fly, never more than the cap, and hurt the rival from range
  let maxAir = 0;
  const m = fight('bander', (m) => {
    maxAir = Math.max(maxAir, m.projectiles.length);
    return m.enemy.remaining < 0.97;
  });
  assert(maxAir > 0 && maxAir <= MAX_PROJECTILES, 'bands are in the air, capped');
  assert(m.enemy.remaining < 0.97, 'bands do damage');
  m.dispose();
}
{
  // magnifier: a beam is drawn and burns the rival
  let beams = 0;
  const m = fight('magnifier', (m) => {
    beams += m.beams.length;
    return m.enemy.remaining < 0.98;
  });
  assert(beams > 0, 'beam drawn');
  assert(m.enemy.remaining < 0.98, 'beam does damage');
  m.dispose();
}
{
  // fork: each prong lands its own hit, so one strike can do more than its ATK in total
  let best = 0;
  const m = fight('fork', (m) => {
    const sum = m.hits.filter((h) => h.who === 'enemy' && m.elapsed - h.time < STEP / 2).reduce((s, h) => s + h.amount, 0);
    best = Math.max(best, sum);
    return best > BY_ID.fork.atk! * 1.05;
  });
  assert(best > BY_ID.fork.atk! * 1.05, `fork prongs each hit (best strike ${best.toFixed(2)})`);
  m.dispose();
}
{
  // stapler: a heavy hit shows sparks/chips and shoves the rival back
  // (v0.1.18: real contact — the stapler's first bite usually lands on the rival's ram, which shows as a clash)
  const m = fight('stapler', (m) => m.fx.some((e) => (e.kind === 'hit' || e.kind === 'clash') && e.style === 'heavy'));
  assert(kinds(m).has('hit') || kinds(m).has('clash'), 'stapler hit makes an effect note');
  m.dispose();
}
{
  // the weapon rule counts the new weapons: knock off the rival's only weapon (ram) → the pencil machine wins
  const m = new Match(withTool('pencil'), {}, 1, copyCells(STARTER));
  m.damage(m.enemy, m.enemy.parts.find((p) => p.cell.id === 'ram')!, 99999);
  m.tick(STEP);
  assert.equal(m.result, 'VICTORY', 'pencil counts as a weapon');
  assert(m.fx.some((e) => e.kind === 'break'), 'a broken part throws chips');
  m.dispose();
}
{
  // a whole pencil-vs-ram match finishes with a real result inside the 2 minutes
  const m = fight('pencil', () => false, 125);
  assert(m.result, 'match ends');
  m.dispose();
}
console.log('PASS: weapon data, original three unchanged, armor pierce, whisk bonus, reach, lob aim, luck, fx cap, tape, flipper, bands, beam, fork prongs, stapler, weapon rule');
