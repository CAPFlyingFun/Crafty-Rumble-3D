// ============================================================================
// weather.ts -- THE WEATHER OF ONE BATTLE: which preset, slow changes, wind,
// lightning. Pure logic (no WebGL), so it is unit-tested in Node.
//
//   const w = new WeatherSystem();
//   w.startBattle();            // picks a random preset (weighted toward nice)
//   w.update(dt);               // every frame: blends, changes, moves the wind
//   w.look                      // the blended look the sky/lights/rain draw
//   w.gameplay                  // grip/visibility... ALL 1.0 for now
//
// A battle may slowly turn into a neighbouring weather (clouds gather, rain
// clears) once, somewhere around 35-75 seconds in, blending over ~14 seconds.
// ============================================================================
import {
  PRESETS, type WeatherName, type WeatherLook, type WeatherGameplay,
  blendLook, copyLook, defaultGameplay, nextWeather, pickWeather, smooth01,
} from './presets';
import { updateWind, wind } from './wind';

/** How long a weather change takes to blend, seconds. */
export const CHANGE_SECONDS = 14;
/** Chance that a battle's weather changes at all during the match. */
export const CHANGE_CHANCE = 0.45;

export class WeatherSystem {
  /** The weather we are in (or moving away from). */
  current: WeatherName = 'sunny';
  /** The weather we are moving toward (same as current when settled). */
  target: WeatherName = 'sunny';
  /** 0..1 progress of the change from current to target. */
  progress = 1;
  /** The blended look right now. Read every frame by the sky, lights, rain. Never replaced (same object). */
  readonly look: WeatherLook = copyLook(PRESETS.sunny.look);
  /** Gameplay multipliers (all 1.0 for now: weather is visual only). Never replaced (same object). */
  readonly gameplay: WeatherGameplay = defaultGameplay();
  /** A lightning flash right now, 0..1 (storms only). */
  flash = 0;
  /** Seconds since the battle started. */
  elapsed = 0;
  /** When (elapsed seconds) the weather will start to change; Infinity = it stays. */
  changeAt = Infinity;
  /** +1 the wind blows toward +x, -1 toward -x (picked per battle). */
  windDirection = 1;
  /** A forced weather (from `?weather=` or the debug hook): battles use it and it never changes by itself. */
  forced: WeatherName | null = null;
  private nextFlash = 4;
  private flashAge = 99;

  constructor(private random: () => number = Math.random) {}

  /** Starts a new battle's weather: the forced one if set, else a weighted random pick. */
  startBattle(): WeatherName {
    const name = this.forced ?? pickWeather(this.random, this.current);
    this.set(name, true);
    this.elapsed = 0;
    this.windDirection = this.random() < 0.5 ? -1 : 1;
    this.changeAt = !this.forced && this.random() < CHANGE_CHANCE ? 35 + this.random() * 40 : Infinity;
    this.nextFlash = 3 + this.random() * 5;
    return name;
  }

  /** Switches to a weather, instantly or blending over CHANGE_SECONDS. */
  set(name: WeatherName, instant = false) {
    if (instant) {
      this.current = this.target = name;
      this.progress = 1;
      blendLook(this.look, PRESETS[name].look, PRESETS[name].look, 1);
    } else if (name !== this.target) {
      // start the change from whatever is on screen now: freeze the blended look as the new "current"
      this.current = this.target;
      this.target = name;
      this.progress = 0;
      this.from = copyLook(this.look);
    }
    this.applyGameplay();
  }

  /** The look we are blending FROM (a frozen copy, so a change half-way through another one stays smooth). */
  private from: WeatherLook = copyLook(PRESETS.sunny.look);

  /** Moves the weather on by dt seconds. Call once a frame. */
  update(dt: number) {
    this.elapsed += dt;
    // a planned change during the match
    if (this.elapsed >= this.changeAt) {
      this.changeAt = Infinity;
      this.set(nextWeather(this.target, this.random));
    }
    // blending toward the target
    if (this.progress < 1) {
      this.progress = Math.min(1, this.progress + dt / CHANGE_SECONDS);
      blendLook(this.look, this.from, PRESETS[this.target].look, smooth01(this.progress));
      if (this.progress >= 1) this.current = this.target;
    }
    // lightning: a quick double flicker now and then, only as much as the look has lightning
    this.flashAge += dt;
    if (this.look.lightning > 0.05) {
      this.nextFlash -= dt * this.look.lightning;
      if (this.nextFlash <= 0) {
        this.flashAge = 0;
        this.nextFlash = 4 + this.random() * 9;
      }
    }
    const a = this.flashAge;
    this.flash = a < 0.08 ? 1 : a < 0.16 ? 0.15 : a < 0.24 ? 0.7 : Math.max(0, 0.7 - (a - 0.24) * 3);
    this.flash *= Math.min(1, this.look.lightning * 1.5);
    updateWind(dt, this.look.wind, this.look.gustiness, this.windDirection);
  }

  /** The preset we're in, or heading to (its label/icon for a HUD chip). */
  get preset() {
    return PRESETS[this.target];
  }

  /** The wind (same object as `wind` from wind.ts). */
  get wind() {
    return wind;
  }

  private applyGameplay() {
    Object.assign(this.gameplay, PRESETS[this.target].gameplay);
  }
}
