/**
 * Combat effect events (weapons agent, v0.1.11).
 *
 * The battle simulation (simulation.ts) never draws anything itself. When something worth showing
 * happens — a hit, a weapon clash, a part breaking off, a band being fired — it just writes a small
 * note into `Match.fx`. The renderer (fx/combatFx.ts, called from view.ts) reads the notes each frame,
 * turns them into sparks, chips, dust and smoke, and empties the list.
 *
 * Keeping this file free of Three.js means headless tests and probes stay fast.
 */
import type { WeaponFx } from "../weapons/defs";

export type FxKind =
  | "hit" //      a weapon (or projectile) hurt a part
  | "clash" //    weapon hit weapon: bright metal sparks
  | "crash" //    two machines slammed together
  | "break" //    a part was destroyed or knocked off: chunky chips in its colour
  | "dig" //      a drill/saw chewed the ground: dirt
  | "shoot" //    a projectile weapon fired (muzzle puff)
  | "splat" //    a projectile hit the ground
  | "launch"; //  a flipper flung the rival into the air

export interface FxEvent {
  kind: FxKind;
  x: number;
  y: number;
  z: number;
  /** Which way the hit was travelling (+1 right / -1 left), for spraying sparks the right way. */
  dir: number;
  /** How big (damage that got through, or a 0..1 size for non-damage events). */
  power: number;
  /** Colour of the part that was hit / broke (hex), for chips. */
  color: number;
  /** Weapon style that caused it, if any (picks spark colours: heat glows orange, tape is white…). */
  style?: WeaponFx | "crash";
}

/** The list never grows past this, even in headless runs where nobody empties it. */
export const MAX_FX_EVENTS = 96;

/** Add an event, dropping the oldest one if the list is full. */
export function pushFx(list: FxEvent[], e: FxEvent) {
  if (list.length >= MAX_FX_EVENTS) list.shift();
  list.push(e);
}
