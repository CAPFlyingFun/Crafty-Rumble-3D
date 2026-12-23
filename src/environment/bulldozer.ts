/**
 * The end-of-arena BULLDOZERS (v0.1.28, Joshua: "replace both ends that are wooden boxes with large toy
 * procedural bulldozers, still realistic looking, and they slowly drive at each other closing the gap").
 *
 * This file is only the LOOK of one bulldozer. The moving wall it stands for lives in terrain.ts.
 *
 *  - Everything is built from code (no model files): a die-cast toy with real bulldozer anatomy: tracks with
 *    grouser pads, drive sprocket, idler, rollers, push arms, lift cylinders, curved blade with a bolted
 *    cutting edge, hood with grille and louvres, exhaust, cab with seat and levers, beacon, rear ripper.
 *  - Local space: it faces +x, the ground is y = 0, and x = 0 is the blade's face (= the arena's wall).
 *    The rest of the machine stands behind it, at negative x.
 *  - Phone budget: all still pieces are merged into one mesh per material. Only the track pads (one
 *    InstancedMesh), the four track wheels, the dirt pile and the smoke puffs move.
 */
import * as T from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mat, tex } from "../partkit";

/** How far back from the blade the whole machine reaches (the ripper's tip). */
export const DOZER_LENGTH = 5.3;
/** Track wheel centres (x) and size: the ground is sampled under these two to tilt the machine on hills. */
export const FRONT_AXLE = -1.45,
  REAR_AXLE = -4.05;
const WHEEL_R = 0.4,
  AXLE_Y = 0.47,
  TRACK_Z = 1.02,
  TRACK_W = 0.46,
  PADS = 40;

/* ───────────── materials ───────────── */
/** Painted metal that has seen some sandbox: fine scratches, chips down to primer, dust near the bottom. */
const paintTex = () =>
  tex("dozer-paint", (c, s) => {
    c.fillStyle = "#fff";
    c.fillRect(0, 0, s, s);
    let n = 7;
    const r = () => ((n = (n * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 260; i++) {
      c.strokeStyle = `rgba(${r() > 0.5 ? "120,95,50" : "255,250,225"},${0.05 + r() * 0.12})`;
      c.lineWidth = 0.6 + r();
      const x = r() * s, y = r() * s, a = r() * 6.3, l = 3 + r() * 16;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
      c.stroke();
    }
    for (let i = 0; i < 26; i++) {
      c.fillStyle = `rgba(92,84,74,${0.25 + r() * 0.35})`;
      c.fillRect(r() * s, r() * s, 1 + r() * 2.5, 1 + r() * 2);
    }
    const g = c.createLinearGradient(0, s * 0.55, 0, s);
    g.addColorStop(0, "rgba(122,88,52,0)");
    g.addColorStop(1, "rgba(122,88,52,.42)");
    c.fillStyle = g;
    c.fillRect(0, 0, s, s);
  }, 256);
/** Bare steel polished by dirt: long streaks along the travel direction. */
const steelTex = () =>
  tex("dozer-steel", (c, s) => {
    c.fillStyle = "#d9dcdc";
    c.fillRect(0, 0, s, s);
    let n = 23;
    const r = () => ((n = (n * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 220; i++) {
      c.fillStyle = `rgba(${r() > 0.45 ? "70,62,54" : "255,255,255"},${0.05 + r() * 0.16})`;
      c.fillRect(r() * s, r() * s, 1 + r() * 1.6, 6 + r() * 34);
    }
  }, 128);
/** Black and yellow warning stripes. */
const hazardTex = () =>
  tex("dozer-hazard", (c, s) => {
    c.fillStyle = "#f2b21b";
    c.fillRect(0, 0, s, s);
    c.fillStyle = "#22211f";
    for (let i = -1; i < 3; i++) {
      c.beginPath();
      c.moveTo(i * s * 0.5, s);
      c.lineTo(i * s * 0.5 + s * 0.25, s);
      c.lineTo(i * s * 0.5 + s * 0.75, 0);
      c.lineTo(i * s * 0.5 + s * 0.5, 0);
      c.fill();
    }
  }, 128);

const YELLOW = () => mat(0xf0ad1a, 0.42, 0.12, paintTex()),
  DARK_YELLOW = () => mat(0xc98a14, 0.5, 0.12, paintTex()),
  BLACK = () => mat(0x24262a, 0.62, 0.25),
  IRON = () => mat(0x4b4845, 0.62, 0.55),
  STEEL = () => mat(0xb9bcbc, 0.34, 0.75, steelTex()),
  CHROME = () => mat(0xe9eef0, 0.14, 0.95),
  SEAT = () => mat(0x3a2f2a, 0.85),
  HAZARD = () => mat(0xffffff, 0.5, 0.05, hazardTex()),
  SOIL = () => mat(0x6b4526, 1);
let glass: T.MeshStandardMaterial | undefined, lampOn: T.MeshStandardMaterial | undefined, smokeMat: T.MeshStandardMaterial | undefined;
/** The roof light: its own material per dozer pair, because it blinks. */
let beacon: T.MeshStandardMaterial | undefined;

/* ───────────── building helpers ───────────── */
/** Collects geometry per material, then turns each pile into one mesh. */
class Kit {
  piles = new Map<T.Material, T.BufferGeometry[]>();
  add(g: T.BufferGeometry, m: T.Material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
    const n = g.index ? g.toNonIndexed() : g;
    n.applyMatrix4(new T.Matrix4().compose(new T.Vector3(x, y, z), new T.Quaternion().setFromEuler(new T.Euler(rx, ry, rz)), new T.Vector3(1, 1, 1)));
    for (const k of Object.keys(n.attributes)) if (k !== "position" && k !== "normal" && k !== "uv") n.deleteAttribute(k);
    const pile = this.piles.get(m);
    if (pile) pile.push(n);
    else this.piles.set(m, [n]);
  }
  /** Moulded box: rounded edges, like a die-cast toy. */
  box(m: T.Material, x: number, y: number, z: number, w: number, h: number, d: number, r = 0.035, rz = 0, ry = 0) {
    const rr = Math.min(r, w * 0.45, h * 0.45, d * 0.45);
    this.add(new RoundedBoxGeometry(w, h, d, 2, rr), m, x, y, z, 0, ry, rz);
  }
  /** Sharp little box (bolts' plates, slats). */
  slab(m: T.Material, x: number, y: number, z: number, w: number, h: number, d: number, rz = 0) {
    this.add(new T.BoxGeometry(w, h, d), m, x, y, z, 0, 0, rz);
  }
  /** Cylinder along an axis. */
  cyl(m: T.Material, x: number, y: number, z: number, r: number, len: number, axis: "x" | "y" | "z" = "z", seg = 18, r2 = r) {
    this.add(new T.CylinderGeometry(r2, r, len, seg), m, x, y, z, axis === "z" ? Math.PI / 2 : 0, 0, axis === "x" ? -Math.PI / 2 : 0);
  }
  /** Rod between two points (arms, hydraulics, rails). */
  rod(m: T.Material, a: [number, number, number], b: [number, number, number], r: number, seg = 10) {
    const A = new T.Vector3(...a), B = new T.Vector3(...b), d = B.clone().sub(A), g = new T.CylinderGeometry(r, r, d.length(), seg);
    const q = new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), d.normalize()), e = new T.Euler().setFromQuaternion(q), c = A.add(B).multiplyScalar(0.5);
    this.add(g, m, c.x, c.y, c.z, e.x, e.y, e.z);
  }
  bolt(m: T.Material, x: number, y: number, z: number, axis: "x" | "y" | "z", r = 0.03) {
    this.cyl(m, x, y, z, r, 0.03, axis, 6);
  }
  /** One merged geometry per material. Marked `shared`: they are kept for the next match, not thrown away. */
  finish(): Model {
    const out: Model = [];
    for (const [m, list] of this.piles) {
      const merged = mergeGeometries(list, false);
      for (const x of list) x.dispose();
      if (!merged) continue;
      merged.userData.shared = true;
      out.push([merged, m]);
    }
    return out;
  }
}
type Model = [T.BufferGeometry, T.Material][];
const models = new Map<string, Model>();
/** Build a model the first time, then hand out cheap copies that share it. */
function model(name: string, build: (k: Kit) => void) {
  let made = models.get(name);
  if (!made) {
    const k = new Kit();
    build(k);
    models.set(name, (made = k.finish()));
  }
  const g = new T.Group();
  for (const [geo, m] of made) {
    const mesh = new T.Mesh(geo, m);
    mesh.castShadow = !m.transparent;
    mesh.receiveShadow = true;
    g.add(mesh);
  }
  return g;
}

/* ───────────── the machine ───────────── */
function buildBody(k: Kit) {
  const Y = YELLOW(), DY = DARK_YELLOW(), B = BLACK(), I = IRON(), S = STEEL(), C = CHROME();
  glass ??= new T.MeshStandardMaterial({ color: 0x8fc3d6, roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.32, depthWrite: false });
  lampOn ??= new T.MeshStandardMaterial({ color: 0xfff3cf, emissive: 0xffe2a0, emissiveIntensity: 1.4, roughness: 0.3 });
  beacon ??= new T.MeshStandardMaterial({ color: 0xff8a1e, emissive: 0xff7a10, emissiveIntensity: 1, roughness: 0.25 });

  // ── blade: a curved mouldboard, a bolted steel cutting edge, end plates and stiffeners behind it ──
  const H = 1.42, W = 3.0, curve = (t: number) => -0.3 * Math.sin(Math.PI * Math.min(1, t * 1.02)) * (1 - 0.12 * t) - 0.02; // concave face
  const face = new T.Shape(), N = 12;
  face.moveTo(curve(0), 0.06);
  for (let i = 1; i <= N; i++) face.lineTo(curve(i / N), 0.06 + (H - 0.06) * (i / N));
  for (let i = N; i >= 0; i--) face.lineTo(curve(i / N) - 0.09, 0.06 + (H - 0.06) * (i / N));
  face.closePath();
  const mould = new T.ExtrudeGeometry(face, { depth: W, bevelEnabled: false, steps: 1 });
  mould.translate(0, 0, -W / 2);
  // (ExtrudeGeometry's texture coordinates are in units: bring them into the paint texture's 0..1)
  const uv = mould.getAttribute("uv");
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 1.5, uv.getY(i) / 1.5);
  k.add(mould, Y);
  k.box(S, -0.035, 0.14, 0, 0.06, 0.26, W + 0.04, 0.015, 0.06); // cutting edge
  for (let i = 0; i < 11; i++) k.bolt(I, 0.0, 0.17, -W / 2 + 0.16 + i * ((W - 0.32) / 10), "x", 0.032);
  for (const z of [-1, 1]) {
    k.box(Y, -0.2, 0.74, z * (W / 2 + 0.02), 0.36, 1.32, 0.07, 0.03); // end plates
    k.box(S, -0.1, 0.16, z * (W / 2 + 0.03), 0.22, 0.28, 0.1, 0.02); // corner bits
    k.box(HAZARD(), -0.2, 1.18, z * (W / 2 + 0.06), 0.3, 0.3, 0.012, 0.004);
  }
  k.box(Y, -0.1, H + 0.02, 0, 0.17, 0.09, W + 0.02, 0.03); // top lip
  k.slab(HAZARD(), -0.08, H + 0.068, 0, 0.1, 0.012, W * 0.98);
  for (const z of [-1.05, -0.35, 0.35, 1.05]) k.box(DY, -0.44, 0.7, z, 0.13, 1.1, 0.07, 0.02); // ribs
  k.box(DY, -0.47, 0.42, 0, 0.14, 0.16, 2.5, 0.03);
  k.box(DY, -0.47, 1.05, 0, 0.12, 0.13, 2.5, 0.03);

  // ── push arms along the outside of the tracks, and the tilt brace ──
  for (const z of [-1, 1]) {
    const o = z * 1.36;
    k.box(Y, -1.52, 0.43, o, 2.15, 0.2, 0.12, 0.04, 0.02);
    k.cyl(I, -2.62, 0.46, z * 1.34, 0.14, 0.2);
    k.bolt(C, -2.62, 0.46, z * 1.46, "z", 0.06);
    k.cyl(I, -0.5, 0.4, o, 0.1, 0.2);
    k.rod(DY, [-1.5, 0.55, o], [-0.52, 1.02, z * 1.3], 0.045);
    // lift cylinders: black barrel on the hood, chrome rod down to the blade
    k.rod(B, [-1.42, 1.58, z * 0.64], [-0.98, 1.2, z * 0.68], 0.075, 12);
    k.rod(C, [-0.98, 1.2, z * 0.68], [-0.5, 0.78, z * 0.72], 0.036, 10);
    k.cyl(I, -1.44, 1.6, z * 0.64, 0.1, 0.14);
    k.cyl(I, -0.5, 0.78, z * 0.72, 0.075, 0.14);
    k.rod(B, [-1.5, 1.66, z * 0.6], [-1.12, 1.4, z * 0.74], 0.016, 6); // hose
  }

  // ── main frame and hood ──
  k.box(I, -2.75, 0.62, 0, 3.1, 0.4, 1.3, 0.05);
  k.box(Y, -1.98, 1.2, 0, 1.55, 0.86, 1.08, 0.09); // engine hood
  k.box(Y, -2.02, 1.67, 0, 1.44, 0.12, 0.92, 0.05); // raised hood top
  k.box(DY, -1.98, 0.8, 0, 1.6, 0.1, 1.14, 0.03);
  k.box(B, -1.19, 1.2, 0, 0.06, 0.74, 0.9, 0.02); // radiator
  for (let i = 0; i < 8; i++) k.slab(I, -1.15, 0.91 + i * 0.083, 0, 0.035, 0.028, 0.84);
  k.box(Y, -1.14, 1.2, 0, 0.05, 0.76, 0.06, 0.015);
  for (const z of [-1, 1]) {
    for (let i = 0; i < 6; i++) k.slab(B, -1.62 - i * 0.12, 1.24, z * 0.545, 0.055, 0.42, 0.014, -0.18); // louvres
    k.box(DY, -2.52, 1.2, z * 0.55, 0.34, 0.62, 0.03, 0.012); // service door
    k.bolt(C, -2.4, 1.2, z * 0.57, "z", 0.025);
    for (const [x, y] of [[-1.3, 1.54], [-1.3, 0.92], [-2.7, 1.54], [-2.7, 0.92]] as const) k.bolt(I, x, y, z * 0.55, "z", 0.026);
    // headlights on the hood
    k.box(B, -1.3, 1.82, z * 0.36, 0.14, 0.17, 0.2, 0.03);
    k.cyl(lampOn, -1.225, 1.82, z * 0.36, 0.066, 0.02, "x");
  }
  // exhaust with a rain cap, and the round air pre-cleaner
  k.cyl(B, -1.75, 2.0, -0.3, 0.1, 0.6, "y");
  k.cyl(C, -1.75, 2.42, -0.3, 0.058, 0.36, "y");
  k.add(new T.CylinderGeometry(0.075, 0.075, 0.02, 14), C, -1.79, 2.62, -0.3, 0, 0, 0.5);
  k.cyl(B, -2.3, 1.84, 0.26, 0.055, 0.26, "y");
  k.cyl(Y, -2.3, 2.0, 0.26, 0.13, 0.12, "y", 18, 0.1);

  // ── fenders over the tracks, steps, handrails ──
  for (const z of [-1, 1]) {
    k.box(Y, -3.35, 1.1, z * 0.98, 1.75, 0.09, 0.62, 0.035);
    k.box(Y, -4.2, 0.98, z * 0.98, 0.09, 0.3, 0.62, 0.03);
    k.slab(B, -3.35, 1.151, z * 0.98, 1.5, 0.012, 0.46);
    k.rod(B, [-2.62, 1.14, z * 1.2], [-2.62, 1.75, z * 1.1], 0.022, 8);
    k.rod(B, [-2.62, 1.75, z * 1.1], [-2.95, 1.86, z * 0.84], 0.022, 8);
    k.box(B, -2.78, 0.86, z * 1.3, 0.3, 0.03, 0.12, 0.01);
  }

  // ── cab: posts, roof, glass, and the operator's seat and levers inside ──
  const cx = -3.42, cw = 1.12, cz = 0.66, y0 = 1.16, y1 = 2.86;
  k.box(Y, cx, y0 + 0.24, 0, cw, 0.48, cz * 2, 0.05); // lower cab
  for (const x of [cx - cw / 2 + 0.05, cx + cw / 2 - 0.05]) for (const z of [-1, 1]) k.box(B, x, (y0 + y1) / 2 + 0.14, z * (cz - 0.05), 0.1, y1 - y0 - 0.3, 0.1, 0.025);
  for (const z of [-1, 1]) k.box(B, cx, 2.18, z * (cz - 0.04), 0.06, 1.2, 0.05, 0.015);
  k.box(Y, cx - 0.02, y1 + 0.03, 0, cw + 0.3, 0.15, cz * 2 + 0.22, 0.06); // roof
  k.box(DY, cx - 0.02, y1 + 0.12, 0, cw * 0.72, 0.07, cz * 1.4, 0.03);
  for (const z of [-1, 1]) k.slab(glass, cx, 2.18, z * (cz - 0.02), cw - 0.18, 1.18, 0.012);
  k.slab(glass, cx + cw / 2 - 0.03, 2.18, 0, 0.012, 1.18, cz * 2 - 0.2);
  k.slab(glass, cx - cw / 2 + 0.03, 2.18, 0, 0.012, 1.18, cz * 2 - 0.2);
  k.box(SEAT(), cx - 0.18, 1.72, 0, 0.42, 0.14, 0.46, 0.05);
  k.box(SEAT(), cx - 0.38, 2.02, 0, 0.13, 0.6, 0.44, 0.05, 0.12);
  for (const z of [-0.24, 0.24]) {
    k.rod(C, [cx + 0.22, 1.6, z], [cx + 0.16, 1.98, z], 0.014, 6);
    k.add(new T.SphereGeometry(0.036, 8, 6), B, cx + 0.16, 2.0, z);
  }
  k.box(B, cx + 0.36, 1.74, 0, 0.12, 0.26, 0.6, 0.03, 0.2);
  // work lights on the roof, and the amber beacon
  for (const z of [-1, 1]) {
    k.box(B, cx + cw / 2 + 0.12, y1 + 0.02, z * 0.46, 0.09, 0.13, 0.19, 0.025);
    k.slab(lampOn, cx + cw / 2 + 0.17, y1 + 0.02, z * 0.46, 0.012, 0.09, 0.14);
  }
  k.cyl(B, cx - 0.1, y1 + 0.18, 0.3, 0.1, 0.05, "y");
  k.cyl(beacon, cx - 0.1, y1 + 0.28, 0.3, 0.085, 0.16, "y", 16, 0.06);
  k.rod(B, [cx + 0.45, 2.55, cz + 0.02], [cx + 0.68, 2.5, cz + 0.2], 0.012, 6); // mirror arm
  k.box(B, cx + 0.7, 2.42, cz + 0.22, 0.03, 0.26, 0.15, 0.012);

  // ── rear: fuel tank, counterweight and a ripper ──
  k.box(Y, -4.18, 1.5, 0, 0.44, 0.76, 1.24, 0.08);
  k.cyl(C, -4.18, 1.9, 0.36, 0.06, 0.06, "y");
  k.slab(HAZARD(), -4.405, 1.3, 0, 0.012, 0.2, 1.1);
  k.box(I, -4.48, 0.78, 0, 0.3, 0.42, 0.9, 0.04);
  k.rod(DY, [-4.5, 0.86, 0.32], [-4.98, 0.8, 0.32], 0.06);
  k.rod(DY, [-4.5, 0.86, -0.32], [-4.98, 0.8, -0.32], 0.06);
  k.rod(B, [-4.42, 1.24, 0], [-4.94, 0.96, 0], 0.055);
  k.box(DY, -5.0, 0.84, 0, 0.17, 0.2, 1.05, 0.04);
  for (const z of [-0.36, 0.36]) {
    k.box(I, -5.06, 0.62, z, 0.12, 0.56, 0.08, 0.02, -0.12);
    k.add(new T.ConeGeometry(0.06, 0.26, 4), S, -4.98, 0.3, z, 0, 0.78, Math.PI - 0.5);
  }

  // ── track frames and rollers (they look the same however far they've turned) ──
  for (const z of [-1, 1]) {
    k.box(DY, (FRONT_AXLE + REAR_AXLE) / 2, 0.5, z * TRACK_Z, 2.1, 0.24, 0.2, 0.04);
    for (let i = 0; i < 6; i++) k.cyl(I, FRONT_AXLE - 0.42 - i * 0.35, 0.21, z * TRACK_Z, 0.125, 0.32, "z", 14);
    for (const x of [-2.3, -3.2]) k.cyl(I, x, 0.76, z * TRACK_Z, 0.09, 0.26, "z", 12);
    for (let i = 0; i < 5; i++) k.bolt(C, -2.0 - i * 0.37, 0.5, z * (TRACK_Z + 0.115), "z", 0.026);
  }
}
/** The toothed drive sprocket (rear) or the smooth idler (front). Spins, so it's its own mesh. */
function trackWheel(k: Kit, teeth: boolean) {
  const I = IRON(), DY = DARK_YELLOW();
  k.cyl(I, 0, 0, 0, teeth ? WHEEL_R * 0.86 : WHEEL_R * 0.93, 0.2, "z", 22);
  k.cyl(DY, 0, 0, 0, WHEEL_R * 0.55, 0.26, "z", 18);
  k.cyl(CHROME(), 0, 0, 0, WHEEL_R * 0.17, 0.31, "z", 12);
  for (let i = 0; i < 6; i++) k.bolt(I, Math.cos(i * 1.047) * WHEEL_R * 0.38, Math.sin(i * 1.047) * WHEEL_R * 0.38, 0.135, "z", 0.03);
  for (let i = 0; i < 6; i++) k.bolt(I, Math.cos(i * 1.047) * WHEEL_R * 0.38, Math.sin(i * 1.047) * WHEEL_R * 0.38, -0.135, "z", 0.03);
  if (teeth) for (let i = 0; i < 13; i++) {
    const a = (i / 13) * Math.PI * 2;
    k.slab(I, Math.cos(a) * WHEEL_R * 0.88, Math.sin(a) * WHEEL_R * 0.88, 0, 0.1, 0.075, 0.13, a);
  }
}

/** Length of the track loop: two straight runs and two half circles. */
const RUN = FRONT_AXLE - REAR_AXLE,
  LOOP = RUN * 2 + Math.PI * 2 * WHEEL_R;
/** Point on the track loop at distance s (0 = bottom front, going backwards along the ground) → x, y, angle. */
export function trackPoint(s: number): [number, number, number] {
  s = ((s % LOOP) + LOOP) % LOOP;
  if (s < RUN) return [FRONT_AXLE - s, AXLE_Y - WHEEL_R, 0]; // bottom run, front → back
  s -= RUN;
  if (s < Math.PI * WHEEL_R) {
    const a = s / WHEEL_R; // round the sprocket, up the back
    return [REAR_AXLE - Math.sin(a) * WHEEL_R, AXLE_Y - Math.cos(a) * WHEEL_R, -a];
  }
  s -= Math.PI * WHEEL_R;
  if (s < RUN) return [REAR_AXLE + s, AXLE_Y + WHEEL_R - Math.sin((s / RUN) * Math.PI) * 0.045, Math.PI]; // top run, sagging a little
  s -= RUN;
  const a = s / WHEEL_R; // round the idler, down the front
  return [FRONT_AXLE + Math.sin(a) * WHEEL_R, AXLE_Y + Math.cos(a) * WHEEL_R, Math.PI - a];
}

const PUFFS = 7;
export class Bulldozer {
  group = new T.Group();
  /** Tilts and shakes; the group itself only slides along the arena. */
  private body = new T.Group();
  private pads: T.InstancedMesh;
  private wheels: T.Group[] = [];
  private pile: T.Mesh;
  private smoke: T.InstancedMesh;
  private lastTravel = NaN;
  private m = new T.Matrix4();
  private q = new T.Quaternion();
  private e = new T.Euler();
  private p = new T.Vector3();
  private s = new T.Vector3();

  /** @param side −1 = left end (faces right), +1 = right end (faces left) */
  constructor(public side: number) {
    this.group.add(this.body);
    if (side > 0) this.group.rotation.y = Math.PI;
    this.body.add(model("body", buildBody));
    for (const z of [-TRACK_Z, TRACK_Z])
      for (const rear of [false, true]) {
        const w = model(rear ? "sprocket" : "idler", (k) => trackWheel(k, rear));
        w.position.set(rear ? REAR_AXLE : FRONT_AXLE, AXLE_Y, z);
        this.wheels.push(w);
        this.body.add(w);
      }
    // track pads: a steel plate with a grouser bar standing up on its outer side
    const pad = mergeGeometries([new T.BoxGeometry(0.182, 0.045, TRACK_W), new T.BoxGeometry(0.035, 0.07, TRACK_W).translate(0.05, -0.05, 0)])!;
    this.pads = new T.InstancedMesh(pad, IRON(), PADS * 2);
    this.pads.castShadow = this.pads.receiveShadow = true;
    this.pads.frustumCulled = false;
    this.body.add(this.pads);
    // the dirt it pushes along: lumps in the curve of the blade, growing with every metre
    const lumps: T.BufferGeometry[] = [];
    for (let i = 0; i < 60; i++) {
      const f = (n: number) => Math.abs(Math.sin(i * 12.9898 + n * 78.233) * 43758.5453) % 1;
      const g = new T.DodecahedronGeometry(0.05 + f(1) * 0.08, 0);
      g.rotateX(f(2) * 6).rotateY(f(3) * 6);
      const h = f(5) * f(5); // most lumps lie low; the pile leans into the blade
      g.translate(0.13 - h * 0.3 - f(4) * 0.12, 0.02 + h * 0.3, -1.4 + (i / 59) * 2.8);
      lumps.push(g);
    }
    this.pile = new T.Mesh(mergeGeometries(lumps)!, SOIL());
    for (const g of lumps) g.dispose();
    this.pile.castShadow = this.pile.receiveShadow = true;
    this.group.add(this.pile);
    // exhaust puffs
    smokeMat ??= new T.MeshStandardMaterial({ color: 0x5c5a58, transparent: true, opacity: 0.28, roughness: 1, depthWrite: false });
    this.smoke = new T.InstancedMesh(new T.IcosahedronGeometry(0.1, 1), smokeMat, PUFFS);
    this.smoke.frustumCulled = false;
    this.body.add(this.smoke);
    // shared materials and textures must survive the end of the match (terrain.dispose() skips these)
    this.group.traverse((o) => {
      if (o instanceof T.Mesh) for (const m of [o.material].flat() as T.Material[]) m.userData.shared = true;
    });
    this.update(0, 0, 0, () => 0);
  }
  /**
   * @param half    distance from the middle of the arena to the blade
   * @param travel  how far it has driven so far (turns the tracks, grows the dirt pile)
   * @param power   0 = idling, 1 = driving (engine shake, smoke)
   */
  update(clock: number, half: number, travel: number, ground: (x: number) => number, power = 0) {
    const g = this.group, f = -this.side; // which way it faces in the world
    g.position.x = this.side * half;
    // stand on the ground under both ends of the tracks
    const a = ground(g.position.x + f * FRONT_AXLE), b = ground(g.position.x + f * REAR_AXLE);
    const pitch = Math.atan2(a - b, RUN);
    g.position.y = a - Math.sin(pitch) * FRONT_AXLE;
    this.body.rotation.z = pitch;
    this.body.position.y = Math.sin(clock * 43 + this.side) * (0.0025 + 0.005 * power);
    const lift = ground(g.position.x) - g.position.y;
    const grow = Math.min(1, 0.25 + travel / 5);
    this.pile.position.y = lift - 0.05;
    this.pile.scale.set(0.75 + 0.35 * grow, 0.5 + 0.75 * grow, 1);
    // tracks: the pads on the ground stand still while the machine rolls over them
    if (travel !== this.lastTravel) {
      this.lastTravel = travel;
      for (let t = 0; t < 2; t++)
        for (let i = 0; i < PADS; i++) {
          const [x, y, r] = trackPoint((i / PADS) * LOOP + travel);
          this.m.compose(this.p.set(x, y, t ? TRACK_Z : -TRACK_Z), this.q.setFromEuler(this.e.set(0, 0, r)), this.s.set(1, 1, 1));
          this.pads.setMatrixAt(t * PADS + i, this.m);
        }
      this.pads.instanceMatrix.needsUpdate = true;
      for (const w of this.wheels) w.rotation.z = -travel / WHEEL_R;
    }
    // smoke rises from the exhaust, thicker while it works
    for (let i = 0; i < PUFFS; i++) {
      const t = (clock * (0.45 + 0.35 * power) + i / PUFFS) % 1, size = (0.35 + t * 2) * (0.35 + 0.65 * power) * (1 - t * t);
      this.m.compose(this.p.set(-1.82 - t * 0.55, 2.68 + t * 0.95, -0.3 + Math.sin(i * 2.4 + clock) * 0.06 * t), this.q.identity(), this.s.setScalar(Math.max(0.001, size)));
      this.smoke.setMatrixAt(i, this.m);
    }
    this.smoke.instanceMatrix.needsUpdate = true;
    if (beacon) beacon.emissiveIntensity = power > 0 ? 0.35 + 3 * Math.max(0, Math.sin(clock * 7)) ** 3 : 0.3;
  }
}
