// Household parts, wheel sizes, size classes and model merging (agent: parts, v0.1.11).
import assert from 'node:assert/strict';
import * as R from '@dimforge/rapier3d-compat';
import * as T from 'three';
import {HOUSEHOLD, BY_ID, PARTS, CLASSIC_STARTER as STARTER, UNLOCK_TROPHIES, copyCells, ready, validate, wheel, isMotor, isBattery, partStats, type Cell, type PartId} from '../src/catalog';
import {createPart, WHEELS} from '../src/parts';
import {partCollider} from '../src/collision';
import {BIG_WHEEL} from '../src/household';
import {tickPartAnimations} from '../src/partkit';
import {wheelTouch} from '../src/editor';
import {SIZE_CLASSES, validateClass, classPlayable, smallestClass, partAllowed} from '../src/sizeclass';
import {Match, STEP} from '../src/simulation';
await R.init();

// ── catalog sanity ──
assert(HOUSEHOLD.length >= 20, 'lots of new household parts');
assert.equal(new Set(PARTS.map((p) => p.id)).size, PARTS.length, 'part ids are unique');
for (const p of HOUSEHOLD) {
  assert.equal(BY_ID[p.id], p, `${p.id} is in BY_ID`);
  assert(p.hp > 0 && p.mass > 0 && p.price > 0 && (p.hold || 0) > 0, `${p.id} has HP, mass, price and hold`);
  assert(p.unlock in UNLOCK_TROPHIES, `${p.id} unlock tier has a trophy count`);
  assert(p.desc.length > 10, `${p.id} has a description`);
  if (p.category === 'Drive') assert(wheel(p.id) && (p.grip || 0) > 0 && (p.topSpeed || 0) > 0, `${p.id} drives with grip and speed`);
  if (p.category === 'Power') assert(isMotor(p.id) || isBattery(p.id), `${p.id} gives power or energy`);
  assert(!p.atk, `${p.id} is not a weapon (weapons belong to the weapons agent)`);
  if (p.absorb != null) assert(p.absorb > 0 && p.absorb < 0.9);
  if (p.defense != null) assert(p.defense >= 0 && p.defense < 0.6);
}
// trade-offs: tougher armor weighs more; more grip means less speed for treads; bigger energy tanks are heavier
const byDef = HOUSEHOLD.filter((p) => (p.defense || 0) >= 0.15 && p.category === 'Frame').sort((a, b) => a.defense! - b.defense!);
for (let i = 1; i < byDef.length; i++) assert(byDef[i].mass > byDef[i - 1].mass, `${byDef[i].id} blocks more and is heavier`);
assert(BY_ID.tread_l.grip! > BY_ID.tread.grip! && BY_ID.tread_l.topSpeed! < BY_ID.tread.topSpeed!, 'heavy tread: more grip, less speed');
assert(BY_ID.fuel.energyCap! > BY_ID.nine.energyCap! && BY_ID.fuel.mass > BY_ID.nine.mass && BY_ID.fuel.hp < BY_ID.nine.hp, 'fuel: more energy, heavier, fragile');
assert(BY_ID.engine.power! > BY_ID.motor.power! && (BY_ID.engine.energyUse || 0) > 0, 'engine: more push, burns energy');
assert(BY_ID.windup.power! < BY_ID.motor.power! && BY_ID.windup.selfPowered, 'wind-up: weak but needs no energy');
assert(partStats('lego').hold > partStats('wood').hold, 'toy brick holds tightest');

// ── wheel sizes ──
for (const [id, w] of Object.entries(WHEELS)) {
  assert(w!.radius > 0.5 && w!.radius < 1, `${id} radius reaches below the blocks and fits the grid`);
  assert(w!.halfWidth > 0.05 && w!.halfWidth < 0.45, `${id} stays inside its own row`);
  assert(wheel(id as PartId), `${id} counts as a wheel`);
}
assert(WHEELS.lid!.radius > BIG_WHEEL && WHEELS.tire_l!.radius > BIG_WHEEL, 'lid and large tire are big wheels');
assert(WHEELS.button!.radius < WHEELS.cap!.radius, 'button is the smallest wheel');

// ── models + colliders: every new part has a model and a collision shape ──
{
  const world = new R.World({x: 0, y: -9.81, z: 0}),
    body = world.createRigidBody(R.RigidBodyDesc.dynamic());
  for (const p of HOUSEHOLD) {
    const g = createPart(p.id);
    let meshes = 0;
    g.traverse((o) => {
      if (o instanceof T.Mesh) meshes++;
    });
    assert(meshes > 0, `${p.id} has a model`);
    assert(meshes <= 16, `${p.id} is merged into few draw calls (${meshes})`);
    const box = new T.Box3().setFromObject(g);
    assert(box.max.x - box.min.x > 0.3, `${p.id} model has a real size`);
    for (const face of [1, -1]) {
      const col = world.createCollider(partCollider(p.id, face, {x: 0, y: 0, z: 0}), body);
      assert(col, `${p.id} has a collider`);
    }
  }
  world.free();
}
{
  // merging: the 61-mesh sugar cube is now a handful of draw calls; clones share geometry
  let n = 0;
  const a = createPart('sugar'),
    b = createPart('sugar');
  a.traverse((o) => {
    if (o instanceof T.Mesh) n++;
  });
  assert(n <= 3, `sugar cube merged (${n} meshes)`);
  assert.equal((a.children[0] as T.Mesh).geometry, (b.children[0] as T.Mesh).geometry, 'clones share geometry');
  assert(createPart('drill').getObjectByName('rotor'), 'drill rotor survives merging (it spins)');
  assert(createPart('motor').getObjectByName('motor-gear')?.userData.spin, 'motor gear spins');
  // animations only run for parts that are in a scene
  const scene = new T.Scene(),
    wind = createPart('windup');
  scene.add(wind);
  const key = wind.getObjectByName('windup-key')!;
  tickPartAnimations(1000);
  tickPartAnimations(1100);
  assert(key.rotation.y > 0, 'wind-up key turns in the scene');
}

// ── editor wheel spacing with different sizes ──
{
  const at = (cells: Cell[], x: number, y: number, z: number) => wheelTouch(cells, {x, y, z});
  const base: Cell[] = [{id: 'core', x: 0, y: 0, z: 0}];
  assert.equal(at([...base, {id: 'cap', x: 0, y: 0, z: 1}, {id: 'cap', x: 1, y: 1, z: 1}], 1, 1, 1), null, 'two caps diagonal: fine (as before)');
  assert(at([...base, {id: 'cap', x: 0, y: 0, z: 1}, {id: 'cap', x: 1, y: 0, z: 1}], 1, 0, 1), 'two caps side by side: refused (as before)');
  assert(at([...base, {id: 'lid', x: 0, y: 0, z: 1}, {id: 'cap', x: 1, y: 1, z: 1}], 1, 1, 1), 'cap diagonal to a jar lid: too close');
  assert.equal(at([...base, {id: 'lid', x: 0, y: 0, z: 1}, {id: 'lid', x: 2, y: 0, z: 1}], 2, 0, 1), null, 'two lids two cells apart: fine');
  assert(at([...base, {id: 'lid', x: 0, y: 0, z: 1}, {id: 'wood', x: 1, y: 0, z: 1}], 1, 0, 1), 'block inside a big wheel: refused');
  assert(at([...base, {id: 'lid', x: 0, y: 0, z: 1}, {id: 'wood', x: 1, y: 0, z: 1}], 0, 0, 1), 'big wheel next to a block: refused');
  assert.equal(at([...base, {id: 'tire', x: 0, y: 0, z: 1}, {id: 'wood', x: 1, y: 0, z: 1}], 1, 0, 1), null, 'normal wheel next to a block: fine (as before)');
  assert.equal(at([...base, {id: 'lid', x: 0, y: 0, z: 1}], 0, 0, 0), null, 'the block a big wheel hangs on (other row) is fine');
}

// ── readiness with new power parts ──
{
  const noBattery = STARTER.filter((c) => c.id !== 'battery' && c.id !== 'motor').concat([{id: 'windup', x: 0, y: 1, z: 0}]);
  assert.equal(ready(noBattery), null, 'a wind-up motor needs no battery');
  const engineCar = STARTER.map((c) => (c.id === 'motor' ? {...c, id: 'engine' as const} : c.id === 'battery' ? {...c, id: 'nine' as const} : c));
  assert.equal(ready(engineCar), null, 'engine + 9V count as motor + battery');
}

// ── size classes ──
{
  assert.deepEqual(SIZE_CLASSES.map((c) => c.id), ['micro', 'small', 'medium', 'large', 'monster']);
  assert.equal(validateClass(STARTER, 'small'), null, 'the starter (and every old save) is a valid Small machine');
  assert.equal(validateClass(STARTER, 'micro'), null, 'the 10-part starter also fits Micro');
  assert(validateClass([...STARTER, {id: 'sugar', x: 0, y: 2, z: 0}], 'micro'), 'Micro is limited to 10 parts');
  assert(validateClass(STARTER.map((c) => (c.id === 'battery' ? {...c, id: 'fuel' as const} : c)), 'micro'), 'bulky fuel bottle is banned in Micro');
  assert(!partAllowed('micro', 'lid') && partAllowed('small', 'lid'));
  assert(classPlayable('small', 0) && classPlayable('micro', 0), 'Micro and Small are playable from the start');
  assert(classPlayable('medium', 1200) && !classPlayable('large', 99999) && !classPlayable('monster', 99999), 'Large and Monster are coming soon');
  assert.equal(smallestClass(STARTER), 'micro');
  const room = (c: (typeof SIZE_CLASSES)[number]) => (c.grid.maxX - c.grid.minX + 1) * (c.grid.maxY - c.grid.minY + 1) * (c.grid.maxZ - c.grid.minZ + 1);
  for (let i = 1; i < SIZE_CLASSES.length; i++) assert(room(SIZE_CLASSES[i]) > room(SIZE_CLASSES[i - 1]), 'every size has more room than the one before');
}

// ── battle physics for the new parts ──
const drive = (cells: Cell[], secs: number, input = {drive: 1, tool: false, boost: false}) => {
  const m = new Match(cells, {});
  m.auto = false;
  m.input = input;
  const x0 = m.player.x;
  let minY = Infinity;
  for (let i = 0; i < 60 * secs; i++) {
    m.tick(STEP);
    for (const p of m.player.active) minY = Math.min(minY, m.player.position(p).y);
  }
  return {m, dx: m.player.x - x0, minY};
};
{
  // wind-up only: drives with no battery at all
  const cells = copyCells(STARTER).filter((c) => c.id !== 'battery' && c.id !== 'motor').concat([{id: 'windup', x: 0, y: 1, z: 0}]);
  assert.equal(validate(cells), null);
  const {m, dx} = drive(cells, 3);
  assert(dx > 0.3, `wind-up machine drives without a battery (moved ${dx.toFixed(2)})`);
  m.dispose();
}
{
  // engine: drives, and burns more energy than the toy motor over the same time
  const engine = copyCells(STARTER).map((c) => (c.id === 'motor' ? {...c, id: 'engine' as const} : c));
  const a = drive(engine, 3),
    b = drive(copyCells(STARTER), 3);
  assert(a.dx > 0.3, 'engine machine drives');
  assert(a.m.player.energy < b.m.player.energy - 0.5, `engine is thirstier (${a.m.player.energy.toFixed(1)} vs ${b.m.player.energy.toFixed(1)})`);
  assert(b.m.player.maxEnergy === 100 && new Match(STARTER.map((c) => (c.id === 'battery' ? {...c, id: 'fuel' as const} : c)), {}).player.maxEnergy === 200, 'fuel bottle adds 150 energy');
  a.m.dispose();
  b.m.dispose();
}
{
  // big wheels: spawn above the floor, roll forward, never sink below the ground
  const lids = copyCells(STARTER).map((c) => (c.id === 'cap' ? {...c, id: 'lid' as const, x: c.x * 2} : c));
  // lids at x = ±2: put blocks so they still connect (row z=0 runs from -2 to 2)
  const cells: Cell[] = [...lids.filter((c) => c.id !== 'ram' && c.id !== 'wood' && c.id !== 'stick'), {id: 'stick', x: -1, y: 0, z: 0}, {id: 'stick', x: -2, y: 0, z: 0}, {id: 'wood', x: 1, y: 0, z: 0}, {id: 'wood', x: 2, y: 0, z: 0}, {id: 'ram', x: 3, y: 0, z: 0}];
  assert.equal(validate(cells), null, validate(cells) || '');
  for (const c of cells) if (c.id === 'lid') assert.equal(wheelTouch(cells, c), null, 'lids are spaced right');
  const {m, dx, minY} = drive(cells, 3);
  assert(dx > 0.3, `jar-lid machine drives (${dx.toFixed(2)})`);
  assert(minY > -0.05, `nothing sinks below the ground (lowest part centre ${minY.toFixed(2)})`);
  m.dispose();
  // a wheel hung BELOW the chassis (y = -1) with a big radius still spawns above ground
  const low = copyCells(STARTER).map((c) => (c.id === 'cap' ? {...c, id: 'tire_l' as const, y: -1, x: c.x * 2} : c));
  const low2: Cell[] = [...low.filter((c) => !['ram', 'wood', 'stick'].includes(c.id)), {id: 'stick', x: -1, y: 0, z: 0}, {id: 'stick', x: -2, y: 0, z: 0}, {id: 'stick', x: -2, y: -1, z: 0}, {id: 'wood', x: 1, y: 0, z: 0}, {id: 'wood', x: 2, y: 0, z: 0}, {id: 'wood', x: 2, y: -1, z: 0}];
  assert.equal(validate(low2), null, validate(low2) || '');
  const l = drive(low2, 2);
  assert(l.minY > -0.05, `low big wheels spawn above ground (${l.minY.toFixed(2)})`);
  l.m.dispose();
}
{
  // treads only: a tank drives on its tracks
  const tank: Cell[] = [
    {id: 'core', x: 0, y: 0, z: 0}, {id: 'battery', x: 0, y: 1, z: 0}, {id: 'motor', x: -1, y: 1, z: 0},
    {id: 'stick', x: -1, y: 0, z: 0}, {id: 'wood', x: 1, y: 0, z: 0},
    ...[-1, 0, 1].flatMap((x) => [-1, 1].map((z) => ({id: 'tread' as const, x, y: 0, z}))),
  ];
  assert.equal(ready(tank), null);
  const {m, dx} = drive(tank, 3);
  assert(dx > 0.3, `tank drives on treads (${dx.toFixed(2)})`);
  m.dispose();
}
{
  // rubber bands strengthen the bonds around them; springs are bouncy
  const plain = new Match(STARTER, {});
  const banded = new Match(copyCells(STARTER).concat([{id: 'band', x: 0, y: 0, z: -1}]).filter((c) => !(c.id === 'cap' && c.x === -1 && c.z === -1)), {});
  const bond = (m: Match) => m.bonds.get(m.player)!.find((k) => (k.a.cell.id === 'core' && k.b.cell.id === 'battery') || (k.b.cell.id === 'core' && k.a.cell.id === 'battery'))!;
  assert(bond(banded).max > bond(plain).max * 1.25, 'band next to the core makes the core–battery bond 30% stronger');
  plain.dispose();
  banded.dispose();
  const sp = new Match(copyCells(STARTER).map((c) => (c.id === 'wood' ? {...c, id: 'spring' as const} : c)), {});
  assert(sp.player.parts.find((p) => p.cell.id === 'spring')!.collider.restitution() > 0.5, 'spring block is bouncy');
  sp.dispose();
}
{
  // sponge/eraser soak crash damage, but not weapon hits
  const m = new Match(copyCells(STARTER).map((c) => (c.id === 'wood' ? {...c, id: 'sponge' as const} : c)), {});
  const sponge = m.player.parts.find((p) => p.cell.id === 'sponge')!;
  assert(Math.abs(m.damage(m.player, sponge, 10) - 10) < 1e-9, 'a weapon hit on a sponge is NOT reduced');
  m.dispose();
}
{
  // a household mirror match still plays out to a result in a sensible time
  const build = copyCells(STARTER).map((c) => (c.id === 'stick' ? {...c, id: 'popsicle' as const} : c.id === 'battery' ? {...c, id: 'nine' as const} : c));
  const m = new Match(build, {}, 1, build);
  for (let i = 0; i < 60 * 121 && !m.result; i++) m.tick(STEP);
  assert(m.result, 'household mirror match reaches a result');
  console.log('household mirror', {result: m.result, reason: m.reason, at: +m.elapsed.toFixed(1)});
  m.dispose();
}
console.log('PASS: household parts, wheel sizes + spacing, size classes, merged models, wind-up/engine/fuel/treads/bands/springs/sponges');
