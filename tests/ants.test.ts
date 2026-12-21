// v0.1.26 ant farm life: the colony's tunnels, ants, reactions and caps (logic only, no drawing).
import assert from 'node:assert/strict';
import { AntColony, AntFarm, ANT_CAP } from '../src/environment/antFarm';

const flat = () => 0;
const hills = (x: number) => 0.35 * Math.sin(x * 0.4) + 0.2 * Math.sin(x * 1.3 + 1);

// 1. The starting colony: one connected network, three doorways, three rooms, under the ground.
for (const ground of [flat, hills]) {
  const c = new AntColony(ground, 11, 'high');
  assert.ok(c.connected(), 'every tunnel, room and doorway is reachable from the nest');
  assert.equal(c.doors.length, 3, 'three doorways to start');
  for (const r of ['nest', 'food', 'rubbish'] as const) assert.ok(c.room(r), `a ${r} room`);
  for (const n of c.nodes) {
    if (n.kind === 'surface') continue;
    const shaft = n.links.some((l) => c.nodes[l].kind === 'surface'); // the bend in a doorway shaft is shallower
    assert.ok(n.y < ground(n.x) - (shaft ? 0.1 : 0.3), 'tunnels and rooms stay under the ground');
  }
  assert.equal(c.ants.length, ANT_CAP.high);
}

// 2. Caps per graphics tier, and changing tier adds / removes ants.
{
  const c = new AntColony(flat, 3, 'low');
  assert.equal(c.ants.length, ANT_CAP.low);
  c.setTier('medium');
  assert.equal(c.ants.length, ANT_CAP.medium);
  c.setTier('high');
  assert.equal(c.ants.length, ANT_CAP.high);
  c.setTier('low');
  assert.equal(c.ants.length, ANT_CAP.low);
}

// 3. A long life: ants stay on their tunnels (or on the ground outside), no NaNs, the colony digs, forages, stays connected.
{
  const c = new AntColony(hills, 5, 'high');
  const startDug = c.dug;
  let worst = 0;
  for (let i = 0; i < 60 * 600; i++) {
    // ten minutes at 60 fps, with some battle noise
    c.update(1 / 60);
    if (i % 400 === 0) c.impact(((i / 400) % 9) - 4, -0.2, 0.8); // the fight happens mid-arena, like a real battle
    if (i % 900 === 0) c.watch([((i / 900) % 20) - 10, 4]);
    if (i % 60 === 0)
      for (const a of c.ants) {
        for (const v of [a.x, a.y, a.pitch, a.walkT]) assert.ok(Number.isFinite(v), 'no NaN / Infinity');
        worst = Math.max(worst, c.offTunnel(a));
      }
  }
  assert.ok(worst < 0.12, `ants stay on their tunnels (worst ${worst.toFixed(3)} units off)`);
  assert.ok(c.dug > startDug + 1, 'the colony dug new tunnel');
  assert.ok(c.food > 0, 'foragers brought food home');
  assert.ok(c.rubbish > 0, 'diggers carried dirt to the rubbish heap');
  assert.ok(c.connected(), 'still one connected network after digging');
}

// 4. An impact scatters nearby ants: they get alarmed and move away from it.
{
  const c = new AntColony(flat, 9, 'high');
  for (let i = 0; i < 600; i++) c.update(1 / 60); // let them spread out a little
  const nest = c.room('nest');
  const x = nest.x,
    y = nest.y;
  const near = c.ants.filter((a) => Math.hypot(a.x - x, a.y - y) < 1.2);
  assert.ok(near.length > 0, 'some ants near the nest');
  const before = near.reduce((s, a) => s + Math.abs(a.x - x), 0) / near.length;
  c.impact(x, y, 1);
  assert.ok(near.every((a) => a.alarm > 0), 'nearby ants are alarmed');
  for (let i = 0; i < 90; i++) c.update(1 / 60);
  const after = near.reduce((s, a) => s + Math.abs(a.x - x), 0) / near.length;
  assert.ok(after > before + 0.2, `they ran away (${before.toFixed(2)} → ${after.toFixed(2)} units from it)`);
}

// 5. Digging the same spot opens a new doorway where the crater reaches a tunnel; a machine parked on a doorway blocks it.
{
  let crater = 0,
    cx = 0;
  const g = (x: number) => (Math.abs(x - cx) < 0.8 ? -crater : 0);
  const c = new AntColony(g, 4, 'high');
  const doors = c.doors.length;
  // a spot over a shallow tunnel, well away from the doorways
  const spot = c.nodes.find((n) => n.kind === 'tunnel' && n.y > -1.2 && c.doors.every((d) => Math.abs(c.nodes[d].x - n.x) > 2.2))!;
  cx = spot.x;
  crater = -spot.y - 0.5; // dug deep enough to come within reach of the tunnel
  for (let i = 0; i < 4; i++) c.hear([{ kind: 'dig', x: cx, y: -crater, z: 1.8, dir: 1, power: 0.7, color: 0 }]);
  assert.equal(c.doors.length, doors + 1, 'a crater broke through: a new doorway');
  assert.ok(c.connected(), 'the new doorway joins the network');
  const d = c.doors[0];
  c.watch([c.nodes[d].x]);
  assert.ok((c.blocked.get(d) || 0) > 0, 'a machine on a doorway blocks it');
}

// 6. The scene object: instanced (4 meshes whatever the number of ants), headless-safe, matrices finite.
{
  const farm = new AntFarm();
  farm.setQuality('medium');
  farm.attach(hills, 1.83);
  for (let i = 0; i < 120; i++) farm.update(1 / 60, 0, 8, [], [-4, 4]);
  const meshes = farm.group.children.filter((o) => (o as { isInstancedMesh?: boolean }).isInstancedMesh);
  assert.equal(meshes.length, 4, 'body, right legs, left legs, cargo');
  // per-frame cost of the colony + matrices (a rough number for the report; must be tiny)
  const t0 = performance.now();
  for (let i = 0; i < 600; i++) farm.update(1 / 60, 0, 8, [], [-4, 4]);
  const ms = (performance.now() - t0) / 600;
  console.log(`  ant farm update: ${ms.toFixed(3)} ms per frame (${farm.colony!.ants.length} ants)`);
  assert.ok(ms < 2, 'cheap per frame');
}

console.log('PASS: ant farm — connected tunnels, rooms + doorways, tier caps, ants stay on tunnels, digging/foraging, scatter, crater doorways, blocked doors, instanced draw');
