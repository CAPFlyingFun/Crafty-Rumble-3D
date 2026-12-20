// ============================================================================
// wind.ts -- ONE SHARED WIND for the whole arena.
//
// The weather system (weather.ts) sets the wind every frame; anything that
// wants to move with it just READS this object -- grass sway, flying debris,
// flags, smoke, dust. Nothing else needs to know which weather it is.
//
//   import { wind, windSway } from './atmosphere/wind';
//   blade.rotation.z = windSway(blade.position.x, 0.25);   // grass
//   smoke.position.x += wind.x * wind.speed * dt;            // drifting smoke
//
// In a shader, pass `wind.x`, `wind.strength`, `wind.gust` and `wind.time`
// in as uniforms each frame (cheap: four numbers).
// ============================================================================

export interface Wind {
  /** Direction the wind blows TOWARD, flattened on the ground (x along the arena, z toward the camera). Unit length. */
  x: number;
  z: number;
  /** Steady strength 0 (calm) .. 1 (gale), from the weather. */
  strength: number;
  /** The gust on top of it right now, 0..1 (changes smoothly over a few seconds). */
  gust: number;
  /** strength + gust together, 0..~1.6: the one number most things want. */
  now: number;
  /** How fast things carried by the wind drift, world units per second (a calm breeze ~0.3, a gale ~3). */
  speed: number;
  /** Seconds of wind so far (feed it into sin() to sway things). */
  time: number;
}

/** THE wind. Read it anywhere; only the weather system writes it. */
export const wind: Wind = { x: 1, z: 0, strength: 0.25, gust: 0, now: 0.25, speed: 0.6, time: 0 };

/** Pseudo-random but smooth 0..1 wobble (a few sines of unrelated speeds), no allocations. */
function wobble(t: number, seed: number) {
  return 0.5 + 0.25 * Math.sin(t * 0.73 + seed) + 0.15 * Math.sin(t * 1.91 + seed * 2.3) + 0.1 * Math.sin(t * 4.1 + seed * 0.7);
}

/**
 * Moves the wind on by dt seconds toward the weather's `strength` (0..1) and `gustiness` (0..1).
 * `direction` is +1 (blowing toward +x) or -1. Called by the weather system once a frame.
 */
export function updateWind(dt: number, strength: number, gustiness: number, direction = 1) {
  wind.time += dt;
  // the steady part eases toward the weather's value, so a weather change never jerks the grass
  wind.strength += (strength - wind.strength) * Math.min(1, dt * 0.8);
  // gusts: a smooth wobble, sharpened so they come in bursts rather than a constant hum
  const g = wobble(wind.time * 0.6, 3.7);
  wind.gust = Math.max(0, (g - 0.45) * 1.8) * gustiness * (0.3 + wind.strength);
  wind.now = wind.strength + wind.gust;
  // the direction swings a little (never reverses during a match), slightly toward/away from the camera
  const swing = (wobble(wind.time * 0.15, 9.1) - 0.5) * 0.5;
  wind.x = direction * Math.cos(swing);
  wind.z = Math.sin(swing);
  wind.speed = 0.25 + wind.now * 2.6;
}

/**
 * How far something anchored at `x` (a grass blade, a flag) leans right now, in radians, for a thing
 * whose biggest lean is `max`. Neighbours lean almost together, so a gust visibly rolls across the field.
 */
export function windSway(x: number, max = 0.3): number {
  const wave = Math.sin(wind.time * (1.2 + wind.now * 1.5) - x * 0.9) * 0.35 + 0.65;
  return wind.x * max * Math.min(1, wind.now) * wave;
}
