/**
 * Weapon matchup matrix (weapons agent). Row weapon = player, column = rival, both on the starter frame.
 * Cell = player wins/draws/losses over N salts. Run: node --import tsx scripts/weapon-matrix.ts [N] [ids]
 */
import * as R from '@dimforge/rapier3d-compat';
import { Match, STEP } from '../src/simulation';
import { STARTER, copyCells, type PartId, type Cell } from '../src/catalog';
import { setAISalt } from '../src/ai';
import { setLuckSeed } from '../src/weapons/luck';
await R.init();
const withTool = (id: PartId): Cell[] => copyCells(STARTER).map((c) => (c.id === 'ram' ? { ...c, id } : c));
const N = Number(process.argv[2] || 4);
const ids = (process.argv[3] || 'ram,drill,saw,pencil,fork,whisk,stapler,tape,flipper,bander,magnifier').split(',') as PartId[];
const cols = (process.argv[4] || ids.join(',')).split(',') as PartId[];
console.log('rows=player cols=rival  cell = W-D-L (avg s)');
console.log(''.padEnd(10) + cols.map((c) => c.slice(0, 9).padStart(13)).join(''));
for (const a of ids) {
  let line = a.padEnd(10);
  for (const b of cols) {
    let w = 0, d = 0, l = 0, t = 0;
    for (let s = 1; s <= N; s++) {
      setAISalt(s * 7919); setLuckSeed(s * 7919);
      const m = new Match(withTool(a), {}, 1, withTool(b)); m.auto = true;
      for (let i = 0; i < 60 * 125 && !m.result; i++) m.tick(STEP);
      if (m.result === 'VICTORY') w++; else if (m.result === 'DEFEAT') l++; else d++;
      t += m.elapsed; m.dispose();
    }
    line += `${w}-${d}-${l} (${Math.round(t / N)})`.padStart(13);
  }
  console.log(line);
}
