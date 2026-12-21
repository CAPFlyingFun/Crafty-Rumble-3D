/**
 * Battle cameras (v0.1.25) — the pure logic, kept apart from three.js so it can be tested.
 *
 *  side      the classic side-on camera (default; orthographic, both machines framed)
 *  chase     low behind YOUR machine, following it over the hills (perspective)
 *  fpv       first person from your cockpit's SEAT — it moves, tilts and bounces with the cockpit
 *  arena     pulled back: the whole fight and its surroundings
 *  director  picks the shot for you (closing in, big hits, parts breaking off, the K.O.)
 *
 * The view never changes how the machine drives: it is separate from Manual / Auto.
 */
import * as catalog from './catalog';
import type { FxKind } from './fx/events';

export type CamView = 'side' | 'chase' | 'fpv' | 'arena' | 'director';
/** A shot the renderer can draw. The director also uses 'ko' (a close side shot of the knockout). */
export type Shot = Exclude<CamView, 'director'> | 'ko';

export const VIEWS: CamView[] = ['side', 'chase', 'fpv', 'arena', 'director'];
export const VIEW_LABEL: Record<CamView, string> = {
  side: 'Side',
  chase: 'Chase',
  fpv: 'First person',
  arena: 'Arena',
  director: 'Director',
};
/** The camera button cycles through the views in this order. */
export const nextView = (v: CamView): CamView => VIEWS[(VIEWS.indexOf(v) + 1) % VIEWS.length];
export const isView = (v: unknown): v is CamView => typeof v === 'string' && (VIEWS as string[]).includes(v);

/**
 * First person only works while your cockpit is still on the machine. If it was destroyed (or the
 * machine has none), first person falls back to the chase camera.
 */
export function shotFor(view: Exclude<CamView, 'director'>, cockpitAlive: boolean): Shot {
  return view === 'fpv' && !cockpitAlive ? 'chase' : view;
}

// ── Seats ─────────────────────────────────────────────────────────────────────────────────────────
/**
 * Where you sit in a cockpit: `at` is in CELL units, relative to the part's centre, in the part's OWN
 * space (machine forward = +x, up = +y), so it follows the part's rotation and size automatically.
 * `fov` is the vertical field of view in degrees (a wide bubble canopy can use more than a thimble).
 */
export interface Seat {
  at: [number, number, number];
  fov: number;
}
/** The Starter cockpit's seat: just above its roof, at the front, looking forward. */
export const DEFAULT_SEAT: Seat = { at: [0.12, 0.62, 0], fov: 75 };
/**
 * ── INTEGRATION POINT (cockpits) ──
 * The COCKPITS update adds `seatOf(id)` to catalog.ts (one seat per cockpit design). Until it exists,
 * every cockpit uses DEFAULT_SEAT. Nothing else in the camera code needs to change when it lands.
 */
export function seatFor(id: string): Seat {
  const fn = (catalog as unknown as { seatOf?: (id: string) => Seat | null | undefined }).seatOf;
  return fn?.(id) ?? DEFAULT_SEAT;
}

// ── Shake ─────────────────────────────────────────────────────────────────────────────────────────
/** Settings slider 0–100. The default (60) is the shake the game always had; 100 is ~1.7× that. */
export const SHAKE_DEFAULT = 60;
export const shakeScale = (pct: number) => Math.max(0, Math.min(100, pct)) / SHAKE_DEFAULT;

// ── Stabilized first person ───────────────────────────────────────────────────────────────────────
/**
 * Stabilized first person keeps the cockpit's POSITION but not its wobble: the horizon stays level
 * (no roll), the heading follows the cockpit, and the nose-up/down is smoothed and kept small.
 * `fx,fy,fz` = the cockpit's forward direction in the world. Returns the new [yaw, pitch].
 */
export const STABLE_PITCH_MAX = 0.3; // radians (~17°)
export function stabilize(fx: number, fy: number, fz: number, prevPitch: number, dt: number): [number, number] {
  const flat = Math.hypot(fx, fz);
  // yaw around +y, measured so that facing +x gives yaw = 0 (matches the camera build in view.ts)
  const yaw = flat > 1e-6 ? Math.atan2(-fz, fx) : 0;
  const raw = Math.atan2(fy, Math.max(1e-6, flat));
  const target = Math.max(-STABLE_PITCH_MAX, Math.min(STABLE_PITCH_MAX, raw * 0.5));
  const pitch = prevPitch + (target - prevPitch) * Math.min(1, dt * 3);
  return [yaw, pitch];
}

// ── Director ──────────────────────────────────────────────────────────────────────────────────────
export interface DirectorInput {
  /** Distance between the machines (world units). */
  gap: number;
  /** How fast they close in (units/s, positive = getting closer). */
  closing: number;
  /** Battle notes this frame (hits, crashes, parts breaking). */
  events: { kind: FxKind; power: number }[];
  /** The match has a result (K.O. / time). */
  over: boolean;
  /** First person is possible (your cockpit is alive). */
  fpvOk: boolean;
}
/** Seconds a normal shot is held before the director may cut again. */
export const DIRECTOR_HOLD = 2.4;
/** Big moments can cut early, but never before this. */
export const DIRECTOR_MIN = 0.8;
/** A hit at least this big (or a crash / part breaking off) is a "big moment". */
export const BIG_HIT = 9;

/**
 * Chooses shots like a TV director: wide while the machines are far apart, chase while they charge,
 * side-on for the brawl, a quick first-person punch-in on big moments, and a close side shot for the K.O.
 */
export class Director {
  shot: Shot = 'arena';
  held = 0;
  private punch = false; // the current shot is a short punch-in after a big moment
  update(dt: number, s: DirectorInput): Shot {
    this.held += dt;
    if (s.over) return this.cut('ko');
    if (this.shot === 'ko') this.cut('side'); // (a new match)
    const big = s.events.some((e) => e.kind === 'break' || e.kind === 'crash' || ((e.kind === 'hit' || e.kind === 'clash') && e.power >= BIG_HIT));
    if (big && this.held >= DIRECTOR_MIN && !this.punch) {
      this.punch = true;
      return this.cut(s.fpvOk ? 'fpv' : 'side');
    }
    const hold = this.punch ? 1.6 : DIRECTOR_HOLD;
    if (this.held < hold) return this.shot;
    this.punch = false;
    const want: Shot = s.gap > 7 ? 'arena' : s.gap > 2.6 && s.closing > 0.4 ? 'chase' : 'side';
    return want === this.shot ? this.shot : this.cut(want);
  }
  private cut(to: Shot): Shot {
    if (to !== this.shot) this.held = 0;
    this.shot = to;
    return to;
  }
  reset() {
    this.shot = 'arena';
    this.held = 0;
    this.punch = false;
  }
}
