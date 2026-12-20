// ============================================================================
// atmosphere/index.ts -- THE ARENA'S SKY, LIGHT, HAZE AND WEATHER, together.
//
// view.ts makes one Atmosphere and, in the arena, calls `update()` once a
// frame. The Atmosphere then:
//   1. moves the weather on (weather.ts: preset, slow changes, wind, lightning)
//   2. paints the sky (sky.ts) and the weather effects (effects.ts)
//   3. sets the SUN light, the SKY light (hemisphere), the exposure and the
//      fog to match, so the machines are lit by the same sky you see.
// In the Workshop / Home it steps aside and puts the original lights back.
//
// Handy for testing:  ?weather=rain  in the page address forces a weather
// (any name from presets.ts, or rain / golden / fog / storm / cloudy...), and
// in the browser console `__sky.setWeather('storm')` switches live.
// ============================================================================
import * as T from 'three';
import { createSky, type Sky } from './sky';
import { createEffects, type Effects, MAX_DROPS, MAX_MOTES } from './effects';
import { WeatherSystem } from './weather';
import { parseWeather, type WeatherName } from './presets';
import { wind } from './wind';

export { wind, windSway } from './wind';
export { PRESETS, WEATHER_NAMES, type WeatherName, type WeatherGameplay } from './presets';

export type AtmosphereQuality = 'low' | 'med' | 'high';

/** What each quality level draws. */
const QUALITY = {
  low: { octaves: 0, drops: 0.3, motes: 0.35, splashes: false, shadows: false, mist: true },
  med: { octaves: 3, drops: 0.6, motes: 0.7, splashes: true, shadows: true, mist: true },
  high: { octaves: 5, drops: 1, motes: 1, splashes: true, shadows: true, mist: true },
} as const;

export class Atmosphere {
  readonly weather: WeatherSystem;
  readonly sky: Sky;
  readonly effects: Effects;
  /** The arena's fog (one object, recoloured each frame -- never replaced). */
  readonly fog = new T.Fog(0xc4dbe0, 20, 52);
  /** Gameplay multipliers (all 1.0 for now). Same object as weather.gameplay. */
  get gameplay() {
    return this.weather.gameplay;
  }
  /** The shared wind (same object as `wind` from './wind'). */
  readonly wind = wind;
  quality: AtmosphereQuality = 'high';
  active = false;
  private defaults: { hemiSky: T.Color; hemiGround: T.Color; hemi: number; sun: T.Color; sunI: number; exposure: number };
  private scratch = new T.Color();
  private time = 0;

  constructor(
    private scene: T.Scene,
    private renderer: T.WebGLRenderer,
    private sun: T.DirectionalLight,
    private hemi: T.HemisphereLight,
    random: () => number = Math.random,
  ) {
    this.weather = new WeatherSystem(random);
    // `?weather=rain` (or any preset name) forces a weather for every battle
    try {
      const forced = parseWeather(new URLSearchParams(globalThis.location?.search ?? '').get('weather'));
      if (forced) this.weather.forced = forced;
    } catch {
      /* (no address bar, e.g. in tests) */
    }
    this.sky = createSky();
    this.effects = createEffects();
    this.sky.mesh.visible = false;
    this.effects.group.visible = false;
    scene.add(this.sky.mesh, this.effects.group);
    // remember the Workshop/Home lighting so it can be put back exactly
    this.defaults = {
      hemiSky: hemi.color.clone(), hemiGround: hemi.groundColor.clone(), hemi: hemi.intensity,
      sun: sun.color.clone(), sunI: sun.intensity, exposure: renderer.toneMappingExposure,
    };
    this.setQuality('high');
  }

  /** Arena on (sky, weather, its own lights and fog) or off (Workshop/Home lighting restored). */
  setActive(on: boolean) {
    this.active = on;
    this.sky.mesh.visible = on;
    this.effects.group.visible = on;
    if (on) {
      this.scene.fog = this.fog;
      this.apply();
    } else {
      const d = this.defaults;
      this.hemi.color.copy(d.hemiSky);
      this.hemi.groundColor.copy(d.hemiGround);
      this.hemi.intensity = d.hemi;
      this.sun.color.copy(d.sun);
      this.sun.intensity = d.sunI;
      this.renderer.toneMappingExposure = d.exposure;
    }
  }

  /** A new battle: pick its weather (weighted toward nice weather, or the forced one). */
  startBattle(): WeatherName {
    return this.weather.startBattle();
  }

  /** Switch weather now (debug / future "weather picker"); `instant` false blends over ~14 s. Accepts aliases like "rain". */
  setWeather(name: string, instant = true) {
    const w = parseWeather(name);
    if (!w) return false;
    this.weather.forced = w;
    this.weather.changeAt = Infinity;
    this.weather.set(w, instant);
    if (this.active) this.apply();
    return true;
  }

  /** Lets the battle pick weather by itself again (undoes setWeather / ?weather=). */
  clearForcedWeather() {
    this.weather.forced = null;
  }

  /** 'low' cuts clouds, cloud shadows and most particles; 'med' is in between; 'high' draws everything. */
  setQuality(q: AtmosphereQuality) {
    if (q === this.quality && this.sky.uniforms.uOctaves.value === QUALITY[q].octaves) return;
    this.quality = q;
    const Q = QUALITY[q];
    this.sky.uniforms.uOctaves.value = Q.octaves;
    // particles: draw only the first part of each buffer (drops/specks switch on in order)
    this.effects.rain.geometry.setDrawRange(0, Math.round(MAX_DROPS * Q.drops) * 6);
    this.effects.splashes.geometry.setDrawRange(0, Math.round(MAX_DROPS * Q.drops));
    this.effects.splashes.visible = Q.splashes;
    this.effects.motes.geometry.setDrawRange(0, Math.round(MAX_MOTES * Q.motes));
    this.effects.cloudShadows.visible = Q.shadows;
  }

  /**
   * Once a frame in the arena. `camera` is the arena's orthographic camera (already placed for this frame),
   * `camX` the x it follows, `ground` the dirt height. Sets every uniform and light; allocates nothing.
   */
  update(dt: number, camera: T.OrthographicCamera, camX: number, ground = 0) {
    if (!this.active) return;
    this.time += dt;
    this.weather.update(dt);
    const L = this.weather.look;
    // how far the wind has carried things so far (rain, specks, mist, cloud shadows all read it)
    const shared = this.effects.shared;
    shared.uTime.value = this.time;
    shared.uShift.value += wind.x * wind.speed * dt;
    shared.uCenter.value.set(camX, ground, 0);
    const viewH = camera.top - camera.bottom, viewW = camera.right - camera.left;
    const bufferH = this.renderer.getDrawingBufferSize(this.v2).y;
    shared.uPixels.value = bufferH / viewH;

    // SKY
    const s = this.sky.uniforms;
    s.uAspect.value = viewW / viewH;
    s.uCam.value.set(camX * 0.012, 0);
    // clouds drift with the wind (slower than things near us: they are far away)
    s.uDrift.value.x -= wind.x * (0.006 + wind.now * 0.03) * dt;
    s.uDrift.value.y += 0.0015 * dt;
    s.uFlash.value = this.weather.flash * 0.9;

    // RAIN: amount, slant from the wind, the box round the camera follows the zoom
    const R = this.effects.rainUniforms;
    R.uAmount.value = L.rain;
    R.uSlant.value = (wind.x * wind.speed) / 7.5;
    R.uBox.value.set(viewW + 4, viewH + 3);
    R.uOpacity.value = 0.32 + 0.3 * L.rain;
    this.effects.rain.visible = L.rain > 0.01;
    this.effects.splashes.visible = L.rain > 0.01 && QUALITY[this.quality].splashes;

    // MOTES
    const M = this.effects.moteUniforms;
    M.uAmount.value = L.motes;
    M.uWind.value = wind.now;
    M.uStretch.value = Math.min(1, Math.max(0, wind.now - 0.4) * 1.6);
    M.uBox.value.set(viewW + 3, 2.6);
    M.uColour.value.setHex(L.moteColour);
    // pollen glints brightest in full sun
    M.uOpacity.value = 0.45 + 0.4 * L.sunVisible;
    this.effects.motes.visible = L.motes > 0.01;

    // MIST: lighter than the haze colour; follows the camera sideways
    for (const m of this.effects.mists) {
      m.uniforms.uAmount.value = L.mist * m.strength;
      m.uniforms.uColour.value.setHex(L.fog).lerp(this.scratch.setRGB(1, 1, 1), 0.25);
      m.mesh.position.x = camX;
      m.mesh.visible = L.mist > 0.02;
    }

    // CLOUD SHADOWS: only with sun AND some (not total) cloud
    const S = this.effects.shadowUniforms;
    S.uView.value.set(camX + camera.left, viewW, camera.position.y + camera.bottom, viewH);
    S.uCover.value = L.cloudCover;
    S.uAmount.value = L.sunVisible * Math.min(1, L.cloudCover * 2.2) * (1 - Math.min(1, Math.max(0, (L.cloudCover - 0.75) * 4))) * 0.3;
    this.effects.cloudShadows.visible = S.uAmount.value > 0.01 && QUALITY[this.quality].shadows;

    this.apply();
  }
  private v2 = new T.Vector2();

  /** Sun direction for this weather (world offset from the point it lights; view.ts places the sun with it). */
  sunOffset(out: T.Vector3) {
    const h = this.weather.look.keyHeight;
    return out.set(-6 - 6 * (1 - h), 4 + 8 * h, 8);
  }

  /** Copies the blended look into the sky uniforms, the lights, exposure and fog. */
  private apply() {
    const L = this.weather.look, s = this.sky.uniforms;
    s.uZenith.value.setHex(L.zenith);
    s.uHorizon.value.setHex(L.horizon);
    s.uGlow.value.setHex(L.glow);
    s.uGlowAmount.value = L.glowAmount;
    s.uSun.value.setHex(L.sun);
    s.uSunVisible.value = L.sunVisible;
    s.uCloud.value = L.cloudCover;
    s.uCloudThick.value = L.cloudThick;
    s.uCloudLit.value.setHex(L.cloudLit);
    s.uCloudShade.value.setHex(L.cloudShade);
    // the sun sits between the timer and the rival's panel; lower at golden hour
    s.uSunUv.value.set(0.62, 0.62 + 0.24 * L.keyHeight);
    const flash = this.weather.flash;
    this.sun.color.setHex(L.keyColour);
    this.sun.intensity = L.keyIntensity;
    this.hemi.color.setHex(L.hemiSky);
    this.hemi.groundColor.setHex(L.hemiGround);
    this.hemi.intensity = L.hemiIntensity + flash * 2.2;
    this.renderer.toneMappingExposure = L.exposure + flash * 0.25;
    this.fog.color.setHex(L.fog);
    this.fog.near = L.fogNear;
    this.fog.far = L.fogFar;
    // (scene.background shows only if the sky ever fails: keep it the haze colour)
    if (this.scene.background instanceof T.Color) this.scene.background.setHex(L.fog);
  }
}
