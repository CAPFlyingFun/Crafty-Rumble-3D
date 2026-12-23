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
/**
 * v0.1.18 materials: the 25% weapon-clash rule and "pierce" (damage passing THROUGH a weapon into the
 * part behind it) are gone. Real contact + real materials decide now (see materials.ts):
 *  - a tool only hurts parts it is actually touching
 *  - when it grinds a part, only the SOFTER material wears (wearSplit): a drill eats toothpicks,
 *    toothpicks pressed on a drill just fray
 *  - weak materials take more damage, strong ones less (toughness)
 * WEAR_BACK = how much of a blocked grind comes back onto the softer tool itself (the toothpick fraying).
 */
export const WEAR_BACK = 0.3;
/**
 * Weapons are the sturdy business end of a machine (thick, braced, built to take it): grinding on a
 * rival's WEAPON does this share. Keeps weapon-vs-weapon fights near the old 30–90 s.
 */
export const WEAPON_GUARD = 0.5;
/**
 * v0.1.29 BULLDOZER BLADES (Joshua: a little damage to anything pinned against them). A machine pressed against
 * a blade for longer than BLADE_GRACE seconds gets ground down: BLADE_DPS a second in total, shared by the parts
 * touching the steel (so big machines don't suffer more), landing in bites of BLADE_BITE seconds.
 * Just bumping it, or being nudged along for a moment, is free.
 */
export const BLADE_DPS = 12,
  BLADE_GRACE = 0.7,
  BLADE_BITE = 0.5;
/**
 * v0.1.27 MOUNT SHOCK: a hit on a weapon doesn't stop at the weapon. The push travels down its shaft into the
 * block it's bolted to, so that block takes this share of the hit too (even when the weapon itself is too hard
 * to scratch: a toothpick can't dent a steel fork, but it still rattles the wood holding it).
 * Before this, nose-to-nose machines only ever wore down each other's weapons and nothing else ever broke.
 */
export const MOUNT_SHOCK = 0.4;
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
/**
 * Damage that gets through after the hit part's defense.
 * `armorPierce` (0..1, v0.1.11) is the share of that defense the weapon ignores
 * (pencil 0.5, magnifier 1 = armor does nothing).
 */
export function afterDefense(id: PartId, raw: number, armorPierce = 0) {
  return raw * (1 - defenseOf(id) * (1 - Math.min(1, Math.max(0, armorPierce))));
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

// ── weapons: v0.1.11 weapon extras ──
/** Bands and other projectiles can be in the air at once, at most this many per match (a hard cap). */
export const MAX_PROJECTILES = 12;
/**
 * Flipper slam: a flung machine that lands hard hurts the part it lands on. Damage = SLAM_DAMAGE for each
 * m/s of falling speed above SLAM_MIN_SPEED (before defense). Its bonds take SLAM_BOND_FACTOR × that.
 */
export const SLAM_DAMAGE = 6, // lead v0.1.11: was 3 (flipper fights ran to time-up)
  SLAM_MIN_SPEED = 1,
  SLAM_BOND_FACTOR = 1.5;
/** Upper limit for a flipper's launch (m/s up) so an upgraded flipper can't throw a machine out of the arena. */
export const MAX_LAUNCH = 6;
/**
 * Whisk-style bonus: how much a hit on `id` is multiplied by, given the weapon's lightBonus.
 * Light parts (mass below the limit) take `light`×, armored parts (any defense) take `armored`×.
 */
export function lightBonus(
  id: PartId,
  bonus?: { mass: number; light: number; armored: number },
) {
  if (!bonus) return 1;
  const p = BY_ID[id];
  if ((p.defense || 0) > 0) return bonus.armored;
  return p.mass < bonus.mass ? bonus.light : 1;
}
// ── end weapons ──

/**
 * Joints weaken as a part gets hurt (v0.1.20): a part at H% health can hold at most
 * JOINT_FLOOR + (1 − JOINT_FLOOR) × H of its joints' full strength. A badly cracked cube holds its
 * wheels at 35% strength, so the next big crash shakes them off. Damage alone never snaps a joint;
 * only shaking (crashes, hits, slams) does.
 */
export const JOINT_FLOOR = 0.35;

/**
 * v0.1.31 BIG MACHINES HIT HARDER. A Medium machine has two to three times the parts of a Small one but only a weapon
 * or two more, so fights would drag on to the clock. A heavier machine really does land heavier blows, so when the two
 * machines together are tougher than a Small fight ever is, every hit, crash and blade bite grows by the same share
 * FOR BOTH SIDES. It never helps one over the other, and it stays exactly 1 for every normal Small or Micro fight.
 */
export const PUNCH_HP = 2200, // the toughest Small rival (level 1): nothing changes up to here
  PUNCH_EXTRA = 3.8, // … then up to this much on top, for the very biggest
  PUNCH_RAMP = 500; // how quickly it gets there (HP past PUNCH_HP)
export function bigPunch(a: { id: PartId; s?: number }[], b: { id: PartId; s?: number }[]) {
  const tough = (m: { id: PartId; s?: number }[]) => m.reduce((t, c) => t + BY_ID[c.id].hp * (c.s ?? 1) ** 2, 0);
  const over = (tough(a) + tough(b)) / 2 - PUNCH_HP;
  return over <= 0 ? 1 : 1 + PUNCH_EXTRA * (1 - Math.exp(-over / PUNCH_RAMP));
}
