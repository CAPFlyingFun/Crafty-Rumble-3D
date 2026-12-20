/*
 * Crafty Rumble 3D — performance meter + graphics quality (agent ui, v0.1.11).
 *
 * Three jobs:
 *  1. FpsMeter: a FIVE-SECOND rolling average of frames per second. One slow frame no longer makes the
 *     counter jump around; you see how the game has really been running lately.
 *  2. Quality presets (low / medium / high): pixel ratio, shadows, antialias, particle and grass density.
 *  3. AutoQuality: in "Auto" mode it steps the preset DOWN when the 5 s average stays under ~45 FPS and
 *     back UP when it is comfortably above ~58 FPS, with cool-downs so it never flickers back and forth.
 *
 * Other systems never read settings directly. They ask `getQuality()` once and subscribe with
 * `onQualityChange(cb)` to hear about changes:
 *
 *     import {getQuality,onQualityChange} from './perf';
 *     onQualityChange(q => myGrass.setDensity(q.grass));   // called right away AND on every change
 *
 * The pure classes (FpsMeter, AutoQuality) have no DOM or Three.js code, so tests can run them in Node.
 */

export type QualityLevel = 'low' | 'medium' | 'high';
export type QualitySetting = 'auto' | QualityLevel;

/** What each preset changes. Numbers from 0..1 are "share of the full amount". */
export interface QualityPreset {
  level: QualityLevel;
  /** Highest device pixel ratio we render at (phones are 3×; 3× would cost ~3.5× the pixels of 1.6×). */
  pixelRatio: number;
  /** Shadows on/off, the shadow map size and whether the soft (more expensive) filter is used. */
  shadows: boolean;
  shadowMapSize: number;
  softShadows: boolean;
  /** Update the arena shadow map every N frames (1 = every frame). Things move slowly enough at 2. */
  shadowEvery: number;
  /** Edge smoothing. The browser only lets us choose this when the canvas is created → applies next launch. */
  antialias: boolean;
  /** Sparks, smoke, debris bits … (1 = everything). */
  particles: number;
  /** Grass tufts and small scenery (1 = everything). */
  grass: number;
}

export const PRESETS: Record<QualityLevel, QualityPreset> = {
  high: { level: 'high', pixelRatio: 1.75, shadows: true, shadowMapSize: 1024, softShadows: true, shadowEvery: 1, antialias: true, particles: 1, grass: 1 },
  medium: { level: 'medium', pixelRatio: 1.35, shadows: true, shadowMapSize: 1024, softShadows: false, shadowEvery: 2, antialias: true, particles: 0.65, grass: 0.6 },
  low: { level: 'low', pixelRatio: 1, shadows: false, shadowMapSize: 512, softShadows: false, shadowEvery: 4, antialias: false, particles: 0.35, grass: 0.3 },
};
const ORDER: QualityLevel[] = ['low', 'medium', 'high'];

// ───────────── 1. Five-second rolling FPS average ─────────────
/**
 * Keeps the time of every frame from the last `windowSec` seconds in a ring buffer (no garbage each
 * frame). average() = frames ÷ time they took. Long pauses (tab hidden, breakpoint) are skipped so they
 * don't drag the number down.
 */
export class FpsMeter {
  private dts: Float64Array;
  private head = 0;
  private count = 0;
  private sum = 0;
  constructor(public windowSec = 5, capacity = 1200) {
    this.dts = new Float64Array(capacity); // 1200 frames = 5 s at 240 Hz, plenty
  }
  /** Add one frame that took `dt` seconds. */
  push(dt: number) {
    if (!(dt > 0) || dt > 0.5) return; // ignore paused / backgrounded gaps
    // drop the oldest frames while the window is over its length (or the buffer is full)
    while (this.count > 0 && (this.sum + dt > this.windowSec || this.count >= this.dts.length)) {
      const tail = (this.head - this.count + this.dts.length) % this.dts.length;
      this.sum -= this.dts[tail];
      this.count--;
    }
    this.dts[this.head] = dt;
    this.head = (this.head + 1) % this.dts.length;
    this.count++;
    this.sum += dt;
  }
  /** Seconds of frames currently in the window (reaches windowSec once it's "full"). */
  get span() {
    return this.sum;
  }
  /** True when a whole window of frames has been measured, so the average means something. */
  get full() {
    return this.sum >= this.windowSec * 0.96;
  }
  /** Average FPS over the window (0 before the first frame). */
  average() {
    return this.sum > 0 ? this.count / this.sum : 0;
  }
  reset() {
    this.head = this.count = 0;
    this.sum = 0;
  }
}

// ───────────── 3. Automatic quality ─────────────
/**
 * Decides when Auto mode should change preset. Feed it the meter every frame with `update(meter, now)`;
 * it returns the new level when it wants a change (otherwise null).
 *
 *  - Step DOWN when a full 5 s window averages under `low` FPS (default 45).
 *  - Step UP when a full window averages over `high` FPS (default 58) AND at least `raiseAfter` seconds
 *    have passed since the last change.
 *  - If a step up has to be undone soon after (the device couldn't hold it), wait twice as long before
 *    trying to step up again (up to 2 minutes). This stops low↔medium ping-pong.
 * After any change the caller resets the meter so the next decision only sees the new preset.
 */
export class AutoQuality {
  low = 45;
  high = 58;
  raiseAfter = 12; // seconds
  private lastChange = -Infinity;
  private lastRaise = -Infinity;
  constructor(public level: QualityLevel = 'high') {}
  update(meter: FpsMeter, nowSec: number): QualityLevel | null {
    if (!meter.full) return null;
    const fps = meter.average(),
      i = ORDER.indexOf(this.level);
    if (fps < this.low && i > 0) {
      // undoing a recent raise → be more patient before the next raise
      if (nowSec - this.lastRaise < this.raiseAfter * 2) this.raiseAfter = Math.min(120, this.raiseAfter * 2);
      return this.set(ORDER[i - 1], nowSec);
    }
    if (fps > this.high && i < ORDER.length - 1 && nowSec - this.lastChange >= this.raiseAfter) {
      this.lastRaise = nowSec;
      return this.set(ORDER[i + 1], nowSec);
    }
    return null;
  }
  private set(level: QualityLevel, nowSec: number) {
    this.level = level;
    this.lastChange = nowSec;
    return level;
  }
}

// ───────────── 2. Settings + subscriptions (the part the game uses) ─────────────
/** Graphics settings live in their own localStorage key, so the main save format is untouched. */
export interface GraphicsSettings {
  quality: QualitySetting;
  /** Frosted-glass blur behind panels (backdrop-filter). Turning it off helps weaker phones. */
  glass: boolean;
  /** Show the small FPS badge. */
  fps: boolean;
  /** The level Auto mode last settled on, so the next launch starts there instead of at "high". */
  autoLevel: QualityLevel;
}
const KEY = 'crafty-rumble-graphics';
const DEFAULTS: GraphicsSettings = { quality: 'auto', glass: true, fps: true, autoLevel: 'high' };
const isLevel = (v: unknown): v is QualityLevel => v === 'low' || v === 'medium' || v === 'high';

/** Read stored settings. `legacy` = the old save.quality ('auto' | 'low' | 'high') for the very first run. */
export function loadGraphics(legacy?: string, storage: Pick<Storage, 'getItem'> | null = safeStorage()): GraphicsSettings {
  let s: Partial<GraphicsSettings> = {};
  try {
    s = JSON.parse(storage?.getItem(KEY) || '{}') || {};
  } catch {}
  const quality = s.quality === 'auto' || isLevel(s.quality) ? s.quality : legacy === 'low' || legacy === 'high' ? legacy : 'auto';
  return {
    quality,
    glass: typeof s.glass === 'boolean' ? s.glass : DEFAULTS.glass,
    fps: typeof s.fps === 'boolean' ? s.fps : DEFAULTS.fps,
    autoLevel: isLevel(s.autoLevel) ? s.autoLevel : DEFAULTS.autoLevel,
  };
}
function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

let settings: GraphicsSettings = loadGraphics();
const meter = new FpsMeter(5);
const auto = new AutoQuality(settings.autoLevel);
let current: QualityPreset = PRESETS[settings.quality === 'auto' ? auto.level : settings.quality];
const listeners = new Set<(q: QualityPreset) => void>();
const fpsListeners = new Set<(fps: number, q: QualityPreset) => void>();

function save() {
  try {
    safeStorage()?.setItem(KEY, JSON.stringify(settings));
  } catch {}
}
function apply(level: QualityLevel) {
  if (current.level === level) return;
  current = PRESETS[level];
  meter.reset(); // measure the new preset from scratch
  for (const cb of listeners) cb(current);
}
function applyGlass() {
  if (typeof document !== 'undefined') document.documentElement.classList.toggle('no-glass', !settings.glass);
}

/** The preset in use right now. */
export const getQuality = () => current;
/** The user's choice: 'auto' | 'low' | 'medium' | 'high'. */
export const getGraphics = (): Readonly<GraphicsSettings> => settings;
/**
 * Call `cb` now with the current preset and again whenever it changes. Returns an "unsubscribe" function.
 * Sky, environment and weapon systems use this to scale their own detail (their `setQuality()`).
 */
export function onQualityChange(cb: (q: QualityPreset) => void) {
  listeners.add(cb);
  cb(current);
  return () => listeners.delete(cb);
}
/** Hear the 5 s average FPS (about twice a second). */
export function onFps(cb: (fps: number, q: QualityPreset) => void) {
  fpsListeners.add(cb);
  return () => fpsListeners.delete(cb);
}
/** Change any graphics setting from the Settings screen. */
export function setGraphics(patch: Partial<GraphicsSettings>) {
  settings = { ...settings, ...patch };
  save();
  applyGlass();
  apply(settings.quality === 'auto' ? auto.level : settings.quality);
}
/** First run: adopt the old save.quality value and turn the glass class on/off. */
export function initGraphics(legacyQuality?: string) {
  settings = loadGraphics(legacyQuality);
  auto.level = settings.autoLevel;
  current = PRESETS[settings.quality === 'auto' ? auto.level : settings.quality];
  applyGlass();
}

let lastFrame = 0,
  lastReport = 0;
/** Call once per animation frame (main loop). Measures FPS and runs Auto quality. */
export function perfFrame(nowMs: number) {
  if (lastFrame) meter.push((nowMs - lastFrame) / 1000);
  lastFrame = nowMs;
  if (settings.quality === 'auto') {
    const next = auto.update(meter, nowMs / 1000);
    if (next) {
      settings.autoLevel = next;
      save();
      apply(next);
    }
  }
  if (nowMs - lastReport > 500) {
    lastReport = nowMs;
    const avg = meter.average();
    if (avg > 0) for (const cb of fpsListeners) cb(avg, current);
  }
}
/** 5 s average FPS right now. */
export const averageFps = () => meter.average();
