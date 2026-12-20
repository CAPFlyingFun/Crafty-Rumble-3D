/**
 * Combat rules (v0.1.7 battle redo) — the numbers and little formulas for damage.
 * Match (simulation.ts) calls these; keeping them here makes the rules easy to find and tune.
 *
 * Two ways a part gets hurt:
 *  1. Tool hits — a ram/drill/saw lands a hit of `atk` damage, `hitsPerSec` times a second,
 *     but only on a part its damage rays really touch.
 *  2. Crashes — when two machines slam together, the physics engine reports how hard
 *     (a contact force). Force above CRASH_FORCE_THRESHOLD turns into damage; gentle pushing does nothing.
 * In both cases the part that is hit blocks some of it with its `defense`.
 */
import { BY_ID, partStats, type PartId } from "./catalog";

/**
 * Crash force (in physics force units, about "newtons") that counts as a real hit.
 * Below this — rolling into each other, steady pushing — no damage at all.
 * The physics engine only reports contacts above this, so it is also the event threshold.
 */
export const CRASH_FORCE_THRESHOLD = 150;
/**
 * How much damage each unit of extra *impulse* (force above the threshold × time) does.
 * Using impulse (force × time) keeps damage the same however long a physics step is.
 */
export const CRASH_DAMAGE_PER_IMPULSE = 1.2;
/** One crash can never do more than this to one part (stops freak physics spikes one-shotting parts). */
export const CRASH_DAMAGE_MAX = 8;
/**
 * v0.1.7 bonds: a crash mostly SHAKES PARTS LOOSE (bond stress) and only partly breaks them (HP).
 * Of a crash's damage, this share goes to the part's HP; the full amount goes to its bonds as stress.
 */
export const CRASH_HP_SHARE = 0.4;
/** Tools grind and drill: full damage to HP, plus this small share as stress on the hit part's bonds. */
export const TOOL_BOND_SHARE = 0.15;
/** Weapons are built to hit things: a crash shakes a tool's bonds only this much (50%). */
export const TOOL_CRASH_BOND_FACTOR = 0.5;
/** Weapon clash: when a tool hits the enemy's TOOL, sparks fly but only this share of the damage lands (25%). */
export const CLASH_FACTOR = 0.25;
/**
 * Piercing (v0.1.7 playtest): when a tool hits the enemy's weapon, the weapon takes the 25% clash share,
 * and this share of the hit carries THROUGH to the part right behind it. Drills punch through best,
 * saws a bit less, a ram mostly just bashes.
 */
export const PIERCE: Partial<Record<PartId, number>> = {
  drill: 0.4,
  saw: 0.3,
  ram: 0.3,
};
/** How far (m) past the enemy weapon a piercing hit can still reach. */
export const PIERCE_REACH = 0.9;
/**
 * Crashes are not equal: the machine that drives INTO the other (the faster one closing in) takes only
 * this share of the crash damage, like a real rammer. A rammer hitting with its RAM part does
 * RAM_CRASH_BONUS × damage to whatever it slams into.
 */
export const RAMMER_SHARE = 0.5,
  RAM_CRASH_BONUS = 1.5;
/**
 * A ram is a battering weapon: every ram hit also SHOVES the other machine back (impulse, N·s),
 * breaking a drill or saw's grinding contact. That's the ram's answer to stronger tools.
 */
export const RAM_KNOCKBACK = 3.2;
/** Is this part a weapon (ram / drill / saw)? */
export const isTool = (id: PartId) => (BY_ID[id].atk || 0) > 0;

/** Share of damage a part blocks (0 = none, 0.3 = 30%). */
export function defenseOf(id: PartId) {
  return Math.min(0.95, Math.max(0, BY_ID[id].defense || 0));
}
/** Damage that gets through after the hit part's defense. */
export function afterDefense(id: PartId, raw: number) {
  return raw * (1 - defenseOf(id));
}
/**
 * Raw crash damage (before defense) for one contact.
 * @param force total contact force between the two parts during one physics step
 * @param dt    length of that physics step in seconds
 */
export function crashDamage(force: number, dt: number) {
  const extra = force - CRASH_FORCE_THRESHOLD;
  if (extra <= 0) return 0;
  return Math.min(CRASH_DAMAGE_MAX, extra * dt * CRASH_DAMAGE_PER_IMPULSE);
}
/** A tool's numbers at an upgrade level: damage per hit, seconds between hits, energy per hit. */
export function toolStats(id: PartId, level = 1) {
  const s = partStats(id, level);
  return {
    atk: s.atk,
    interval: s.hitsPerSec > 0 ? 1 / s.hitsPerSec : Infinity,
    energyPerHit: s.energyPerHit,
  };
}
/** One recent hit, for floating damage numbers: where (world x/y), how much, and when (match seconds). */
export interface HitMark {
  x: number;
  y: number;
  z: number;
  /** Which machine took it (player = you) and whether it was a weapon-on-weapon clash. */
  who: "player" | "enemy";
  clash: boolean;
  amount: number;
  time: number;
}
/** How long a hit stays in Match.hits (seconds). */
export const HIT_MARK_SECONDS = 1.2;
