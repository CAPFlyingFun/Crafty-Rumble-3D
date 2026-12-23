// v0.1.28: the bulldozers at both ends drive in, push machines together, never crush them, and give a tipped one room.
import assert from 'node:assert/strict';
import * as R from '@dimforge/rapier3d-compat';
import * as T from 'three';
await R.init();
import { STARTER, copyCells } from '../src/catalog';
import { Match, STEP } from '../src/simulation';
import { ARENA_HALF, CLOSE_MIN, CLOSE_ROOM, CLOSE_SPEED, CLOSE_START, Terrain } from '../src/terrain';
import { Bulldozer, DOZER_LENGTH, trackPoint } from '../src/environment/bulldozer';
import { setupRival, RIVAL_BY_ID } from '../src/rivals';

// ── the walls: wait, then close in slowly and evenly ──
const world = new R.World({ x: 0, y: -9.81, z: 0 }), ground = new Terrain(world);
for (let t = 0; t < CLOSE_START - 0.1; t += STEP) ground.closeIn(t, STEP, 5);
assert.equal(ground.half, ARENA_HALF, 'they wait at the ends first');
assert.equal(ground.closing, false);
for (let t = CLOSE_START; t < CLOSE_START + 10; t += STEP) ground.closeIn(t, STEP, 5);
assert.ok(ground.closing && Math.abs(ARENA_HALF - ground.half - CLOSE_SPEED * 10) < 0.3, `10 s of driving: ${(ARENA_HALF - ground.half).toFixed(2)}`);
for (let t = 30; t < 120; t += STEP) ground.closeIn(t, STEP, 5);
assert.ok(ground.half * 2 >= 5 && ground.half * 2 < 5 + CLOSE_ROOM + 0.1, 'they stop when the machines fill the space');
const held = ground.half;
for (let t = 0; t < 3; t += STEP) ground.closeIn(60, STEP, 5, 1);
assert.ok(ground.half > held + 0.8, 'a blade right behind a tipped machine backs off');
for (let t = 30; t < 120; t += STEP) ground.closeIn(t, STEP, 0);
assert.ok(ground.half >= CLOSE_MIN - 0.01, 'and they never meet in the middle');

// ── real squeezes: nothing can break, so the blades close all the way on two whole machines ──
for (const id of ['sugar-rush', 'pencil-pusher', 'rumble-royale']) {
  const s = setupRival(RIVAL_BY_ID[id], 400), m = new Match(copyCells(STARTER), {}, 1, s.cells, s.levels);
  m.auto = true;
  m.decide = () => {};
  m.damage = () => 0;
  m.stress = () => {};
  while (m.elapsed < 75) m.tick(STEP);
  for (const r of [m.player, m.enemy]) {
    assert.ok(Math.abs(r.x) < m.terrain.half, `${id}: both machines stay between the blades`);
    assert.ok(r.body.translation().y < 3 && Math.abs(r.angle()) < 1.05, `${id}: nobody is crushed, launched or left on end`);
  }
  assert.ok(m.terrain.half < 5, `${id}: the arena really got small (${m.terrain.half.toFixed(1)})`);
  assert.equal(m.player.wallHalf, m.terrain.half, 'the AI knows where the blades are');
  m.dispose();
}

// ── v0.1.29: pinned on a blade = ground down a little; a quick bump is free; nobody else is touched ──
{
  const m = new Match(copyCells(STARTER), {}, 1, copyCells(STARTER));
  m.auto = true;
  m.strike = () => {}; // weapons off: anything that breaks now is the bulldozers' doing
  m.crashes = () => { (m as unknown as { events: R.EventQueue }).events.drainContactForceEvents(() => {}); };
  // your machine backs into its blade and stays there; the rival keeps clear in the middle
  m.ai = (r) => ({ drive: r === m.player ? (r.x > -m.terrain.half + 2.2 || m.elapsed > CLOSE_START - 3 ? -1 : 0) : r.x > 1 ? -0.5 : 0, tool: false, boost: false });
  while (m.elapsed < CLOSE_START) m.tick(STEP);
  assert.equal(m.bladeDamage.size, 0, 'no blade damage before they start moving');
  while (m.elapsed < CLOSE_START + 0.6) m.tick(STEP);
  assert.equal(m.bladeDamage.get(m.player) ?? 0, 0, 'the first moment against the steel is free');
  while (m.elapsed < CLOSE_START + 10) m.tick(STEP);
  const hurt = m.bladeDamage.get(m.player) ?? 0;
  assert.ok(hurt > 30 && hurt < 200, `10 s pinned costs a little, not the match: ${hurt.toFixed(0)} HP`);
  assert.equal(m.bladeDamage.get(m.enemy) ?? 0, 0, 'the rival in the open is not hurt');
  assert.ok(m.player.remaining > 0.8 && m.player.remaining < 1, `whole machine still at ${(m.player.remaining * 100).toFixed(0)}%`);
  m.dispose();
}

// ── the model: behind its blade, on the ground, tracks turning, cheap to draw ──
const left = new Bulldozer(-1), right = new Bulldozer(1);
for (const d of [left, right]) d.update(1, 8, 2, () => 0, 1);
const box = new T.Box3().setFromObject(left.group), box2 = new T.Box3().setFromObject(right.group);
assert.ok(box.max.x < -7.6 && box.min.x > -8 - DOZER_LENGTH - 0.6, `left dozer stands behind its blade: ${box.min.x.toFixed(1)}…${box.max.x.toFixed(1)}`);
assert.ok(box2.min.x > 7.6, 'right dozer mirrors it');
assert.ok(box.min.y > -0.25 && box.min.y < 0.1, 'its tracks stand on the ground');
const [x0, y0] = trackPoint(0.3), [x1, y1] = trackPoint(0.5);
assert.ok(y0 === y1 && x1 < x0, 'pads on the ground slide back as it drives forward (= stand still on the dirt)');
let draws = 0, tris = 0;
left.group.traverse((o) => { if (o instanceof T.Mesh) { draws++; const g = o.geometry; tris += ((g.index?.count ?? g.getAttribute('position').count) / 3) * (o instanceof T.InstancedMesh ? o.count : 1); } });
assert.ok(draws <= 32 && tris < 45000, `phone budget: ${draws} draw calls, ${tris} triangles`);
console.log(`PASS: bulldozers — wait, close in, hold, back off for tipped machines, no crushing, blades grind pinned parts, model ${draws} draws / ${Math.round(tris)} triangles`);
