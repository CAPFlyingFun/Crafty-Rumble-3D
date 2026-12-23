/*
 * The battle ground (v0.1.11, env agent): a FLAT arena dressed as the edge of a backyard lawn.
 *
 * Physics (UNCHANGED since v0.1.7 — all approved battle tuning depends on it):
 *           one big flat box collider whose top is exactly y = 0, plus a wall at each end
 *           (x = ±ARENA_HALF) so machines can't drive off the edge. Since v0.1.28 those walls are
 *           the blades of two BULLDOZERS that slowly drive in and shrink the arena (closeIn).
 *
 * Looks (new in v0.1.11):
 *   • TOP: three strips across the 4-unit-deep ground —
 *        back lawn strip   z −2 … −1   (lawn picture + taller swaying blades, behind the machines)
 *        worn dirt track   z −1 … +1   (where the machines drive; tools scuff grooves into it)
 *        front lawn strip  z +1 … +2   (lawn picture + very short blades that never hide wheels)
 *   • FRONT: a cut-away cross-section of soil (roots, layers, buried stones) like a toy diorama.
 *   • Swaying grass is moved by the GPU (wind.ts), so the CPU no longer re-places blades every frame.
 *   • Tool scuffs throw up little dirt clods that bounce and settle.
 *
 * The hills + digging arenas live in environment/ (smoothHills.ts, a subclass of Terrain). Which one a
 * battle uses is decided in src/arenas.ts.
 */
import * as R from "@dimforge/rapier3d-compat";
import * as T from "three";
import { Bulldozer } from "./environment/bulldozer";
import { currentEnvironment } from "./environment/defs";
import { bladeGeometry } from "./environment/plants";
import { dirtSideTexture, dirtTopTexture, lawnTexture, rng } from "./environment/textures";
import { DENSITY, onQuality, swayMaterial } from "./environment/wind";
export const COL = 0.48, // width of one dirt column (scuffs are this wide)
  HALF = 24, // the ground (and its look) runs from x = -HALF to x = +HALF, well past the end walls
  WIDTH = Math.ceil((HALF * 2) / COL);
/** Where the end walls (the bulldozers' blades) stand when a fight starts: x = ±ARENA_HALF. */
export const ARENA_HALF = 13.7;
/** v0.1.28: the bulldozers start rolling this many seconds into a fight… */
export const CLOSE_START = 12;
/** …at this speed (units/s: about half a wood block every second)… */
export const CLOSE_SPEED = 0.26;
/** …and never get closer to the middle than this. */
export const CLOSE_MIN = 2.2;
/** They stop pushing when the machines have only this much spare room between the blades. */
export const CLOSE_ROOM = 0.3;
/** …but a machine that tipped over gets this much space to its blade, so it can come back down on its wheels. */
const TIPPED_ROOM = 3;
/** Half the thickness of the wall's collision box (thick, so nothing can be squeezed through it). */
const WALL_THICK = 0.9;
/** How deep a dirt scuff can get (visual only). */
const MAX_SCUFF = 0.12;
/** The worn dirt track the machines drive on runs from z = -TRACK to z = +TRACK. */
export const TRACK = 1.0;
/** Small repeatable "random" number 0..1 for a given n (same n → same number every run). */
export const seed = (n: number) => {
  const x = Math.sin(n * 127.1 + 19.3) * 43758.5453;
  return x - Math.floor(x);
};
/** Starting ground height: flat everywhere. (Kept as a function so hills can return later.) */
export const initialHeight = (_x: number) => 0;

/** The little a terrain needs to know about a machine to let its tools dig (kept tiny on purpose). */
export interface DiggingMachine {
  toolActive: boolean;
  facing: number;
  body: R.RigidBody;
  active: { cell: { id: string }; mesh: T.Object3D }[];
  /** total mass (chassis + wheels) */
  mass(): number;
}

/** Max dirt clods flying at once (they're recycled). */
const CLODS = 36;

export class Terrain {
  /** Visual height of each dirt column (0 = flat; a little below 0 where it was scuffed). */
  h = Array.from({ length: WIDTH }, (_, i) => initialHeight(-HALF + (i + 0.5) * COL));
  /** Every ground/wall collider (tool rays use this list to know they hit the ground). */
  bodies: R.Collider[] = [];
  group = new T.Group();
  dirtHits = 0;
  /** v0.1.30: can digging change the ground machines drive on? (Only on the hill maps: flat scuffs are just looks.) */
  readonly diggable: boolean = false;
  /** v0.1.26 ant farm: z of the front soil face (where the ant colony's tunnels are drawn). */
  soilFaceZ = 2;
  // ── v0.1.28: the bulldozers at both ends ──
  /** Distance from the middle to each blade: ARENA_HALF at the start, smaller as they close in. */
  half = ARENA_HALF;
  /** True once they have started moving in (the game shows a warning). */
  closing = false;
  /** How fast they are driving right now, and how far they have come. */
  dozeSpeed = 0;
  driven = 0;
  dozers: Bulldozer[] = [];
  private walls: R.RigidBody[] = [];
  /** The two blades' collision boxes: [left, right]. */
  readonly wallColliders: R.Collider[] = [];
  private dozeClock = 0;
  private spill = 0;
  /** The dirt track's top + groove walls (rebuilt only when a scuff changes it). */
  protected track: T.Mesh | null = null;
  /** True when the track needs rebuilding. */
  protected dirty = true;
  /** Flying dirt clods: one InstancedMesh, positions/velocities kept here. */
  protected clods: T.InstancedMesh;
  protected clodState: { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; s: number }[] = [];
  protected nextClod = 0;
  private unsubscribe: (() => void) | null = null;

  constructor(
    public world: R.World,
    /** Only HillsTerrain passes true: it builds its own floor instead of the flat one. */
    customFloor = false,
  ) {
    const env = currentEnvironment();
    // ── physics: one flat floor (fixed) + two end walls (the bulldozers, which move in: see closeIn) ──
    // The floor box is 3 units thick and its top face sits at y = 0. It goes from z = -2 to z = +2.
    if (!customFloor)
      this.bodies.push(
        world.createCollider(
          R.ColliderDesc.cuboid(HALF + 2, 1.5, 2.0).setTranslation(0, -1.5, 0).setFriction(1.0),
        ),
      );
    // Walls: the flat front of each bulldozer's blade (v0.1.28), taller than any machine can fly. They are
    // "kinematic" bodies: nothing can push them, but they push everything (see closeIn).
    for (const side of [-1, 1]) {
      const body = world.createRigidBody(
        R.RigidBodyDesc.kinematicPositionBased().setTranslation(side * (ARENA_HALF + WALL_THICK), 2.5, 0),
      );
      const wall = world.createCollider(
        // slippery polished steel: a machine backing into the blade must not be able to climb it with its wheels
        R.ColliderDesc.cuboid(WALL_THICK, 5.5, 2.0).setFriction(0).setFrictionCombineRule(R.CoefficientCombineRule.Min),
        body,
      );
      this.walls.push(body);
      this.wallColliders.push(wall);
      this.bodies.push(wall);
      const dozer = new Bulldozer(side);
      this.dozers.push(dozer);
      this.group.add(dozer.group);
    }

    // ── dirt clods (shared by both arenas) ──
    this.clods = new T.InstancedMesh(
      new T.DodecahedronGeometry(1, 0),
      new T.MeshStandardMaterial({ color: env.soil.top, roughness: 1 }),
      CLODS,
    );
    this.clods.count = 0;
    this.clods.frustumCulled = false;
    this.group.add(this.clods);

    if (customFloor) return;

    // ── looks: the flat backyard strip ──
    const lawnTex = lawnTexture(env.soil, env.id),
      dirtTex = dirtTopTexture(env.soil, env.id),
      sideTex = dirtSideTexture(env.soil, env.id);
    const lawnMat = new T.MeshStandardMaterial({
        map: lawnTex,
        color: lawnTex ? env.grassTint : env.soil.lawn,
        roughness: 1,
      }),
      dirtMat = new T.MeshStandardMaterial({
        map: dirtTex,
        color: dirtTex ? env.trackTint : env.soil.top,
        roughness: 0.97,
        vertexColors: true,
      }),
      sideMat = new T.MeshStandardMaterial({
        map: sideTex,
        color: sideTex ? 0xffffff : env.soil.deep,
        roughness: 1,
        vertexColors: true,
      });
    // the two lawn strips (never change), one geometry with world-space texture coordinates
    const lawn = new T.Mesh(
      quads([
        [-HALF, 0, -2, HALF, 0, -TRACK],
        [-HALF, 0, TRACK, HALF, 0, 2],
      ]),
      lawnMat,
    );
    lawn.receiveShadow = true;
    // the front cut-away: x −HALF…HALF, from the lawn (y = 0) all the way down to SOIL_FLOOR at z = 2,
    // darker toward the bottom. v0.1.21: it reaches so deep the camera never sees past it (ant farm).
    const front = new T.Mesh(frontFace(-HALF, HALF, SOIL_FLOOR, 0, 2), sideMat);
    front.receiveShadow = true;
    this.group.add(antFarmGlass(() => 0, 2.02));
    this.track = new T.Mesh(new T.BufferGeometry(), dirtMat);
    this.track.receiveShadow = true;
    this.group.add(lawn, front, this.track);

    // ── grass: taller blades on the back strip, a short fringe on the front strip ──
    const grass = new T.InstancedMesh(
      bladeGeometry(),
      grassMaterial(),
      Math.round(HALF * 2 * 26),
    );
    grass.frustumCulled = false;
    const o = new T.Object3D(),
      c = new T.Color(),
      rnd = rng(4242),
      [hMin, hMax] = env.grass.height;
    let n = 0;
    const place = (z0: number, z1: number, h0: number, h1: number, count: number) => {
      for (let k = 0; k < count && n < grass.instanceMatrix.count; k++, n++) {
        const z = z0 + (z1 - z0) * rnd();
        o.position.set(-HALF + rnd() * HALF * 2, 0, z);
        o.rotation.set(0, (rnd() - 0.5) * 2.4 + (rnd() > 0.5 ? Math.PI : 0), 0);
        const hh = h0 + (h1 - h0) * rnd() * rnd();
        o.scale.set(0.7 + rnd() * 0.8, hh, 1);
        o.updateMatrix();
        grass.setMatrixAt(n, o.matrix);
        c.setHex(env.grass.colors[Math.floor(rnd() * env.grass.colors.length)]);
        grass.setColorAt(n, c);
      }
    };
    // back strip: grows taller toward the back (z −1.05 … −2)
    place(-2, -1.35, hMin, hMax, HALF * 2 * 14);
    place(-1.35, -1.02, hMin * 0.4, hMin * 1.4, HALF * 2 * 6);
    // front strip: short (≤ 0.2), so it shows BELOW the machines' wheels on screen, never over them
    place(1.15, 2.0, 0.05, 0.2, HALF * 2 * 6);
    shuffleInstances(grass, n);
    const total = n;
    this.group.add(grass);
    this.unsubscribe = onQuality((q) => (grass.count = Math.round(total * DENSITY[q])));
    this.rebuildTrack();
  }

  /**
   * v0.1.28: close the arena in. Called by the Match before every physics step.
   * @param elapsed   seconds into the fight
   * @param occupied  how much of the arena's length the two machines take up right now
   * The bulldozers wait for CLOSE_START seconds, then crawl toward each other, pushing whatever they touch.
   * They hold while there is no spare room left, so they squeeze the machines together but never crush them.
   * @param tipped  distance from the middle to a machine that is on its nose, tail or roof (−1 = none).
   *                They wait for it, and back off if a blade is close enough to hold it up.
   */
  closeIn(elapsed: number, dt: number, occupied: number, tipped = -1) {
    this.closing = elapsed >= CLOSE_START;
    const room = this.half * 2 - occupied,
      go = !this.closing
        ? 0
        : tipped >= 0
          ? this.half - tipped < TIPPED_ROOM && this.half < ARENA_HALF ? -2.4 : this.half - tipped > TIPPED_ROOM + 1 ? 1 : 0
          : this.half > CLOSE_MIN && room > CLOSE_ROOM ? 1 : 0;
    // eases in and out: a heavy machine doesn't jump to speed
    this.dozeSpeed += (go * CLOSE_SPEED - this.dozeSpeed) * Math.min(1, dt * 3);
    if (Math.abs(this.dozeSpeed) < 0.002) return;
    const step = Math.min(this.dozeSpeed * dt, this.half - CLOSE_MIN);
    this.half -= step;
    this.driven += step;
    this.walls.forEach((w, k) => w.setNextKinematicTranslation({ x: (k ? 1 : -1) * (this.half + WALL_THICK), y: 2.5, z: 0 }));
  }
  /** Is this collider one of the bulldozers? (Tools can't dig dirt out of steel.) */
  isWall(c: R.Collider) {
    return this.wallColliders.includes(c);
  }

  /** Centre x of dirt column number i. */
  x(i: number) {
    return -HALF + (i + 0.5) * COL;
  }
  /** Ground height under x (0 on the flat arena, a little lower where scuffed). */
  at(x: number) {
    return this.h[Math.max(0, Math.min(WIDTH - 1, Math.floor((x + HALF) / COL)))];
  }
  /**
   * A tool scraped the ground at x: make a small dirt scuff there (visual only, max MAX_SCUFF deep)
   * and kick up a few dirt clods.
   * Returns true if the ground changed, false if that spot is already as deep as it goes.
   */
  carve(x: number, amount = 0.04) {
    const i = Math.floor((x + HALF) / COL);
    if (i < 0 || i >= WIDTH || this.h[i] <= -MAX_SCUFF) return false;
    this.h[i] = Math.max(-MAX_SCUFF, this.h[i] - amount);
    this.dirtHits++;
    this.dirty = true;
    this.kick(x, this.h[i], 0.2, 4);
    return true;
  }
  /** Throw `count` dirt clods up from (x, y) at the middle of the track. */
  kick(x: number, y: number, z = 0.2, count = 4, size = 1) {
    const r = Math.random;
    for (let k = 0; k < count; k++) {
      const s = { x, y: y + 0.03, z: z + (r() - 0.5) * 0.5, vx: (r() - 0.5) * 2.4, vy: 1.6 + r() * 1.8, vz: (r() - 0.5) * 0.8, life: 1.4, s: (0.025 + r() * 0.035) * size };
      if (this.clodState.length < CLODS) this.clodState.push(s);
      else this.clodState[this.nextClod++ % CLODS] = s;
    }
  }
  /**
   * Called every 5th frame by the view. Rebuilds the track only if a scuff changed it
   * (the grass sways on the GPU now, so nothing else needs re-placing).
   */
  updateGeometry(_t: number, _quality = 1) {
    if (this.dirty) this.rebuildTrack();
  }
  /**
   * The ground height the wheels' traction assist measures from. Always 0 on the flat arena
   * (exactly the approved rule, scuffs ignored); the hills arena returns its real height.
   */
  assistHeight(_x: number) {
    return 0;
  }
  /** lead (v0.1.12): the height of the ground as it is DRAWN at x (for little things walking on it). */
  surfaceHeight(x: number) {
    return this.assistHeight(x);
  }
  /**
   * Called by the Match after every physics step with both machines. The flat arena does nothing
   * here (its rules are the approved ones); the experimental hills arena digs where tools touch.
   */
  afterStep(_a: DiggingMachine, _b: DiggingMachine, _dt: number) {}
  /** Called every frame by the view: moves the flying dirt clods. */
  tick(dt: number) {
    // v0.1.28: the bulldozers: tracks, tilt, smoke, and dirt spilling off the blades while they drive
    this.dozeClock += dt;
    const work = Math.min(1, Math.abs(this.dozeSpeed) / CLOSE_SPEED);
    for (const d of this.dozers) d.update(this.dozeClock, this.half, this.driven, (x) => this.surfaceHeight(x), work);
    if (this.dozeSpeed > 0.08 && (this.spill -= dt) <= 0) {
      this.spill = 0.16;
      for (const d of this.dozers) {
        const x = d.side * (this.half - 0.12);
        this.kick(x, this.at(x), (Math.random() - 0.5) * 2.4, 1, 0.9);
      }
    }
    const o = new T.Object3D();
    let n = 0;
    for (const s of this.clodState) {
      if (s.life <= 0) continue;
      s.vy -= 9.8 * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;
      const floor = this.at(s.x);
      if (s.y < floor + s.s) {
        // bounce once or twice, then settle and shrink away
        s.y = floor + s.s;
        s.vy = Math.abs(s.vy) * 0.3;
        s.vx *= 0.5;
        s.vz *= 0.5;
      }
      s.life -= dt;
      o.position.set(s.x, s.y, s.z);
      o.rotation.set(s.life * 5, s.life * 3, 0);
      o.scale.setScalar(s.s * Math.min(1, s.life * 2));
      o.updateMatrix();
      this.clods.setMatrixAt(n++, o.matrix);
    }
    this.clods.count = n;
    if (n) this.clods.instanceMatrix.needsUpdate = true;
  }
  /** Rebuild the dirt track: a top quad per column, groove walls where scuffed, steps between columns. */
  protected rebuildTrack() {
    this.dirty = false;
    if (!this.track) return;
    const b = new QuadBuilder();
    for (let i = 0; i < WIDTH; i++) {
      const x0 = -HALF + i * COL,
        x1 = x0 + COL,
        h = this.h[i],
        // scuffed dirt is darker and a bit redder (freshly turned, moist soil)
        shade = h < -0.005 ? 0.72 + (h / MAX_SCUFF + 1) * 0.15 : 1;
      b.top(x0, x1, -TRACK, TRACK, h, shade);
      if (h < 0) b.wallZ(x0, x1, h, 0, TRACK, 0.62); // the groove's front wall (faces the camera)
      if (i + 1 < WIDTH && this.h[i + 1] !== h) b.wallX(x1, -TRACK, TRACK, h, this.h[i + 1], 0.7);
    }
    this.track.geometry.dispose();
    this.track.geometry = b.geometry();
  }
  dispose() {
    this.unsubscribe?.();
    this.group.traverse((o) => {
      if (o instanceof T.Mesh) {
        if (!o.geometry.userData.shared) o.geometry.dispose();
        const m = o.material as T.Material;
        if (!m.userData.shared) m.dispose();
      }
    });
  }
}

// ───────────────────────── small geometry helpers ─────────────────────────

/** The shared grass material (made once; sways in the shared wind). */
let grassMat: T.MeshStandardMaterial | null = null;
export const grassMaterial = () =>
  (grassMat ??= swayMaterial({ vertexColors: true, side: T.DoubleSide, roughness: 0.9 }, 0.35, "grass"));

/** Randomise instance order so drawing only the first N (low quality) thins evenly everywhere. */
export function shuffleInstances(mesh: T.InstancedMesh, n: number) {
  const m = mesh.instanceMatrix.array as Float32Array,
    c = mesh.instanceColor?.array as Float32Array | undefined,
    r = rng(99);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    for (let k = 0; k < 16; k++) [m[i * 16 + k], m[j * 16 + k]] = [m[j * 16 + k], m[i * 16 + k]];
    if (c) for (let k = 0; k < 3; k++) [c[i * 3 + k], c[j * 3 + k]] = [c[j * 3 + k], c[i * 3 + k]];
  }
  mesh.count = n;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
}

/**
 * Builds flat-shaded quads with WORLD-SPACE texture coordinates (so the dirt picture never
 * stretches, however the columns change) and a per-corner shade (vertex colour).
 */
export class QuadBuilder {
  pos: number[] = [];
  uv: number[] = [];
  col: number[] = [];
  nor: number[] = [];
  /** world units per repeat of the top texture */
  constructor(public topScale = 2.6, public sideScale = 4) {}
  private quad(p: number[][], uv: number[][], n: number[], shade: number[]) {
    for (const k of [0, 1, 2, 0, 2, 3]) {
      this.pos.push(...p[k]);
      this.uv.push(...uv[k]);
      this.nor.push(...n);
      this.col.push(shade[k], shade[k], shade[k]);
    }
  }
  /** Horizontal quad at height y, x0..x1 × z0..z1, facing up. */
  top(x0: number, x1: number, z0: number, z1: number, y: number, shade = 1, y1 = y) {
    const s = this.topScale;
    // corners: (x0,z1) (x1,z1) (x1,z0) (x0,z0) → counter-clockwise seen from above
    this.quad(
      [[x0, y, z1], [x1, y1, z1], [x1, y1, z0], [x0, y, z0]],
      [[x0 / s, -z1 / s], [x1 / s, -z1 / s], [x1 / s, -z0 / s], [x0 / s, -z0 / s]],
      y === y1 ? [0, 1, 0] : normalUp(x1 - x0, y1 - y),
      [shade, shade, shade, shade],
    );
  }
  /** Vertical wall facing +z at depth z, from y0 up to y1. */
  wallZ(x0: number, x1: number, y0: number, y1: number, z: number, shade = 0.7, y1b = y1, y0b = y0) {
    const s = this.sideScale;
    this.quad(
      [[x0, y0, z], [x1, y0b, z], [x1, y1b, z], [x0, y1, z]],
      [[x0 / s, 1 + y0 / s], [x1 / s, 1 + y0b / s], [x1 / s, 1 + y1b / s], [x0 / s, 1 + y1 / s]],
      [0, 0, 1],
      [shade * 0.8, shade * 0.8, shade, shade],
    );
  }
  /** Vertical step wall at x between heights ya (left column) and yb (right column), z0..z1. */
  wallX(x: number, z0: number, z1: number, ya: number, yb: number, shade = 0.7) {
    const lo = Math.min(ya, yb),
      hi = Math.max(ya, yb),
      s = this.topScale,
      // faces toward the lower side
      n = ya > yb ? [1, 0, 0] : [-1, 0, 0];
    const p = ya > yb
      ? [[x, lo, z1], [x, lo, z0], [x, hi, z0], [x, hi, z1]]
      : [[x, lo, z0], [x, lo, z1], [x, hi, z1], [x, hi, z0]];
    this.quad(p, p.map((q) => [q[2] / s, q[1] / s]), n, [shade, shade, shade, shade]);
  }
  geometry() {
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new T.Float32BufferAttribute(this.nor, 3));
    g.setAttribute("uv", new T.Float32BufferAttribute(this.uv, 2));
    g.setAttribute("color", new T.Float32BufferAttribute(this.col, 3));
    return g;
  }
}
const normalUp = (dx: number, dy: number) => {
  const l = Math.hypot(dx, dy);
  return [-dy / l, dx / l, 0];
};

/** Plain lawn quads [x0, y, z0, x1, y, z1] with world-space UVs (3 units per repeat). */
function quads(list: number[][]) {
  const b = new QuadBuilder(3);
  for (const [x0, y, z0, x1, , z1] of list) b.top(x0, x1, z0, z1, y);
  const g = b.geometry();
  g.deleteAttribute("color");
  return g;
}
/**
 * ANT FARM (v0.1.21). Joshua: "treat the battle ground like an ant farm". The arena is a slice of
 * backyard seen from the side, so whatever way the camera pulls back, the lower part of the screen
 * must be SOIL, never sky. SOIL_FLOOR is far deeper than the widest battle camera can see.
 * (Later: ants digging tunnels and walking in this soil face, like TCS. The deep face is a plain,
 * flat plane at a known z, so tunnels and ants can be drawn on it.)
 */
export const SOIL_FLOOR = -40;

/**
 * A deep soil face: a vertical wall of earth at depth z from SOIL_FLOOR up to `top`, the length of
 * the whole ground. Used under the hills arenas, whose own meshes stop a few units down.
 */
export function deepSoil(top: number, z: number) {
  const env = currentEnvironment(),
    tex = dirtSideTexture(env.soil, env.id),
    mesh = new T.Mesh(
      frontFace(-HALF, HALF, SOIL_FLOOR, top, z),
      new T.MeshStandardMaterial({ map: tex, color: tex ? 0xffffff : env.soil.deep, roughness: 1, vertexColors: true }),
    );
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * The ant farm's glass: a very faint pane over the front of the soil, with a bright rim along its
 * top edge (where it meets the ground) and a few soft diagonal glints. It's only a look: no physics,
 * no depth writes, so nothing behind it gets hidden. `ground(x)` is the height of the top edge.
 */
export function antFarmGlass(ground: (x: number) => number, z: number) {
  const g = new T.Group(),
    step = 0.4,
    pane: number[] = [],
    rim: number[] = [];
  for (let x = -HALF; x < HALF - 1e-6; x += step) {
    const x1 = Math.min(HALF, x + step),
      y0 = ground(x),
      y1 = ground(x1);
    pane.push(x, SOIL_FLOOR, z, x1, SOIL_FLOOR, z, x1, y1, z, x, SOIL_FLOOR, z, x1, y1, z, x, y0, z);
    // the rim: a thin band just under the top edge (a glass edge catches the light)
    const t = 0.035;
    rim.push(x, y0 - t, z, x1, y1 - t, z, x1, y1, z, x, y0 - t, z, x1, y1, z, x, y0, z);
  }
  const mesh = (pos: number[], opacity: number) => {
    const geo = new T.BufferGeometry();
    geo.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
    const m = new T.Mesh(
      geo,
      new T.MeshBasicMaterial({ color: 0xeaf6ff, transparent: true, opacity, depthWrite: false }),
    );
    m.renderOrder = 2; // after the soil, so it tints it
    return m;
  };
  g.add(mesh(pane, 0.045), mesh(rim, 0.22));
  // soft diagonal glints, spaced along the ground (a slanted thin quad each, from deep up to the top)
  const glints: number[] = [];
  for (let x = -HALF + 3; x < HALF; x += 7.3) {
    for (const [dx, w] of [
      [0, 0.5],
      [0.9, 0.18],
    ]) {
      const a = x + dx,
        top = ground(a) - 0.1,
        bot = top - 6,
        lean = 2.2; // the glint leans right as it goes up
      glints.push(a - lean, bot, z, a - lean + w, bot, z, a + w, top, z, a - lean, bot, z, a + w, top, z, a, top, z);
    }
  }
  g.add(mesh(glints, 0.05));
  g.name = "ant-farm-glass";
  return g;
}

/** The front cut-away face, split into bands so it darkens smoothly with depth. */
function frontFace(x0: number, x1: number, y0: number, y1: number, z: number) {
  const b = new QuadBuilder(2.6, 4);
  const bands = [y1, -0.6, -1.6, -3, y0];
  for (let i = 0; i < bands.length - 1; i++) {
    const top = bands[i],
      bot = bands[i + 1],
      shade = (y: number) => Math.max(0.35, 1 + y * 0.16);
    // emulate per-corner shade: wallZ shades the bottom 80 %, so pass the band's own top shade
    const st = shade(top),
      sb = shade(bot);
    b.pos.push(x0, bot, z, x1, bot, z, x1, top, z, x0, bot, z, x1, top, z, x0, top, z);
    const s = b.sideScale;
    b.uv.push(x0 / s, 1 + bot / s, x1 / s, 1 + bot / s, x1 / s, 1 + top / s, x0 / s, 1 + bot / s, x1 / s, 1 + top / s, x0 / s, 1 + top / s);
    for (let k = 0; k < 6; k++) b.nor.push(0, 0, 1);
    b.col.push(sb, sb, sb, sb, sb, sb, st, st, st, sb, sb, sb, st, st, st, st, st, st);
  }
  return b.geometry();
}
