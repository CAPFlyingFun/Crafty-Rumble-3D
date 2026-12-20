/**
 * Headless weapon balance probe (weapons agent, v0.1.11).
 * Runs auto-vs-auto matches: the player's starter with its ram swapped for weapon A,
 * the rival's starter with weapon B, over several AI salts, and prints win rate + match length.
 *   node --import tsx scripts/weapon-probe.ts [weaponA,weaponB ...] [runs]
 */
import * as R from '@dimforge/rapier3d-compat';
import { Match, STEP } from '../src/simulation';
import { STARTER, copyCells, type PartId, type Cell } from '../src/catalog';
import { setAISalt } from '../src/ai';
import { setLuckSeed } from '../src/weapons/luck';
await R.init();
const withTool = (id: PartId): Cell[] => copyCells(STARTER).map((c) => (c.id === 'ram' ? { ...c, id } : c));
export function duel(a: PartId, b: PartId, salt: number) {
  setAISalt(salt);
  setLuckSeed(salt);
  const m = new Match(withTool(a), {}, 1, withTool(b));
  m.auto = true;
  for (let i = 0; i < 60 * 125 && !m.result; i++) m.tick(STEP);
  const out = { result: m.result, reason: m.reason, t: m.elapsed, p: m.player.remaining, e: m.enemy.remaining };
  m.dispose();
  return out;
}
const pairs = (process.argv[2] || 'ram,ram').split(' ').flatMap((s) => s.split(';')).map((s) => s.split(',') as [PartId, PartId]);
const runs = Number(process.argv[3] || 8);
for (const [a, b] of pairs) {
  let w = 0, l = 0, d = 0, t = 0;
  const reasons: Record<string, number> = {};
  for (let s = 1; s <= runs; s++) {
    const r = duel(a, b, s * 7919);
    if (r.result === 'VICTORY') w++; else if (r.result === 'DEFEAT') l++; else d++;
    t += r.t;
    reasons[r.reason] = (reasons[r.reason] || 0) + 1;
  }
  console.log(`${a.padEnd(10)} vs ${b.padEnd(10)}  W${w} L${l} D${d}  avg ${(t / runs).toFixed(1)}s`, JSON.stringify(reasons));
}
