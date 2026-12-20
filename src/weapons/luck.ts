/**
 * Hit luck (weapons agent, v0.1.11).
 *
 * Two identical machines fighting nose to nose do EXACTLY the same damage to each other, so a mirror
 * match used to be decided by which machine the computer happened to update first (the player always
 * won a saw-vs-saw match!). A little luck fixes that fairly: every weapon hit lands between
 * 90% and 110% of its damage. Over a whole match it evens out, but ties break both ways.
 *
 * The luck comes from a small seeded random generator, so a match can be replayed exactly in tests
 * (call setLuckSeed first). Without a seed, every new match simply continues the sequence.
 */
let state = 0x2f6b1d3;
/** Start the luck sequence from `n` (tests and the balance probe use this for repeatable fights). */
export function setLuckSeed(n: number) {
  state = (n | 0) ^ 0x2f6b1d3;
}
/** Next random number 0..1 (mulberry32). */
export function luck() {
  state = (state + 0x6d2b79f5) | 0;
  let t = state;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
/** How much of each weapon hit's damage can swing either way (0.1 = 90%..110%). */
export const HIT_LUCK = 0.1;
/** A damage multiplier between 1 − HIT_LUCK and 1 + HIT_LUCK. */
export const hitLuck = () => 1 + (luck() * 2 - 1) * HIT_LUCK;
