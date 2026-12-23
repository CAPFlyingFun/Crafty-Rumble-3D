// v0.1.31 Medium machines: a bigger build space with the same real-size parts, their own rivals, fights that end.
import assert from 'node:assert/strict';
import * as R from '@dimforge/rapier3d-compat';
await R.init();
import { BY_ID, FIELD, STARTER, buildCheck, buildSpace, copyCells, ready, type Cell } from '../src/catalog';
import { planAt, wheelTouch } from '../src/editor';
import { SIZE_BY_ID, classSpace, validateClass } from '../src/sizeclass';
import { MEDIUM_MAX_BLOCKS, MEDIUM_MAX_WEAPONS, MEDIUM_RIVALS, RIVALS, RIVAL_BY_ID, matchRival, partNeed, practiceRival, setupRival } from '../src/rivals';
import { bigPunch } from '../src/combat';
import { draggingPart } from '../src/snug';
import { fight, show, tally } from '../scripts/balance';

const medium = classSpace('medium'), C = (id: Cell['id'], x: number, y: number, z = 0): Cell => ({ id, x, y, z });
// ── the build space ──
const wide = [...copyCells(STARTER).filter((c) => c.z === 0), C('wood', 1, 0, 1), C('tire_l', 1, 0, 2)];
assert.ok(buildCheck(wide, FIELD), 'two blocks out is too wide for Small');
assert.equal(buildCheck(wide, medium), null, '…and fine for Medium');
assert.equal(validateClass(wide, 'medium'), null);
assert.ok(validateClass([...wide, C('wood', 1, 1, 2), C('wood', 1, 1, 3)], 'medium'), 'three blocks out is too wide for Medium too');
const many: Cell[] = [C('core', 0, 0)];
for (let x = -5; x <= 5; x++) for (let y = 0; y <= 3; y++) if (x || y) many.push(C('wood', x, y));
assert.equal(validateClass(many.slice(0, 40), 'medium')?.includes('at most'), undefined, '40 parts are allowed');
assert.ok(validateClass(many.slice(0, 41), 'medium')?.includes('at most 40'), 'the 41st is not');
// the editor follows the size on the bench
assert.equal(buildSpace.current, FIELD, 'Small by default');
const out = () => planAt(wide.filter((c) => c.z < 2), { x: 1, y: 0, z: 2 }, 'tire_l', () => true).next;
assert.equal(out(), null);
buildSpace.current = medium;
assert.ok(out(), 'Medium: the big wheel goes on the outside');
buildSpace.current = FIELD;

// ── the rivals: legal, fair, complete ──
assert.equal(MEDIUM_RIVALS.length, 8);
assert.equal(new Set([...RIVALS, ...MEDIUM_RIVALS].map((r) => r.id)).size, RIVALS.length + MEDIUM_RIVALS.length, 'every rival id is unique');
for (const r of MEDIUM_RIVALS) {
  assert.ok(r.minTrophies >= SIZE_BY_ID.medium.trophies);
  if (r.cells === 'mirror') continue;
  const guns = r.cells.filter((c) => (BY_ID[c.id].atk || 0) > 0).length;
  assert.equal(validateClass(r.cells, 'medium'), null, r.name);
  assert.equal(ready(r.cells, medium), null, `${r.name} can fight`);
  assert.equal(r.cells.map((c) => wheelTouch(r.cells as Cell[], c)).find(Boolean) ?? null, null, `${r.name}: wheels clear`);
  assert.equal(draggingPart(r.cells)?.id, undefined, `${r.name} does not drag`);
  assert.ok(r.cells.length >= 18 && r.cells.length <= MEDIUM_MAX_BLOCKS && guns >= 2 && guns <= MEDIUM_MAX_WEAPONS, `${r.name}: ${r.cells.length} parts, ${guns} weapons`);
  assert.ok(r.cells.every((c) => partNeed(c.id) <= r.minTrophies), `${r.name} only uses parts you could have`);
}

// ── big machines hit harder, Small fights are untouched ──
const small = RIVALS.filter((r) => r.cells !== 'mirror').map((r) => r.cells as Cell[]), big = MEDIUM_RIVALS.filter((r) => r.cells !== 'mirror').map((r) => r.cells as Cell[]);
for (const a of small) for (const b of [...small, STARTER]) assert.equal(bigPunch(a, b), 1, 'no change for Small');
for (const a of big) for (const b of big) assert.ok(bigPunch(a, b) >= 1 && bigPunch(a, b) < 5 && bigPunch(a, b) === bigPunch(b, a));
assert.ok(bigPunch(RIVAL_BY_ID['tool-chest'].cells as Cell[], RIVAL_BY_ID['battery-barge'].cells as Cell[]) > 3);

// ── matchmaking: only Medium rivals, and they bring weapons as good as yours ──
const me = setupRival(RIVAL_BY_ID['flip-side'], 1200);
for (let i = 0; i < 30; i++) {
  const foe = matchRival(1200 + i * 20, i, [], 0, me, MEDIUM_RIVALS);
  assert.ok(MEDIUM_RIVALS.includes(foe.rival));
  if (foe.level) for (const c of foe.cells) if ((BY_ID[c.id].atk || 0) > 0) assert.ok((foe.levels[c.id] ?? 1) >= 4, `${foe.rival.name} is properly armed`);
}
assert.ok(MEDIUM_RIVALS.includes(matchRival(300, 1, [], 0, me, MEDIUM_RIVALS).rival), 'after a trophy slide you still meet Medium rivals');
assert.ok(MEDIUM_RIVALS.includes(practiceRival(1300, 2, MEDIUM_RIVALS)) && RIVALS.includes(practiceRival(1300, 2)));

// ── a player's first Medium fights, with a copy of their Small machine: a real contest that ends ──
const t = tally(), recent: string[] = [];
for (let i = 0; i < 12; i++) {
  const mine = setupRival(RIVAL_BY_ID[['drill-sergeant', 'buzzsaw-betty', 'flip-side', 'rumble-royale'][i % 4]], 1200),
    foe = matchRival(1200, i * 17 + 3, recent, 0, mine, MEDIUM_RIVALS);
  recent.push(foe.rival.id);
  fight(mine.cells, mine.levels, foe, i + 1, t, (i % 4) - 1);
}
show('first Medium fights', t);
assert.ok(t.w >= 3 && t.l >= 2, `neither a wall nor a free win: ${t.w}-${t.l}-${t.d}`);
assert.ok(t.time / t.n < 90 && t.timeUp <= 3, `they end: ${(t.time / t.n).toFixed(0)}s, ${t.timeUp} on the clock`);
console.log('✓ medium machines');
process.exit(0);
