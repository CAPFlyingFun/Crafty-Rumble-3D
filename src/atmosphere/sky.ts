// ============================================================================
// sky.ts -- THE SKY, DRAWN BY CODE (no pictures), behind everything.
//
// Adapted from the owner's procedural sky in TOTL-Legacy-of-the-Harvest and
// Galaxy-Defenders-Motherlands (`world/island/proceduralSky.ts`): the same
// gradient + sun glow + sun disc + cheap drifting fbm clouds, lit toward the
// sun and darker in their thick middles, plus a lightning flash.
//
// ONE BIG DIFFERENCE: those games look around with a perspective camera, so
// each pixel's colour comes from the direction it looks. Our arena camera is
// ORTHOGRAPHIC (every pixel looks the same way), so instead each pixel makes
// up a "pretend direction" from where it is on the SCREEN: higher on the
// screen = higher in the sky, left/right = around the horizon. The sun sits at
// a fixed spot on the screen (it is "infinitely far", so it never slides when
// the camera follows the fight), while the clouds drift with the wind and
// slide very slightly as the camera moves (a touch of parallax).
//
// COST: one full-screen triangle, drawn AFTER the solid scenery and only where
// nothing else is (depth test against the far plane), so covered pixels cost
// nothing. Clouds use 0 (low), 3 (medium) or 5 (high) noise layers.
// ============================================================================
import * as T from 'three';

const VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  // straight onto the screen, ON the far plane: drawn only where nothing nearer was drawn
  gl_Position = vec4(position.xy, 1.0, 1.0);
}`;

const FRAGMENT = /* glsl */ `
uniform vec3 uZenith, uHorizon, uGlow, uSun, uCloudLit, uCloudShade;
uniform float uGlowAmount, uSunVisible, uCloud, uCloudThick, uFlash, uAspect;
uniform vec2 uSunUv, uDrift, uCam;
uniform int uOctaves;
varying vec2 vUv;

// cheap noise made from numbers (the same hash + value noise as the TOTL sky)
float h2(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float n2(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h2(i), h2(i + vec2(1.0, 0.0)), f.x), mix(h2(i + vec2(0.0, 1.0)), h2(i + vec2(1.0, 1.0)), f.x), f.y);
}
// several layers of noise on top of each other = cloudy shapes (uOctaves layers: fewer on weaker phones)
float fbm(vec2 p) {
  float s = 0.0, a = 0.5, total = 0.0;
  for (int i = 0; i < 5; i++) {
    if (i >= uOctaves) break;
    s += a * n2(p); total += a;
    p = p * 2.03 + vec2(13.1, 7.7); a *= 0.5;
  }
  return s / max(total, 0.001);
}

void main() {
  // THE PRETEND DIRECTION: elevation from the screen height (a little below the horizon at the bottom
  // edge, high sky at the top), and a sideways angle from the screen x (wider screens see more sky)
  float elev = mix(-0.04, 0.62, vUv.y) + uCam.y;
  float side = (vUv.x - 0.5) * uAspect * 0.62 + uCam.x;

  // THE GRADIENT: pale at the horizon, deep overhead
  vec3 col = mix(uHorizon, uZenith, pow(clamp(elev / 0.62, 0.0, 1.0), 0.7));

  // THE SUN'S GLOW round it, and along the horizon on its side (strong at golden hour)
  vec2 toSun = (vUv - uSunUv) * vec2(uAspect, 1.0);
  float dist = length(toSun);
  float near = exp(-dist * 3.2);
  col += uGlow * (near * 0.45 + exp(-dist * 14.0) * 0.6) * uGlowAmount;
  col += uGlow * exp(-max(elev, 0.0) * 7.0) * exp(-abs(toSun.x) * 1.4) * uGlowAmount * 0.5;

  // THE SUN'S DISC (hidden by thick weather)
  // (a soft-edged disc, a touch brighter in the middle, with a tight bright halo round it)
  float disc = smoothstep(0.036, 0.029, dist);
  col += uSun * exp(-dist * 40.0) * 0.35 * uSunVisible;
  col = mix(col, uSun * (1.35 + 0.25 * smoothstep(0.03, 0.0, dist)), disc * uSunVisible);

  // THE CLOUDS: noise laid on a ceiling above (squashed toward the horizon, like real clouds in perspective),
  // drifting with the wind; lit toward the sun, darker in their thick middles
  if (uOctaves > 0 && uCloud > 0.01) {
    vec2 ceiling = vec2(side, 1.0) / (max(elev, 0.0) + 0.16);
    vec2 p = ceiling * vec2(0.55, 0.9) + uDrift;
    float n = fbm(p);
    float edge = mix(0.7, 0.2, uCloud);
    float soft = mix(0.34, 0.14, uCloudThick);
    float c = smoothstep(edge, edge + soft, n) * smoothstep(-0.02, 0.08, elev);
    // light: brighter on the sun's side; a second, offset look toward the sun shades the far side (high only)
    float toward = 0.0;
    if (uOctaves >= 5) toward = fbm(p + normalize(-toSun + 1e-4) * 0.08) - n;
    float lit = clamp(0.62 + near * 0.6 - (n - edge) * 1.1 * uCloudThick - toward * 3.0, 0.0, 1.0);
    vec3 cloud = mix(uCloudShade, uCloudLit, lit);
    // a silver lining where a thin cloud edge passes in front of the sun
    cloud += uSun * near * (1.0 - c) * 0.6 * uSunVisible;
    col = mix(col, cloud, c * 0.95);
    // a cloud in front of the sun dims its disc
    col = mix(col, cloud, disc * c * 0.6);
  }

  // LIGHTNING: the whole sky leaps for a moment
  col += vec3(0.6, 0.65, 0.8) * uFlash;
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

/** The sky backdrop. Add `mesh` to the scene; `uniforms` are filled by the atmosphere every frame. */
export function createSky() {
  const col = () => ({ value: new T.Color() });
  const uniforms = {
    uZenith: col(), uHorizon: col(), uGlow: col(), uSun: col(), uCloudLit: col(), uCloudShade: col(),
    uGlowAmount: { value: 0 }, uSunVisible: { value: 1 }, uCloud: { value: 0.3 }, uCloudThick: { value: 0.7 },
    uFlash: { value: 0 }, uAspect: { value: 2 },
    uSunUv: { value: new T.Vector2(0.62, 0.86) }, uDrift: { value: new T.Vector2() }, uCam: { value: new T.Vector2() },
    uOctaves: { value: 3 },
  };
  const material = new T.ShaderMaterial({
    name: 'CraftySky',
    uniforms,
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    depthTest: true, // (only where the far plane is still showing)
    depthWrite: false,
    fog: false,
    toneMapped: false, // (colours exactly as chosen in presets.ts)
  });
  // one triangle that covers the whole screen (cheaper than two)
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  const mesh = new T.Mesh(geometry, material);
  mesh.name = 'sky';
  mesh.frustumCulled = false; // (always on screen)
  mesh.renderOrder = 1e6; // (after the solid scenery, so hidden pixels are skipped by the depth test)
  mesh.matrixAutoUpdate = false;
  return { mesh, uniforms, material };
}
export type Sky = ReturnType<typeof createSky>;
