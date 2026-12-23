/**
 * Vehicle fuzzer (v0.1.30, Joshua: "try making a few different vehicles and play test to spot issues").
 * Builds random but legal machines from every part, size and turn, checks how they fit together, then drives them.
 * Run: node --import tsx scripts/fuzz.ts [how many] [first seed]
 */
import * as R from '@dimforge/rapier3d-compat';
import * as T from 'three';
import { PARTS, BY_ID, CELL, FIELD, buildCheck, cellScale, copyCells, isBattery, isCockpit, isMotor, ready, wheel, COCKPIT_IDS, type Cell, type PartId } from '../src/catalog';
import { wheelTouch, planRotate, planResize } from '../src/editor';
import { fitBox, fitMachine } from '../src/snug';
import { rotQuat, WHEELS } from '../src/parts';
import { Match, STEP } from '../src/simulation';
import { isTool } from '../src/combat';
import { hash01 } from '../src/rivals';

const DIRS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const;
/** A random legal machine, the way a player would grow one: cockpit first, then parts on open faces. */
export function randomMachine(seed: number): Cell[] | null {
  let n = seed * 1000;
  const r = () => hash01(n++), pick = <V>(a: readonly V[]) => a[Math.floor(r() * a.length)];
  const of = (f: (id: PartId) => boolean) => PARTS.map((p) => p.id).filter(f);
  let cells: Cell[] = [{ id: pick(COCKPIT_IDS), x: 0, y: 0, z: 0 }];
  const add = (id: PartId, spots?: (c: Cell) => boolean) => {
    for (let t = 0; t < 60; t++) {
      const on = pick(cells), d = pick(DIRS), c: Cell = { id, x: on.x + d[0], y: on.y + d[1], z: on.z + d[2] };
      if (wheel(on.id) || (spots && !spots(c))) continue;
      const next = [...cells, c];
      if (buildCheck(next) || wheelTouch(next, c) || c.y < FIELD.minY) continue;
      cells = next;
      return c;
    }
    return null;
  };
  const w = pick(of((id) => wheel(id)));
  const blocks = of((id) => BY_ID[id].category === 'Frame' && !isCockpit(id));
  for (let i = 0, k = 2 + Math.floor(r() * 6); i < k; i++) add(pick(blocks), (c) => c.z === 0 && c.y >= 0 && c.y <= 2);
  add(pick(of(isMotor)), (c) => c.z === 0 && c.y >= 0);
  add(pick(of((id) => isBattery(id))), (c) => c.z === 0 && c.y >= 0);
  for (let i = 0; i < 1 + r() * 2; i++) add(pick(of(isTool)), (c) => c.z === 0 && !cells.some((o) => o.x > c.x && o.y === c.y));
  // wheels in left/right pairs at the bottom, as far apart as they fit
  const low = Math.min(...cells.map((c) => c.y));
  for (const base of cells.filter((c) => c.y === low && !isTool(c.id) && !wheel(c.id)).sort((a, b) => Math.abs(b.x) - Math.abs(a.x)))
    for (const z of [-1, 1]) {
      const c: Cell = { id: w, x: base.x, y: base.y, z }, next = [...cells, c];
      if (!buildCheck(next) && !wheelTouch(next, c)) cells = next;
    }
  // some parts resized and turned with the real tools
  for (const c of copyCells(cells)) {
    if (r() < 0.25) { const p = planResize(cells, c, pick([0.5, 0.75, 1.25, 1.5, 2])); if (p.next) cells = p.next; }
    if (r() < 0.15 && !isCockpit(c.id)) { const p = planRotate(cells, c, pick([0, 1, 2, 3]), pick([0, 1, 3])); if (p.next) cells = p.next; }
  }
  return ready(cells) ? null : cells;
}
export interface Issue { kind: string; what: string }
/** How the parts fit: nothing floating, nothing deep inside its neighbour. */
export function fitIssues(cells: Cell[]): Issue[] {
  const out: Issue[] = [], fits = fitMachine(cells), box = cells.map((c, i) => fitBox(c, fits[i])), name = (c: Cell) => `${c.id}${c.s ? '×' + c.s : ''}${c.r ? ' r' + c.r : ''}`;
  cells.forEach((a, i) => cells.forEach((b, j) => {
    if (j <= i) return;
    const near = Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.z - b.z) === 1, axis = a.x !== b.x ? 0 : a.y !== b.y ? 1 : 2;
    const over = [0, 1, 2].map((k) => (box[i].size[k] + box[j].size[k]) / 2 - Math.abs(box[i].center[k] - box[j].center[k]));
    const deep = Math.min(...over);
    if (near) {
      const gap = -over[axis], peg = [...fits[i].pegs, ...fits[j].pegs].some((p) => p.axis === axis);
      if (gap > 0.07 && !peg) out.push({ kind: 'floating', what: `${name(a)} / ${name(b)} gap ${gap.toFixed(2)}` });
    }
    if (deep > 0.3 && cellScale(a) <= 1 && cellScale(b) <= 1) out.push({ kind: 'overlap', what: `${name(a)} in ${name(b)} by ${deep.toFixed(2)}` });
  }));
  return out;
}
/** Drive it for a few seconds on the lawn with the rival out of the way. */
export function driveIssues(cells: Cell[], seconds = 6): Issue[] {
  const out: Issue[] = [], m = new Match(copyCells(cells), {}, 1, undefined, undefined, -1), me = m.player;
  m.decide = () => {};
  m.auto = true;
  m.terrain.closeIn = () => {};
  m.ai = (r) => ({ drive: r === me ? 1 : 0, tool: false, boost: false });
  for (const p of m.enemy.parts) p.wheelBody?.setEnabled(false);
  m.enemy.body.setTranslation({ x: 20, y: 6, z: 0 }, true);
  m.enemy.body.setEnabled(false);
  const x0 = me.x, parts = me.active.length;
  let top = 0, fast = 0, tipped = 0;
  for (let k = 0; k < 60 * seconds; k++) {
    m.tick(STEP);
    const t = me.body.translation(), v = me.body.linvel();
    if (!Number.isFinite(t.x + t.y + v.x)) { out.push({ kind: 'explode', what: 'NaN' }); break; }
    if (k > 45) { top = Math.max(top, t.y); fast = Math.max(fast, Math.hypot(v.x, v.y)); }
    if (Math.abs(me.angle()) > 1.05) tipped++;
  }
  // every part's lowest point against the ground
  let low = 9, who = '';
  m.scene.updateMatrixWorld(true);
  for (const p of me.active) { const b = new T.Box3().setFromObject(p.mesh, true); if (b.min.y < low) (low = b.min.y), (who = p.cell.id + (p.cell.s ? '×' + p.cell.s : '')); }
  const tall = Math.max(...cells.map((c) => c.y)) - Math.min(...cells.map((c) => c.y));
  if (top > 3 + tall * 0.6) out.push({ kind: 'launched', what: `y ${top.toFixed(1)}` });
  if (fast > 9) out.push({ kind: 'too fast', what: `${fast.toFixed(1)} u/s` });
  if (low < -0.12) out.push({ kind: 'sinks', what: `${who} ${low.toFixed(2)} below ground` });
  if (me.active.length < parts) out.push({ kind: 'falls apart', what: `${parts - me.active.length} parts lost just driving` });
  if (Math.abs(me.x - x0) < 0.8) out.push({ kind: "won't drive", what: `moved ${(me.x - x0).toFixed(2)}, wheels ${cells.filter((c) => wheel(c.id)).map((c) => `${c.id}${c.s ? '×' + c.s : ''}@${c.x},${c.y},${c.z}${c.r ? ' r' + c.r : ''}`)}` });
  if (tipped > 60 * seconds * 0.5) out.push({ kind: 'stays tipped', what: `${(tipped / 60).toFixed(1)} s, angle ${(me.angle() * 57.3).toFixed(0)}°` });
  void WHEELS; void rotQuat; void CELL;
  m.dispose();
  return out;
}
if (process.argv[1]?.endsWith('fuzz.ts')) {
  await R.init();
  const many = +(process.argv[2] ?? 150), first = +(process.argv[3] ?? 1), found = new Map<string, string[]>();
  let built = 0;
  for (let s = first; s < first + many; s++) {
    const cells = randomMachine(s);
    if (!cells) continue;
    built++;
    let list: Issue[] = [];
    try { list = [...fitIssues(cells), ...driveIssues(cells)]; } catch (e) { list = [{ kind: 'CRASH', what: (e as Error).stack?.split('\n').slice(0, 3).join(' ') ?? String(e) }]; }
    for (const i of list) { const l = found.get(i.kind) ?? []; l.push(`#${s} ${i.what}`); found.set(i.kind, l); }
  }
  console.log(`${built} machines`);
  for (const [k, l] of [...found].sort((a, b) => b[1].length - a[1].length)) console.log(`\n${k}: ${l.length}\n  ` + l.slice(0, 9).join('\n  '));
}
