/*
 * The battle ground (v0.1.7): a FLAT test arena.
 *
 * Physics:  one big flat box collider whose top is exactly y = 0, plus two invisible walls
 *           at the ends (x = ±ARENA_HALF) so machines can't drive off the edge.
 * Looks:    the same dirt "columns" as before (a row of thin dirt slices with a grassy top strip),
 *           all at height 0, and a few short grass tufts BEHIND the machines only (z < 0), so
 *           nothing stands between the camera and the fight.
 *
 * Hills and real voxel digging come back later. For now `carve()` only makes a small dirt
 * scuff mark (a shallow visual dip) — the physics ground stays perfectly flat so it can't trip anyone.
 */
import * as R from "@dimforge/rapier3d-compat";
import * as T from "three";
export const COL = 0.48, // width of one visual dirt slice
  HALF = 24, // the ground (and its look) runs from x = -HALF to x = +HALF, well past the end walls
  WIDTH = Math.ceil((HALF * 2) / COL);
/** Machines are kept between -ARENA_HALF and +ARENA_HALF by the end walls. */
export const ARENA_HALF = 13.7;
/** How deep a dirt scuff can get (visual only). */
const MAX_SCUFF = 0.12;
/** Small repeatable "random" number 0..1 for a given n (same n → same number every run). */
export const seed = (n: number) => {
  const x = Math.sin(n * 127.1 + 19.3) * 43758.5453;
  return x - Math.floor(x);
};
/** Starting ground height: flat everywhere. (Kept as a function so hills can return later.) */
export const initialHeight = (_x: number) => 0;
export class Terrain {
  /** Visual height of each dirt slice (0 = flat; a little below 0 where it was scuffed). */
  h = Array.from({ length: WIDTH }, (_, i) =>
    initialHeight(-HALF + (i + 0.5) * COL),
  );
  /** Every ground/wall collider (tool rays use this list to know they hit the ground). */
  bodies: R.Collider[] = [];
  group = new T.Group();
  columns: T.InstancedMesh;
  surface: T.InstancedMesh;
  grass: T.InstancedMesh;
  dirtHits = 0;
  constructor(public world: R.World) {
    // ── physics: one flat floor + two end walls (all fixed, they never move) ──
    // The floor box is 3 units thick and its top face sits at y = 0. It goes from z = -2 to z = +2.
    this.bodies.push(
      world.createCollider(
        R.ColliderDesc.cuboid(HALF + 2, 1.5, 2.0)
          .setTranslation(0, -1.5, 0)
          .setFriction(1.0),
      ),
    );
    // Walls: tall thin boxes just outside ±ARENA_HALF.
    for (const side of [-1, 1])
      this.bodies.push(
        world.createCollider(
          R.ColliderDesc.cuboid(0.3, 4, 2.0)
            .setTranslation(side * (ARENA_HALF + 0.3), 4, 0)
            .setFriction(0.3),
        ),
      );

    // ── looks: dirt texture (little brown noise picture made in code) ──
    const pixels = new Uint8Array(64 * 64 * 4);
    for (let i = 0; i < 64 * 64; i++) {
      const a = 0.76 + seed(i) * 0.24 + (seed(i + 700) > 0.96 ? 0.16 : 0);
      pixels.set(
        [
          Math.min(255, Math.round(168 * a)),
          Math.min(255, Math.round(126 * a)),
          Math.min(255, Math.round(83 * a)),
          255,
        ],
        i * 4,
      );
    }
    const tex = new T.DataTexture(pixels, 64, 64);
    tex.colorSpace = T.SRGBColorSpace;
    tex.needsUpdate = true;
    tex.magFilter = T.LinearFilter;
    tex.minFilter = T.LinearFilter;
    const mat = new T.MeshStandardMaterial({
      color: 0xffffff,
      map: tex,
      roughness: 0.98,
    });
    // One box per dirt slice (drawn all at once with an InstancedMesh, which is fast).
    this.columns = new T.InstancedMesh(new T.BoxGeometry(1, 1, 1), mat, WIDTH);
    this.columns.receiveShadow = true;
    this.group.add(this.columns);
    // A thin grassy/dirt strip on top of each slice.
    this.surface = new T.InstancedMesh(
      new T.BoxGeometry(1, 1, 1),
      new T.MeshStandardMaterial({ color: 0xffffff, roughness: 0.98 }),
      WIDTH,
    );
    this.surface.receiveShadow = true;
    this.group.add(this.surface);
    // Grass tuft = two crossed thin triangles.
    const gm = new T.MeshStandardMaterial({
      color: 0xffffff,
      side: T.DoubleSide,
      roughness: 1,
    });
    const geo = new T.BufferGeometry();
    geo.setAttribute(
      "position",
      new T.Float32BufferAttribute(
        [
          -0.038, 0, 0, 0.038, 0, 0, 0, 0.28, 0, 0, 0, -0.038, 0, 0, 0.038, 0,
          0.28, 0,
        ],
        3,
      ),
    );
    geo.computeVertexNormals();
    this.grass = new T.InstancedMesh(geo, gm, WIDTH * 6);
    this.grass.frustumCulled = false;
    this.group.add(this.grass);
    // End barriers: stacked wooden crates just OUTSIDE ±ARENA_HALF (their inner face is the wall),
    // so a machine pushed to the end visibly bumps into something solid instead of a thin floating post.
    const wood = new T.MeshStandardMaterial({
        color: 0xa8743f,
        roughness: 0.85,
      }),
      slat = new T.MeshStandardMaterial({ color: 0x6b4423, roughness: 0.9 });
    const crate = (w: number, h: number, d: number) => {
      const g = new T.Group(),
        box = new T.Mesh(new T.BoxGeometry(w, h, d), wood);
      box.castShadow = box.receiveShadow = true;
      g.add(box);
      // dark frame slats on the front face and edges, like a real crate
      for (const y of [-h / 2 + 0.06, h / 2 - 0.06]) {
        const s = new T.Mesh(new T.BoxGeometry(w + 0.02, 0.1, d + 0.02), slat);
        s.position.y = y;
        g.add(s);
      }
      for (const x of [-w / 2 + 0.06, w / 2 - 0.06]) {
        const s = new T.Mesh(new T.BoxGeometry(0.1, h, d + 0.02), slat);
        s.position.x = x;
        g.add(s);
      }
      const brace = new T.Mesh(
        new T.BoxGeometry(Math.hypot(w, h) - 0.2, 0.09, 0.02),
        slat,
      );
      brace.rotation.z = Math.atan2(h, w);
      brace.position.z = d / 2 + 0.01;
      g.add(brace);
      return g;
    };
    for (const side of [-1, 1]) {
      const low = crate(1.3, 1.15, 1.7);
      low.position.set(side * (ARENA_HALF + 0.65), 0.575, 0);
      const top = crate(0.95, 0.85, 1.3);
      top.position.set(side * (ARENA_HALF + 0.85), 1.15 + 0.425, -0.1);
      top.rotation.y = side * 0.12;
      this.group.add(low, top);
    }
    this.updateGeometry(0);
  }
  /** Centre x of dirt slice number i. */
  x(i: number) {
    return -HALF + (i + 0.5) * COL;
  }
  /** Ground height under x (0 on the flat arena, a little lower where scuffed). */
  at(x: number) {
    return this.h[
      Math.max(0, Math.min(WIDTH - 1, Math.floor((x + HALF) / COL)))
    ];
  }
  /**
   * A tool scraped the ground at x: make a small dirt scuff there (visual only, max MAX_SCUFF deep).
   * Returns true if the ground changed, false if that spot is already as deep as it goes.
   */
  carve(x: number, amount = 0.04) {
    const i = Math.floor((x + HALF) / COL);
    if (i < 0 || i >= WIDTH || this.h[i] <= -MAX_SCUFF) return false;
    this.h[i] = Math.max(-MAX_SCUFF, this.h[i] - amount);
    this.dirtHits++;
    return true;
  }
  /** Re-place the dirt slices, top strips and grass (called every few frames by the view). */
  updateGeometry(t: number, quality = 1) {
    const o = new T.Object3D(),
      c = new T.Color();
    for (let i = 0; i < WIDTH; i++) {
      // dirt slice: from y = -13 up to its height, 4 units deep (z -2..2)
      o.position.set(this.x(i), (this.h[i] - 13) / 2, 0);
      o.rotation.set(0, 0, 0);
      o.scale.set(COL + 0.005, this.h[i] + 13, 4);
      o.updateMatrix();
      this.columns.setMatrixAt(i, o.matrix);
      c.setHex(0xffffff);
      c.multiplyScalar(0.88 + seed(i) * 0.14);
      this.columns.setColorAt(i, c);
      // top strip: grassy green, or bare dirt where it was scuffed
      o.position.set(this.x(i), this.h[i] - 0.027, 0);
      o.scale.set(COL + 0.006, 0.053, 4.007);
      o.updateMatrix();
      this.surface.setMatrixAt(i, o.matrix);
      c.setHex(
        this.h[i] < initialHeight(this.x(i)) - 0.03 ? 0xa07c50 : 0x82984c,
      );
      c.multiplyScalar(0.91 + seed(i + 77) * 0.14);
      this.surface.setColorAt(i, c);
    }
    this.surface.instanceMatrix.needsUpdate = true;
    if (this.surface.instanceColor)
      this.surface.instanceColor.needsUpdate = true;
    this.columns.instanceMatrix.needsUpdate = true;
    if (this.columns.instanceColor)
      this.columns.instanceColor.needsUpdate = true;
    // Short grass tufts, only BEHIND the machines (z between -1.0 and -1.95), gently swaying.
    let n = 0;
    for (let i = 0; i < WIDTH; i++) {
      if (this.h[i] < initialHeight(this.x(i)) - 0.03) continue; // no grass on scuffed dirt
      for (let j = 0; j < Math.round(6 * quality); j++) {
        const n0 = i * 100 + j,
          z = -(1.0 + seed(n0 + 1) * 0.95);
        o.position.set(this.x(i) + (seed(n0) - 0.5) * COL, this.h[i], z);
        o.rotation.set(
          0,
          seed(n0 + 2) * 6.28,
          0.09 * Math.sin(t * 2 + this.x(i)),
        );
        o.scale.setScalar(0.5 + seed(n0 + 4) * 0.9);
        o.updateMatrix();
        this.grass.setMatrixAt(n, o.matrix);
        c.setHex([0x708e37, 0x486b2e, 0x9bb35d][j % 3]);
        this.grass.setColorAt(n, c);
        n++;
      }
    }
    this.grass.count = n;
    this.grass.instanceMatrix.needsUpdate = true;
    if (this.grass.instanceColor) this.grass.instanceColor.needsUpdate = true;
  }
  dispose() {
    this.group.traverse((o) => {
      if (o instanceof T.Mesh) {
        o.geometry.dispose();
        (o.material as T.Material).dispose();
      }
    });
  }
}
