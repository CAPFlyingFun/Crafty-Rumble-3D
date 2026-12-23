// v0.1.25: the new starter puts the cockpit on TOP at the FRONT so first person looks out, not into a block.
import assert from 'node:assert/strict';
import * as R from '@dimforge/rapier3d-compat';
await R.init();
import { STARTER, copyCells, ready, isCockpit } from '../src/catalog';
import { Match, STEP } from '../src/simulation';

assert.equal(ready(STARTER), null, 'the new starter is ready to battle');
assert.equal(STARTER.length, 10, 'same 10 parts as before (fits Micro)');
const pit = STARTER.find((c) => isCockpit(c.id))!;
// nothing of our own machine sits in front of the cockpit window, at any distance ahead on its row
assert.ok(!STARTER.some((c) => c.y === pit.y && c.z === pit.z && c.x > pit.x), 'the cockpit window has a clear view ahead');
// and it still drives and fights: it reaches the rival and doesn't flip over
const m = new Match(copyCells(STARTER), {}, 1, copyCells(STARTER));
m.auto = true;
const x0 = m.player.x;
let flipped = false,
  furthest = x0; // how far forward it got (v0.1.28: the shoving match afterwards can go either way)
for (let i = 0; i < 60 * 30 && !m.result; i++) {
  m.tick(STEP);
  furthest = Math.max(furthest, m.player.x);
  const q = (m.player as any).body.rotation(), up = 1 - 2 * (q.x * q.x + q.z * q.z); // world-up · body-up
  if (up < 0) flipped = true;
}
assert.ok(furthest - x0 > 1.5, 'the starter drives toward the rival');
assert.ok(!flipped, 'the top-heavy cab does not flip the starter in a normal fight');
m.dispose();
console.log('PASS: new starter — cockpit on top at the front, clear first-person view, drives and fights');
