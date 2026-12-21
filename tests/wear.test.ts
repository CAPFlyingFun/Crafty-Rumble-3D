/**
 * Wear & damage visuals (v0.1.19): the pure helpers, and one headless check that a worn toothpick ram
 * really gets shorter, a can gets holes, and the flying-bits pool never passes its cap.
 */
import assert from 'node:assert/strict';
import * as T from 'three';
import { wearStep, WEAR_STEPS, debrisCap, MAX_DEBRIS, pushCapped, stubLength, WearFX } from '../src/fx/wearFx';
import { createPart } from '../src/parts';
import type { PartId } from '../src/catalog';

// steps: new → 0, broken → WEAR_STEPS, never outside
assert.equal(wearStep(0), 0);
assert.equal(wearStep(0.19), 0);
assert.equal(wearStep(0.2), 1);
assert.equal(wearStep(0.99), WEAR_STEPS - 1);
assert.equal(wearStep(1), WEAR_STEPS);
assert.equal(wearStep(-3), 0);
assert.equal(wearStep(7), WEAR_STEPS);

// a worn tool keeps a stub: full at step 0, 40% at the last step, always shrinking
assert.equal(stubLength(0), 1);
assert(Math.abs(stubLength(WEAR_STEPS) - 0.4) < 1e-9);
for (let s = 1; s <= WEAR_STEPS; s++) assert(stubLength(s) < stubLength(s - 1));

// debris cap: 60 at best quality, fewer on low tiers, never below 12
assert.equal(debrisCap(1), MAX_DEBRIS);
assert(debrisCap(0.3) < debrisCap(1));
assert(debrisCap(0) >= 12);

// capped list: oldest go first, order kept
const list: number[] = [];
const out: number[] = [];
for (let i = 0; i < 70; i++) out.push(...pushCapped(list, i, 60));
assert.equal(list.length, 60);
assert.deepEqual(out, [...Array(10).keys()], 'the 10 oldest were evicted');
assert.equal(list[0], 10);

// headless run: a fake match with a toothpick ram, a soda can and a glass lens
const make = (id: PartId, x: number) => {
  const mesh = createPart(id) as T.Group;
  mesh.position.x = x;
  return { cell: { id, x, y: 0, z: 0 }, hp: 100, max: 100, active: true, mesh };
};
const ram = make('ram', 0), can = make('can', 1), lens = make('magnifier', 2);
const scene = new T.Group();
scene.add(ram.mesh, can.mesh, lens.mesh);
const match = { player: { parts: [ram, can] }, enemy: { parts: [lens] } };
const wear = new WearFX();
wear.update(1 / 60, match);
const tipX = (p: typeof ram) => {
  p.mesh.updateMatrixWorld(true);
  return new T.Box3().setFromObject(p.mesh).max.x - p.mesh.position.x;
};
const fresh = tipX(ram);
// wear it down to 90%
for (let hp = 100; hp >= 10; hp -= 5) {
  ram.hp = hp;
  can.hp = hp;
  wear.update(1 / 60, match);
}
assert(tipX(ram) < fresh - 0.05, `the toothpicks got shorter (${fresh.toFixed(3)} → ${tipX(ram).toFixed(3)})`);
const holes = can.mesh.getObjectByName('wear-decals')!.children.length;
assert(holes >= 3, `a badly hurt can has punch holes (${holes})`);
// back to full (a repair would do this): the model goes back to new
ram.hp = 100;
wear.update(1 / 60, match);
assert(Math.abs(tipX(ram) - fresh) < 1e-6, 'wear is always measured from the new model');

// a stainless fork's prongs droop as it gets hurt
{
  const fork = make('fork', 3);
  scene.add(fork.mesh);
  const m2 = { player: { parts: [fork] }, enemy: { parts: [] as typeof ram[] } };
  const w2 = new WearFX();
  const low = () => {
    fork.mesh.updateMatrixWorld(true);
    return new T.Box3().setFromObject(fork.mesh).min.y;
  };
  w2.update(1 / 60, m2);
  const before = low();
  fork.hp = 10;
  w2.update(1 / 60, m2);
  assert(low() < before - 0.02, 'bent prongs hang lower');
  w2.reset();
}

// shatter the lens: it disappears and shards fly, but never more bits than the cap
wear.setQuality(0.3);
lens.hp = 0;
lens.active = false;
wear.update(1 / 60, match);
assert.equal(lens.mesh.visible, false, 'a shattered lens is replaced by its shards');
assert(wear.bitCount > 0 && wear.bitCount <= debrisCap(0.3));
for (let i = 0; i < 400; i++) wear.update(1 / 60, match); // a few seconds later every bit has faded away
assert.equal(wear.bitCount, 0, 'debris fades away');
wear.reset();
console.log('PASS: wear steps, stub length, debris cap, fraying ram, holed can, bent fork, shattering lens, fade-out');
