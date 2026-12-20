/**
 * Weapon behaviours (weapons agent, v0.1.11).
 *
 * catalog.ts says how STRONG a weapon is (ATK, hits per second, energy per hit, HP).
 * This file says HOW it attacks — its "kind" — plus the little extras that make each one special.
 * Match.strike() (simulation.ts) reads these to decide what a hit does.
 *
 * Kinds:
 *  - melee      Damage rays poke forward from the weapon; a part a ray touches is hit. (ram, drill, saw, pencil, fork, tape)
 *  - spin       Same rays, but the weapon whirls all battle and has a light/heavy damage bonus. (whisk)
 *  - smash      A slow, heavy blow; the head visibly swings down on each hit. Big shove + bond shake. (stapler)
 *  - flipper    A spring paddle that launches the rival up and tips it over. (flipper)
 *  - projectile Fires a little flying object that travels and hits whatever it meets first. (bander)
 *  - beam       A long straight ray that hits the first rival part in line. (magnifier)
 *
 * The AI reads `reach` (turn the weapon on below this gap) and `preferredRange` (where it likes to fight)
 * so the ai.ts hook stays tiny: no weapon names are hard-coded there.
 */
import { CELL, type PartId } from "../catalog";
import { TOOLS } from "../parts";

export type WeaponKind =
  | "melee"
  | "spin"
  | "smash"
  | "flipper"
  | "projectile"
  | "beam";

/** Which colour/feel of effects a weapon makes when it lands a hit. */
export type WeaponFx = "wood" | "metal" | "heavy" | "rubber" | "heat" | "sticky" | "spring";

export interface WeaponSpec {
  kind: WeaponKind;
  /**
   * AI: turn the weapon on when the gap between the machines is below this (m).
   * Leave it out for ray weapons: it is worked out from how far the weapon's rays stick out (see reachOf).
   */
  reach?: number;
  /** AI: the gap (m) this weapon likes to fight at. ~0 = in contact; bigger = hang back and shoot. */
  preferredRange: number;
  /** Share of a hit that carries THROUGH an enemy weapon to the part behind it (piercing). */
  pierce?: number;
  /** Share of the hit part's defense (armor) this weapon ignores. 1 = armor does nothing. */
  armorPierce?: number;
  /** lead (v0.1.11): share of a hit that lands when it strikes the rival's WEAPON (default CLASH_FACTOR 0.25). */
  clash?: number;
  /** true: every ray lands its OWN hit (fork prongs). false: ATK is shared between touched parts. */
  perRay?: boolean;
  /** Shove the rival back on every hit (N·s impulse). The ram's 3.2 is the reference. */
  knockback?: number;
  /** Flipper: upward speed (m/s) given to the rival on a hit, and spin (rad/s) to tip it over. */
  launch?: { up: number; spin: number };
  /** Tape: for `seconds` after a hit the rival's drive is weakened to `factor` and its weapons reload at `weapon` speed. */
  sticky?: { factor: number; seconds: number; weapon: number };
  /** Whisk: damage × `light` on parts lighter than `mass`, × `armored` on parts with any defense. */
  lightBonus?: { mass: number; light: number; armored: number };
  /** Share of a hit that stresses the hit part's bonds (shakes it loose). Default TOOL_BOND_SHARE. */
  bondShare?: number;
  /** Digs dirt when its rays touch the ground (drill, saw). */
  digs?: boolean;
  /** Spinning rotor: which local axis it turns around, and which way. Speed follows the ATK/3 rule. */
  spin?: { axis: "x" | "z"; sign: 1 | -1 };
  /**
   * Projectile: launch speed (m/s), gravity scale and life (s). Bands are LOBBED: the shooter works out
   * the low arc that lands on the rival's core (a bit above its centre), with a little wobble, so bands
   * often sail over a front weapon and smack the top of the machine.
   */
  projectile?: { speed: number; gravity: number; life: number };
  /** Beam length (m). */
  beam?: number;
  /** Beam: it aims at the rival's core and sweeps up and down by this angle (radians) — sunlight wobbling. */
  sweep?: number;
  /** Effects style. */
  fx: WeaponFx;
  /** One-line role for the UI (Workshop/Shop could show it). */
  role: string;
}

/**
 * Every weapon in the game. ram / drill / saw keep their v0.1.7 numbers EXACTLY (pierce 0.3 / 0.4 / 0.3,
 * ram knockback 3.2, drill & saw dig), so the approved battle rules are unchanged.
 */
export const WEAPONS: Partial<Record<PartId, WeaponSpec>> = {
  // ── the original three ──
  // (reach 0.45 = the v0.1.7 TOOL_ON_GAP, kept exactly for the original three)
  ram: { kind: "melee", reach: 0.45, preferredRange: 0, pierce: 0.3, knockback: 3.2, fx: "wood", role: "Shover" },
  drill: { kind: "melee", reach: 0.45, preferredRange: 0, pierce: 0.4, digs: true, spin: { axis: "x", sign: 1 }, fx: "metal", role: "Borer" },
  saw: { kind: "melee", reach: 0.45, preferredRange: 0, pierce: 0.3, digs: true, spin: { axis: "z", sign: -1 }, fx: "metal", role: "Cutter" },
  // ── v0.1.11 household weapons ──
  pencil: { kind: "melee", preferredRange: 0.35, pierce: 0.6, armorPierce: 0.5, fx: "wood", role: "Long reach · armor piercing" },
  fork: { kind: "melee", preferredRange: 0, perRay: true, pierce: 0.4 /* lead v0.1.12: was 0.15 */, fx: "metal", role: "Multi-hit prongs" },
  whisk: {
    kind: "spin", preferredRange: 0, spin: { axis: "x", sign: 1 },
    lightBonus: { mass: 0.45, light: 2, armored: 0.5 }, fx: "metal", role: "Shreds light parts",
  },
  stapler: { kind: "smash", preferredRange: 0, knockback: 3.2, bondShare: 0.35, pierce: 0.2, fx: "heavy", role: "Slow heavy smash" },
  tape: { kind: "melee", preferredRange: 0, sticky: { factor: 0.5, seconds: 2, weapon: 0.6 }, fx: "sticky", role: "Slows the rival" },
  flipper: { kind: "flipper", preferredRange: 0, launch: { up: 3.4, spin: 1.1 }, clash: 0.6, knockback: 1.5, fx: "spring", role: "Launch & tip over" },
  bander: { kind: "projectile", reach: 5, preferredRange: 2.2, projectile: { speed: 6.8, gravity: 1, life: 1.6 }, fx: "rubber", role: "Ranged shooter" },
  magnifier: { kind: "beam", reach: 3, preferredRange: 1.6, beam: 3.2, sweep: 0.32, armorPierce: 1, fx: "heat", role: "Armor-melting beam" },
};

/** The spec of a weapon part, or undefined for non-weapons. */
export const weaponSpec = (id: PartId) => WEAPONS[id];

/**
 * How close (gap in m between the two machines' cells) a weapon must be to hit.
 * Ray weapons: the gap is measured between the machines' blocks, but a weapon sticks out past its block
 * (and the rival's weapon sticks out toward us just as far), so a weapon whose rays end `p` cells past
 * its block can hit at a gap of about 2·p cells, plus a little slack.
 * (ram: rays end 0.25 past → 0.45 m, the old TOOL_ON_GAP; pencil: 1.12 past → 1.42 m.)
 */
export function reachOf(id: PartId) {
  const w = WEAPONS[id];
  if (!w) return 0;
  if (w.reach !== undefined) return w.reach;
  const rays = TOOLS[id]?.rays || [];
  const tip = Math.max(0.5, ...rays.map((r) => r.from[0] + r.length));
  return ((tip - 0.5) * 2 + 0.3) * CELL;
}
/** Longest reach (m) among the given parts' weapons (0 when none). The AI uses this to switch the tool on. */
export function maxReach(ids: Iterable<PartId>) {
  let r = 0;
  for (const id of ids) r = Math.max(r, reachOf(id));
  return r;
}
/** The preferred fighting gap (m) of the given parts' weapons: the biggest one wins (a shooter hangs back). */
export function preferredRange(ids: Iterable<PartId>) {
  let r = 0;
  for (const id of ids) r = Math.max(r, WEAPONS[id]?.preferredRange ?? 0);
  return r;
}
