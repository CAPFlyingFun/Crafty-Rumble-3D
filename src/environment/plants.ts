/*
 * GEOMETRY for everything that grows or lies around (env agent, v0.1.11).
 *
 * Every plant geometry is 1 unit tall, stands on y = 0, and carries two extra numbers per corner:
 *   color — darker at the root, lighter at the tip (like sunlight through a blade),
 *   bend  — 0 at the root … 1 at the tip (how far the wind may push that corner; see wind.ts).
 * Instances then scale/turn/tint them, so thousands of blades are ONE draw call.
 * Geometries are made once and shared (userData.shared), never freed between matches.
 */
import * as T from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { rng } from "./textures";

const shared = <G extends T.BufferGeometry>(g: G) => ((g.userData.shared = true), g);
const memo = new Map<string, T.BufferGeometry>();
const once = (key: string, make: () => T.BufferGeometry) => {
  if (!memo.has(key)) memo.set(key, shared(make()));
  return memo.get(key)!;
};

/** Attach root-dark → tip-light colours and the wind `bend` value from each corner's height. */
function finishPlant(g: T.BufferGeometry, height = 1, rootShade = 0.5) {
  const p = g.attributes.position as T.BufferAttribute,
    col = new Float32Array(p.count * 3),
    bend = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) {
    const t = Math.max(0, Math.min(1, p.getY(i) / height));
    bend[i] = t;
    const k = rootShade + (1.08 - rootShade) * Math.pow(t, 0.7);
    col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = k;
  }
  g.setAttribute("color", new T.BufferAttribute(col, 3));
  g.setAttribute("bend", new T.BufferAttribute(bend, 1));
  return g;
}

/**
 * A GROUND GRASS BLADE: a flat strip in 4 segments, narrowing to a point and curving forward
 * (along +x) a little, like a real blade that leans. 10 corners, 8 triangles.
 */
export const bladeGeometry = () =>
  once("blade", () => {
    const pos: number[] = [],
      idx: number[] = [],
      seg = 4,
      w = 0.06;
    for (let s = 0; s <= seg; s++) {
      const t = s / seg,
        half = (w / 2) * (1 - t * 0.92),
        lean = t * t * 0.22;
      pos.push(lean - half, t, 0, lean + half, t, 0);
      if (s < seg) {
        const a = s * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return finishPlant(g);
  });

/**
 * A GIANT GRASS BLADE (seen from a bug's height): wide, with a folded middle crease (3 corners per
 * row: left edge, raised midrib, right edge) so the sun lights the two halves differently.
 */
export const giantBladeGeometry = () =>
  once("giantBlade", () => {
    const pos: number[] = [],
      idx: number[] = [],
      seg = 7,
      w = 0.09;
    for (let s = 0; s <= seg; s++) {
      const t = s / seg,
        half = (w / 2) * Math.pow(1 - t, 0.8) + 0.002,
        lean = t * t * 0.32;
      pos.push(lean - half, t, -half * 0.35, lean, t, half * 0.25, lean + half, t, -half * 0.35);
      if (s < seg) {
        const a = s * 3;
        idx.push(a, a + 1, a + 3, a + 1, a + 4, a + 3, a + 1, a + 2, a + 4, a + 2, a + 5, a + 4);
      }
    }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return finishPlant(g, 1, 0.55);
  });

/** Keep only position + normal (so different shapes can be merged into one). */
function plain(g: T.BufferGeometry) {
  const n = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(n.attributes)) if (k !== "position" && k !== "normal") n.deleteAttribute(k);
  return n;
}

/**
 * A CLOVER PLANT: a thin curved stem 1 unit tall with three heart-shaped leaflets spread flat on
 * top, each with a pale chevron mark (painted with corner colours). Merged into one geometry.
 */
export const cloverGeometry = () =>
  once("clover", () => {
    const parts: T.BufferGeometry[] = [];
    // stem: a thin 5-sided tube, bent a little
    const stem = new T.CylinderGeometry(0.018, 0.024, 1, 5, 4, true);
    stem.translate(0, 0.5, 0);
    const sp = stem.attributes.position as T.BufferAttribute;
    for (let i = 0; i < sp.count; i++) sp.setX(i, sp.getX(i) + Math.sin(sp.getY(i) * 2.2) * 0.06);
    parts.push(plain(stem));
    // heart leaflet (two round lobes meeting at a point = the leaf's base at the stem)
    const heart = new T.Shape();
    heart.moveTo(0, 0);
    heart.bezierCurveTo(0.05, 0.08, 0.2, 0.12, 0.2, 0.25);
    heart.bezierCurveTo(0.2, 0.34, 0.08, 0.36, 0, 0.27);
    heart.bezierCurveTo(-0.08, 0.36, -0.2, 0.34, -0.2, 0.25);
    heart.bezierCurveTo(-0.2, 0.12, -0.05, 0.08, 0, 0);
    for (let k = 0; k < 3; k++) {
      const leaf = new T.ShapeGeometry(heart, 6);
      leaf.rotateX(-Math.PI / 2 + 0.25); // lie (almost) flat, tips slightly raised
      leaf.rotateY((k * Math.PI * 2) / 3);
      leaf.translate(Math.sin(1 * 2.2) * 0.06, 1.0, 0);
      parts.push(plain(leaf));
    }
    const g = mergeGeometries(parts)!;
    g.computeVertexNormals();
    finishPlant(g, 1, 0.6);
    // colour: stem pale green-white, leaves deep green with a lighter chevron band
    const p = g.attributes.position as T.BufferAttribute,
      c = g.attributes.color as T.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i),
        r = Math.hypot(p.getX(i) - 0.12, p.getZ(i));
      if (y < 0.97) c.setXYZ(i, 0.78, 0.92, 0.72);
      else {
        const chevron = r > 0.12 && r < 0.18 ? 1.25 : 1;
        c.setXYZ(i, 0.62 * chevron, 0.95 * chevron, 0.55 * chevron);
      }
    }
    return g;
  });

/** A PEBBLE: a lumpy, slightly flattened ball (unit radius), lit and shadowed like a real stone. */
export const pebbleGeometry = () =>
  once("pebble", () => {
    const g = new T.IcosahedronGeometry(1, 2),
      p = g.attributes.position as T.BufferAttribute,
      R = rng(31),
      bumps = Array.from({ length: 6 }, () => new T.Vector3(R() - 0.5, R() - 0.5, R() - 0.5).normalize()),
      v = new T.Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).normalize();
      let k = 1;
      for (const b of bumps) k += Math.max(0, v.dot(b)) ** 3 * 0.18;
      v.multiplyScalar(k);
      p.setXYZ(i, v.x * 1.1, Math.max(-0.15, v.y * 0.62), v.z);
    }
    g.computeVertexNormals();
    return g;
  });

/**
 * A FALLEN LEAF: a 2 × 2 sheet that sags in the middle and curls up at the edges, for the leaf
 * picture (leafTexture). Lies on y ≈ 0.
 */
export const leafGeometry = () =>
  once("leaf", () => {
    const g = new T.PlaneGeometry(2, 2, 10, 10);
    g.rotateX(-Math.PI / 2);
    const p = g.attributes.position as T.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i),
        z = p.getZ(i);
      p.setY(i, 0.03 + x * x * 0.18 + Math.max(0, -z - 0.6) * 0.25 + Math.sin(z * 3) * 0.02);
    }
    g.computeVertexNormals();
    return g;
  });

/** A BOTTLE CAP's crimped skirt (unit radius, 0.42 tall, open top/bottom; the top disc is separate). */
export const capSkirtGeometry = () =>
  once("capSkirt", () => {
    const g = new T.CylinderGeometry(1, 1.04, 0.42, 63, 1, true),
      p = g.attributes.position as T.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const a = Math.atan2(p.getZ(i), p.getX(i)),
        k = 1 + 0.07 * Math.max(0, Math.cos(a * 21)) * (p.getY(i) < 0 ? 1.3 : 0.6);
      p.setX(i, p.getX(i) * k);
      p.setZ(i, p.getZ(i) * k);
    }
    g.translate(0, 0.21, 0);
    g.computeVertexNormals();
    return g;
  });

/**
 * A BILLBOARD plant picture (dandelion, daisy): a tall flat card 0.25 wide × 1 tall standing on
 * y = 0, with `bend` rising toward the top so the flower nods in the wind.
 */
export const cardGeometry = () =>
  once("card", () => {
    const g = new T.PlaneGeometry(0.25, 1, 1, 4);
    g.translate(0, 0.5, 0);
    return finishPlant(g, 1, 1);
  });
