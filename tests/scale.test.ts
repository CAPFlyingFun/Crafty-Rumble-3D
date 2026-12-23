// v0.1.21 RESIZE (the builder's Size tool, like Blender's S key).
// Joshua: "The hill is fine, but the wheels aren't… a resize option in the builder you can scale up or down."
// Real physics: weight × s³ (volume), HP × s² (thicker = sturdier), models + collision shapes × s.
import assert from 'node:assert/strict';
import * as R from '@dimforge/rapier3d-compat';
import { Match, STEP } from '../src/simulation';
import { CLASSIC_STARTER as STARTER, copyCells, stats, cellScale, partStats, type Cell } from '../src/catalog';
import { partCollider, partOutline } from '../src/collision';
import { planResize } from '../src/editor';
import { WHEELS } from '../src/parts';
await R.init();

// 1. Machine totals: a 2× wood cube weighs 8× and has 4× the HP; old cells (no s) are 1×.
{
  const one = stats([{ id: 'wood', x: 0, y: 0, z: 0 }]),
    two = stats([{ id: 'wood', x: 0, y: 0, z: 0, s: 2 }]);
  assert.ok(Math.abs(two.mass - one.mass * 8) < 1e-9, 'weight × s³');
  assert.ok(Math.abs(two.hp - one.hp * 4) < 1e-9, 'HP × s²');
  assert.equal(cellScale({}), 1, 'missing s = 1×');
  assert.equal(cellScale({ s: 9 }), 2, 'scale is clamped to 2×');
  assert.equal(cellScale({ s: 0.1 }), 0.5, 'scale is clamped to 0.5×');
}

// 2. Collision shapes follow the size.
{
  const r1 = (partCollider('cap', 1, { x: 0, y: 0, z: 0 }).shape as R.Cylinder).radius,
    r2 = (partCollider('cap', 1, { x: 0, y: 0, z: 0 }, 1, 2).shape as R.Cylinder).radius;
  assert.ok(Math.abs(r2 - 2 * r1) < 1e-6 && r1 > 0, 'a 2× wheel rolls on twice the radius');
  assert.equal(partOutline('wood', 1, { x: 0, y: 0, z: 0 }, 1, 1.5).scale.x, 1.5, 'the debug outline is drawn at the size');
}

// 3. In a real match: HP × s², and the physics weight of a 2× wheel is 8× (same density, 8× the volume).
{
  const big = copyCells(STARTER).map((c) => (c.id === 'cap' ? { ...c, s: 2 } : c));
  const a = new Match(copyCells(STARTER), {}, 1, copyCells(STARTER)),
    b = new Match(big, {}, 1, copyCells(STARTER));
  const cap = (m: Match) => (m.player as any).parts.find((p: any) => p.cell.id === 'cap');
  assert.ok(Math.abs(cap(b).wheelBody.mass() / cap(a).wheelBody.mass() - 8) < 0.05, 'wheel weight × 8 at 2×');
  assert.ok(Math.abs(cap(b).max / cap(a).max - 4) < 1e-9, 'wheel HP × 4 at 2×');
  assert.ok(Math.abs(cap(b).mesh.scale.x / cap(a).mesh.scale.x - 2) < 1e-9, 'the model is drawn 2× its normal size (v0.1.22: on top of the grid scale)');
  // the machine spawns high enough that the big wheels start above the ground
  assert.ok(cap(b).wheelBody.translation().y > WHEELS.cap!.radius * 0.56 * 2, 'big wheels spawn above the floor');
  a.dispose(); b.dispose();
}

// 4. The Size tool's planner: snaps to 0.25 steps, resizes the core too, refuses wheels that would touch,
//    stores 1× as "no s", and the size survives a save round trip.
{
  const cells: Cell[] = copyCells(STARTER),
    capAt = cells.find((c) => c.id === 'cap')!;
  const p = planResize(cells, capAt, 1.6);
  assert.equal(p.size, 1.5, 'snaps to the nearest 0.25 step');
  assert.ok(p.next, p.message);
  assert.equal(p.next!.find((c) => c.x === capAt.x && c.y === capAt.y && c.z === capAt.z)!.s, 1.5);
  const coreBig = planResize(cells, { x: 0, y: 0, z: 0 }, 2);
  assert.ok(coreBig.next, 'every object can be resized, the core too');
  assert.equal(coreBig.next!.find((c) => c.id === 'core')!.s, 2);
  // the wheel 2 blocks behind is already 1.75×: growing this one to 1.75× too makes them touch → refused
  // (radii 0.6 × 1.75 + 0.6 × 1.75 = 2.1 blocks > 2 blocks apart)
  const grown = cells.map((c) => (c.id === 'cap' && c.z === capAt.z && c.x !== capAt.x ? { ...c, s: 1.75 } : c));
  const tooBig = planResize(grown, capAt, 1.75);
  assert.equal(tooBig.next, null, 'wheels grown into each other are refused');
  assert.match(tooBig.message, /touch/);
  const back = planResize(p.next!, capAt, 1);
  assert.equal('s' in back.next!.find((c) => c.x === capAt.x && c.y === capAt.y && c.z === capAt.z)!, false, '1× is stored as no s');
  const saved = JSON.parse(JSON.stringify({ blueprints: { Free: p.next } }));
  assert.equal(saved.blueprints.Free.find((c: Cell) => c.id === 'cap' && c.s === 1.5) !== undefined, true, 'size survives a save');
  // a resized part still has its normal level stats (only HP and weight change with size)
  assert.equal(partStats('cap').hp > 0, true);
}

// 5. Muddy Hollow's centre ridge: bigger wheels roll over it, small ones hang up and have to dig their way through.
//    (Before v0.1.30 the starter's 1× caps were stuck there for good.) The rival is parked out of the way.
{
  const cross = (s: number) => {
    const cells = copyCells(STARTER).map((c) => (c.id === 'cap' ? { ...c, s } : c));
    const m = new Match(cells, {}, 1, copyCells(STARTER), {}, 0); // map 0 = Muddy Hollow
    assert.equal((m.terrain as any).map, 0, 'Muddy Hollow');
    const e: any = m.enemy;
    for (const b of [e.body, ...e.parts.filter((p: any) => p.wheelBody).map((p: any) => p.wheelBody)]) {
      const t = b.translation();
      b.setTranslation({ x: t.x + 30, y: t.y + 20, z: t.z }, true);
      b.setBodyType(R.RigidBodyType.Fixed, true);
    }
    m.terrain.closeIn = () => {};
    m.auto = false;
    m.input = { drive: 1, tool: false, boost: false };
    let dug = 0;
    const carve = m.terrain.carve.bind(m.terrain);
    m.terrain.carve = (x: number, a?: number) => (dug++, carve(x, a));
    while (m.elapsed < 20 && !m.result && m.player.x < 3) m.tick(STEP);
    const out = { time: m.elapsed, x: m.player.x, dug };
    m.dispose();
    return out;
  };
  const small = cross(1),
    big = cross(1.5);
  console.log(`Muddy Hollow ridge: 1× caps ${small.time.toFixed(1)}s (${small.dug} scrapes), 1.5× caps ${big.time.toFixed(1)}s (${big.dug} scrapes)`);
  assert.ok(big.x >= 3 && small.x >= 3, 'both get to the far pad');
  assert.ok(small.time > big.time * 1.25 && small.dug > 0 && big.dug === 0, "but big wheels are clearly faster and don't need to dig");
}
console.log('PASS scale');
