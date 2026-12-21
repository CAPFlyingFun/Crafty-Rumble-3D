/*
 * SMOOTH HILLS & DIGGING ARENA (lead, v0.1.13) — the TCS way: smooth ground, not blocks.
 *
 * Joshua: "the smooth TCS way for the terrain... it can have altitude changes, but it's smooth, and
 * not blocky." Thronemound Colony Sim stores soil as a DENSITY field (positive = soil, negative =
 * air) and draws the surface where the two meet with a SURFACE NETS mesher, so slopes and dug holes
 * come out as one rounded, continuous skin. Both of its core files are copied as-is into
 * ./density (DensityField.ts, SurfaceNets.ts).
 *
 * How it fits a side-on battle arena:
 *   • The ground's shape is a smooth HEIGHT GRID H(x, z) (x along the arena, z front-to-back).
 *     The density at a point is simply "height here − y", so the field is a smooth hillside with
 *     no overhangs — exactly what the wheels need.
 *   • The field is meshed in CHUNKS along x. Digging only re-meshes the chunks it touched.
 *   • PHYSICS uses the very same heights: each chunk is a Rapier heightfield built from the grid
 *     row under the machines. What you see is what the wheels roll on (the old blocks could be
 *     half a block off), and the ladybug walks on it too.
 *   • DIGGING: a spinning drill/saw that touches the dirt lowers the grid with a soft round brush
 *     (deepest in the middle, fading to nothing at the edge), never more than MAX_DIG below where
 *     the ground started. Loose dirt then settles so no slope is steeper than about 27° — holes are
 *     smooth bowls you can drive out of. Dirt clods fly out in proportion to the soil removed.
 *   • Colours are painted per vertex: lawn green on the untouched top, dark moist soil in
 *     craters, and layered earth (lighter at the top, darker deeper) on the front cut face.
 *
 * The maps (Muddy Hollow, Mole Mound, Rolling Lawn), the hill assist and the "what digs" rules are
 * the env agent's, shared with the old block arena in ./hills.ts (still reachable with ?hills=blocks).
 */
import * as R from "@dimforge/rapier3d-compat";
import * as T from "three";
import { ARENA_HALF, HALF, Terrain, antFarmGlass, deepSoil, grassMaterial, type DiggingMachine } from "../terrain";
import { CELL } from "../catalog";
import { currentEnvironment } from "./defs";
import { bladeGeometry } from "./plants";
import { rng, tileNoise } from "./textures";
import { DENSITY, onQuality } from "./wind";
import { DensityField } from "./density/DensityField";
import { buildSurfaceNets } from "./density/SurfaceNets";
import { HILL_MAPS, hillShape } from "./hills";

/** Grid spacing along x and y (units). Small enough to look smooth, big enough to stay quick on a phone. */
const CS = 0.12;
/** Front-to-back: the ground runs from z = ZB (back) to z = ZF (the front cut face). */
const ZB = -2.0,
  ZF = 2.0;
/** Grid rows front-to-back (the ground barely changes along z, so it needs few). */
const NZ = 12;
/** World units per grid row along z (the field is stretched by ZS along z when drawn). */
const DZ = (ZF - ZB) / NZ,
  ZS = DZ / CS;
/** The field spans y = YB … YT. Everything below YB is never on screen. */
const YB = -3.2,
  YT = 1.3;
/** Cells along x and y. */
const NX = Math.round((HALF * 2) / CS),
  NY = Math.round((YT - YB) / CS);
/** Cells per drawn chunk along x (and samples per physics chunk). */
const CHUNK = 32;
/** The grid row the machines drive on (z = 0, the middle of the track). */
const MID = Math.round(-ZB / DZ);
/** The row the ladybug walks along (the front lip, z ≈ 1.8). */
const LIP = Math.round((1.8 - ZB) / DZ);

/** Digging: brush radius along x (units), and how far it reaches front-to-back (units). */
const BRUSH_X = 0.75,
  BRUSH_Z = 1.7;
/** How much one bite lowers the middle of the brush (units). */
const BITE = 0.06;
/** Deepest a spot can be dug below where it started (keeps holes shallow enough to drive out of). */
const MAX_DIG = 0.8;
/** Steepest a loose-dirt slope may be: tan(27°) per unit of x. */
const SLOPE = Math.tan((27 * Math.PI) / 180);
/** Grass hides where the ground is this much below where it started. */
const DUG = 0.035;

/** How far in front of its mount each digging tool's tip reaches (in cells), as in the block arena. */
const DIG_REACH: Record<string, number> = { drill: 0.95, saw: 0.75 };
/** Share of the downhill pull cancelled for machines on a slope (the block arena's rule). */
const HILL_ASSIST = 0.85;
/** A tool tip this close above the ground (units) still bites into it. */
const DIG_NEAR = 0.25;
/** Light rounding of the front lip, so the top meets the cut face in a soft curve. */
const LIP_ROUND = 0.07;

export class SmoothHillsTerrain extends Terrain {
  /** v0.1.26: the meshed front face sits half a grid row in from ZF (the ant colony draws on it). */
  override soilFaceZ = ZF - DZ * 0.5;
  /** Current ground height at each grid sample, H[i * (NZ + 1) + k] (i along x, k along z). */
  H = new Float32Array((NX + 1) * (NZ + 1));
  /** The height each sample started at (craters are measured from it). */
  H0 = new Float32Array((NX + 1) * (NZ + 1));
  field = new DensityField({ cellsX: NX, cellsY: NY, cellsZ: NZ, cellSize: CS });
  /** One mesh and one heightfield collider per chunk along x. */
  meshes: T.Mesh[] = [];
  chunks: R.Collider[] = [];
  private material: T.MeshStandardMaterial;
  blades: T.InstancedMesh;
  /** Each blade's grid sample, and its y scale (to hide it when dug or thinned). */
  private bladeAt: Int32Array;
  private bladeScale: Float32Array;
  private bladeKeep = 1;
  private bladesDirty = true;
  private unsub: () => void;
  /** Seconds until each digging tool may bite the ground again. */
  private digTimers = new Map<object, number>();
  private noise = tileNoise(16, 5);
  map: number;

  constructor(world: R.World, map = Math.floor(Math.random() * HILL_MAPS.length)) {
    super(world, true); // walls + crates + clods from Terrain, but NO flat floor
    this.map = map;
    // ── the height grid: the map's shape, with the front lip softly rounded ──
    for (let i = 0; i <= NX; i++) {
      const h = hillShape(this.xi(i), map);
      for (let k = 0; k <= NZ; k++) {
        const toFront = ZF - this.zk(k), // 0 at the front face
          round = toFront < 0.5 ? LIP_ROUND * (1 - toFront / 0.5) ** 2 : 0;
        this.H[this.at2(i, k)] = this.H0[this.at2(i, k)] = h - round;
      }
    }
    this.writeField(0, NX);
    // lift the end crates onto the ground at the walls
    for (const crate of this.crates) crate.position.y += this.at(crate.position.x);

    // ── looks: one smooth mesh per chunk ──
    const env = currentEnvironment();
    this.material = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
    // a dirt bank along the back (z = −2): where the ground dips below the lawn behind it, you
    // see a cut earth wall instead of a gap to the sky
    const bank = new T.Mesh(
      new T.PlaneGeometry(HALF * 2, 3.2).translate(0, -1.6, ZB - 0.01),
      new T.MeshStandardMaterial({ color: new T.Color(env.soil.deep).multiplyScalar(0.8), roughness: 1 }),
    );
    this.group.add(bank);
    // ── ant farm (v0.1.21): the meshed soil stops at YB, so a deep soil face carries on below it (tucked
    // just behind the meshed front face, which sits half a row in from ZF), and a faint glass pane
    // covers the whole front. However far the camera pulls back, the bottom of the screen is soil.
    this.group.add(deepSoil(YB + 0.3, ZF - DZ * 0.5 - 0.03));
    this.group.add(antFarmGlass((x) => hillShape(x, map), ZF + 0.03));
    for (let c = 0; c * CHUNK < NX; c++) {
      this.remesh(c);
      this.buildChunk(c);
    }

    // ── grass: tufts along the back strip and a short fringe on the front lip ──
    const per = 5,
      cols = Math.floor(NX / 2);
    this.blades = new T.InstancedMesh(bladeGeometry(), grassMaterial(), cols * per);
    this.blades.frustumCulled = false;
    this.bladeAt = new Int32Array(cols * per);
    this.bladeScale = new Float32Array(cols * per);
    const r = rng(777),
      o = new T.Object3D(),
      col = new T.Color();
    let n = 0;
    for (let j = 0; j < cols; j++)
      for (let b = 0; b < per; b++, n++) {
        const front = b === per - 1,
          x = this.xi(j * 2) + (r() - 0.5) * CS * 2,
          z = front ? 1.55 + r() * 0.3 : -1.1 - r() * 0.85,
          i = Math.max(0, Math.min(NX, Math.round((x + HALF) / CS))),
          k = Math.max(0, Math.min(NZ, Math.round((z - ZB) / DZ)));
        this.bladeAt[n] = this.at2(i, k);
        o.position.set(x, 0, z);
        o.rotation.set(0, (r() - 0.5) * 2.4, 0);
        const sy = front ? 0.06 + r() * 0.1 : 0.15 + r() * r() * 0.45;
        this.bladeScale[n] = sy;
        o.scale.set(0.8 + r() * 0.6, sy, 1);
        o.updateMatrix();
        this.blades.setMatrixAt(n, o.matrix);
        col.setHex(env.grass.colors[Math.floor(r() * env.grass.colors.length)]);
        this.blades.setColorAt(n, col);
      }
    this.group.add(this.blades);
    this.unsub = onQuality((q) => {
      this.bladeKeep = DENSITY[q];
      this.bladesDirty = true;
      this.dirty = true;
    });
    this.dirty = true;
  }

  /** World x of grid column i, and world z of grid row k. */
  xi(i: number) {
    return -HALF + i * CS;
  }
  zk(k: number) {
    return ZB + k * DZ;
  }
  private at2(i: number, k: number) {
    return i * (NZ + 1) + k;
  }
  /** Height of grid row k at world x (smooth between columns). */
  private rowHeight(x: number, k: number) {
    const f = Math.max(0, Math.min(NX - 1e-6, (x + HALF) / CS)),
      i = Math.floor(f),
      t = f - i;
    return this.H[this.at2(i, k)] * (1 - t) + this.H[this.at2(i + 1, k)] * t;
  }

  /** Ground height under x on the track the machines drive on (= what the physics uses). */
  override at(x: number) {
    return this.rowHeight(x, MID);
  }
  /** Traction assist works from the real ground height here (wheels on a hill are still "on the ground"). */
  override assistHeight(x: number) {
    return this.rowHeight(x, MID);
  }
  /** The front lip the ladybug walks along (it's the same smooth surface you see). */
  override surfaceHeight(x: number) {
    return this.rowHeight(x, LIP);
  }

  /**
   * Write the density samples for grid columns i0…i1 from the height grid: soil below the height,
   * air above. The outermost samples are always air, so the mesh is a closed solid (the front cut
   * face, the ends and the bottom all get a surface), as in the TCS lab.
   */
  private writeField(i0: number, i1: number) {
    const f = this.field;
    for (let i = Math.max(0, i0); i <= Math.min(NX, i1); i++)
      for (let k = 0; k <= NZ; k++) {
        const h = this.H[this.at2(i, k)],
          edge = i === 0 || i === NX || k === 0 || k === NZ;
        for (let j = 0; j <= NY; j++) {
          const y = YB + j * CS;
          f.set(i, j, k, edge || j === 0 ? -1 : Math.max(-1, Math.min(1, h - y)));
        }
      }
  }

  /** Mesh chunk c with Surface Nets, map it into the world, and paint it. */
  private remesh(c: number) {
    const x0 = c * CHUNK,
      x1 = Math.min(NX, x0 + CHUNK),
      net = buildSurfaceNets(this.field, 0, { x0, y0: 0, z0: 0, x1, y1: NY, z1: NZ }),
      p = net.positions;
    // field space → world: x from −HALF, y from YB, z stretched by ZS from ZB
    for (let v = 0; v < p.length; v += 3) {
      p[v] += -HALF;
      p[v + 1] += YB;
      p[v + 2] = ZB + p[v + 2] * ZS;
    }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.BufferAttribute(p, 3));
    g.setIndex(new T.BufferAttribute(net.indices, 1));
    g.computeVertexNormals();
    this.paint(g);
    let mesh = this.meshes[c];
    if (!mesh) {
      mesh = new T.Mesh(g, this.material);
      mesh.receiveShadow = true;
      this.meshes[c] = mesh;
      this.group.add(mesh);
    } else {
      mesh.geometry.dispose();
      mesh.geometry = g;
    }
  }

  /** Vertex colours: lawn on the untouched top, dark moist soil in craters, layered earth on the face. */
  private paint(g: T.BufferGeometry) {
    const env = currentEnvironment(),
      lawn = new T.Color(env.soil.lawn).multiplyScalar(1.25),
      soil = new T.Color(env.soil.top),
      deep = new T.Color(env.soil.deep),
      moist = new T.Color(env.soil.deep).multiplyScalar(0.55),
      pos = g.getAttribute("position") as T.BufferAttribute,
      nor = g.getAttribute("normal") as T.BufferAttribute,
      out = new Float32Array(pos.count * 3),
      c = new T.Color();
    for (let v = 0; v < pos.count; v++) {
      const x = pos.getX(v),
        y = pos.getY(v),
        z = pos.getZ(v),
        k = Math.max(0, Math.min(NZ, Math.round((z - ZB) / DZ))),
        start = this.startHeight(x, k),
        dug = start - y,
        up = nor.getY(v);
      if (up > 0.55 && dug < DUG) c.copy(lawn); // untouched top: lawn
      else {
        // earth: lighter just under the surface, darker deeper down (measured from where the ground started)
        c.copy(soil).lerp(deep, Math.max(0, Math.min(1, dug / 2.2)));
        // freshly dug ground (a crater's surface) is dark and moist
        if (up > 0.35 && dug >= DUG) c.lerp(moist, 0.7);
      }
      // soil LAYERS on the cut face: gently wavy horizontal bands, like the flat arena's dirt cut-away
      if (nor.getZ(v) > 0.5) c.multiplyScalar(1 + 0.07 * Math.sin((y + this.noise(x / 6, 0.3) * 0.5) * 11));
      c.multiplyScalar(0.86 + this.noise(x / 2.3, y / 1.7 + z * 0.4) * 0.26);
      out[v * 3] = c.r;
      out[v * 3 + 1] = c.g;
      out[v * 3 + 2] = c.b;
    }
    g.setAttribute("color", new T.BufferAttribute(out, 3));
  }
  private startHeight(x: number, k: number) {
    const f = Math.max(0, Math.min(NX - 1e-6, (x + HALF) / CS)),
      i = Math.floor(f),
      t = f - i;
    return this.H0[this.at2(i, k)] * (1 - t) + this.H0[this.at2(i + 1, k)] * t;
  }

  /** (Re)build chunk c's heightfield collider from the track row (with its neighbours' first sample). */
  private buildChunk(c: number) {
    const i0 = c * CHUNK,
      i1 = Math.min(NX, i0 + CHUNK),
      cols = i1 - i0,
      heights = new Float32Array((cols + 1) * 2);
    for (let k = 0; k <= cols; k++) heights[k * 2] = heights[k * 2 + 1] = this.H[this.at2(i0 + k, MID)];
    const x0 = this.xi(i0),
      x1 = this.xi(i1),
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
   * A drill/saw bit the ground at x: lower the grid with a soft round brush, let loose dirt settle,
   * re-mesh and rebuild only the touched chunks, and throw clods for the soil removed.
   */
  override carve(x: number, amount = 0.04) {
    const depth = BITE * (amount / 0.04),
      iA = Math.max(1, Math.floor((x - BRUSH_X) / CS + NX / 2)),
      iB = Math.min(NX - 1, Math.ceil((x + BRUSH_X) / CS + NX / 2));
    let removed = 0;
    for (let i = iA; i <= iB; i++) {
      const dx = (this.xi(i) - x) / BRUSH_X;
      if (Math.abs(dx) >= 1) continue;
      for (let k = 1; k < NZ; k++) {
        const dz = this.zk(k) / BRUSH_Z;
        if (Math.abs(dz) >= 1) continue;
        // cos² falloff both ways: deepest in the middle, a soft rim
        const w = Math.cos(dx * (Math.PI / 2)) ** 2 * Math.cos(dz * (Math.PI / 2)) ** 2,
          a = this.at2(i, k),
          floor = this.H0[a] - MAX_DIG,
          next = Math.max(floor, this.H[a] - depth * w);
        removed += this.H[a] - next;
        this.H[a] = next;
      }
    }
    if (removed <= 1e-4) return false;
    const [s0, s1] = this.settle(iA - 4, iB + 4);
    this.refresh(s0, s1);
    // clods in proportion to the soil removed (a bigger bite throws more)
    this.kick(x, this.at(x) + 0.1, 0.4, Math.min(4, 1 + Math.round(removed * 3)), 1.6 + Math.min(1.2, removed));
    this.dirtHits++;
    return true;
  }

  /**
   * Loose dirt can't stand in a cliff: along each row, wherever the slope between two neighbours is
   * steeper than SLOPE, dirt slides from the high one to the low one (it's moved, not lost) until
   * every slope is gentle. Returns the columns it touched.
   */
  private settle(i0: number, i1: number): [number, number] {
    i0 = Math.max(1, i0);
    i1 = Math.min(NX - 2, i1);
    const max = SLOPE * CS;
    let lo = i0,
      hi = i1;
    for (let pass = 0, moved = true; moved && pass < 60; pass++) {
      moved = false;
      for (let k = 1; k < NZ; k++)
        for (let i = lo - 1; i <= hi; i++) {
          if (i < 1 || i + 1 > NX - 1) continue;
          const a = this.at2(i, k),
            b = this.at2(i + 1, k),
            d = this.H[b] - this.H[a];
          if (Math.abs(d) <= max + 1e-5) continue;
          const shift = (Math.abs(d) - max) / 2,
            high = d > 0 ? b : a,
            low = d > 0 ? a : b;
          this.H[high] -= shift;
          this.H[low] += shift;
          moved = true;
          lo = Math.min(lo, i);
          hi = Math.max(hi, i + 1);
        }
    }
    return [Math.max(1, lo - 1), Math.min(NX - 1, hi + 1)];
  }

  /** Columns i0…i1 changed: rewrite their density, re-mesh and rebuild their chunks. */
  private refresh(i0: number, i1: number) {
    this.writeField(i0, i1);
    // a changed sample affects the cells on both sides of it, so pad by one
    const c0 = Math.max(0, Math.floor((i0 - 1) / CHUNK)),
      c1 = Math.min(this.meshes.length - 1, Math.floor((i1 + 1) / CHUNK));
    for (let c = c0; c <= c1; c++) {
      this.remesh(c);
      this.buildChunk(c);
    }
    this.bladesDirty = true;
    this.dirty = true;
  }

  /**
   * HILL ASSIST (the block arena's rule): the approved motors were tuned on flat ground, so while a
   * machine is on the ground most of gravity's downhill pull is cancelled — same for both machines.
   */
  private hillAssist(m: DiggingMachine, dt: number) {
    const p = m.body.translation(),
      ground = this.at(p.x);
    if (p.y - ground > 0.9) return; // in the air: no help
    const slope = (this.at(p.x + 0.35) - this.at(p.x - 0.35)) / 0.7,
      pull = (9.81 * slope) / (1 + slope * slope);
    m.body.applyImpulse({ x: pull * HILL_ASSIST * m.mass() * dt, y: 0, z: 0 }, true);
  }
  /** After every physics step: hill assist, and spinning drills/saws whose tip touches the dirt dig. */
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
        if (tip.y < this.at(tip.x) + DIG_NEAR && this.carve(tip.x)) this.digTimers.set(part, 0.2);
      }
    }
  }

  /** Grass follows the ground; dug or thinned-out blades hide. (The ground mesh itself is rebuilt in carve.) */
  protected override rebuildTrack() {
    this.dirty = false;
    if (!this.blades || !this.bladesDirty) return; // (Terrain's constructor calls this before our fields exist)
    this.bladesDirty = false;
    const m = this.blades.instanceMatrix.array as Float32Array;
    for (let n = 0; n < this.bladeAt.length; n++) {
      const a = this.bladeAt[n],
        hide = this.H[a] < this.H0[a] - DUG || (n * 0.618) % 1 > this.bladeKeep;
      m[n * 16 + 13] = this.H[a]; // translation y
      m[n * 16 + 5] = hide ? 0 : this.bladeScale[n]; // y scale
    }
    this.blades.instanceMatrix.needsUpdate = true;
  }

  override dispose() {
    this.unsub();
    super.dispose();
  }
}

/** Keep ARENA_HALF in the bundle's view of this module (the end walls sit inside the smooth ground). */
void ARENA_HALF;
