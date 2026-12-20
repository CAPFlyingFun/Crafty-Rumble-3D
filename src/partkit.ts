/*
 * Crafty Rumble 3D — part model toolkit (agent: parts, v0.1.11).
 *
 * Three jobs, all about keeping part models cheap on a phone:
 *
 *  1. TEMPLATES + MERGING (draw calls).
 *     A part model is built from many little boxes and cylinders (the sugar cube alone has 61).
 *     Every mesh is one "draw call" for the graphics chip, and a machine has 10–30 parts, so
 *     that adds up fast. `partTemplate()` builds each part type ONCE, then glues ("merges") all
 *     the little meshes that share a material into one big mesh. A sugar cube goes from 61 draw
 *     calls to 3. Every later copy is a `clone()` of that template, which SHARES the geometry
 *     and materials (no extra memory, nothing to rebuild).
 *     Meshes inside a named sub-group (e.g. a drill's "rotor") are left alone, because the game
 *     spins those groups on their own.
 *
 *  2. SHARED MATERIALS + CANVAS TEXTURES.
 *     `mat()` hands out one material per colour/finish, so 500 cork blocks still use 1 material.
 *     `tex()` paints a small texture on a <canvas> once (cork speckles, sponge holes, coin ridges…).
 *     In Node (tests) there is no <canvas>, so textures quietly turn into plain colours.
 *
 *  3. LITTLE ANIMATIONS (motor gears, wind-up keys, battery LEDs).
 *     Any object whose `userData.spin` is set turns around its own axis; LED materials made with
 *     `ledMat()` glow on and off. `tickPartAnimations(time)` does all of it once per frame —
 *     the view calls it while the Workshop or a battle is on screen.
 */
import * as T from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';

// ───────────── shared materials ─────────────
const mats = new Map<string, T.MeshStandardMaterial>();
/** One shared material per colour + finish (+ optional texture). Never dispose these per part. */
export function mat(color: number, roughness = 0.75, metalness = 0, map: T.Texture | null = null) {
  const k = `${color},${roughness},${metalness},${map ? map.uuid : ''}`;
  let x = mats.get(k);
  if (!x) {
    x = new T.MeshStandardMaterial({color, roughness, metalness, map});
    mats.set(k, x);
  }
  return x;
}

// ───────────── canvas textures ─────────────
const texes = new Map<string, T.Texture | null>();
/**
 * A small square texture painted once with a 2D canvas, then shared by every part that uses it.
 * `paint` draws on a `size`×`size` canvas. Returns null where there is no canvas (Node tests),
 * so callers simply get a plain-coloured material there.
 */
export function tex(name: string, paint: (c: CanvasRenderingContext2D, size: number) => void, size = 64) {
  if (texes.has(name)) return texes.get(name)!;
  let t: T.Texture | null = null;
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const c = canvas.getContext('2d');
    if (c) {
      paint(c, size);
      t = new T.CanvasTexture(canvas);
      t.colorSpace = T.SRGBColorSpace;
      t.wrapS = t.wrapT = T.RepeatWrapping;
      t.anisotropy = 2;
    }
  }
  texes.set(name, t);
  return t;
}
/** Repeatable "random" number 0..1 for surface details (same every run, so models never flicker). */
export const rnd = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

// ───────────── shapes (all in cell units: a cell runs from -0.5 to +0.5) ─────────────
const boxGeo = new T.BoxGeometry(1, 1, 1),
  cylGeo = new T.CylinderGeometry(1, 1, 1, 20),
  cyl8Geo = new T.CylinderGeometry(1, 1, 1, 8), // low-poly cylinder for tiny details (bolts, studs)
  coneGeo = new T.ConeGeometry(1, 1, 16),
  torusGeo = new T.TorusGeometry(1, 0.12, 6, 24);
type Mat = T.Material;
/** Box centred at (x,y,z), size (w,h,d). */
export function box(g: T.Object3D, x: number, y: number, z: number, w: number, h: number, d: number, m: Mat) {
  const mesh = new T.Mesh(boxGeo, m);
  mesh.position.set(x, y, z);
  mesh.scale.set(w, h, d);
  g.add(mesh);
  return mesh;
}
/** Cylinder centred at (x,y,z), radius r, length len, lying along `axis`. `lo` = low-poly (8 sides). */
export function cyl(g: T.Object3D, x: number, y: number, z: number, r: number, len: number, m: Mat, axis: 'x' | 'y' | 'z' = 'y', lo = false) {
  const mesh = new T.Mesh(lo ? cyl8Geo : cylGeo, m);
  mesh.position.set(x, y, z);
  mesh.scale.set(r, len, r);
  if (axis === 'z') mesh.rotation.x = Math.PI / 2;
  if (axis === 'x') mesh.rotation.z = -Math.PI / 2;
  g.add(mesh);
  return mesh;
}
/** Cone pointing toward +axis. */
export function cone(g: T.Object3D, x: number, y: number, z: number, r: number, len: number, m: Mat, axis: 'x' | 'y' | 'z' = 'y') {
  const mesh = new T.Mesh(coneGeo, m);
  mesh.position.set(x, y, z);
  mesh.scale.set(r, len, r);
  if (axis === 'z') mesh.rotation.x = Math.PI / 2;
  if (axis === 'x') mesh.rotation.z = -Math.PI / 2;
  g.add(mesh);
  return mesh;
}
/** Ring (doughnut) of radius r around `axis` — rubber bands, tyre beads, coil turns. `thick` scales the tube. */
export function ring(g: T.Object3D, x: number, y: number, z: number, r: number, thick: number, m: Mat, axis: 'x' | 'y' | 'z' = 'z') {
  const mesh = new T.Mesh(torusGeo, m);
  mesh.position.set(x, y, z);
  mesh.scale.set(r, r, thick * r);
  if (axis === 'y') mesh.rotation.x = Math.PI / 2;
  if (axis === 'x') mesh.rotation.y = Math.PI / 2;
  g.add(mesh);
  return mesh;
}

// ───────────── little animations ─────────────
/** LED materials: they all pulse together, so one update per frame is enough. */
const leds: T.MeshStandardMaterial[] = [];
export function ledMat(color: number) {
  const k = `led${color}`;
  let x = mats.get(k);
  if (!x) {
    x = new T.MeshStandardMaterial({color, emissive: color, emissiveIntensity: 1, roughness: 0.3});
    mats.set(k, x);
    leds.push(x);
  }
  return x;
}
/**
 * Mark a sub-group to spin around its local `axis` at `turnsPerSec`.
 * (Name it too, so the merger leaves its meshes alone.)
 */
export function spinner(parent: T.Object3D, name: string, axis: 'x' | 'y' | 'z', turnsPerSec: number) {
  const g = new T.Group();
  g.name = name;
  g.userData.spin = {axis, speed: turnsPerSec * Math.PI * 2};
  parent.add(g);
  return g;
}
/** Every spinning object alive right now (registered when a part is cloned). */
const spinning = new Set<T.Object3D>();
let lastTick = -1;
/**
 * Run the part animations for this frame. `now` is in milliseconds (requestAnimationFrame time).
 * Cheap: LEDs are one material update; spinners are a short list. Objects that were removed
 * from the scene are forgotten automatically.
 */
export function tickPartAnimations(now: number) {
  const t = now / 1000,
    dt = lastTick < 0 ? 0 : Math.min(0.1, Math.max(0, t - lastTick));
  lastTick = t;
  const glow = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * 4)); // slow "charging" pulse
  for (const m of leds) m.emissiveIntensity = glow;
  for (const o of spinning) {
    if (!inScene(o)) {
      spinning.delete(o);
      continue;
    }
    const s = o.userData.spin as {axis: 'x' | 'y' | 'z'; speed: number};
    o.rotation[s.axis] = (o.rotation[s.axis] + s.speed * dt) % (Math.PI * 2);
  }
}
function inScene(o: T.Object3D) {
  let p: T.Object3D | null = o;
  while (p) {
    if ((p as T.Scene).isScene) return true;
    p = p.parent;
  }
  return false;
}

// ───────────── templates + merging ─────────────
const templates = new Map<string, T.Group>();
/**
 * Merge the direct child meshes of `g` that share a material into ONE mesh per material.
 * Named meshes stay as they are (code may look them up); sub-groups are merged separately.
 */
export function mergeByMaterial(g: T.Group) {
  g.updateMatrixWorld(true);
  const inv = new T.Matrix4().copy(g.matrixWorld).invert();
  const groups = new Map<T.Material, T.BufferGeometry[]>();
  const merged: T.Mesh[] = [];
  for (const o of [...g.children]) {
    if (!(o instanceof T.Mesh) || o.name || Array.isArray(o.material)) continue;
    const geo = o.geometry.clone();
    // bake the mesh's own position/rotation/scale (relative to the part) into its vertices
    geo.applyMatrix4(new T.Matrix4().multiplyMatrices(inv, o.matrixWorld));
    // keep only the attributes every shape has, so different shapes can be merged together
    for (const a of Object.keys(geo.attributes)) if (a !== 'position' && a !== 'normal' && a !== 'uv') geo.deleteAttribute(a);
    const list = groups.get(o.material) || [];
    list.push(geo);
    groups.set(o.material, list);
    o.removeFromParent();
    merged.push(o);
  }
  for (const [material, list] of groups) {
    // all our shapes are indexed; if one ever isn't, un-index them all so they can still merge
    const allIndexed = list.every((x) => x.index);
    const geo = list.length === 1 ? list[0] : mergeGeometries(allIndexed ? list : list.map((x) => (x.index ? x.toNonIndexed() : x)), false);
    if (!geo) continue;
    if (list.length > 1) for (const x of list) x.dispose();
    const mesh = new T.Mesh(geo, material);
    g.add(mesh);
  }
  return merged.length;
}
/**
 * The cached, merged model for one part type, cloned. `build` makes a fresh model (only called
 * the first time). Clones share geometry and materials with the template.
 */
export function partTemplate(id: string, build: () => T.Group): T.Group {
  let tpl = templates.get(id);
  if (!tpl) {
    tpl = build();
    // merge the part itself and every sub-group (spinning gears, tool rotors) on its own,
    // so moving pieces keep moving but still cost only one draw call per material
    const groups: T.Group[] = [];
    tpl.traverse((o) => {
      if (o instanceof T.Group) groups.push(o);
    });
    for (const g of groups) mergeByMaterial(g);
    tpl.traverse((o) => {
      if (o instanceof T.Mesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    templates.set(id, tpl);
  }
  const copy = tpl.clone();
  copy.traverse((o) => {
    if (o.userData.spin) {
      o.userData = {...o.userData}; // clone() shares userData by reference-copy; keep each spinner its own
      spinning.add(o);
    }
  });
  return copy;
}
/** Free the cached templates and shared materials/textures (only when the whole game is torn down). */
export function clearPartKit() {
  for (const t of templates.values())
    t.traverse((o) => {
      if (o instanceof T.Mesh && o.geometry !== boxGeo && o.geometry !== cylGeo && o.geometry !== coneGeo) o.geometry.dispose();
    });
  templates.clear();
  spinning.clear();
  for (const x of mats.values()) x.dispose();
  mats.clear();
  leds.length = 0;
  for (const t of texes.values()) t?.dispose();
  texes.clear();
}
