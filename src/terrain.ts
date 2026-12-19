import * as R from '@dimforge/rapier3d-compat';
import * as T from 'three';
export const COL = 0.48,
  HALF = 15,
  WIDTH = Math.ceil((HALF * 2) / COL);
export const seed = (n: number) => {
  const x = Math.sin(n * 127.1 + 19.3) * 43758.5453;
  return x - Math.floor(x);
};
export const initialHeight = (x: number) =>
  Math.abs(x) < 3 ? 0 : Math.round((Math.sin(x * 0.52) * 0.2 + Math.sin(x * 0.21) * 0.3) * 5) / 5;
export class Terrain {
  h = Array.from({ length: WIDTH }, (_, i) => initialHeight(-HALF + (i + 0.5) * COL));
  bodies: R.Collider[] = [];
  group = new T.Group();
  columns: T.InstancedMesh;
  surface: T.InstancedMesh;
  grass: T.InstancedMesh;
  dirtHits = 0;
  constructor(public world: R.World) {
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
    const mat = new T.MeshStandardMaterial({ color: 0xffffff, map: tex, roughness: 0.98 });
    this.columns = new T.InstancedMesh(new T.BoxGeometry(1, 1, 1), mat, WIDTH);
    this.columns.receiveShadow = true;
    this.group.add(this.columns);
    this.surface = new T.InstancedMesh(
      new T.BoxGeometry(1, 1, 1),
      new T.MeshStandardMaterial({ color: 0xffffff, roughness: 0.98 }),
      WIDTH,
    );
    this.surface.receiveShadow = true;
    this.group.add(this.surface);
    const gm = new T.MeshStandardMaterial({ color: 0xffffff, side: T.DoubleSide, roughness: 1 });
    const geo = new T.BufferGeometry();
    geo.setAttribute(
      'position',
      new T.Float32BufferAttribute(
        [-0.038, 0, 0, 0.038, 0, 0, 0, 0.28, 0, 0, 0, -0.038, 0, 0, 0.038, 0, 0.28, 0],
        3,
      ),
    );
    geo.computeVertexNormals();
    this.grass = new T.InstancedMesh(geo, gm, WIDTH * 12);
    this.grass.frustumCulled = false;
    this.group.add(this.grass);
    for (let i = 0; i < WIDTH; i++)
      this.bodies.push(
        world.createCollider(
          R.ColliderDesc.cuboid(COL / 2, (this.h[i] + 3) / 2, 2.0)
            .setTranslation(this.x(i), (this.h[i] - 3) / 2, 0)
            .setFriction(1.15),
        ),
      );
    this.updateGeometry(0);
  }
  x(i: number) {
    return -HALF + (i + 0.5) * COL;
  }
  at(x: number) {
    return this.h[Math.max(0, Math.min(WIDTH - 1, Math.floor((x + HALF) / COL)))];
  }
  carve(x: number, amount = 0.16) {
    let i = Math.floor((x + HALF) / COL);
    if (i < 0 || i >= WIDTH || this.h[i] <= -1.4) return false;
    this.h[i] = Math.max(-1.4, this.h[i] - amount);
    this.world.removeCollider(this.bodies[i], false);
    this.bodies[i] = this.world.createCollider(
      R.ColliderDesc.cuboid(COL / 2, (this.h[i] + 3) / 2, 2)
        .setTranslation(this.x(i), (this.h[i] - 3) / 2, 0)
        .setFriction(1.15),
    );
    this.dirtHits++;
    return true;
  }
  updateGeometry(t: number, quality = 1) {
    const o = new T.Object3D(),
      c = new T.Color();
    for (let i = 0; i < WIDTH; i++) {
      o.position.set(this.x(i), (this.h[i] - 13) / 2, 0);
      o.rotation.set(0, 0, 0);
      o.scale.set(COL + 0.005, this.h[i] + 13, 4);
      o.updateMatrix();
      this.columns.setMatrixAt(i, o.matrix);
      c.setHex(0xffffff);
      c.multiplyScalar(0.88 + seed(i) * 0.14);
      this.columns.setColorAt(i, c);
      o.position.set(this.x(i), this.h[i] - 0.027, 0);
      o.scale.set(COL + 0.006, 0.053, 4.007);
      o.updateMatrix();
      this.surface.setMatrixAt(i, o.matrix);
      c.setHex(this.h[i] < initialHeight(this.x(i)) - 0.07 ? 0xa07c50 : 0x82984c);
      c.multiplyScalar(0.91 + seed(i + 77) * 0.14);
      this.surface.setColorAt(i, c);
    }
    this.surface.instanceMatrix.needsUpdate = true;
    if (this.surface.instanceColor) this.surface.instanceColor.needsUpdate = true;
    this.columns.instanceMatrix.needsUpdate = true;
    if (this.columns.instanceColor) this.columns.instanceColor.needsUpdate = true;
    let n = 0;
    for (let i = 0; i < WIDTH; i++) {
      if (this.h[i] < initialHeight(this.x(i)) - 0.07) continue;
      for (let j = 0; j < Math.round(12 * quality); j++) {
        let n0 = i * 100 + j,
          z = (seed(n0 + 3) > 0.5 ? 1 : -1) * (0.9 + seed(n0 + 1) * 1.03);
        o.position.set(this.x(i) + (seed(n0) - 0.5) * COL, this.h[i], z);
        o.rotation.set(0, seed(n0 + 2) * 6.28, 0.09 * Math.sin(t * 2 + this.x(i)));
        o.scale.setScalar(0.55 + seed(n0 + 4) * 1.9);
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
