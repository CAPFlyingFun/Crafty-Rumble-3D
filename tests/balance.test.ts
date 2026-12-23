// v0.1.27: battles must actually be decided by fighting. v0.1.24 broke hit detection so badly that every starter
// fight ran to the 2:00 limit, and no test noticed because none of them looked at fight length. This one does.
import assert from 'node:assert/strict';
import * as R from '@dimforge/rapier3d-compat';
await R.init();
import { fight, tally, type Levels } from '../scripts/balance';
import { STARTER, BY_ID, CELL, partSize, type Cell } from '../src/catalog';
import { matchRival, setupRival, RIVAL_BY_ID } from '../src/rivals';
import { fitMachine } from '../src/snug';
import { Match, STEP } from '../src/simulation';

// ── fight length: starter machines, then mid-level rivals against each other ──
const early = tally(), recent: string[] = [];
for (let i = 0; i < 6; i++) {
  const foe = matchRival(i * 25, i * 13 + 1, recent, 0, { cells: STARTER, levels: {} });
  recent.push(foe.rival.id);
  fight(STARTER, {} as Levels, foe, i + 1, early);
}
assert.ok(new Set(recent).size >= 3, 'a new player meets at least three different rivals in six fights: ' + recent);
assert.ok(early.timeUp <= 1, `starter fights end by fighting, not the clock (${early.timeUp}/6 ran out)`);
assert.ok(early.time / early.n > 12 && early.time / early.n < 80, `starter fights average ${(early.time / early.n).toFixed(0)}s`);
const mid = tally();
for (const [a, b] of [['buzzsaw-betty', 'can-crusher'], ['tin-turtle', 'gear-grinder'], ['twin-pick', 'fork-lift'], ['rumble-royale', 'buzzsaw-betty']] as const) {
  const me = setupRival(RIVAL_BY_ID[a], 320), foe = setupRival(RIVAL_BY_ID[b], 320);
  fight(me.cells, me.levels, foe, 5, mid);
}
assert.ok(mid.timeUp <= 1, `bigger machines finish too (${mid.timeUp}/4 ran out)`);

// ── mount shock: hitting a weapon also hurts the block that holds it ──
const m = new Match(STARTER.map((c) => ({ ...c })), {}, 1, STARTER.map((c) => ({ ...c })));
m.auto = true;
const wood = m.enemy.parts.find((p) => p.cell.id === 'wood')!;
for (let i = 0; i < 60 * 30 && wood.hp === wood.max && !m.result; i++) m.tick(STEP);
assert.ok(wood.hp < wood.max, 'the wood block behind the ram takes some of the blows');
m.dispose();

// ── real sizes: a sugar cube is a small part of a wood block, sits snug, and gets a peg when it has a gap ──
assert.deepEqual(partSize('wood'), [1, 1, 1]);
assert.ok(partSize('sugar')[0] < 0.6 && BY_ID.sugar.mass < BY_ID.wood.mass / 2, 'sugar is much smaller and lighter than wood');
const row: Cell[] = [{ id: 'wood', x: 0, y: 0, z: 0 }, { id: 'sugar', x: 1, y: 0, z: 0 }];
const snug = fitMachine(row);
assert.ok(snug[1].offset[0] < -0.15 && snug[0].offset[0] === 0, 'a sugar cube at the end slides against its neighbour');
assert.equal(snug[0].pegs.length + snug[1].pegs.length, 0, 'touching parts need no peg');
const mid3 = fitMachine([...row, { id: 'wood', x: 2, y: 0, z: 0 }]);
assert.deepEqual(mid3[1].offset, [0, 0, 0], 'between two blocks it stays in the middle');
assert.equal(mid3[1].pegs.length, 2, 'and a toothpick peg joins it to each side');
assert.ok(CELL > 0);
console.log(`PASS: balance — starter fights ${(early.time / early.n).toFixed(0)}s, mid fights ${(mid.time / mid.n).toFixed(0)}s, mount shock, real sizes, snug fit + pegs`);
