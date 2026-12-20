/*
 * Shared WIND + QUALITY state for everything that grows in the environment (env agent, v0.1.11).
 *
 * WIND: every swaying thing (grass blades, giant blades, clover, dandelions) reads the SAME three
 * shader uniforms, so one call to `setWind()` bends the whole backyard at once. The sky/weather
 * agent (src/atmosphere/) can call `setWind(direction, strength)` when the weather changes;
 * until then a gentle breeze blows from the left.
 *
 * QUALITY: `setQuality('low' | 'med' | 'high')` thins out grass, props and little creatures so
 * slower phones keep a smooth frame rate. Anything that cares registers a listener with
 * `onQuality()` and is told straight away and again on every change.
 */
import * as T from "three";

/** The shader uniforms every wind-swayed material shares (same objects → one update moves all). */
export const windUniforms = {
  /** Seconds since start (drives the sway animation). */
  uTime: { value: 0 },
  /** Which way the wind blows, in the ground plane: (x, z), length 1. */
  uWindDir: { value: new T.Vector2(1, 0) },
  /** How hard it blows: 0 = still, 0.35 = gentle breeze (default), 1 = strong wind, 2 = storm. */
  uWindStrength: { value: 0.35 },
};

/**
 * Change the wind for the whole environment.
 * @param direction angle in radians in the ground plane (0 = blowing toward +x / screen right,
 *                  Math.PI = toward the left, -Math.PI/2 = toward the camera).
 * @param strength  0 still · 0.35 breeze · 1 windy · 2 storm (values above 3 are clamped).
 */
export function setWind(direction: number, strength: number) {
  windUniforms.uWindDir.value.set(Math.cos(direction), Math.sin(direction));
  windUniforms.uWindStrength.value = Math.max(0, Math.min(3, strength));
}
/** Current wind, e.g. for drifting particles: direction vector (x, z) and strength. */
export const wind = () => ({
  x: windUniforms.uWindDir.value.x,
  z: windUniforms.uWindDir.value.y,
  strength: windUniforms.uWindStrength.value,
});
/** Advance the sway clock (the View calls this once per frame with its clock in seconds). */
export function tickWind(seconds: number) {
  windUniforms.uTime.value = seconds;
}

export type EnvQuality = "low" | "med" | "high";
let quality: EnvQuality = "high";
const listeners = new Set<(q: EnvQuality) => void>();
/** Thin out (low), trim (med) or show everything (high). Safe to call every frame; only changes notify. */
export function setQuality(q: EnvQuality) {
  if (q === quality) return;
  quality = q;
  for (const f of listeners) f(q);
}
export const getQuality = () => quality;
/** Run `f` now with the current quality, and again whenever it changes. Returns an "unsubscribe" function. */
export function onQuality(f: (q: EnvQuality) => void) {
  listeners.add(f);
  f(quality);
  return () => listeners.delete(f);
}
/** Turn the View's 0.4..1 "detail" number into a quality step. */
export const qualityFromDetail = (detail: number): EnvQuality =>
  detail < 0.6 ? "low" : detail < 0.9 ? "med" : "high";
/** How much of each thing to show at each quality (1 = all of it). */
export const DENSITY: Record<EnvQuality, number> = { low: 0.35, med: 0.65, high: 1 };

/*
 * THE SWAY SHADER: added to an ordinary lit three.js material (so sun, shadows and fog all still
 * work). Each vertex carries a `bend` number (0 at the root that never moves .. 1 at the tip).
 * The tip leans with the wind, bobs with gusts (two sine waves at different speeds so it never
 * looks mechanical) and each plant gets its own phase from where it stands, so neighbours don't
 * move in lock-step. Idea adapted from Galaxy Defenders' floraMaterial.ts.
 */
const SWAY_COMMON = /* glsl */ `
  attribute float bend;
  uniform float uTime, uWindStrength, uSway;
  uniform vec2 uWindDir;
  float swayHash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
`;
const SWAY_PROJECT = /* glsl */ `
  vec4 mvPosition = vec4(transformed, 1.0);
  vec3 swayFoot = vec3(0.0);
  float swayHeight = 1.0;
  #ifdef USE_INSTANCING
    mvPosition = instanceMatrix * mvPosition;
    swayFoot = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    swayHeight = length(instanceMatrix[1].xyz); // the plant's height = its y scale
  #endif
  {
    float ph = swayHash(swayFoot) * 6.2832;
    // a wave of wind rolling across the yard (the dot() makes gusts travel in the wind direction)
    float roll = dot(swayFoot.xz, uWindDir) * 0.45;
    float gust = 0.55 + 0.6 * sin(uTime * 1.6 - roll + ph) + 0.25 * sin(uTime * 3.7 - roll * 1.7 + ph * 1.3);
    float flutter = sin(uTime * 9.0 + ph * 3.0) * 0.08;
    float b = bend * bend;                         // bends more and more toward the tip
    float push = (uWindStrength * gust + flutter * (0.3 + uWindStrength)) * b * uSway * swayHeight;
    mvPosition.xz += uWindDir * push;
    mvPosition.y -= abs(push) * 0.25 * bend;       // a leaning blade gets a little shorter
  }
  mvPosition = modelViewMatrix * mvPosition;
  gl_Position = projectionMatrix * mvPosition;
`;

/**
 * Make a lit material that sways in the shared wind.
 * @param sway how far tips move per unit of plant height (0.35 grass, ~0.12 for stiff giant blades).
 */
export function swayMaterial(
  params: T.MeshStandardMaterialParameters,
  sway = 0.35,
  key = "sway",
) {
  const m = new T.MeshStandardMaterial(params);
  const uSway = { value: sway };
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, windUniforms, { uSway });
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\n" + SWAY_COMMON)
      .replace("#include <project_vertex>", SWAY_PROJECT);
  };
  m.customProgramCacheKey = () => key;
  m.userData.shared = true; // lives as long as the game: Terrain.dispose() must not free it
  return m;
}
