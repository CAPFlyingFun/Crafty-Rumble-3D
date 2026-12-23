// v0.1.21 toothpick ram: one toothpick per upgrade level (5 ATK each, max 10), every pick has its own
// collision shape AND debug outline, and picks scratch the dirt they touch.
import assert from 'node:assert/strict';
import * as R from '@dimforge/rapier3d-compat';
await R.init();
import { partStats, ramPicks, RAM_PICK_ATK, MAX_PICKS, CLASSIC_STARTER as STARTER, copyCells } from '../src/catalog';
import { partColliders, partOutline, piecePoints } from '../src/collision';
import { createPart, PICK_SLOTS } from '../src/parts';
import { Match, STEP } from '../src/simulation';
import { HILL_MAPS } from '../src/environment/hills';
import { setAISalt } from '../src/ai';
import { setLuckSeed } from '../src/weapons/luck';

// pick count and ATK by level
assert.equal(ramPicks(1), 1); assert.equal(ramPicks(4), 4); assert.equal(ramPicks(10), 10); assert.equal(ramPicks(99), 10, 'never more than 10 picks');
assert.equal(MAX_PICKS, 10); assert.equal(PICK_SLOTS.length, MAX_PICKS, 'a slot on the mount for every pick');
for (const lv of [1, 3, 7, 10]) assert.equal(partStats('ram', lv).atk, RAM_PICK_ATK * lv, `LV ${lv} ram = ${lv} picks × 5 ATK`);
assert.equal(partStats('ram', 10).atk, 50);

// the shapes follow the picks: the mount + its 4 bolts are 6 pieces, every toothpick adds one
const base = piecePoints('ram', 1).length - 1;
for (const lv of [1, 2, 5, 10]) {
  assert.equal(piecePoints('ram', lv).length, base + lv, `LV ${lv}: one collision piece per toothpick`);
  assert.equal(partColliders('ram', 1, { x: 0, y: 0, z: 0 }, lv).length, base + lv, 'one collider per piece');
  // the outline reaches the pick tips (it used to stop inside the mount: thin picks lost all their lines)
  const pos = partOutline('ram', 1, { x: 0, y: 0, z: 0 }, lv).geometry.getAttribute('position');
  let maxX = -9; for (let i = 0; i < pos.count; i++) maxX = Math.max(maxX, pos.getX(i));
  const model = createPart('ram', lv); model.updateMatrixWorld(true);
  const drawnTip = new (await import('three')).Box3().setFromObject(model).max.x;
  assert(Math.abs(maxX - drawnTip) < 0.02, `outline reaches the drawn tips (${maxX.toFixed(2)} vs ${drawnTip.toFixed(2)})`);
}

// picks scratch the dirt: drive a 3-pick ram over each hill map with the tool running (v0.1.30: every map, every run;
// it used to be one fight on a random map). A 3-pick bite is 0.01 + 0.002 × 3; other digging uses other sizes.
{
  let scratches = 0;
  for (const map of HILL_MAPS.keys()) {
    setAISalt(1); setLuckSeed(1);
    const m = new Match(copyCells(STARTER), { ram: 3 }, 1, copyCells(STARTER), {}, map); m.auto = true;
    m.ai = (r) => ({ drive: r === m.player ? 1 : -1, tool: true, boost: false });
    const carve = m.terrain.carve.bind(m.terrain);
    (m.terrain as unknown as { carve: (x: number, a?: number) => boolean }).carve = (x, a = 0.04) => { if (Math.abs(a - 0.016) < 1e-9) scratches++; return carve(x, a); };
    for (let i = 0; i < 60 * 30 && !m.result; i++) m.tick(STEP);
    m.dispose();
  }
  assert(scratches > 0, 'toothpicks chip away at the dirt they touch');
}
console.log('PASS: toothpick ram — 1 pick per level (5 ATK each, max 10), a collider + outline per pick, picks dig');
