/**
 * Balance probe (v0.1.27): plays lots of Auto-vs-Auto battles without graphics and prints how they went.
 * Run:  node --import tsx scripts/balance.ts [fights per row]
 * Look for: average length 30–90 s, few "time up" endings, and rivals that are neither free wins nor walls.
 */
import * as R from '@dimforge/rapier3d-compat';
import { STARTER, copyCells, type Cell, type PartId } from '../src/catalog';
import { Match, STEP } from '../src/simulation';
import { setAISalt, setStyle } from '../src/ai';
import { setLuckSeed } from '../src/weapons/luck';
import { matchRival, setupRival, RIVALS, type RivalSetup } from '../src/rivals';

export type Levels = Partial<Record<PartId, number>>;
export interface Tally { n: number; w: number; l: number; d: number; time: number; timeUp: number; reasons: Record<string, number>; rivals: Record<string, { w: number; l: number; d: number; time: number }> }
export const tally = (): Tally => ({ n: 0, w: 0, l: 0, d: 0, time: 0, timeUp: 0, reasons: {}, rivals: {} });

/** One whole battle on Auto. Same seed = same battle. */
export function fight(cells: Cell[], levels: Levels, foe: RivalSetup, seed: number, t: Tally, arena?: number) {
  setLuckSeed(seed * 7919 + 11);
  setAISalt(seed);
  const m = new Match(copyCells(cells), levels, 1, foe.cells, foe.levels, arena);
  setStyle(m.enemy, foe.style);
  m.auto = true;
  let k = 0;
  while (!m.result && k++ < 60 * 125) m.tick(STEP);
  const secs = k / 60, r = m.result ?? 'DRAW', row = (t.rivals[foe.rival.name] ??= { w: 0, l: 0, d: 0, time: 0 });
  t.n++; t.time += secs; row.time += secs;
  if (r === 'VICTORY') { t.w++; row.w++ } else if (r === 'DEFEAT') { t.l++; row.l++ } else { t.d++; row.d++ }
  if (m.reason.startsWith('Time up')) t.timeUp++;
  t.reasons[m.reason] = (t.reasons[m.reason] ?? 0) + 1;
  m.dispose();
  return { secs, result: r, reason: m.reason };
}
export function show(label: string, t: Tally) {
  const rv = Object.entries(t.rivals).map(([k, v]) => `${k} ${v.w}-${v.l}-${v.d} ${(v.time / (v.w + v.l + v.d)).toFixed(0)}s`).join(' | ');
  console.log(`${label.padEnd(26)} W${t.w} L${t.l} D${t.d}  avg ${(t.time / t.n).toFixed(0)}s  time-up ${t.timeUp}/${t.n}\n   ${rv}\n   ${JSON.stringify(t.reasons)}`);
}

if (process.argv[1]?.endsWith('balance.ts')) {
  await R.init();
  const n = +(process.argv[2] ?? 12), only = process.argv[3];
  /** The starter machine at some trophies/levels, against whoever the game would really pick. */
  if (!only || only === 'start')
    for (const [tr, lv] of [[0, 1], [60, 1], [130, 2], [200, 2]] as const) {
      const t = tally(), lvls: Levels = {};
      for (const c of STARTER) lvls[c.id] = lv;
      const recent: string[] = [];
      for (let i = 0; i < n; i++) {
        const foe = matchRival(tr, i * 13 + 1, recent, 0, { cells: STARTER, levels: lvls });
        recent.push(foe.rival.id);
        fight(STARTER, lvls, foe, i + 1, t);
      }
      show(`starter LV${lv} @${tr} trophies`, t);
    }
  /** Every roster rival as if YOU drove it, against fair rivals: shows how the bigger machines feel. */
  if (!only || only === 'roster') {
    const t = tally(), mine: Record<string, string> = {};
    for (const r of RIVALS) {
      if (r.cells === 'mirror') continue;
      const tr = Math.max(r.minTrophies, 150), me = setupRival(r, tr), one = tally();
      for (let i = 0; i < Math.max(2, Math.round(n / 4)); i++) {
        const foe = matchRival(tr, i * 29 + 5, [r.id], 0, me);
        const before = t.time, x = fight(me.cells, me.levels, foe, i + 1, t);
        one.n++; one.time += t.time - before; if (x.result === 'VICTORY') one.w++; else if (x.result === 'DEFEAT') one.l++; else one.d++;
      }
      mine[r.name] = `${one.w}-${one.l}-${one.d} ${(one.time / one.n).toFixed(0)}s`;
    }
    show('rival vs rival', t);
    console.log('   driven by you:', JSON.stringify(mine));
  }
}
