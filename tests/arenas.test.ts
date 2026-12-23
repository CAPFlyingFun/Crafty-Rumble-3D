// v0.1.30: hills are a normal arena: the rotation rules, and the fixes that make hills playable for everyone.
import assert from 'node:assert/strict';
import * as R from '@dimforge/rapier3d-compat';
await R.init();
import { ARENA_MODES, FLAT, FLAT_FIRST, arenaHint, arenaName, pickArena } from '../src/arenas';
import { HILL_MAPS } from '../src/environment/hills';
import { SmoothHillsTerrain } from '../src/environment/smoothHills';
import { STARTER, copyCells } from '../src/catalog';
import { Match, STEP } from '../src/simulation';
import { fight, tally } from '../scripts/balance';
import { RIVAL_BY_ID, hash01, setupRival } from '../src/rivals';

// ── the rotation ──
for (let b = 0; b < FLAT_FIRST; b++) assert.equal(pickArena('mix', b, null, 0.99), FLAT, 'a new player starts on flat ground');
let last: number | null = null;
const seen = new Map<number, number>();
for (let i = 0; i < 400; i++) {
  const a = pickArena('mix', 10 + i, last, hash01(i));
  assert.notEqual(a, last, 'never the same ground twice in a row');
  seen.set(a, (seen.get(a) ?? 0) + 1);
  last = a;
}
assert.equal(seen.size, HILL_MAPS.length + 1, 'every ground comes up');
assert.ok(Math.min(...seen.values()) > 50, 'about equally often: ' + [...seen.values()]);
for (const roll of [0, 0.5, 0.999999, 1]) {
  assert.equal(pickArena('flat', 50, 1, roll), FLAT, 'Flat is always flat');
  assert.ok(pickArena('hills', 0, 1, roll) >= 0, 'Hills is always a hill map, from the first fight');
}
assert.equal(ARENA_MODES.length, 3);
for (let a = FLAT; a < HILL_MAPS.length; a++) assert.ok(arenaName(a) && arenaHint(a), 'every ground has a name and a hint');

// ── a match is fought on the ground it's told to use ──
const on = (arena: number) => new Match(copyCells(STARTER), {}, 1, copyCells(STARTER), {}, arena);
{
  const flat = on(FLAT), hill = on(1);
  assert.ok(!flat.terrain.diggable && !(flat.terrain instanceof SmoothHillsTerrain));
  assert.ok(hill.terrain instanceof SmoothHillsTerrain && hill.terrain.map === 1 && hill.terrain.diggable);
  flat.dispose();
  hill.dispose();
}

// ── beached: before v0.1.30, 18 of 54 machine + map pairs could not even drive across (a long nose or a low belly hung up
// on a bump). Now a stuck machine rocks its nose up and scrapes the dirt away. The worst offenders must all make it: ──
for (const [id, map] of [['pencil-pusher', 0], ['fork-lift', 0], ['staple-sam', 0], ['band-bandit', 1], ['staple-sam', 1], ['pencil-pusher', 2], ['band-bandit', 2]] as const) {
  const m = new Match(copyCells(setupRival(RIVAL_BY_ID[id], 400).cells), {}, 1, copyCells(STARTER), {}, map);
  m.auto = true;
  m.decide = () => {};
  m.terrain.closeIn = () => {};
  m.ai = (r) => ({ drive: r === m.player ? 1 : 0, tool: false, boost: false }); // just drive: no weapons, no backing off, no boost
  for (const p of m.enemy.parts) p.wheelBody?.setEnabled(false); // the rival is parked out of the way
  m.enemy.body.setTranslation({ x: 20, y: 6, z: 0 }, true);
  m.enemy.body.setEnabled(false);
  while (m.elapsed < 20 && m.player.x < 4) m.tick(STEP);
  assert.ok(m.player.x >= 4, `${id} drives across ${arenaName(map)}: x ${m.player.x.toFixed(2)} after ${m.elapsed.toFixed(0)}s`);
  assert.ok(Math.abs(m.player.angle()) < 0.7, 'and stays on its wheels');
  m.dispose();
}

// ── tipped and propped at about 60°: it rights itself instead of waiting forever ──
{
  const m = on(FLAT);
  m.auto = true;
  m.ai = () => ({ drive: 0, tool: false, boost: false });
  for (let i = 0; i < 90; i++) m.tick(STEP);
  const r = m.player;
  r.tipped = 0.5; // it has just been past 60°…
  let sawRighting = false;
  for (let i = 0; i < 60 * 2; i++) {
    r.body.setRotation({ x: 0, y: 0, z: Math.sin(0.5), w: Math.cos(0.5) }, true); // …and something holds it at 57°
    m.tick(STEP);
    sawRighting ||= r.righting;
  }
  assert.ok(sawRighting && r.tipped > 1.5, 'the tipped clock keeps running at 57°');
  for (let i = 0; i < 60 * 4; i++) m.tick(STEP);
  assert.ok(Math.abs(r.angle()) < 0.3 && !r.righting && r.tipped === 0, 'and once it is let go it comes back down');
  m.dispose();
}

// ── hill fights end by fighting ──
const t = tally();
for (const [i, id] of ['sugar-rush', 'cardboard-carl', 'penny-pincher', 'fork-lift', 'pencil-pusher', 'drill-sergeant'].entries())
  fight(STARTER, {}, setupRival(RIVAL_BY_ID[id], 200), i + 3, t, i % HILL_MAPS.length);
assert.ok(t.timeUp <= 1 && t.time / t.n < 85, `hill fights: ${t.timeUp}/6 ran out of time, ${(t.time / t.n).toFixed(0)}s on average`);
console.log(`PASS: arenas — rotation, flat first fights, settings, named hill maps, beached machines dig free, propped machines get up, hill fights ${(t.time / t.n).toFixed(0)}s`);
