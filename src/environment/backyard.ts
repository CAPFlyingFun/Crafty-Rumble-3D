/*
 * THE BACKYARD AROUND THE ARENA (env agent, v0.1.11).
 *
 * `buildBackdrop(def)` turns an EnvironmentDef (defs.ts) into the world behind the fighting strip:
 *   1. a lawn that runs back to the garden fence (lawn picture + thousands of swaying blades),
 *   2. giant-scale backyard things lying around: huge grass blades, clover, pebbles, a fallen
 *      leaf, a dropped bottle cap, a burnt match, dandelions and daisies,
 *   3. a far backdrop: the wooden garden fence and bushes (softened by the fog),
 *   4. little life: butterflies, a ladybug and dust motes drifting in the sunlight.
 * Everything stays BEHIND the fighting strip (z < −2), so nothing can hide the machines.
 *
 * `buildHomeDiorama(def)` makes the small round patch of backyard the machine stands on in the
 * Home screen (a toy diorama on the midnight table).
 *
 * DRAW CALLS (kept low for phones): lawn 1, blades 1, giant blades 1, clover 1, pebbles 1,
 * leaves 1–2, cap 2, match 2, flowers 2, fence 2, bushes 1, butterflies 1 each, ladybug 2, motes 1.
 */
import * as T from "three";
import type { EnvironmentDef, PropKind, PropPlacement } from "./defs";
import {
  bladeGeometry,
  capSkirtGeometry,
  cardGeometry,
  cloverGeometry,
  giantBladeGeometry,
  leafGeometry,
  pebbleGeometry,
} from "./plants";
import {
  blobTexture,
  canvasTexture,
  capTexture,
  daisyTexture,
  dandelionTexture,
  dirtTopTexture,
  lawnTexture,
  leafTexture,
  moteTexture,
  rng,
  wingTexture,
} from "./textures";
// lead (v0.1.14): Anthill Airways' procedural bugs (copied unchanged into src/vendor/aa)
import { makeBug, type Bug, type BugKind } from "../vendor/aa/tycoon/bugs";
import { animateCreature } from "../vendor/aa/actors/models";
/** Nose-to-tail lengths (units) for our scale: a bottle-cap wheel is ~0.55, so bugs read as toy-sized. */
const WALK_LEN: Partial<Record<BugKind, number>> = { ladybug: 0.3, pillbug: 0.34, beetle: 0.5 };
const FLY_LEN: Partial<Record<BugKind, number>> = { butterfly: 0.3, bee: 0.26, dragonfly: 0.75 };
import { DENSITY, getQuality, onQuality, swayMaterial, wind } from "./wind";

/** What a built backdrop gives back to the View. */
export interface Backdrop {
  group: T.Group;
  /** Animate creatures/motes. `focusX` = where the camera is looking (things stay near it). */
  /** groundAt (lead v0.1.12): the arena's ground height at x (hills arena); the flat arena is 0. */
  update(t: number, dt: number, focusX: number, groundAt?: (x: number) => number): void;
}

/** Where the lawn (and everything on it) stops; beyond it is the sky (src/atmosphere/). */
export const LAWN_END = -6.9;

const mat = {
  /** sways in the wind; colours come from the geometry (root → tip) × instance colour */
  plant: () => swayMaterial({ vertexColors: true, side: T.DoubleSide, roughness: 0.85 }, 0.35, "plant"),
  giant: () => swayMaterial({ vertexColors: true, side: T.DoubleSide, roughness: 0.75 }, 0.1, "giant"),
  clover: () => swayMaterial({ vertexColors: true, side: T.DoubleSide, roughness: 0.8 }, 0.08, "clover"),
};

/** Where things get placed: deterministic random numbers per environment id. */
const seedOf = (s: string) => [...s].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7);

/** Build the backyard behind the arena from a description. */
export function buildBackdrop(def: EnvironmentDef): Backdrop {
  const group = new T.Group(),
    r = rng(seedOf(def.id)),
    o = new T.Object3D(),
    c = new T.Color();
  group.name = "backdrop:" + def.id;

  // ── 1. the lawn: a big textured ground from the arena back to the fence ──
  const lawnTex = lawnTexture(def.soil, def.id);
  // The lawn ENDS at z = LAWN_END so a band of sky stays visible at the top of the battle view
  // (the camera tilts ~16° down, so ground further back climbs up the screen). Its back edge is
  // softened by a row of grass tufts, like the far edge of a lawn seen from down low.
  const lawnGeo = new T.PlaneGeometry(160, -LAWN_END - 2);
  lawnGeo.rotateX(-Math.PI / 2);
  lawnGeo.translate(0, -0.005, (LAWN_END - 2) / 2); // z −2 … LAWN_END
  // world-space UVs: one picture every 3 units
  const uv = lawnGeo.attributes.uv as T.BufferAttribute,
    lp = lawnGeo.attributes.position as T.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, lp.getX(i) / 3, -lp.getZ(i) / 3);
  const lawn = new T.Mesh(
    lawnGeo,
    new T.MeshStandardMaterial({ map: lawnTex, color: lawnTex ? 0xd8e4c4 : def.soil.lawn, roughness: 1 }),
  );
  lawn.receiveShadow = true;
  group.add(lawn);

  // ── lawn blades: dense just behind the arena, thinner further back (the picture carries the rest) ──
  // (about 5 000 blades on high: ~40 k triangles, one draw call; the lawn picture fills in between)
  const WIDE = 52,
    area = (z0: number, z1: number, d: number) => Math.round(WIDE * Math.abs(z1 - z0) * d);
  const zones: [number, number, number, number][] = [
    // [z near, z far, density, height multiplier]
    [-2.0, -4.5, def.grass.density * 0.6, 1.0],
    [-4.5, LAWN_END + 0.6, def.grass.density * 0.22, 1.2],
    [LAWN_END + 0.6, LAWN_END + 0.05, def.grass.density * 0.9, 1.0], // the soft back edge
  ];
  const total = zones.reduce((s, [a, b, d]) => s + area(a, b, d), 0);
  const blades = new T.InstancedMesh(bladeGeometry(), mat.plant(), total);
  blades.frustumCulled = false;
  let n = 0;
  const [h0, h1] = def.grass.height;
  for (const [z0, z1, d, hm] of zones)
    for (let k = area(z0, z1, d); k > 0; k--, n++) {
      o.position.set((r() - 0.5) * WIDE, 0, z0 + (z1 - z0) * r());
      o.rotation.set(0, (r() - 0.5) * 2.4 + (r() > 0.5 ? Math.PI : 0), 0);
      o.scale.set(0.8 + r() * 0.8, (h0 + (h1 - h0) * r()) * hm, 1);
      o.updateMatrix();
      blades.setMatrixAt(n, o.matrix);
      c.setHex(def.grass.colors[Math.floor(r() * def.grass.colors.length)]);
      blades.setColorAt(n, c);
    }
  shuffle(blades, n, r);
  group.add(blades);
  onQuality((q) => (blades.count = Math.round(n * DENSITY[q])));

  // ── 2. props: hand-placed + scattered ──
  const all: PropPlacement[] = [...def.props];
  for (const s of def.scatter) all.push(...scatter(s.kind, s.count, s.zRange, s.scale, r, def.props));
  const optional: T.Object3D[] = [];
  const byKind = (k: PropKind) => all.filter((p) => p.kind === k);

  // giant grass blades (in tufts of 3–6 from one root)
  const gb = byKind("giantBlade");
  if (gb.length) {
    const tufts: { x: number; z: number; s: number }[] = [];
    for (const p of gb) tufts.push({ x: p.x, z: p.z, s: p.scale ?? 1 });
    const per = 4,
      mesh = new T.InstancedMesh(giantBladeGeometry(), mat.giant(), tufts.length * per);
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    let k = 0;
    for (const t of tufts) {
      // close to the arena they're shorter so they don't crowd the machines; taller further back
      // (kept low: they're the horizon line, the sky shows above them)
      const back = Math.min(1, Math.max(0, (-t.z - 3) / 3.5)),
        tall = (0.55 + back * 0.75) * t.s;
      for (let j = 0; j < per; j++, k++) {
        o.position.set(t.x + (r() - 0.5) * 0.4, 0, t.z + (r() - 0.5) * 0.4);
        o.rotation.set(0, (j / per) * Math.PI * 2 + r(), (r() - 0.5) * 0.2);
        const h = tall * (0.55 + r() * 0.6);
        o.scale.set(2.6 + r() * 1.6, h, 2.6 + r() * 1.6);
        o.updateMatrix();
        mesh.setMatrixAt(k, o.matrix);
        // far blades a touch paler/bluer (air between us and them)
        c.setHex(def.grass.colors[Math.floor(r() * def.grass.colors.length)]).lerp(new T.Color(0xb8d0c8), back * 0.25);
        mesh.setColorAt(k, c);
      }
    }
    shuffle(mesh, k, r);
    group.add(mesh);
    onQuality((q) => (mesh.count = Math.round(k * (q === "low" ? 0.5 : 1))));
  }

  // clover
  const cl = byKind("clover");
  if (cl.length) {
    const mesh = new T.InstancedMesh(cloverGeometry(), mat.clover(), cl.length * 3);
    mesh.castShadow = true;
    let k = 0;
    for (const p of cl)
      for (let j = 0; j < 3; j++, k++) {
        const s = (p.scale ?? 1) * (0.8 + r() * 0.4);
        o.position.set(p.x + (r() - 0.5) * 1.2, 0, p.z + (r() - 0.5) * 0.9);
        o.rotation.set(0, r() * 6.28, 0);
        o.scale.set(s * 1.6, s * (1.1 + r() * 0.9), s * 1.6);
        o.updateMatrix();
        mesh.setMatrixAt(k, o.matrix);
        c.setHex(j === 1 ? 0x8fbf6a : 0xa7cf80);
        mesh.setColorAt(k, c);
      }
    group.add(mesh);
  }

  // pebbles
  const pb = byKind("pebble");
  if (pb.length) {
    const mesh = new T.InstancedMesh(
      pebbleGeometry(),
      new T.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92 }),
      pb.length,
    );
    mesh.castShadow = mesh.receiveShadow = true;
    pb.forEach((p, k) => {
      const s = 0.32 * (p.scale ?? 1);
      o.position.set(p.x, s * 0.12, p.z);
      o.rotation.set(0, p.rot ?? r() * 6.28, 0);
      o.scale.set(s, s * (0.8 + r() * 0.4), s * (0.8 + r() * 0.3));
      o.updateMatrix();
      mesh.setMatrixAt(k, o.matrix);
      c.setHex(p.color ?? def.soil.pebbles[k % def.soil.pebbles.length]);
      mesh.setColorAt(k, c);
    });
    group.add(mesh);
  }

  // fallen leaves (one mesh per leaf colour; only 1–2 leaves so that's 1–2 draws)
  for (const p of byKind("leaf")) {
    const tex = leafTexture(p.color ?? 0xc9822e),
      leaf = new T.Mesh(
        leafGeometry(),
        sharedMat("leaf" + p.color, () => new T.MeshStandardMaterial({ map: tex, color: tex ? 0xffffff : p.color, alphaTest: 0.5, side: T.DoubleSide, roughness: 0.8 })),
      );
    leaf.position.set(p.x, 0, p.z);
    leaf.rotation.y = p.rot ?? 0;
    leaf.scale.setScalar(p.scale ?? 1);
    leaf.castShadow = leaf.receiveShadow = true;
    group.add(leaf);
    if (p.optional) optional.push(leaf);
  }

  // bottle caps (tilted toward the camera, so you can see the star on top)
  for (const p of byKind("bottleCap")) {
    const cap = bottleCap(p.color ?? 0xd23a2c);
    cap.position.set(p.x, 0.22, p.z);
    cap.rotation.set(0.28, p.rot ?? 0, 0.08);
    cap.scale.setScalar(0.55 * (p.scale ?? 1));
    group.add(cap);
    if (p.optional) optional.push(cap);
  }

  // burnt matches
  for (const p of byKind("matchstick")) {
    const m = matchstick();
    m.position.set(p.x, 0.05, p.z);
    m.rotation.y = p.rot ?? 0;
    m.scale.setScalar(p.scale ?? 1);
    group.add(m);
    if (p.optional) optional.push(m);
  }

  // flowers far back (picture cards that nod in the wind)
  for (const [kind, tex] of [
    ["dandelion", dandelionTexture()],
    ["daisy", daisyTexture()],
  ] as const) {
    const list = byKind(kind);
    if (!list.length) continue;
    const mesh = new T.InstancedMesh(
      cardGeometry(),
      sharedMat("card-" + kind, () => {
        const m = swayMaterial({ map: tex, color: tex ? 0xffffff : 0x8fbf6a, alphaTest: 0.4, side: T.DoubleSide, roughness: 0.9 }, 0.05, "card-" + kind);
        return m;
      }),
      list.length,
    );
    mesh.frustumCulled = false;
    list.forEach((p, k) => {
      const h = 2.1 * (p.scale ?? 1);
      o.position.set(p.x, 0, p.z);
      o.rotation.set(0, 0, 0);
      o.scale.set(h, h, 1);
      o.updateMatrix();
      mesh.setMatrixAt(k, o.matrix);
      // (optional ones are drawn last; on low quality the count stops before them)
    });
    group.add(mesh);
    const must = list.filter((p) => !p.optional).length;
    sortOptionalLast(mesh, list);
    onQuality((q) => (mesh.count = q === "low" ? must : list.length));
  }

  // ── 3. far backdrop: the garden fence and bushes ──
  if (def.backdrop.fence !== null) group.add(fence(def.backdrop.fence, r));
  if (def.backdrop.bushes.length) group.add(bushes(def.backdrop.bushes, r));

  onQuality((q) => optional.forEach((m) => (m.visible = q !== "low")));

  // ── 4. little life ──
  const life = creatures(def, r);
  group.add(life.group);

  return { group, update: life.update };
}

/** Scatter `count` props of one kind at random spots (away from the hand-placed ones). */
function scatter(
  kind: PropKind,
  count: number,
  [zNear, zFar]: [number, number],
  [s0, s1]: [number, number],
  r: () => number,
  avoid: PropPlacement[],
) {
  const out: PropPlacement[] = [];
  for (let k = 0; k < count; k++) {
    let x = 0,
      z = 0;
    for (let tries = 0; tries < 6; tries++) {
      x = (r() - 0.5) * 64;
      // more of them further back (r()^0.7 leans toward zFar)
      z = zNear + (zFar - zNear) * Math.pow(r(), 0.7);
      if (!avoid.some((p) => Math.hypot(p.x - x, p.z - z) < 1.2)) break;
    }
    out.push({ kind, x, z, scale: s0 + (s1 - s0) * r(), rot: r() * 6.28 });
  }
  return out;
}

const matCache = new Map<string, T.Material>();
function sharedMat<M extends T.Material>(key: string, make: () => M): M {
  if (!matCache.has(key)) {
    const m = make();
    m.userData.shared = true;
    matCache.set(key, m);
  }
  return matCache.get(key) as M;
}

/** Shuffle instance order (so lower quality = evenly thinner, not "the left half missing"). */
function shuffle(mesh: T.InstancedMesh, n: number, r: () => number) {
  const m = mesh.instanceMatrix.array as Float32Array,
    c = mesh.instanceColor?.array as Float32Array | undefined;
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    for (let k = 0; k < 16; k++) [m[i * 16 + k], m[j * 16 + k]] = [m[j * 16 + k], m[i * 16 + k]];
    if (c) for (let k = 0; k < 3; k++) [c[i * 3 + k], c[j * 3 + k]] = [c[j * 3 + k], c[i * 3 + k]];
  }
  mesh.count = n;
}
/** Reorder card instances so optional ones come last. */
function sortOptionalLast(mesh: T.InstancedMesh, list: PropPlacement[]) {
  const order = list.map((p, i) => ({ p, i })).sort((a, b) => Number(!!a.p.optional) - Number(!!b.p.optional));
  const src = (mesh.instanceMatrix.array as Float32Array).slice();
  order.forEach(({ i }, k) => (mesh.instanceMatrix.array as Float32Array).set(src.subarray(i * 16, i * 16 + 16), k * 16));
  mesh.instanceMatrix.needsUpdate = true;
}

/** A crimped bottle cap: metal skirt + printed top. About 2 units across before scaling. */
export function bottleCap(color: number) {
  const g = new T.Group(),
    tex = capTexture(color),
    metal = sharedMat("capMetal" + color, () => new T.MeshStandardMaterial({ color, metalness: 0.35, roughness: 0.38 })),
    top = sharedMat("capTop" + color, () => new T.MeshStandardMaterial({ map: tex, color: tex ? 0xffffff : color, metalness: 0.25, roughness: 0.35 })),
    skirt = new T.Mesh(capSkirtGeometry(), metal),
    disc = new T.Mesh(sharedGeo("capDisc", () => new T.CircleGeometry(1, 48).rotateX(-Math.PI / 2).translate(0, 0.42, 0)), top);
  skirt.castShadow = disc.castShadow = true;
  skirt.receiveShadow = true;
  // the inside of the skirt is dark (the cork/plastic liner)
  (skirt.material as T.MeshStandardMaterial).side = T.DoubleSide;
  g.add(skirt, disc);
  return g;
}
/** A burnt-out match: a pale wood stick with a charred black head. ~1.6 units long. */
export function matchstick() {
  const g = new T.Group(),
    stick = new T.Mesh(
      sharedGeo("matchStick", () => new T.BoxGeometry(1.5, 0.08, 0.08)),
      sharedMat("matchWood", () => new T.MeshStandardMaterial({ color: 0xe8cf9a, roughness: 0.9 })),
    ),
    head = new T.Mesh(
      sharedGeo("matchHead", () => new T.SphereGeometry(0.075, 10, 8).scale(1.6, 1, 1)),
      sharedMat("matchHead", () => new T.MeshStandardMaterial({ color: 0x1e1a18, roughness: 1 })),
    ),
    burnt = new T.Mesh(
      sharedGeo("matchBurnt", () => new T.BoxGeometry(0.3, 0.085, 0.085)),
      sharedMat("matchBurnt", () => new T.MeshStandardMaterial({ color: 0x3a2a1c, roughness: 1 })),
    );
  head.position.x = 0.8;
  burnt.position.x = 0.62;
  stick.castShadow = head.castShadow = true;
  g.add(stick, head, burnt);
  return g;
}
const geoCache = new Map<string, T.BufferGeometry>();
function sharedGeo(key: string, make: () => T.BufferGeometry) {
  if (!geoCache.has(key)) {
    const g = make();
    g.userData.shared = true;
    geoCache.set(key, g);
  }
  return geoCache.get(key)!;
}

/** The far garden fence: tall weathered planks with two rails, far behind everything. */
function fence(color: number, r: () => number) {
  const g = new T.Group(),
    planks = 64,
    w = 2.4,
    mesh = new T.InstancedMesh(
      new T.BoxGeometry(w - 0.22, 1, 0.4),
      new T.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 }),
      planks,
    ),
    o = new T.Object3D(),
    c = new T.Color();
  for (let i = 0; i < planks; i++) {
    const h = 26 + (i % 2) * 0.8 + r() * 0.6;
    o.position.set(-planks * w * 0.5 + i * w, h / 2 - 1, -40);
    o.rotation.set(0, 0, (r() - 0.5) * 0.015);
    o.scale.set(1, h, 1);
    o.updateMatrix();
    mesh.setMatrixAt(i, o.matrix);
    c.setHex(color).multiplyScalar(0.82 + r() * 0.3);
    mesh.setColorAt(i, c);
  }
  const rails = new T.Mesh(
    new T.BoxGeometry(planks * w, 0.9, 0.5),
    new T.MeshStandardMaterial({ color: new T.Color(color).multiplyScalar(0.7), roughness: 0.95 }),
  );
  rails.position.set(0, 4, -39.7);
  const rail2 = rails.clone();
  rail2.position.y = 19;
  g.add(mesh, rails, rail2);
  return g;
}
/** Big soft bushes at the foot of the fence (lumpy low-poly balls, one draw call). */
function bushes(colors: number[], r: () => number) {
  const count = 18,
    mesh = new T.InstancedMesh(
      pebbleGeometry(),
      new T.MeshStandardMaterial({ color: 0xffffff, roughness: 1, flatShading: true }),
      count,
    ),
    o = new T.Object3D(),
    c = new T.Color();
  for (let i = 0; i < count; i++) {
    const s = 4 + r() * 5;
    o.position.set(-75 + (i / count) * 150 + r() * 6, s * 0.35, -34 - r() * 4);
    o.rotation.set(0, r() * 6.28, 0);
    o.scale.set(s * 1.3, s * 1.4, s);
    o.updateMatrix();
    mesh.setMatrixAt(i, o.matrix);
    c.setHex(colors[i % colors.length]);
    mesh.setColorAt(i, c);
  }
  return mesh;
}

/**
 * LITTLE LIFE: butterflies fluttering on lazy figure-8 paths behind the arena, a ladybug
 * trundling along the lawn edge, and dust motes / pollen drifting with the wind in the sunlight.
 */
function creatures(def: EnvironmentDef, r: () => number) {
  // ── lead (v0.1.14): the bugs are Anthill Airways' procedural creatures (src/vendor/aa), walking with
  // their own legs and flapping their own wings, instead of our simple dome + flat-wing stand-ins ──
  const group = new T.Group();
  /** Flyers: lazy figure-8s behind the arena, wings flapping. */
  const flies: { m: Bug; ph: number; sp: number; cx: number; y: number; z: number; span: number }[] = [];
  const flyKinds: BugKind[] = [];
  for (let i = 0; i < def.creatures.butterflies; i++) flyKinds.push("butterfly");
  if (def.creatures.butterflies > 1) flyKinds.push("bee", "dragonfly");
  flyKinds.forEach((kind, i) => {
    const m = makeBug(kind, { length: FLY_LEN[kind], seed: i * 3 + 1 });
    m.flying = true;
    group.add(m.root);
    flies.push({ m, ph: r() * 10, sp: (kind === "dragonfly" ? 0.4 : 0.22) + r() * 0.15, cx: (r() - 0.5) * 12, y: 1.0 + r() * 1.1, z: -3 - r() * 2.5, span: kind === "bee" ? 2.5 : 5 });
  });
  /** Walkers: along the FRONT lip of the dirt (below the wheels on screen, never over the fight). */
  const walkers: { m: Bug; x: number; dir: number; z: number; ph: number; speed: number; y: number; pitch: number; turnAt: number }[] = [];
  const walkKinds: BugKind[] = [];
  for (let i = 0; i < def.creatures.ladybugs; i++) walkKinds.push("ladybug");
  if (def.creatures.ladybugs > 1) walkKinds.push("pillbug", "beetle");
  walkKinds.forEach((kind, i) => {
    const m = makeBug(kind, { length: WALK_LEN[kind], seed: i * 5 + 2 });
    // v0.1.22: a real crawl. The bug kit's procedural tripod gait (front+back legs of one side with the middle leg
    // of the other) swings each leg forward and LIFTS its foot, then pushes it back planted. A stride of 0.35 body
    // lengths matches how far a foot pushes back, so the feet don't skate (≈2 steps/s for the ladybug).
    m.stride = 0.35;
    group.add(m.root);
    walkers.push({ m, x: (r() - 0.5) * 20, dir: r() > 0.5 ? 1 : -1, z: 1.78 + r() * 0.12, ph: r() * 6, speed: kind === "beetle" ? 0.16 : kind === "pillbug" ? 0.12 : 0.22,
      y: NaN, pitch: 0, turnAt: 8 + r() * 20 });
  });

  // dust motes / pollen: soft glowing dots that drift with the wind
  const motes = def.creatures.motes,
    mp = new Float32Array(motes * 3),
    mv = new Float32Array(motes);
  for (let i = 0; i < motes; i++) {
    mp.set([(r() - 0.5) * 26, 0.3 + r() * 4, -1.5 - r() * 5], i * 3);
    mv[i] = r();
  }
  const mg = new T.BufferGeometry();
  mg.setAttribute("position", new T.BufferAttribute(mp, 3));
  const tex = moteTexture(),
    dots = new T.Points(
      mg,
      new T.PointsMaterial({
        map: tex,
        color: 0xfff2cc,
        size: 7,
        sizeAttenuation: false,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
        blending: T.AdditiveBlending,
      }),
    );
  dots.frustumCulled = false;
  group.add(dots);

  let q = getQuality();
  onQuality((nq) => {
    q = nq;
    for (const f of flies) f.m.root.visible = nq !== "low";
    dots.visible = nq !== "low";
    mg.setDrawRange(0, nq === "med" ? Math.floor(motes / 2) : motes);
  });

  return {
    group,
    /** lead (v0.1.14): the bug models themselves (the Home diorama poses its own two). */
    flyers: flies.map((f) => f.m),
    walkers: walkers.map((w) => w.m),
    update(t: number, dt: number, focusX: number, groundAt?: (x: number) => number) {
      // flyers: a lazy figure-8 around a home spot that slowly follows the camera
      for (const f of flies) {
        if (!f.m.root.visible) continue;
        f.cx += (focusX - f.cx) * dt * 0.05;
        const a = t * f.sp + f.ph,
          vx = Math.cos(a) * f.span,
          vz = Math.cos(a * 2) * 1.8;
        f.m.root.position.set(f.cx + Math.sin(a) * f.span, f.y + Math.sin(a * 2.3) * 0.5, f.z + Math.sin(a * 2) * 0.9);
        f.m.root.rotation.y = Math.atan2(vx, vz); // face the way it's flying (models face +z)
        animateCreature(f.m, dt, 0);
      }
      // walkers: trundle along the lip, turn around now and then; legs walk with their own gait
      for (const b of walkers) {
        b.x += b.dir * dt * b.speed;
        if (Math.abs(b.x - focusX) > 14) b.dir = Math.sign(focusX - b.x);
        else if (t > b.turnAt) {
          // v0.1.21 fix: turn around ONCE at a random moment. (The old sine check stayed true for ~1.5 s,
          // flipping the bug back and forth every frame — that was the "stuck / jumpy" look.)
          b.dir *= -1;
          b.turnAt = t + 10 + ((Math.sin(b.ph * 97 + t) + 1) / 2) * 25;
        }
        // (v0.1.12) walk ON the ground — on the hills arena the lip follows the hills.
        // v0.1.21: ease toward the ground height (no snapping when a dig changes it) and tilt with the slope,
        // so legs don't sink into a hill going up or float going down.
        const ground = (x: number) => groundAt?.(x) ?? 0,
          target = ground(b.x),
          slope = Math.atan2(ground(b.x + 0.12) - ground(b.x - 0.12), 0.24);
        b.y = Number.isNaN(b.y) ? target : b.y + (target - b.y) * Math.min(1, dt * 12);
        b.pitch += (slope - b.pitch) * Math.min(1, dt * 8);
        b.m.root.position.set(b.x, b.y, b.z + Math.sin(t * 0.7 + b.ph) * 0.04);
        // models face +z: yaw to the walking direction, then pitch nose-up/down along the hill
        b.m.root.rotation.set(0, 0, 0);
        b.m.root.rotation.y = b.dir > 0 ? Math.PI / 2 : -Math.PI / 2;
        b.m.root.rotateX(-b.pitch * b.dir);
        animateCreature(b.m, dt, b.speed);
        // v0.1.22: crawl, don't bounce — the legs do the walking, so the body stays level (the shared gait adds a
        // fixed 0.04 body bob, which looked like shaking on our small bugs)
        const bob = b.m.bob, baseY = bob.userData.baseY as number | undefined;
        if (baseY !== undefined) bob.position.y = baseY;
      }
      // motes: drift with the wind, bob gently, wrap around the camera's view
      if (dots.visible) {
        const w = wind(),
          drift = 0.15 + w.strength * 0.6;
        for (let i = 0; i < motes; i++) {
          let x = mp[i * 3] + (w.x * drift + Math.sin(t * 0.5 + mv[i] * 9) * 0.05) * dt;
          const dx = x - focusX;
          if (dx > 14) x -= 28;
          else if (dx < -14) x += 28;
          mp[i * 3] = x;
          mp[i * 3 + 1] = 0.3 + ((mv[i] * 4 + Math.sin(t * 0.3 + mv[i] * 20) * 0.4 + 4) % 4);
        }
        (mg.attributes.position as T.BufferAttribute).needsUpdate = true;
        (dots.material as T.PointsMaterial).opacity = 0.35 + 0.2 * Math.sin(t * 0.8);
      }
      void q;
    },
  };
}

/**
 * HOME DIORAMA: a round patch of backyard (radius ~2.1, top at y = 0) for the machine to stand
 * on in the Home screen, with a soil rim, grass all round the edge, two clovers, pebbles, a
 * bottle cap, a giant blade or two at the back, and a ladybug + butterfly for life.
 * The machine stands in the middle; tall things are only on the far side (−x/−z) of the default view.
 */
export function buildHomeDiorama(def: EnvironmentDef): Backdrop {
  const group = new T.Group(),
    r = rng(seedOf(def.id) + 5),
    o = new T.Object3D(),
    c = new T.Color(),
    R0 = 2.15;
  // the soil "cake": a short cylinder with the cross-section picture on its side
  const side = dirtTopTexture(def.soil, def.id),
    lawnTex = lawnTexture(def.soil, def.id);
  const body = new T.Mesh(
    new T.CylinderGeometry(R0, R0 * 1.03, 0.5, 48, 1, true),
    new T.MeshStandardMaterial({ map: side, color: side ? 0x9a8068 : def.soil.deep, roughness: 1, side: T.DoubleSide }),
  );
  body.position.y = -0.25;
  const topGeo = new T.CircleGeometry(R0, 48).rotateX(-Math.PI / 2),
    tuv = topGeo.attributes.uv as T.BufferAttribute;
  for (let i = 0; i < tuv.count; i++) tuv.setXY(i, tuv.getX(i) * 1.6, tuv.getY(i) * 1.6);
  const top = new T.Mesh(topGeo, new T.MeshStandardMaterial({ map: lawnTex, color: lawnTex ? 0xd0dcbc : def.soil.lawn, roughness: 1 }));
  // a worn dirt circle in the middle where the machine stands
  const dirtTex = dirtTopTexture(def.soil, def.id);
  const patch = new T.Mesh(
    new T.CircleGeometry(1.35, 40).rotateX(-Math.PI / 2),
    new T.MeshStandardMaterial({ map: dirtTex, color: dirtTex ? 0xffffff : def.soil.top, roughness: 1, transparent: true, alphaMap: softEdge(), depthWrite: false }),
  );
  patch.position.y = 0.004;
  top.receiveShadow = patch.receiveShadow = true;
  const bottom = new T.Mesh(new T.CircleGeometry(R0 * 1.03, 48).rotateX(Math.PI / 2), new T.MeshStandardMaterial({ color: 0x2a1c12 }));
  bottom.position.y = -0.5;
  group.add(body, top, patch, bottom);

  // grass ring round the edge (none where the machine stands)
  const ringCount = 900,
    blades = new T.InstancedMesh(bladeGeometry(), mat.plant(), ringCount);
  blades.frustumCulled = false;
  for (let k = 0; k < ringCount; k++) {
    const a = r() * Math.PI * 2,
      d = 1.45 + Math.sqrt(r()) * (R0 - 1.5);
    o.position.set(Math.cos(a) * d, 0, Math.sin(a) * d);
    o.rotation.set(0, r() * 6.28, 0);
    o.scale.set(0.8 + r() * 0.6, 0.08 + r() * r() * 0.32, 1);
    o.updateMatrix();
    blades.setMatrixAt(k, o.matrix);
    c.setHex(def.grass.colors[Math.floor(r() * def.grass.colors.length)]);
    blades.setColorAt(k, c);
  }
  shuffle(blades, ringCount, r);
  onQuality((q) => (blades.count = Math.round(ringCount * DENSITY[q])));
  group.add(blades);

  // a few giant blades at the back (−x/−z side, away from the default camera)
  const giant = new T.InstancedMesh(giantBladeGeometry(), mat.giant(), 7);
  giant.castShadow = true;
  for (let k = 0; k < 7; k++) {
    const a = -2.35 + (k - 3) * 0.16 + (r() - 0.5) * 0.1,
      d = 1.75 + r() * 0.3;
    o.position.set(Math.cos(a) * d, 0, Math.sin(a) * d);
    o.rotation.set(0, r() * 6.28, 0);
    o.scale.set(1.6, 1.4 + r() * 1.3, 1.6);
    o.updateMatrix();
    giant.setMatrixAt(k, o.matrix);
    c.setHex(def.grass.colors[2 + (k % 3)] ?? def.grass.colors[0]);
    giant.setColorAt(k, c);
  }
  group.add(giant);

  // clover pair at the back-left, pebbles, a bottle cap leaning at the back-right
  const clover = new T.InstancedMesh(cloverGeometry(), mat.clover(), 2);
  clover.castShadow = true;
  [
    [-1.55, 0.35, 0.65],
    [-1.25, 0.85, 0.5],
  ].forEach(([x, z, s], k) => {
    o.position.set(x, 0, -z * 1.4);
    o.rotation.set(0, k * 2, 0);
    o.scale.set(s * 1.5, s * 1.2, s * 1.5);
    o.updateMatrix();
    clover.setMatrixAt(k, o.matrix);
    c.setHex(0xa7cf80);
    clover.setColorAt(k, c);
  });
  group.add(clover);
  const pebbles = new T.InstancedMesh(pebbleGeometry(), new T.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92 }), 5);
  pebbles.castShadow = true;
  [
    [1.65, -0.9, 0.22],
    [1.85, -0.55, 0.13],
    [-0.4, -1.8, 0.18],
    [1.2, 1.45, 0.12],
    [-1.75, 0.9, 0.15],
  ].forEach(([x, z, s], k) => {
    o.position.set(x, s * 0.12, z);
    o.rotation.set(0, k, 0);
    o.scale.setScalar(s);
    o.updateMatrix();
    pebbles.setMatrixAt(k, o.matrix);
    c.setHex(def.soil.pebbles[k % def.soil.pebbles.length]);
    pebbles.setColorAt(k, c);
  });
  group.add(pebbles);
  const cap = bottleCap(0xd23a2c);
  cap.position.set(0.55, 0.12, -1.75);
  cap.rotation.set(0.35, 0.5, 0.05);
  cap.scale.setScalar(0.3);
  group.add(cap);

  // soft contact shadow under the machine (works even when real shadows are off on low quality)
  const blob = blobTexture();
  if (blob) {
    const shadow = new T.Mesh(new T.PlaneGeometry(2.6, 2.6).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ map: blob, transparent: true, depthWrite: false, opacity: 0.5 }));
    shadow.position.y = 0.008;
    group.add(shadow);
  }

  // life: one butterfly circling, one ladybug walking round the rim
  const life = creatures({ ...def, creatures: { butterflies: 1, ladybugs: 1, motes: 0, butterflyColors: def.creatures.butterflyColors } }, r);
  group.add(life.group);
  return {
    group,
    update(t, dt) {
      // lead (v0.1.14): Anthill Airways bugs — a butterfly circling, a ladybug walking round the rim
      const fly = life.flyers[0],
        bug = life.walkers[0];
      if (fly) {
        const a = t * 0.35;
        fly.root.position.set(Math.cos(a) * 2.4, 1.6 + Math.sin(a * 2.1) * 0.3, Math.sin(a) * 2.4);
        fly.root.rotation.y = -a; // models face +z: point it along the circle
        animateCreature(fly, dt, 0);
      }
      if (bug) {
        const a = -t * 0.08;
        bug.root.position.set(Math.cos(a) * 1.95, 0, Math.sin(a) * 1.95);
        bug.root.rotation.y = Math.PI - a;
        animateCreature(bug, dt, 0.15);
      }
      void dt;
    },
  };
}
/** Radial alpha (white centre → transparent edge) so the dirt patch blends into the lawn. */
function softEdge() {
  return canvasTexture(
    "softEdge",
    64,
    64,
    (c) => {
      const g = c.createRadialGradient(32, 32, 14, 32, 32, 32);
      g.addColorStop(0, "#fff");
      g.addColorStop(1, "#000");
      c.fillStyle = g;
      c.fillRect(0, 0, 64, 64);
    },
    { srgb: false },
  );
}
