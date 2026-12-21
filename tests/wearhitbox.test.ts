// v0.1.24 (Joshua): "as the weapons/objects fade, the collision should also adjust to the new vertices" —
// a worn part's hitbox shrinks the same way its model does, so frayed toothpicks can't hit from far away.
import assert from 'node:assert/strict';
import * as R from '@dimforge/rapier3d-compat';
await R.init();
import { Match } from '../src/simulation';
import { CLASSIC_STARTER as STARTER, copyCells } from '../src/catalog';

/** How far forward (+x in chassis space) a part's hitbox reaches, from its colliders' hull points. */
function reach(part: any) {
  let mx = -1e9;
  for (const c of [part.collider, ...(part.pieces ?? [])]) {
    const v = (c.shape as any).vertices as Float32Array | undefined, t = c.translationWrtParent?.() ?? { x: 0 };
    if (!v) continue;
    for (let i = 0; i < v.length; i += 3) mx = Math.max(mx, v[i] + (t?.x ?? 0));
  }
  return mx;
}
const m = new Match(copyCells(STARTER), { ram: 5 }, 1, copyCells(STARTER));
const ram = (m.player as any).parts.find((p: any) => p.cell.id === 'ram');
assert.ok(ram, 'the starter has a toothpick ram');
const pieces0 = 1 + (ram.pieces?.length ?? 0), full = reach(ram);
m.damage(m.player, ram, ram.max * 0.65); m.tick(); // well worn (wear step 3); the hitbox is rebuilt on the next tick
assert.equal(ram.wearStep, 3, 'the ram reached wear step 3');
const worn = reach(ram);
assert.ok(worn < full - 0.02, `the worn ram's hitbox is shorter (${full.toFixed(3)} → ${worn.toFixed(3)})`);
assert.equal(1 + (ram.pieces?.length ?? 0), pieces0, 'still one hitbox per toothpick');
for (const c of [ram.collider, ...ram.pieces]) assert.ok((m as any).owner.get(c.handle)?.part === ram, 'new hitboxes still belong to the ram');
// a sugar cube crumbles smaller too
const sugarCells = copyCells(STARTER).concat([{ id: 'sugar', x: -1, y: 1, z: 0 } as any]);
const m2 = new Match(sugarCells, {}, 1, copyCells(STARTER));
const sugar = (m2.player as any).parts.find((p: any) => p.cell.id === 'sugar');
if (sugar) { const a = reach(sugar); m2.damage(m2.player, sugar, sugar.max * 0.85); m2.tick(); assert.ok(reach(sugar) < a, 'a crumbling sugar cube shrinks'); }
m.dispose(); m2.dispose();
console.log('PASS: worn parts shrink their hitboxes with the model (frayed toothpicks, crumbling sugar)');
