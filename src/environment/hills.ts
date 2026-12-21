/*
 * EXPERIMENTAL: HILLS & DIGGING ARENA (env agent, v0.1.11) — opt-in only.
 *
 * Switched on in Settings → "Experimental: Hills & digging arena". When it's off (the default)
 * nothing here runs and the approved flat arena is used, so battle tuning is untouched.
 *
 * How it works (TCS-style voxel ground, seen from the side):
 *   • One of 3 handmade, mirror-symmetric MAPS is picked at random each match (HILL_MAPS:
 *     Muddy Hollow, Mole Mound, Rolling Lawn). All keep flat start pads at x = ±4.6 (y = 0).
 *   • The ground is a row of COLUMNS, each V = 0.2 units wide. Every column is a stack of whole
 *     voxels (blocks); `n[i]` says how many. Height of a column = BOTTOM + n[i] × V.
 *   • DIGGING: a drill or saw whose tip touches the dirt (or whose weapon ray hits it) wears a
 *     round crater; each column that wears through a whole voxel pops its top block out as a
 *     flying chunk. Loose dirt then SLUMPS (slides) so holes are bowls, never pits with walls,
 *     and no column goes more than MAX_DIG below where it started. Dug blocks are dark, moist
 *     soil with a darker cut edge, so craters are easy to see.
 *   • PHYSICS: the ground is cut into chunks of CHUNK columns. Each chunk is one Rapier
 *     HEIGHTFIELD collider built from SMOOTHED column heights (whole-voxel stair steps would
 *     jam wheels). When digging changes a chunk, only THAT chunk's collider (plus a neighbour
 *     whose smoothing reaches the change) is thrown away and rebuilt.
 *   • HILL ASSIST: the approved motors were tuned on flat ground, so on a slope most of
 *     gravity's downhill pull is cancelled (same for both machines). Traction assist measures
 *     from the real ground height here (Terrain.assistHeight), and stays at 0 on the flat arena.
 *   • LOOKS: one InstancedMesh of block-slices (V wide × V tall × 4 deep): from the front you see a
 *     neat wall of voxels; grass-topped blocks on the surface, darker soil deeper down.
 *
 * Known limits: columns can't have overhangs or tunnels (it's a height map); dug columns never
 * refill; the drawn blocks can differ from the smoothed physics ground by up to half a block;
 * the AI doesn't plan around hills (it just drives at you); matches here run longer and more
 * often reach the time limit than on the flat arena.
 */
import * as R from "@dimforge/rapier3d-compat";
import * as T from "three";
import { ARENA_HALF, HALF, Terrain, deepSoil, grassMaterial, shuffleInstances, type DiggingMachine } from "../terrain";
import { CELL } from "../catalog";
import { currentEnvironment } from "./defs";
import { bladeGeometry } from "./plants";
import { canvasTexture, rng, tileNoise } from "./textures";
import { DENSITY, onQuality } from "./wind";
import { SmoothHillsTerrain } from "./smoothHills";

/** Voxel (block) size in units. */
export const V = 0.2;
/** Height of the bottom of the voxel stacks (nothing digs below BOTTOM + MIN_N × V). */
const BOTTOM = -3;
const MIN_N = 4;
/** Columns per physics chunk. */
export const CHUNK = 30;
/** Number of columns across the whole ground (−HALF … +HALF). */
export const NCOLS = Math.round((HALF * 2) / V);
/** How much one scrape wears the centre column, in voxels (the default carve amount 0.04 × DIG). */
const DIG = 8;
/** Crater radius (units) around a scrape. */
const CRATER = 0.75;
/** Deepest a column can be dug below where it started (keeps holes shallow enough to drive out of). */
const MAX_DIG = 0.8;

/** How far in front of its mount each digging tool's tip reaches (in cells). */
const DIG_REACH: Record<string, number> = { drill: 0.95, saw: 0.75 };
/** Share of the downhill pull that is cancelled for machines on a slope (see hillAssist). */
const HILL_ASSIST = 0.85;
/** A tool tip this close above the ground (units) still bites into it. */
const DIG_NEAR = 0.25;
/** A small dirt ridge in the bottom of the hollow: tools that reach it chew through it. */
const RIDGE_H = 0.3,
  RIDGE_W = 1.5;

/** Physics smoothing: columns averaged either side (see ground()). */
const SMOOTH = 3;

const STORE_KEY = "cr-exp-hills";
/** Is the experimental hills arena switched on? (saved on this device, separate from the game save) */
let memory: boolean | null = null; // (used where there's no localStorage, e.g. the Node tests)
export function hillsEnabled() {
  if (memory !== null) return memory;
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(STORE_KEY) === "1";
  } catch {
    return false;
  }
}
export function setHillsEnabled(on: boolean) {
  memory = on;
  try {
    if (on) localStorage.setItem(STORE_KEY, "1");
    else localStorage.removeItem(STORE_KEY);
  } catch {
    /* private mode: ignore */
  }
}

/** Smooth 0 → 1 → 0 bump of half-width w centred at c (cos² shape, flat ends: no kinks). */
const bump = (a: number, c: number, w: number) =>
  Math.abs(a - c) < w ? Math.cos(((a - c) / w) * (Math.PI / 2)) ** 2 : 0;
/** Ground rising toward the end crates: 0 at |x| = from, `height` at the wall. */
const rise = (a: number, from: number, height: number) => {
  const t = Math.max(0, Math.min(1, (a - from) / (ARENA_HALF - from)));
  return height * t * t;
};

/**
 * HANDMADE MAPS (one is picked at random for each experimental match, like Craft Clash's rotating
 * battle maps). Each is a height (units) for a distance a = |x| from the middle, so every map is
 * mirror-symmetric and fair. Rules every map keeps:
 *   • the START PADS (3.4 ≤ |x| ≤ 6.2) are flat at exactly y = 0 (machines spawn at ±4.6 as usual);
 *   • slopes stay gentle (≲ 12°) — the approved motors were tuned on flat ground;
 *   • shapes are smooth (cos² curves), so nothing has a sharp lip for a chassis to catch on.
 */
export const HILL_MAPS: { name: string; shape: (a: number) => number }[] = [
  {
    // a hollow between the pads with a low dirt ridge in the bottom for drills to chew through
    name: "Muddy Hollow",
    shape: (a) =>
      a < 3.4
        ? -0.45 * bump(a, 0, 3.4) + RIDGE_H * bump(a, 0, RIDGE_W)
        : a < 6.2
          ? 0
          : 0.2 * bump(a, 8.6, 2.2) + rise(a, 6.4, 0.75),
  },
  {
    // a raised flat-topped mound (a "mesa") in the middle with long ramps up from both pads,
    // and deep valleys behind each pad before the ground climbs to the crates
    name: "Mole Mound",
    shape: (a) =>
      a < 3.4 ? 0.32 * (a < 1.0 ? 1 : bump(a, 1.0, 2.4)) : a < 6.2 ? 0 : -0.24 * bump(a, 8.6, 2.4) + rise(a, 8.6, 0.45),
  },
  {
    // two gentle humps between the pads (they meet in a small dip in the very middle), then rolling waves
    name: "Rolling Lawn",
    shape: (a) =>
      a < 3.4 ? 0.24 * bump(a, 1.7, 1.7) : a < 6.2 ? 0 : 0.28 * bump(a, 8.2, 2.0) - 0.12 * bump(a, 11, 1.4) + rise(a, 10.6, 0.28),
  },
];

/** Height of map `map` (index into HILL_MAPS) at x. */
export function hillShape(x: number, map = 0) {
  return HILL_MAPS[map].shape(Math.abs(x));
}

export class HillsTerrain extends Terrain {
  /** Whole voxels in each column. */
  n: Int16Array = new Int16Array(NCOLS);
  /** Wear (0..1 of a voxel) waiting on each column before its next block pops out. */
  wear = new Float32Array(NCOLS);
  /** Starting voxel count (to know which columns were dug: they lose their grass). */
  start: Int16Array = new Int16Array(NCOLS);
  /** One heightfield collider per chunk (also listed in `bodies`). */
  chunks: R.Collider[] = [];
  /** Chunks waiting for a collider rebuild. */
  dirtyChunks = new Set<number>();
  voxels: T.InstancedMesh;
  blades: T.InstancedMesh;
  /** Each blade's column, so dug columns can hide theirs. */
  bladeCol: Int32Array;
  bladeBase: Float32Array;
  private unsub: () => void;

  /** Which handmade map this match uses (index into HILL_MAPS). */
  map: number;
  constructor(world: R.World, map = Math.floor(Math.random() * HILL_MAPS.length)) {
    super(world, true); // walls + crates + clods from Terrain, but NO flat floor
    this.map = map;
    for (let i = 0; i < NCOLS; i++) {
      const x = this.cx(i);
      this.n[i] = this.start[i] = Math.round((hillShape(x, map) - BOTTOM) / V);
    }
    for (let c = 0; c * CHUNK < NCOLS; c++) this.buildChunk(c);
    // lift the end crates onto the ground at the walls
    for (const crate of this.crates) crate.position.y += this.at(crate.position.x);

    // ── looks: voxel slices ──
    const env = currentEnvironment();
    const tex = voxelTexture();
    const maxN = Math.max(...this.start) + 2;
    // Block-slice geometry: the 4-unit-deep faces repeat the block picture every V along z, so the
    // top of the ground reads as rows of little blocks instead of one long stretched stripe.
    const slice = new T.BoxGeometry(V, V, 4),
      suv = slice.attributes.uv as T.BufferAttribute,
      snor = slice.attributes.normal as T.BufferAttribute;
    for (let k = 0; k < suv.count; k++) {
      if (Math.abs(snor.getZ(k)) > 0.5) continue; // front/back faces are already one block
      // top/bottom faces: v runs along z; side (x) faces: u runs along z
      if (Math.abs(snor.getY(k)) > 0.5) suv.setY(k, suv.getY(k) * (4 / V));
      else suv.setX(k, suv.getX(k) * (4 / V));
    }
    this.voxels = new T.InstancedMesh(
      slice,
      new T.MeshStandardMaterial({ map: tex, color: 0xffffff, roughness: 0.95 }),
      NCOLS * maxN,
    );
    // A dirt bank along the back edge (z = −2): where the ground is dug or dips below the lawn
    // behind it, you see a cut earth wall instead of a gap to the sky.
    const bank = new T.Mesh(
      new T.PlaneGeometry(HALF * 2, 3.2).translate(0, -1.6, -2.01),
      new T.MeshStandardMaterial({ color: new T.Color(env.soil.deep).multiplyScalar(0.8), roughness: 1 }),
    );
    this.group.add(bank);
    // ant farm (v0.1.21): soil carries on below the bottom voxels, so zooming out never shows sky
    this.group.add(deepSoil(BOTTOM + 0.1, 1.98));
    this.voxels.receiveShadow = true;
    this.voxels.frustumCulled = false;
    this.group.add(this.voxels);

    // grass on the back of each column's top (hidden on dug columns)
    const per = 6;
    this.blades = new T.InstancedMesh(bladeGeometry(), grassMaterial(), NCOLS * per);
    this.blades.frustumCulled = false;
    this.bladeCol = new Int32Array(NCOLS * per);
    this.bladeBase = new Float32Array(NCOLS * per);
    const r = rng(777),
      o = new T.Object3D(),
      c = new T.Color();
    let k = 0;
    for (let i = 0; i < NCOLS; i++)
      for (let j = 0; j < per; j++, k++) {
        this.bladeCol[k] = i;
        const front = j === per - 1; // one short blade at the front lip
        o.position.set(this.cx(i) + (r() - 0.5) * V, 0, front ? 1.6 + r() * 0.35 : -1.1 - r() * 0.9);
        o.rotation.set(0, (r() - 0.5) * 2.4, 0);
        o.scale.set(0.8 + r() * 0.6, front ? 0.06 + r() * 0.1 : 0.15 + r() * r() * 0.45, 1);
        o.updateMatrix();
        this.blades.setMatrixAt(k, o.matrix);
        c.setHex(env.grass.colors[Math.floor(r() * env.grass.colors.length)]);
        this.blades.setColorAt(k, c);
      }
    // (no shuffle: blade k belongs to column bladeCol[k]; quality thins by hiding every other blade)
    this.group.add(this.blades);
    this.unsub = onQuality((q) => {
      this.bladeKeep = DENSITY[q];
      this.dirty = true;
    });
    void shuffleInstances; // (flat arena shuffles; hills keeps blade order per column)
    this.rebuildTrack();
  }
  private bladeKeep = 1;

  /** The fewest voxels column i may be dug down to. */
  floorN(i: number) {
    return Math.max(MIN_N, this.start[i] - Math.round(MAX_DIG / V));
  }
  /** Centre x of column i. */
  cx(i: number) {
    return -HALF + (i + 0.5) * V;
  }
  /** Top height of column i. */
  top(i: number) {
    return BOTTOM + this.n[Math.max(0, Math.min(NCOLS - 1, i))] * V;
  }
  /**
   * The SMOOTHED height of column i that the physics uses: the average of the voxel tops within
   * SMOOTH columns either side. Whole voxels make 0.2-unit stair steps, and a wheel (or a low
   * chassis) jams against every step; averaging turns the stairs into gentle ramps. The
   * difference from the drawn blocks is never more than half a voxel.
   */
  ground(i: number) {
    let sum = 0;
    for (let k = -SMOOTH; k <= SMOOTH; k++) sum += this.top(i + k);
    return sum / (SMOOTH * 2 + 1);
  }
  /** Ground height under x: smooth between column centres (matches the physics heightfield). */
  override at(x: number) {
    const f = (x + HALF) / V - 0.5,
      i = Math.floor(f),
      t = f - i;
    return this.ground(i) * (1 - t) + this.ground(i + 1) * t;
  }

  /** Traction assist works from the real ground height here (wheels on a hill are still "on the ground"). */
  override assistHeight(x: number) {
    return this.at(x);
  }
  /** lead (v0.1.12): the top of the drawn block column at x (the ladybug walks on the blocks, not the smoothed physics). */
  override surfaceHeight(x: number) {
    return this.top(Math.floor((x + HALF) / V));
  }

  /** (Re)build the heightfield collider for chunk c from its columns. */
  private buildChunk(c: number) {
    const i0 = c * CHUNK,
      i1 = Math.min(NCOLS - 1, i0 + CHUNK), // shares its last sample with the next chunk's first
      cols = i1 - i0,
      heights = new Float32Array((cols + 1) * 2);
    for (let k = 0; k <= cols; k++) heights[k * 2] = heights[k * 2 + 1] = this.ground(i0 + k);
    const x0 = this.cx(i0),
      x1 = this.cx(i1),
      desc = R.ColliderDesc.heightfield(1, cols, heights, { x: x1 - x0, y: 1, z: 4 })
        .setTranslation((x0 + x1) / 2, 0, 0)
        .setFriction(1.0);
    const old = this.chunks[c],
      made = this.world.createCollider(desc);
    if (old) {
      this.world.removeCollider(old, true);
      this.bodies[this.bodies.indexOf(old)] = made;
    } else this.bodies.push(made);
    this.chunks[c] = made;
  }

  /**
   * A drill/saw scraped the ground at x: wear a crater; whole voxels that wear through pop out as
   * flying chunks and the touched physics chunks get rebuilt. Returns true if anything changed.
   */
  override carve(x: number, amount = 0.04) {
    const centre = (x + HALF) / V - 0.5,
      reach = CRATER / V;
    let changed = false;
    for (let i = Math.floor(centre - reach); i <= Math.ceil(centre + reach); i++) {
      if (i < 0 || i >= NCOLS || this.n[i] <= this.floorN(i)) continue;
      const d = Math.abs(i - centre) / reach;
      if (d > 1) continue;
      this.wear[i] += amount * DIG * (1 - d * d);
      while (this.wear[i] >= 1 && this.n[i] > this.floorN(i)) {
        this.wear[i] -= 1;
        this.n[i]--;
        changed = true;
        this.kick(this.cx(i), this.top(i) + V, 0.4, 2, 2.2);
        this.markDirty(i);
      }
    }
    if (changed) {
      this.slump(Math.floor(centre - reach) - 6, Math.ceil(centre + reach) + 6);
      this.dirtHits++;
      this.dirty = true;
      // rebuild the colliders right away so the ground under the wheels is never out of date
      for (const c of this.dirtyChunks) this.buildChunk(c);
      this.dirtyChunks.clear();
    }
    return changed;
  }

  /**
   * Loose dirt can't stand in a cliff: wherever a column is 2+ voxels higher than its neighbour,
   * one voxel slides down into the lower one (dirt is kept, just moved), repeated until the
   * slope between i0 and i1 is at most 1 voxel per 2 columns (about 27°). That keeps holes as bowls a machine
   * can drive out of, instead of pits with walls.
   */
  private slump(i0: number, i1: number) {
    i0 = Math.max(0, i0);
    i1 = Math.min(NCOLS - 2, i1);
    for (let pass = 0, moved = true; moved && pass < 40; pass++) {
      moved = false;
      for (let i = i0; i <= i1; i++) {
        // compare with the column 2 further on: a gentle ~27° slope at most (1 voxel per 2 columns)
        const j = Math.min(NCOLS - 1, i + 2),
          d = this.n[j] - this.n[i];
        if (Math.abs(d) < 2) continue;
        const hi = d > 0 ? j : i,
          lo = d > 0 ? i : j;
        this.n[hi]--;
        this.n[lo]++;
        moved = true;
        this.markDirty(hi);
        this.markDirty(lo);
      }
    }
  }
  /** Column i changed: every chunk whose smoothed samples can see it needs a new collider. */
  private markDirty(i: number) {
    // (a chunk's last sample is shared with the next chunk's first, hence the +1)
    for (const j of [i - SMOOTH - 1, i + SMOOTH])
      this.dirtyChunks.add(Math.max(0, Math.min(this.chunks.length - 1, Math.floor(j / CHUNK))));
    this.dirtyChunks.add(Math.floor(i / CHUNK));
  }
  /** Seconds until each digging tool may bite the ground again. */
  private digTimers = new Map<object, number>();
  /**
   * HILL ASSIST: the approved motors were tuned on flat ground and can't climb even a gentle slope
   * by themselves. So here, while a machine is on the ground, most (HILL_ASSIST) of the pull of
   * gravity along the slope is cancelled: hills slow you down and roll you back a little, but never
   * trap you. Same rule for both machines, so it stays fair. (Applied as an impulse, because the
   * machine's own drive() clears forces at the start of every step.)
   */
  private hillAssist(m: DiggingMachine, dt: number) {
    const p = m.body.translation(),
      ground = this.at(p.x);
    if (p.y - ground > 0.9) return; // in the air: no help
    const slope = (this.at(p.x + 0.35) - this.at(p.x - 0.35)) / 0.7,
      // horizontal part of gravity pulling down the slope = g · sinθ · cosθ = g · s / (1 + s²)
      pull = (9.81 * slope) / (1 + slope * slope);
    m.body.applyImpulse({ x: pull * HILL_ASSIST * m.mass() * dt, y: 0, z: 0 }, true);
  }
  /**
   * After every physics step: a spinning DRILL or SAW whose tip is touching (or inside) the
   * ground digs there. (The weapon rays only look straight ahead, so on the flat arena tools
   * almost never reach the dirt; here the tip itself is checked against the voxel surface.)
   */
  override afterStep(a: DiggingMachine, b: DiggingMachine, dt: number) {
    for (const m of [a, b]) this.hillAssist(m, dt);
    for (const m of [a, b]) {
      if (!m.toolActive) continue;
      const q = m.body.rotation(),
        turn = new T.Quaternion(q.x, q.y, q.z, q.w),
        p = m.body.translation();
      for (const part of m.active) {
        const reach = DIG_REACH[part.cell.id];
        if (reach === undefined) continue;
        const left = (this.digTimers.get(part) ?? 0) - dt;
        this.digTimers.set(part, left);
        if (left > 0) continue;
        const tip = new T.Vector3(m.facing * reach * CELL, 0, 0)
          .add(part.mesh.position)
          .applyQuaternion(turn)
          .add(new T.Vector3(p.x, p.y, p.z));
        // the spinning bit chews any dirt within DIG_NEAR below its tip
        if (tip.y < this.at(tip.x) + DIG_NEAR && this.carve(tip.x)) this.digTimers.set(part, 0.2);
      }
    }
  }

  /** Re-place the voxel slices and grass (only when digging changed something). */
  protected override rebuildTrack() {
    this.dirty = false;
    if (!this.voxels) return; // (Terrain's constructor calls this before our fields exist)
    const o = new T.Object3D(),
      c = new T.Color(),
      env = currentEnvironment(),
      soil = new T.Color(env.soil.top),
      deep = new T.Color(env.soil.deep),
      lawn = new T.Color(env.soil.lawn).multiplyScalar(1.25),
      cut = new T.Color(env.soil.deep).multiplyScalar(0.55),
      noise = tileNoise(16, 5);
    let k = 0;
    for (let i = 0; i < NCOLS; i++) {
      const n = this.n[i],
        dug = n < this.start[i];
      // only draw blocks that can be on screen (deeper than 2.4 below the top is never visible)
      for (let j = Math.max(0, n - 14); j < n; j++) {
        const y = BOTTOM + (j + 0.5) * V;
        o.position.set(this.cx(i), y, 0);
        o.updateMatrix();
        this.voxels.setMatrixAt(k, o.matrix);
        const depth = (n - 1 - j) * V,
          v = 0.86 + noise(i / 37, j / 23) * 0.26;
        if (j === n - 1 && !dug) c.copy(lawn);
        else c.copy(soil).lerp(deep, Math.min(1, depth / 2.2));
        // CRATERS: freshly dug dirt is dark and moist, darkest on the cut surface itself
        if (dug) c.lerp(cut, j === n - 1 ? 0.75 : j >= n - 3 ? 0.4 : 0);
        c.multiplyScalar(v);
        this.voxels.setColorAt(k, c);
        k++;
      }
    }
    this.voxels.count = k;
    this.voxels.instanceMatrix.needsUpdate = true;
    if (this.voxels.instanceColor) this.voxels.instanceColor.needsUpdate = true;
    // grass: lift each blade to its column's top; hide it (scale 0) where dug or thinned out
    const m = this.blades.instanceMatrix.array as Float32Array;
    for (let b = 0; b < this.bladeCol.length; b++) {
      const i = this.bladeCol[b],
        hide = this.n[i] < this.start[i] || (b * 0.618) % 1 > this.bladeKeep;
      if (!this.bladeBase[b]) this.bladeBase[b] = m[b * 16 + 5] || 0.0001; // remember its y scale
      m[b * 16 + 13] = this.top(i); // translation y
      m[b * 16 + 5] = hide ? 0 : this.bladeBase[b];
    }
    this.blades.instanceMatrix.needsUpdate = true;
  }

  override dispose() {
    this.unsub();
    super.dispose();
  }
}

/** A block face with a soft bevel (light top-left edge, dark bottom-right) so voxels read as blocks. */
function voxelTexture() {
  const tex = canvasTexture("voxel", 32, 32, (c) => {
    c.fillStyle = "#ffffff";
    c.fillRect(0, 0, 32, 32);
    const R = rng(8);
    for (let i = 0; i < 90; i++) {
      c.fillStyle = R() > 0.5 ? "rgba(0,0,0,0.12)" : "rgba(255,255,255,0.18)";
      c.fillRect(R() * 32, R() * 32, 1 + R() * 2, 1 + R() * 2);
    }
    c.fillStyle = "rgba(255,255,255,0.35)";
    c.fillRect(0, 0, 32, 2);
    c.fillRect(0, 0, 2, 32);
    c.fillStyle = "rgba(0,0,0,0.35)";
    c.fillRect(0, 30, 32, 2);
    c.fillRect(30, 0, 2, 32);
  });
  if (tex) tex.wrapS = tex.wrapT = T.RepeatWrapping;
  return tex;
}

/**
 * Make the ground for a new match: the approved FLAT arena, unless the player switched on
 * "Experimental: Hills & digging arena" in Settings (then the voxel hills arena).
 */
export function createTerrain(world: R.World): Terrain {
  if (!hillsEnabled()) return new Terrain(world);
  // lead (v0.1.13): the hills are SMOOTH now (TCS density terrain, ./smoothHills.ts).
  // The old block arena is kept for comparison: open the game with ?hills=blocks.
  const blocks = typeof location !== "undefined" && /[?&]hills=blocks\b/.test(location.search);
  return blocks ? new HillsTerrain(world) : new SmoothHillsTerrain(world);
}
