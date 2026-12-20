// ============================================================================
// effects.ts -- THE WEATHER YOU CAN SEE IN THE ARENA ITSELF.
//
//  * RAIN       -- slanted streaks around the camera + little splashes on the dirt
//  * MOTES      -- floating specks: pollen glinting in the sun, dust, seed fluff
//                  blown in the wind (we are TINY, so a speck is pebble-sized!)
//  * MIST       -- soft drifting fog banks behind the fighters (never in front)
//  * CLOUD SHADOWS -- soft dark patches sliding across the world with the wind
//
// HOW THEY STAY CHEAP: every effect is ONE draw call whose geometry never
// changes. All the movement happens in the vertex shader from a few numbers
// (time, wind drift, camera position) sent each frame -- the CPU never loops
// over particles and nothing is allocated per frame. Low quality simply draws
// fewer of them (setDrawRange) and skips the cloud shadows.
// ============================================================================
import * as T from 'three';

/** Most raindrops / specks we ever draw (high quality, heaviest weather). */
export const MAX_DROPS = 700;
export const MAX_MOTES = 160;

/** The noise both mist and cloud shadows use (same value noise as the sky). */
const NOISE = /* glsl */ `
float h2(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float n2(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h2(i), h2(i + vec2(1.0, 0.0)), f.x), mix(h2(i + vec2(0.0, 1.0)), h2(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm3(vec2 p) { return (n2(p) * 0.57 + n2(p * 2.03 + 7.1) * 0.29 + n2(p * 4.1 + 3.3) * 0.14); }`;

/** A fixed pseudo-random number 0..1 for particle i, channel k (the same on every run). */
const rnd = (i: number, k: number) => {
  const x = Math.sin(i * 127.1 + k * 311.7) * 43758.5453;
  return x - Math.floor(x);
};

// ---- RAIN -----------------------------------------------------------------------------------------------------------

const RAIN_VERTEX = /* glsl */ `
attribute vec4 aSeed;     // x: across, y: fall offset, z: depth, w: which drops show first as rain gets heavier
attribute vec2 aCorner;   // x: -1/+1 side of the streak, y: 0 head .. 1 tail
uniform float uTime, uAmount, uShift, uSlant, uWidth;
uniform vec3 uCenter;     // camera x, ground y, unused
uniform vec2 uBox;        // width and height of the rain box round the camera
varying float vFade;
const float FALL = 7.5;   // world units a second: fat toy-scale drops fall fast
void main() {
  float shown = step(aSeed.w, uAmount);                     // fewer drops in light rain
  float speed = FALL * (0.85 + 0.3 * aSeed.y);
  float phase = fract(aSeed.y * 7.31 + uTime * speed / uBox.y);
  vec3 p;
  p.x = uCenter.x + (fract((aSeed.x * uBox.x + uShift - uCenter.x) / uBox.x) - 0.5) * uBox.x;
  p.y = uCenter.y + uBox.y * (1.0 - phase);
  p.z = -2.6 + aSeed.z * 6.0;
  // the streak points back along the way it falls (slanted by the wind); width sideways to that
  vec2 dir = normalize(vec2(uSlant, -1.0));
  float len = 0.22 + 0.16 * aSeed.y;
  p.xy -= dir * len * aCorner.y;
  p.xy += vec2(-dir.y, dir.x) * aCorner.x * uWidth * (1.0 - 0.6 * aCorner.y);
  vFade = (1.0 - aCorner.y) * shown;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  if (shown < 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);  // (hidden drops go off screen)
}`;
const RAIN_FRAGMENT = /* glsl */ `
uniform vec3 uColour;
uniform float uOpacity;
varying float vFade;
void main() { gl_FragColor = vec4(uColour, vFade * uOpacity); }`;

// SPLASHES: one per raindrop, at the spot where that drop just hit the dirt, for a quarter of a second.
const SPLASH_VERTEX = /* glsl */ `
attribute vec4 aSeed;
uniform float uTime, uAmount, uShift, uPixels;
uniform vec3 uCenter;
uniform vec2 uBox;
varying float vAge;
const float FALL = 7.5;
void main() {
  float shown = step(aSeed.w, uAmount) * step(abs(-2.6 + aSeed.z * 6.0), 1.9); // (only drops landing on the dirt strip)
  float speed = FALL * (0.85 + 0.3 * aSeed.y);
  float cycle = uBox.y / speed;
  float age = fract(aSeed.y * 7.31 + uTime * speed / uBox.y) * cycle;  // seconds since it landed
  vAge = age / 0.28;
  vec3 p = vec3(uCenter.x + (fract((aSeed.x * uBox.x + uShift - uCenter.x) / uBox.x) - 0.5) * uBox.x,
                uCenter.y + 0.02, -2.6 + aSeed.z * 6.0);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  gl_PointSize = uPixels * (0.06 + 0.16 * min(vAge, 1.0));
  if (shown < 0.5 || vAge > 1.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;
const SPLASH_FRAGMENT = /* glsl */ `
uniform vec3 uColour;
uniform float uOpacity;
varying float vAge;
void main() {
  // a flat little ring (an ellipse squashed to lie on the ground) that grows and fades
  vec2 q = (gl_PointCoord - 0.5) * vec2(1.0, 3.2);
  float d = length(q);
  float ring = smoothstep(0.5, 0.38, d) * smoothstep(0.18, 0.34, d);
  float a = ring * (1.0 - vAge) * uOpacity;
  if (a < 0.01) discard;
  gl_FragColor = vec4(uColour, a);
}`;

// ---- MOTES (floating specks) ----------------------------------------------------------------------------------------

const MOTE_VERTEX = /* glsl */ `
attribute vec4 aSeed;
uniform float uTime, uAmount, uShift, uPixels, uWind;
uniform vec3 uCenter;
uniform vec2 uBox;
varying float vTwinkle;
varying float vSpin;
void main() {
  float shown = step(aSeed.w, uAmount);
  float drift = uShift * (0.55 + 0.9 * aSeed.y);              // light specks ride the wind faster
  vec3 p;
  p.x = uCenter.x + (fract((aSeed.x * uBox.x + drift - uCenter.x) / uBox.x) - 0.5) * uBox.x;
  float t = uTime * (0.35 + aSeed.z * 0.5);
  p.y = uCenter.y + 0.06 + aSeed.y * uBox.y + sin(t + aSeed.x * 40.0) * 0.12 + sin(t * 2.3 + aSeed.w * 9.0) * 0.05 * (1.0 + uWind);
  p.z = -2.8 + aSeed.z * 6.2;
  vTwinkle = 0.55 + 0.45 * sin(uTime * (1.5 + aSeed.z * 3.0) + aSeed.x * 60.0);
  vSpin = uTime * (1.0 + aSeed.y * 3.0) * (0.3 + uWind) + aSeed.x * 6.28;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  gl_PointSize = uPixels * (0.035 + 0.045 * aSeed.w);
  if (shown < 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;
const MOTE_FRAGMENT = /* glsl */ `
uniform vec3 uColour;
uniform float uOpacity, uStretch;
varying float vTwinkle;
varying float vSpin;
void main() {
  // a soft round speck; in wind it stretches into a tumbling wisp of fluff
  vec2 q = gl_PointCoord - 0.5;
  float c = cos(vSpin), s = sin(vSpin);
  q = vec2(c * q.x - s * q.y, s * q.x + c * q.y) * vec2(1.0, 1.0 + uStretch * 1.8);
  float a = smoothstep(0.5, 0.1, length(q)) * vTwinkle * uOpacity;
  if (a < 0.01) discard;
  gl_FragColor = vec4(uColour, a);
}`;

// ---- MIST -----------------------------------------------------------------------------------------------------------

const MIST_VERTEX = /* glsl */ `
varying vec2 vUv;
varying float vWorldX;
void main() {
  vUv = uv;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorldX = w.x;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const MIST_FRAGMENT = /* glsl */ `
${NOISE}
uniform vec3 uColour;
uniform float uAmount, uShift, uTime, uSeed;
varying vec2 vUv;
varying float vWorldX;
void main() {
  // drifting banks: stretched sideways, sliding with the wind, slowly changing shape
  float n = fbm3(vec2(vWorldX * 0.22 - uShift * 0.35 + uSeed, vUv.y * 1.6 + uTime * 0.03));
  float band = smoothstep(0.0, 0.3, vUv.y) * smoothstep(1.0, 0.45, vUv.y);
  float a = smoothstep(0.3, 0.75, n) * band * uAmount;
  if (a < 0.01) discard;
  gl_FragColor = vec4(uColour, a);
  #include <colorspace_fragment>
}`;

// ---- CLOUD SHADOWS (a full-screen "multiply" over the solid scenery, not the sky) ----------------------------------

const SHADOW_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  // (just in front of the far plane: the depth test "greater" keeps it off the sky, which wrote no depth)
  gl_Position = vec4(position.xy, 0.9999, 1.0);
}`;
const SHADOW_FRAGMENT = /* glsl */ `
${NOISE}
uniform vec4 uView;       // world x of the screen's left edge, world width, world y of the bottom, world height
uniform float uAmount, uCover, uShift;
varying vec2 vUv;
void main() {
  vec2 world = vec2(uView.x + vUv.x * uView.y, uView.z + vUv.y * uView.w);
  float n = fbm3(vec2(world.x * 0.2 - uShift * 0.25, world.y * 0.3 + 3.0));
  float edge = mix(0.72, 0.35, uCover);
  float shade = smoothstep(edge, edge + 0.14, n) * uAmount;
  gl_FragColor = vec4(vec3(1.0 - shade), 1.0);   // (multiplied into what's already drawn)
}`;

/** Builds a "one quad per particle" geometry: 4 corners, 2 triangles, a shared seed per particle. */
function streakGeometry(count: number) {
  const seed = new Float32Array(count * 4 * 4), corner = new Float32Array(count * 4 * 2);
  const index = new Uint32Array(count * 6);
  for (let i = 0; i < count; i++) {
    const s = [rnd(i, 1), rnd(i, 2), rnd(i, 3), (i + 0.5) / count]; // w: drops switch on in order as rain gets heavier
    for (let c = 0; c < 4; c++) {
      seed.set(s, (i * 4 + c) * 4);
      corner.set([c % 2 ? 1 : -1, c < 2 ? 0 : 1], (i * 4 + c) * 2);
    }
    index.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 1, i * 4 + 3, i * 4 + 2], i * 6);
  }
  const g = new T.BufferGeometry();
  // (position is required by three.js but the shader builds the real positions)
  g.setAttribute('position', new T.BufferAttribute(new Float32Array(count * 4 * 3), 3));
  g.setAttribute('aSeed', new T.BufferAttribute(seed, 4));
  g.setAttribute('aCorner', new T.BufferAttribute(corner, 2));
  g.setIndex(new T.BufferAttribute(index, 1));
  return g;
}

/** One seed per point (for splashes and motes). */
function pointGeometry(count: number, salt: number) {
  const seed = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) seed.set([rnd(i, 1), rnd(i, 2 + salt), rnd(i, 3 + salt), (i + 0.5) / count], i * 4);
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.BufferAttribute(new Float32Array(count * 3), 3));
  g.setAttribute('aSeed', new T.BufferAttribute(seed, 4));
  return g;
}

/** Everything a particle shader reads that changes each frame (shared objects: one update reaches all). */
function sharedUniforms() {
  return {
    uTime: { value: 0 },
    uShift: { value: 0 }, // how far the wind has carried things so far (world units)
    uCenter: { value: new T.Vector3() },
    uPixels: { value: 100 }, // screen pixels per world unit (orthographic camera)
  };
}

export function createEffects() {
  const shared = sharedUniforms();
  const group = new T.Group();
  group.name = 'weather-effects';

  // RAIN streaks
  const rainUniforms = {
    ...shared, uAmount: { value: 0 }, uSlant: { value: 0 }, uWidth: { value: 0.012 },
    uBox: { value: new T.Vector2(20, 6) }, uColour: { value: new T.Color(0xdce8f4) }, uOpacity: { value: 0.55 },
  };
  const rain = new T.Mesh(
    streakGeometry(MAX_DROPS),
    new T.ShaderMaterial({
      name: 'Rain', uniforms: rainUniforms, vertexShader: RAIN_VERTEX, fragmentShader: RAIN_FRAGMENT,
      transparent: true, depthWrite: false, fog: false,
    }),
  );
  // SPLASHES (same seeds as the rain, so each splash belongs to a drop)
  const splashUniforms = { ...rainUniforms, uOpacity: { value: 0.7 } };
  const splashGeo = pointGeometry(MAX_DROPS, 0);
  // (the splash seeds must match the streaks': copy them over)
  const streakSeeds = rain.geometry.getAttribute('aSeed') as T.BufferAttribute;
  for (let i = 0; i < MAX_DROPS; i++)
    (splashGeo.getAttribute('aSeed') as T.BufferAttribute).setXYZW(i, streakSeeds.getX(i * 4), streakSeeds.getY(i * 4), streakSeeds.getZ(i * 4), streakSeeds.getW(i * 4));
  const splashes = new T.Points(
    splashGeo,
    new T.ShaderMaterial({
      name: 'RainSplash', uniforms: splashUniforms, vertexShader: SPLASH_VERTEX, fragmentShader: SPLASH_FRAGMENT,
      transparent: true, depthWrite: false, fog: false,
    }),
  );
  // MOTES
  const moteUniforms = {
    ...shared, uAmount: { value: 0.5 }, uWind: { value: 0.3 }, uBox: { value: new T.Vector2(18, 2.6) },
    uColour: { value: new T.Color(0xfff3c4) }, uOpacity: { value: 0.75 }, uStretch: { value: 0 },
  };
  const motes = new T.Points(
    pointGeometry(MAX_MOTES, 5),
    new T.ShaderMaterial({
      name: 'Motes', uniforms: moteUniforms, vertexShader: MOTE_VERTEX, fragmentShader: MOTE_FRAGMENT,
      transparent: true, depthWrite: false, fog: false,
    }),
  );
  // MIST: two banks, one just behind the dirt strip, one further back among the trees (gives depth)
  const mistUniforms = (seed: number) => ({
    uTime: shared.uTime, uShift: shared.uShift, uColour: { value: new T.Color() }, uAmount: { value: 0 },
    uSeed: { value: seed },
  });
  const makeMist = (z: number, y: number, w: number, h: number, seed: number, strength: number) => {
    const u = mistUniforms(seed);
    const m = new T.Mesh(
      new T.PlaneGeometry(1, 1),
      new T.ShaderMaterial({
        name: 'Mist', uniforms: u, vertexShader: MIST_VERTEX, fragmentShader: MIST_FRAGMENT,
        transparent: true, depthWrite: false, fog: false,
      }),
    );
    m.position.set(0, y, z);
    m.scale.set(w, h, 1);
    m.frustumCulled = false;
    return { mesh: m, uniforms: u, strength };
  };
  const mists = [makeMist(-2.4, 0.7, 40, 2.4, 0, 0.55), makeMist(-7.5, 1.6, 60, 5, 17, 0.8)];
  // CLOUD SHADOWS
  const shadowUniforms = {
    uView: { value: new T.Vector4() }, uAmount: { value: 0 }, uCover: { value: 0.3 }, uShift: shared.uShift,
  };
  const shadowGeo = new T.BufferGeometry();
  shadowGeo.setAttribute('position', new T.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  const cloudShadows = new T.Mesh(
    shadowGeo,
    new T.ShaderMaterial({
      name: 'CloudShadows', uniforms: shadowUniforms, vertexShader: SHADOW_VERTEX, fragmentShader: SHADOW_FRAGMENT,
      transparent: true, depthWrite: false, depthTest: true, depthFunc: T.GreaterDepth, fog: false, toneMapped: false,
      blending: T.CustomBlending, blendEquation: T.AddEquation, blendSrc: T.DstColorFactor, blendDst: T.ZeroFactor,
    }),
  );
  cloudShadows.renderOrder = -100; // (first of the see-through things, before rain and specks)

  for (const m of [rain, splashes, motes, cloudShadows]) m.frustumCulled = false;
  group.add(cloudShadows, mists[0].mesh, mists[1].mesh, motes, rain, splashes);
  return { group, shared, rain, rainUniforms, splashes, splashUniforms, motes, moteUniforms, mists, cloudShadows, shadowUniforms };
}
export type Effects = ReturnType<typeof createEffects>;
