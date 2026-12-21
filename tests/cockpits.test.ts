/**
 * Cockpits + Rotate tool (v0.1.24).
 *  - six cockpits, exactly one per machine, any of them is "the core" (losing it = K.O.)
 *  - every cockpit has a seat for the first-person camera
 *  - weights come from real materials
 *  - rotation (cell.r) survives a save round trip, and the model, hitbox, outline and seat all follow it
 */
import assert from 'node:assert/strict';
import * as R from '@dimforge/rapier3d-compat';
import * as T from 'three';
import { Match, STEP } from '../src/simulation';
import { BY_ID, COCKPIT_IDS, buildCheck, cellRot, isCockpit, packRot, validate, CELL, type Cell } from '../src/catalog';
import { materialMass } from '../src/materials';
import { cellSeat, createPart, rotQuat, seatOf } from '../src/parts';
import { partCollider, partOutline } from '../src/collision';
import { planRotate } from '../src/editor';
await R.init();

const C = (id: Cell['id'], x: number, y: number, z = 0, extra: Partial<Cell> = {}): Cell => ({ id, x, y, z, ...extra });

// 1. six cockpits, each different, each with a seat, weights from materials
assert.equal(COCKPIT_IDS.length, 6, 'six cockpits');
assert.deepEqual([...COCKPIT_IDS].sort(), ['bubble', 'canopy', 'core', 'matchbox', 'thimble', 'wedge']);
for (const id of COCKPIT_IDS) {
  assert(isCockpit(id), id + ' is a cockpit');
  const s = seatOf(id);
  assert(s, id + ' has a seat');
  assert(s!.at.every((v) => Math.abs(v) <= 0.5), id + ' seat sits inside its cell');
  assert(s!.fov >= 40 && s!.fov <= 110, id + ' fov makes sense');
  assert.equal(BY_ID[id].mass, materialMass(id), id + ' weight comes from its material');
  const model = createPart(id);
  assert(model.getObjectByName('seat'), id + ' model has a "seat" anchor for a future Commander');
}
assert(!isCockpit('wood') && !seatOf('wood'), 'a wood cube is not a cockpit');
// unique, not a ladder: the lightest is the weakest, the toughest is the heaviest
const hp = (id: Cell['id']) => BY_ID[id].hp;
assert(BY_ID.matchbox.mass < BY_ID.bubble.mass && BY_ID.thimble.mass > BY_ID.wedge.mass, 'weights differ by material');
assert(hp('thimble') > hp('core') && hp('matchbox') < hp('bubble'), 'the steel thimble is the toughest, the cardboard matchbox the weakest');
assert(seatOf('bubble')!.fov > seatOf('core')!.fov && seatOf('thimble')!.fov < seatOf('core')!.fov, 'the dome sees widest, the slit narrowest');

// 2. exactly one cockpit per machine (any kind)
assert.equal(buildCheck([C('core', 0, 0), C('matchbox', 1, 0)]), 'A machine can only have one cockpit.');
assert.equal(validate([C('wood', 0, 0)]), 'Add the cockpit: every machine needs exactly one.');
assert.equal(validate([C('thimble', 0, 0), C('wood', 1, 0)]), null, 'a thimble pod is a fine cockpit');

// 3. any cockpit counts for K.O.
{
  const cells = [C('matchbox', 0, 0), C('wood', -1, 0), C('battery', 0, 1), C('motor', -1, 1), C('ram', 1, 0), C('cap', -1, 0, 1), C('cap', -1, 0, -1), C('cap', 1, 0, 1), C('cap', 1, 0, -1)];
  const m = new Match(cells, {});
  assert.equal(m.player.core.cell.id, 'matchbox', 'the matchbox cab is this machine\'s core');
  m.damage(m.player, m.player.core, 1e6);
  for (let i = 0; i < 5 && !m.result; i++) m.tick(STEP);
  assert.equal(m.result, 'DEFEAT', 'losing the matchbox cab is a K.O.');
  m.dispose();
}

// 4. rotation: packed in cell.r, survives a save round trip, wheels keep their axle sideways
{
  assert.equal(packRot(0, 0), undefined, 'normal way up is stored as nothing');
  const r = packRot(1, 3)!;
  assert.deepEqual(cellRot({ r }), { yaw: 1, tilt: 3 });
  const cells = [C('wedge', 0, 0, 0, { r, s: 1.5 }), C('wood', 1, 0)];
  const back = JSON.parse(JSON.stringify(cells)) as Cell[];
  assert.deepEqual(back[0], cells[0], 'rotation + size survive a save code');
  assert.equal(buildCheck(back), null);
  const planned = planRotate([C('core', 0, 0), C('wood', 1, 0), C('cap', 1, 0, 1)], { x: 0, y: 0, z: 0 }, 1, 0);
  assert(planned.next && cellRot(planned.next[0]).yaw === 1, 'a cockpit turns a quarter');
  assert(!planRotate([C('core', 0, 0), C('cap', 0, 0, 1)], { x: 0, y: 0, z: 1 }, 1, 0).next, 'a wheel cannot turn its axle forward');
  assert(planRotate([C('core', 0, 0), C('cap', 0, 0, 1)], { x: 0, y: 0, z: 1 }, 2, 0).next, 'a wheel can flip end-for-end');
}

// 5. a rotated hitbox and outline match the rotated model
{
  const id = 'wedge' as const, r = packRot(0, 1)!; // tilted nose-up 90°
  const model = createPart(id);
  model.quaternion.copy(rotQuat({ r }));
  model.updateMatrixWorld(true);
  const box = new T.Box3().setFromObject(model);
  const world = new R.World({ x: 0, y: 0, z: 0 });
  const body = world.createRigidBody(R.RigidBodyDesc.fixed());
  const col = world.createCollider(partCollider(id, 1, { x: 0, y: 0, z: 0 }, 1, 1, r), body);
  const aabb = { min: new T.Vector3(1e9, 1e9, 1e9), max: new T.Vector3(-1e9, -1e9, -1e9) };
  const verts = (col.shape as R.ConvexPolyhedron).vertices;
  for (let i = 0; i < verts.length; i += 3) {
    aabb.min.min(new T.Vector3(verts[i], verts[i + 1], verts[i + 2]));
    aabb.max.max(new T.Vector3(verts[i], verts[i + 1], verts[i + 2]));
  }
  for (const k of ['x', 'y', 'z'] as const) {
    assert(Math.abs(aabb.min[k] - box.min[k]) < 0.02 && Math.abs(aabb.max[k] - box.max[k]) < 0.02, `rotated hitbox matches the model on ${k}`);
  }
  const out = partOutline(id, 1, { x: 0, y: 0, z: 0 }, 1, 1, r);
  out.geometry.computeBoundingBox();
  const ob = out.geometry.boundingBox!;
  assert(Math.abs(ob.max.y - box.max.y) < 0.02 && Math.abs(ob.min.x - box.min.x) < 0.02, 'rotated outline matches too');
  world.free();
}

// 6. the seat follows the cockpit's spot, size and rotation
{
  const plain = cellSeat(C('core', 2, 1))!;
  const s = seatOf('core')!;
  assert(plain.pos.distanceTo(new T.Vector3(2 + s.at[0], 1 + s.at[1], s.at[2]).multiplyScalar(CELL)) < 1e-9, 'seat at its cell');
  assert(plain.forward.distanceTo(new T.Vector3(1, 0, 0)) < 1e-9, 'looks forward');
  const turned = cellSeat(C('core', 0, 0, 0, { r: packRot(2, 0), s: 2 }))!;
  assert(turned.forward.distanceTo(new T.Vector3(-1, 0, 0)) < 1e-9, 'a cockpit turned around looks backward');
  assert(Math.abs(turned.pos.x - -s.at[0] * 2 * CELL) < 1e-9 && Math.abs(turned.pos.y - s.at[1] * 2 * CELL) < 1e-9, 'seat scales and turns with it');
  const nose = cellSeat(C('canopy', 0, 0, 0, { r: packRot(0, 1) }))!;
  assert(nose.forward.distanceTo(new T.Vector3(0, 1, 0)) < 1e-9 && nose.up.distanceTo(new T.Vector3(-1, 0, 0)) < 1e-9, 'tilted up 90° looks at the sky');
}

// 7. a rotated cockpit still drives a full match without falling apart
{
  const cells = [C('wedge', 0, 1, 0, { r: packRot(2, 0) }), C('wood', 0, 0), C('stick', -1, 0), C('battery', -1, 1), C('motor', 1, 1), C('ram', 1, 0), C('cap', -1, 0, 1), C('cap', -1, 0, -1), C('cap', 1, 0, 1), C('cap', 1, 0, -1)];
  assert.equal(validate(cells), null);
  const m = new Match(cells, {});
  m.auto = true;
  for (let i = 0; i < 60 * 20 && !m.result; i++) m.tick(STEP);
  const y = m.player.body.translation().y;
  assert(Number.isFinite(y) && y > -3, 'stable');
  m.dispose();
}
console.log('PASS: cockpits — six unique cockpits, one per machine, any is the core (K.O.), seats, materials, rotation (save, hitbox, outline, seat), rotated match');
