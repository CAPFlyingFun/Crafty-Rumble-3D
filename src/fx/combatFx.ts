/**
 * Combat effects (weapons agent, v0.1.11): sparks, chips, dust, smoke, flying bands, heat beams
 * and a light screen shake.
 *
 * HOW IT STAYS FAST ON A PHONE
 *  - Every little particle lives in ONE of two fixed-size pools (no new objects while fighting):
 *      glow  — bright, additive (sparks, embers, muzzle flashes): 1 draw call
 *      matte — normal see-through (dust, smoke, chips, tape blobs):  1 draw call
 *    Each pool is a single THREE.Points with a tiny custom shader that draws soft discs, square
 *    chips or bright sparks from the same buffer. When a pool is full, the oldest particle is reused.
 *  - setQuality(0.3..1) shrinks how many particles each effect makes and the pool cap.
 *  - Projectiles are one InstancedMesh (rubber bands); beams are two thin stretched meshes each.
 *
 * WHERE THE EFFECTS COME FROM
 *  The battle (simulation.ts) writes small notes into match.fx (see fx/events.ts). update() reads and
 *  empties that list every frame. Damaged parts also smoke on their own (below 40% HP).
 */
import * as T from "three";
import type { Match } from "../simulation";
import type { FxEvent } from "./events";
import { MAX_PROJECTILES } from "../combat";

/** Particle shapes the shader can draw. */
const DISC = 0,
  CHIP = 1,
  SPARK = 2;

/** Hard caps (at quality 1). Lower quality uses a share of these. */
const GLOW_CAP = 180,
  MATTE_CAP = 260;

/** Small helpers for random numbers (effects don't need repeatable randomness). */
const rnd = (a: number, b: number) => a + Math.random() * (b - a);

const VERT = /* glsl */ `
  attribute float size;
  attribute float alpha;
  attribute float shape;
  attribute float spin;
  attribute vec3 pcolor;
  uniform float scale;
  varying float vAlpha;
  varying float vShape;
  varying float vSpin;
  varying vec3 vColor;
  void main() {
    vAlpha = alpha; vShape = shape; vSpin = spin; vColor = pcolor;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = max(1.0, size * scale);
  }`;
const FRAG = /* glsl */ `
  varying float vAlpha;
  varying float vShape;
  varying float vSpin;
  varying vec3 vColor;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float a;
    vec3 col = vColor;
    if (vShape < 0.5) {            // soft round puff (dust, smoke)
      a = smoothstep(0.5, 0.05, length(c));
    } else if (vShape < 1.5) {     // little square chip, turned by its spin
      float s = sin(vSpin), k = cos(vSpin);
      vec2 r = vec2(k * c.x - s * c.y, s * c.x + k * c.y);
      a = step(max(abs(r.x), abs(r.y)), 0.3);
      col *= 0.75 + 0.5 * step(0.0, r.y);   // lit top, darker bottom: reads as a 3D bit
    } else {                       // bright spark: white-hot middle, coloured glow
      float d = length(c);
      a = smoothstep(0.5, 0.0, d);
      col = mix(col, vec3(1.0), smoothstep(0.22, 0.0, d));
    }
    a *= vAlpha;
    if (a < 0.02) discard;
    gl_FragColor = vec4(col, a);
  }`;

/** One fixed-size pool of particles drawn with a single THREE.Points. */
class Pool {
  points: T.Points;
  private pos: Float32Array;
  private col: Float32Array;
  private alpha: Float32Array;
  private size: Float32Array;
  private shape: Float32Array;
  private spinA: Float32Array;
  // simulation state (CPU only)
  private vel: Float32Array;
  private life: Float32Array;
  private max: Float32Array;
  private grav: Float32Array;
  private drag: Float32Array;
  private grow: Float32Array;
  private size0: Float32Array;
  private spinV: Float32Array;
  private next = 0;
  /** How many slots may be used right now (quality). */
  cap: number;
  constructor(
    public capacity: number,
    additive: boolean,
  ) {
    this.cap = capacity;
    const n = capacity;
    this.pos = new Float32Array(n * 3);
    this.col = new Float32Array(n * 3);
    this.alpha = new Float32Array(n);
    this.size = new Float32Array(n);
    this.shape = new Float32Array(n);
    this.spinA = new Float32Array(n);
    this.vel = new Float32Array(n * 3);
    this.life = new Float32Array(n);
    this.max = new Float32Array(n);
    this.grav = new Float32Array(n);
    this.drag = new Float32Array(n);
    this.grow = new Float32Array(n);
    this.size0 = new Float32Array(n);
    this.spinV = new Float32Array(n);
    const g = new T.BufferGeometry();
    const attr = (a: Float32Array, k: number) => new T.BufferAttribute(a, k).setUsage(T.DynamicDrawUsage);
    g.setAttribute("position", attr(this.pos, 3));
    g.setAttribute("pcolor", attr(this.col, 3));
    g.setAttribute("alpha", attr(this.alpha, 1));
    g.setAttribute("size", attr(this.size, 1));
    g.setAttribute("shape", attr(this.shape, 1));
    g.setAttribute("spin", attr(this.spinA, 1));
    // The pool never leaves the arena, so a big fixed bounding sphere saves recomputing it every frame.
    g.boundingSphere = new T.Sphere(new T.Vector3(), 1000);
    const mat = new T.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: { scale: { value: 100 } },
      transparent: true,
      depthWrite: false,
      blending: additive ? T.AdditiveBlending : T.NormalBlending,
    });
    this.points = new T.Points(g, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 31 : 30;
  }
  /** Add one particle. Velocity in m/s, life in s; `grow` = size change per second (smoke puffs up). */
  emit(
    x: number, y: number, z: number,
    vx: number, vy: number, vz: number,
    color: T.Color, size: number, life: number, shape: number,
    gravity = 0, drag = 0, grow = 0,
  ) {
    const i = this.next;
    this.next = (this.next + 1) % this.cap; // ring buffer: reuse the oldest slot when full
    this.pos.set([x, y, z], i * 3);
    this.vel.set([vx, vy, vz], i * 3);
    this.col.set([color.r, color.g, color.b], i * 3);
    this.size[i] = this.size0[i] = size;
    this.life[i] = this.max[i] = life;
    this.shape[i] = shape;
    this.grav[i] = gravity;
    this.drag[i] = drag;
    this.grow[i] = grow;
    this.spinA[i] = Math.random() * 6.28;
    this.spinV[i] = shape === CHIP ? rnd(-14, 14) : 0;
    this.alpha[i] = 1;
  }
  /** Move, fade and age every live particle; dead ones get alpha 0 (the shader skips them). */
  update(dt: number, floorY: number) {
    const p = this.pos, v = this.vel;
    for (let i = 0; i < this.capacity; i++) {
      if (this.life[i] <= 0) {
        this.alpha[i] = 0;
        continue;
      }
      this.life[i] -= dt;
      const k = Math.max(0, 1 - this.drag[i] * dt);
      v[i * 3] *= k;
      v[i * 3 + 1] = v[i * 3 + 1] * k - this.grav[i] * dt;
      v[i * 3 + 2] *= k;
      p[i * 3] += v[i * 3] * dt;
      p[i * 3 + 1] += v[i * 3 + 1] * dt;
      p[i * 3 + 2] += v[i * 3 + 2] * dt;
      // heavy bits bounce once off the ground and skid
      if (this.grav[i] > 0 && p[i * 3 + 1] < floorY) {
        p[i * 3 + 1] = floorY;
        v[i * 3 + 1] = Math.abs(v[i * 3 + 1]) * 0.3;
        v[i * 3] *= 0.5;
        v[i * 3 + 2] *= 0.5;
        this.spinV[i] *= 0.4;
      }
      this.spinA[i] += this.spinV[i] * dt;
      const t = this.life[i] / this.max[i]; // 1 → 0
      this.size[i] = Math.max(0, this.size0[i] + this.grow[i] * (this.max[i] - this.life[i]));
      // fade in the last 40% of life (sparks fade the whole way)
      this.alpha[i] = this.shape[i] === SPARK ? t : Math.min(1, t / 0.4);
      if (this.life[i] <= 0) this.alpha[i] = 0;
    }
    const g = this.points.geometry;
    for (const name of ["position", "pcolor", "alpha", "size", "spin"]) g.getAttribute(name).needsUpdate = true;
    g.getAttribute("shape").needsUpdate = true;
  }
  clear() {
    this.life.fill(0);
    this.alpha.fill(0);
    this.points.geometry.getAttribute("alpha").needsUpdate = true;
  }
  setScale(s: number) {
    (this.points.material as T.ShaderMaterial).uniforms.scale.value = s;
  }
  dispose() {
    this.points.geometry.dispose();
    (this.points.material as T.Material).dispose();
  }
}

/** Colours used by the effects (made once). */
const C = {
  spark: new T.Color(0xffc45a),
  hot: new T.Color(0xff7a1a),
  white: new T.Color(0xfff4dc),
  dust: new T.Color(0xb7a383),
  dirt: new T.Color(0x7a5a3a),
  smoke: new T.Color(0x3c3a38),
  steam: new T.Color(0x8d8a86),
  tape: new T.Color(0xf4f0e2),
  band: new T.Color(0xe0604a),
  spring: new T.Color(0xb6f07a),
  gold: new T.Color(0xffd24a),
  fire: new T.Color(0xff8a1e),
};
const tmp = new T.Color();

export class CombatFX {
  /** Add this group to the scene once. */
  group = new T.Group();
  private glow = new Pool(GLOW_CAP, true);
  private matte = new Pool(MATTE_CAP, false);
  private quality = 1;
  /** Screen shake strength (world units) — decays quickly. */
  private shake = 0;
  private shakeT = 0;
  /** Seconds until damaged parts may puff smoke again. */
  private smokeClock = 0;
  private bands: T.InstancedMesh;
  private beamCore: T.Mesh[] = [];
  private beamGlow: T.Mesh[] = [];
  private dummy = new T.Object3D();
  /** Current camera shake offset; view.ts adds it to the camera position. */
  offset = new T.Vector2();
  /** Floor height for bouncing chips (the arena ground is around y = 0). */
  floorY = 0.02;

  constructor() {
    this.group.add(this.matte.points, this.glow.points);
    // rubber bands in flight: a little red ring, one instanced mesh for all of them
    this.bands = new T.InstancedMesh(
      new T.TorusGeometry(0.07, 0.018, 5, 14),
      new T.MeshStandardMaterial({ color: 0xe0604a, roughness: 0.6 }),
      MAX_PROJECTILES,
    );
    this.bands.count = 0;
    this.bands.frustumCulled = false;
    this.group.add(this.bands);
    // magnifier beams: a white-hot core and a wide orange glow (up to two beams at once)
    const beamGeo = new T.CylinderGeometry(1, 1, 1, 6, 1, true);
    beamGeo.rotateZ(Math.PI / 2); // lie along x, so scale.x = length
    const coreMat = new T.MeshBasicMaterial({ color: 0xfff1c0, transparent: true, opacity: 0.95, depthWrite: false, blending: T.AdditiveBlending, fog: false });
    const glowMat = new T.MeshBasicMaterial({ color: 0xff8a2a, transparent: true, opacity: 0.35, depthWrite: false, blending: T.AdditiveBlending, fog: false });
    for (let i = 0; i < 2; i++) {
      const core = new T.Mesh(beamGeo, coreMat),
        glow = new T.Mesh(beamGeo, glowMat);
      core.visible = glow.visible = false;
      core.renderOrder = glow.renderOrder = 32;
      this.beamCore.push(core);
      this.beamGlow.push(glow);
      this.group.add(core, glow);
    }
  }

  /**
   * Effect detail 0.3 (low) … 1 (high). Lower quality makes fewer particles per effect and a smaller
   * pool, so slow phones never draw too many. view.ts passes its adaptive `detail` here.
   */
  setQuality(q: number) {
    this.quality = Math.max(0.3, Math.min(1, q));
    this.glow.cap = Math.max(24, Math.floor(GLOW_CAP * this.quality));
    this.matte.cap = Math.max(32, Math.floor(MATTE_CAP * this.quality));
  }
  /** Number of particles an effect makes at this quality (at least 1). */
  private n(full: number) {
    return Math.max(1, Math.round(full * this.quality));
  }
  /** Ask for a camera shake (world units); the biggest request wins. */
  kick(amount: number) {
    this.shake = Math.min(0.09, Math.max(this.shake, amount));
  }
  /** Forget everything (new match / leaving the arena). */
  reset() {
    this.glow.clear();
    this.matte.clear();
    this.shake = 0;
    this.offset.set(0, 0);
    this.bands.count = 0;
    for (const m of [...this.beamCore, ...this.beamGlow]) m.visible = false;
  }

  /**
   * Call once per rendered frame in the arena.
   * @param pxPerUnit screen pixels per world unit (so particle sizes are in metres)
   */
  update(dt: number, match: Match | null, pxPerUnit: number) {
    this.glow.setScale(pxPerUnit);
    this.matte.setScale(pxPerUnit);
    if (match) {
      for (const e of match.fx) this.play(e);
      match.fx.length = 0;
      this.damageSmoke(dt, match);
      this.drawProjectiles(match);
      this.drawBeams(match);
    }
    this.glow.update(dt, this.floorY);
    this.matte.update(dt, this.floorY);
    // shake: a quick random wobble that dies away in ~0.25 s
    this.shakeT += dt;
    this.shake = Math.max(0, this.shake - dt * 0.35);
    const s = this.shake;
    this.offset.set(Math.sin(this.shakeT * 71) * s, Math.cos(this.shakeT * 53) * s * 0.7);
  }

  /** Turn one battle note into particles. */
  private play(e: FxEvent) {
    const { x, y, z, dir } = e;
    switch (e.kind) {
      case "clash": {
        // weapon on weapon: a bright fan of sparks and a short flash
        this.glow.emit(x, y, z + 0.1, 0, 0, 0, C.white, 0.32, 0.08, SPARK);
        this.sparks(x, y, z, -dir, this.n(12), e.style === "heat" ? C.hot : C.spark);
        if (e.style === "wood" || e.style === "sticky") this.chips(x, y, z, -dir, this.n(3), e.color, 0.05);
        break;
      }
      case "hit":
        this.hit(e);
        break;
      case "crash": {
        if (e.power < 0.6) break; // tiny bumps: nothing
        this.dust(x, y - 0.1, z, this.n(e.power > 3 ? 6 : 3), 0.18);
        this.chips(x, y, z, dir, this.n(Math.min(6, 1 + e.power)), e.color, 0.045);
        if (e.power > 4) this.kick(0.025 + e.power * 0.003);
        break;
      }
      case "break": {
        // a part breaks off: a burst of chunky bits in its own colour, plus dust
        this.chips(x, y, z, dir, this.n(e.power >= 1 ? 14 : 8), e.color, 0.07);
        this.dust(x, y, z, this.n(6), 0.25);
        this.sparks(x, y, z, dir, this.n(5), C.spark);
        this.loot(x, y, z, dir, this.n(e.power >= 1 ? 10 : 5));
        if (e.power >= 1) this.fireball(x, y, z, 1.3); // destroyed (not just knocked loose): a small boom
        this.kick(e.power >= 1 ? 0.045 : 0.025);
        break;
      }
      case "dig": {
        // drill / saw biting the ground: dirt clods and a puff
        this.chips(x, y, z, dir, this.n(4), 0x6e5032, 0.045);
        this.dust(x, y, z, this.n(2), 0.16, C.dirt);
        break;
      }
      case "shoot": {
        // muzzle flash: a white-hot core in an orange flash, and a little puff
        this.glow.emit(x, y, z + 0.05, 0, 0, 0, C.fire, 0.3, 0.09, DISC, 0, 0, 1.5);
        this.glow.emit(x, y, z + 0.06, 0, 0, 0, C.white, 0.16, 0.06, SPARK);
        this.dust(x, y, z, this.n(2), 0.1, C.steam);
        break;
      }
      case "splat": {
        this.dust(x, y, z, this.n(3), 0.14, C.dirt);
        this.chips(x, y, z, dir, this.n(2), 0xe0604a, 0.04);
        break;
      }
      case "launch": {
        // flipper SPROING: dust ring + green sparkle + a solid shake
        for (let i = 0; i < this.n(8); i++) {
          const a = (i / 8) * Math.PI * 2;
          this.matte.emit(x, y, z, Math.cos(a) * 1.4, 0.3, Math.sin(a) * 0.6, C.dust, 0.22, 0.6, DISC, 0, 3, 0.6);
        }
        this.sparks(x, y + 0.2, z, dir, this.n(8), C.spring);
        this.kick(0.06);
        break;
      }
    }
  }

  /** A weapon or projectile hurt a part: the look depends on the weapon's style. */
  private hit(e: FxEvent) {
    const { x, y, z, dir } = e,
      big = e.power > 6;
    switch (e.style) {
      case "metal":
        this.sparks(x, y, z, dir, this.n(big ? 9 : 5), C.spark);
        this.chips(x, y, z, dir, this.n(big ? 3 : 1), e.color, 0.04);
        break;
      case "wood":
        this.chips(x, y, z, dir, this.n(big ? 5 : 3), e.color, 0.045);
        this.dust(x, y, z, this.n(1), 0.12);
        break;
      case "heavy":
        // stapler chomp: chunky bits, a dust burst and a solid shake
        this.chips(x, y, z, dir, this.n(7), e.color, 0.06);
        this.dust(x, y, z, this.n(5), 0.22);
        this.sparks(x, y, z, dir, this.n(4), C.spark);
        this.kick(0.05);
        break;
      case "rubber":
        this.chips(x, y, z, dir, this.n(3), e.color, 0.04);
        this.chips(x, y, z, -dir, this.n(2), 0xe0604a, 0.035);
        this.dust(x, y, z, this.n(1), 0.1, C.steam);
        break;
      case "heat":
        // magnifier: glowing embers drifting up and a wisp of smoke
        for (let i = 0; i < this.n(3); i++)
          this.glow.emit(x, y, z + 0.05, rnd(-0.3, 0.3), rnd(0.3, 0.9), rnd(-0.2, 0.2), C.hot, rnd(0.04, 0.07), rnd(0.3, 0.6), SPARK, -0.4, 1);
        if (Math.random() < 0.5 * this.quality)
          this.matte.emit(x, y + 0.05, z, rnd(-0.1, 0.1), 0.5, 0, C.steam, 0.12, 0.9, DISC, -0.2, 1.2, 0.35);
        break;
      case "sticky":
        // tape: white sticky blobs that cling then drop
        for (let i = 0; i < this.n(3); i++)
          this.matte.emit(x, y, z + 0.1, dir * rnd(0.2, 0.8), rnd(0.2, 1), rnd(-0.3, 0.3), C.tape, rnd(0.05, 0.08), rnd(0.5, 0.9), DISC, 4, 2);
        break;
      case "spring":
        this.sparks(x, y, z, dir, this.n(4), C.spring);
        break;
      default:
        this.sparks(x, y, z, dir, this.n(4), C.spark);
    }
    // every real hit pops a few gold sparkles out of the machine (feels rewarding, Craft Clash style)
    if (e.power >= 1.5) this.loot(x, y, z, dir, this.n(Math.min(6, 1 + e.power * 0.5)));
    if (big) {
      this.fireball(x, y, z, Math.min(1.6, 0.8 + e.power * 0.05));
      this.kick(0.02 + e.power * 0.002);
    }
  }
  /** Gold coin-like sparkles that hop out and fall, twinkling. */
  private loot(x: number, y: number, z: number, dir: number, n: number) {
    for (let i = 0; i < n; i++)
      this.glow.emit(x, y + 0.05, z + 0.1, dir * rnd(0.2, 1.4) + rnd(-0.5, 0.5), rnd(1.5, 3.2), rnd(-0.5, 0.5), C.gold, rnd(0.05, 0.08), rnd(0.5, 0.8), SPARK, 7, 0.5);
  }
  /** A quick orange fireball: a big glow that swells and fades, with a grey smoke puff after it. */
  private fireball(x: number, y: number, z: number, scale: number) {
    this.glow.emit(x, y, z + 0.12, 0, 0.3, 0, C.fire, 0.28 * scale, 0.22, DISC, 0, 0, 1.6 * scale);
    this.glow.emit(x, y, z + 0.14, 0, 0.2, 0, C.white, 0.16 * scale, 0.1, SPARK, 0, 0, 0.8 * scale);
    for (let i = 0; i < this.n(3); i++)
      this.matte.emit(x + rnd(-0.1, 0.1), y + 0.1, z, rnd(-0.3, 0.3), rnd(0.4, 0.8), 0, C.steam, 0.18 * scale, rnd(0.7, 1.1), DISC, -0.2, 1.5, 0.5);
  }

  /** Sparks spraying forward (dir) and up, with gravity, fading fast. */
  private sparks(x: number, y: number, z: number, dir: number, n: number, color: T.Color) {
    for (let i = 0; i < n; i++)
      this.glow.emit(
        x, y, z + 0.08,
        dir * rnd(0.5, 3.2) + rnd(-0.6, 0.6), rnd(0.4, 2.8), rnd(-1, 1),
        color, rnd(0.05, 0.09), rnd(0.18, 0.42), SPARK, 6, 1.5,
      );
  }
  /** Tumbling chips in a part's colour, bouncing on the floor. */
  private chips(x: number, y: number, z: number, dir: number, n: number, color: number, size: number) {
    tmp.setHex(color);
    for (let i = 0; i < n; i++)
      this.matte.emit(
        x, y, z + 0.05,
        dir * rnd(0.4, 2.2) + rnd(-0.4, 0.4), rnd(0.8, 2.6), rnd(-0.8, 0.8),
        tmp, size * rnd(1, 1.8), rnd(0.6, 1.1), CHIP, 9, 0.6,
      );
  }
  /** Soft dust puffs that spread and fade. */
  private dust(x: number, y: number, z: number, n: number, size: number, color = C.dust) {
    for (let i = 0; i < n; i++)
      this.matte.emit(
        x + rnd(-0.08, 0.08), y + rnd(-0.05, 0.05), z,
        rnd(-0.6, 0.6), rnd(0.1, 0.7), rnd(-0.3, 0.3),
        color, size * rnd(0.7, 1.2), rnd(0.4, 0.8), DISC, 0, 3, size * 0.8,
      );
  }
  /** Badly hurt parts (under 40% HP) puff dark smoke now and then — more the closer they are to breaking. */
  private damageSmoke(dt: number, match: Match) {
    this.smokeClock -= dt;
    if (this.smokeClock > 0 || match.result) return;
    this.smokeClock = 0.12;
    for (const r of [match.player, match.enemy])
      for (const p of r.active) {
        const hurt = 1 - p.hp / p.max;
        if (hurt < 0.6 || p.cell.id === "cap" || p.cell.id === "tire") continue;
        if (Math.random() > (hurt - 0.5) * 1.6 * this.quality) continue;
        const at = r.position(p);
        this.matte.emit(at.x + rnd(-0.05, 0.05), at.y + 0.12, at.z, rnd(-0.1, 0.1), rnd(0.4, 0.7), 0, hurt > 0.85 ? C.smoke : C.steam, 0.1, rnd(0.9, 1.4), DISC, -0.15, 0.6, 0.3);
      }
  }
  /** Place the rubber-band meshes on the projectiles in flight. */
  private drawProjectiles(match: Match) {
    const list = match.projectiles,
      d = this.dummy;
    this.bands.count = Math.min(list.length, MAX_PROJECTILES);
    for (let i = 0; i < this.bands.count; i++) {
      const b = list[i];
      d.position.set(b.x, b.y, b.z);
      d.rotation.set(b.life * 9, b.life * 13, 0); // tumble as it flies
      d.updateMatrix();
      this.bands.setMatrixAt(i, d.matrix);
      // a long grey smoke trail behind each band (it shows the arc), with a red fleck now and then
      if (Math.random() < 0.9 * this.quality)
        this.matte.emit(b.x, b.y, b.z - 0.02, rnd(-0.05, 0.05), rnd(0.05, 0.2), 0, C.steam, 0.05, rnd(0.5, 0.8), DISC, -0.1, 1, 0.12);
      if (Math.random() < 0.3 * this.quality) this.matte.emit(b.x, b.y, b.z, 0, 0, 0, C.band, 0.03, 0.15, DISC);
    }
    this.bands.instanceMatrix.needsUpdate = true;
  }
  /** Stretch the beam meshes from the lens to where each beam stops. */
  private drawBeams(match: Match) {
    for (let i = 0; i < this.beamCore.length; i++) {
      const b = match.beams[i],
        core = this.beamCore[i],
        glow = this.beamGlow[i];
      core.visible = glow.visible = !!b && !match.result;
      if (!b) continue;
      const dx = b.x2 - b.x1,
        dy = b.y2 - b.y1,
        len = Math.hypot(dx, dy),
        ang = Math.atan2(dy, dx),
        flicker = 0.85 + Math.random() * 0.3;
      for (const [m, r] of [[core, 0.018], [glow, b.hit ? 0.075 : 0.05]] as const) {
        m.position.set((b.x1 + b.x2) / 2, (b.y1 + b.y2) / 2, b.z);
        m.rotation.set(0, 0, ang);
        m.scale.set(len, r * flicker, r * flicker);
      }
      // a hot spot where the beam lands
      if (b.hit && Math.random() < 0.7) this.glow.emit(b.x2, b.y2, b.z + 0.05, 0, 0, 0, C.hot, 0.16 * flicker, 0.05, SPARK);
    }
  }
  dispose() {
    this.glow.dispose();
    this.matte.dispose();
    this.bands.geometry.dispose();
    (this.bands.material as T.Material).dispose();
    this.beamCore[0].geometry.dispose();
    for (const m of [this.beamCore[0], this.beamGlow[0]]) (m.material as T.Material).dispose();
  }
}
