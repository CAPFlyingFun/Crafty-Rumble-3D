// v0.1.30 Workshop playtest (Joshua: "the boxes aren't adjusting to size changes… make a few different vehicles").
import assert from 'node:assert/strict';
import * as R from '@dimforge/rapier3d-compat';
import * as T from 'three';
await R.init();
import { CELL, PARTS, STARTER, cellScale, copyCells, wheel, type Cell } from '../src/catalog';
import { createPart, rotQuat } from '../src/parts';
import { draggingPart, fitBox, fitMachine } from '../src/snug';
import { RIVALS } from '../src/rivals';
import { Match, STEP } from '../src/simulation';
import { driveIssues, fitIssues, randomMachine } from '../scripts/fuzz';

// ── the outline box is exactly the part you see: every part, size and turn ──
for (const p of PARTS)
  for (const s of [0.5, 1, 2])
    for (let r = 0; r < 16; r++) {
      const c = { id: p.id, x: 0, y: 0, z: 0, s, r } as Cell, fit = fitMachine([c])[0], b = fitBox(c, fit), m = createPart(p.id);
      m.position.set(fit.offset[0] * CELL, fit.offset[1] * CELL, fit.offset[2] * CELL);
      m.scale.multiplyScalar(cellScale(c));
      m.quaternion.copy(rotQuat(c));
      m.updateMatrixWorld(true);
      const real = new T.Box3().setFromObject(m, true);
      for (let a = 0; a < 3; a++) {
        const lo = real.min.getComponent(a) / CELL, hi = real.max.getComponent(a) / CELL;
        assert.ok(Math.abs(lo - (b.center[a] - b.size[a] / 2)) < 0.07 * s && Math.abs(hi - (b.center[a] + b.size[a] / 2)) < 0.07 * s, `${p.id} ×${s} r${r}: the outline fits`);
      }
    }

// ── every wheel and track reaches below a block, or the machine slides on its belly (the mini track did) ──
const down = (id: Cell['id']) => { const c = { id, x: 0, y: 0, z: 1 } as Cell, b = fitBox(c, fitMachine([c])[0]); return -(b.center[1] - b.size[1] / 2); };
for (const p of PARTS) if (wheel(p.id)) assert.ok(down(p.id) >= 0.51, `${p.id} reaches the ground (${down(p.id).toFixed(2)})`);
{ // the wind-up key stays inside its own block
  const c = { id: 'windup', x: 0, y: 0, z: 0 } as Cell, b = fitBox(c, fitMachine([c])[0]);
  assert.ok(b.center[1] + b.size[1] / 2 <= 0.52, 'the wind-up key does not poke into the part above');
}

// ── "this will drag": quiet for good machines, there for a low-hanging part ──
assert.equal(draggingPart(STARTER), null, 'the starter machine clears the ground');
const low = copyCells(STARTER), block = low.find((c) => c.id === 'wood')!;
block.s = 2;
assert.equal(draggingPart(low)?.id, 'wood', 'a 2× block hangs lower than the wheels');
assert.equal(draggingPart([{ id: 'core', x: 0, y: 0, z: 0 }]), null, 'no wheels yet: nothing to say');
for (const r of RIVALS) if (r.cells !== 'mirror') assert.equal(draggingPart(r.cells)?.id, undefined, `${r.name} does not drag`);

// ── a few random vehicles: they fit together and survive a drive ──
let built = 0;
for (let seed = 1; built < 8; seed++) {
  const cells = randomMachine(seed);
  if (!cells) continue;
  built++;
  const bad = [...fitIssues(cells), ...driveIssues(cells, 3)].filter((i) => !['overlap', "won't drive", 'stays tipped'].includes(i.kind));
  assert.deepEqual(bad, [], `random vehicle #${seed}`);
}

// ── the safety net: a physics "pop" can't fling a machine away or push it through the floor ──
const m = new Match(copyCells(STARTER), {}, 1), me = m.player;
for (let i = 0; i < 30; i++) m.tick(STEP);
me.body.setLinvel({ x: 40, y: 60, z: 0 }, true);
m.tick(STEP);
const v = me.body.linvel();
assert.ok(Math.hypot(v.x, v.y) <= 11.5, 'speed is capped: ' + Math.hypot(v.x, v.y).toFixed(1));
const at = me.body.translation();
me.body.setTranslation({ x: at.x, y: -4, z: 0 }, true);
m.tick(STEP);
assert.ok(me.body.translation().y > 0, 'a machine under the ground is put back on top');
m.dispose();
console.log('✓ workshop: outlines fit, wheels reach the ground, drag warning, random vehicles, safety net');
process.exit(0);
