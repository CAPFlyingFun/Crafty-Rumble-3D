import * as T from 'three';
import { type Cell, CELL } from './catalog';
import { createPart } from './parts';
import { type Match } from './simulation';
import { seed } from './terrain';
function texTree() {
  let canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 256;
  let c = canvas.getContext('2d')!;
  c.fillStyle = '#5c5139';
  c.fillRect(59, 105, 10, 141);
  for (let i = 0; i < 320; i++) {
    let x = 64 + (seed(i + 70) - 0.5) * 94,
      y = 35 + seed(i + 44) * 126,
      r = 4 + seed(i + 5) * 12;
    let gradient = c.createRadialGradient(x - 4, y - 7, 2, x, y, r);
    gradient.addColorStop(0, ['#8eaf65', '#648a48', '#527a42'][i % 3]);
    gradient.addColorStop(1, '#36593b');
    c.fillStyle = gradient;
    c.beginPath();
    c.ellipse(x, y, r, r * 0.7, seed(i + 25) * 3.14, 0, Math.PI * 2);
    c.fill();
  }
  let t = new T.CanvasTexture(canvas);
  t.colorSpace = T.SRGBColorSpace;
  return t;
}
function makeSky() {
  const c = document.createElement('canvas');
  c.width = 8;
  c.height = 512;
  const ctx = c.getContext('2d')!,
    g = ctx.createLinearGradient(0, 0, 0, 512);
  g.addColorStop(0, '#669db8');
  g.addColorStop(0.48, '#badad7');
  g.addColorStop(1, '#f0e4c4');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 8, 512);
  const t = new T.CanvasTexture(c);
  t.colorSpace = T.SRGBColorSpace;
  return t;
}
export class View {
  renderer: T.WebGLRenderer;
  scene = new T.Scene();
  camera = new T.OrthographicCamera(-5, 5, 3, -3, 0.1, 100);
  workshop = new T.Group();
  stand = new T.Group();
  workFocus = new T.Vector3(0, 0.28, 0);
  workRadius = 1.7;
  environment = new T.Group();
  vehicle = new T.Group();
  mode: 'workshop' | 'arena' = 'workshop';
  match: Match | null = null;
  yaw = 0.75;
  pitch = 0.46;
  zoom = 1;
  camX = 0;
  camSize = 5.4;
  clock = 0;
  frame = 0;
  quality: 'auto' | 'low' | 'high' = 'auto';
  detail = 1;
  fps = 60;
  lastTick = performance.now();
  fpsTime = 0;
  fpsFrames = 0;
  onFPS: (n: number) => void = () => {};
  private width = 0;
  private height = 0;
  private sun: T.DirectionalLight;
  private sparks: T.Points;
  constructor(public canvas: HTMLCanvasElement) {
    this.renderer = new T.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.6));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = T.PCFSoftShadowMap;
    this.renderer.outputColorSpace = T.SRGBColorSpace;
    this.renderer.toneMapping = T.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.scene.add(new T.HemisphereLight(0xdcecf3, 0x746c4e, 2.1));
    this.sun = new T.DirectionalLight(0xffe8c3, 2.7);
    this.sun.position.set(-8, 12, 8);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(1024, 1024);
    Object.assign(this.sun.shadow.camera, { left: -13, right: 13, top: 10, bottom: -10, near: 0.5, far: 45 });
    this.sun.shadow.bias = -0.0003;
    this.scene.add(this.sun, this.sun.target);
    this.scene.add(this.workshop, this.environment);
    const sg = new T.BufferGeometry();
    sg.setAttribute('position', new T.Float32BufferAttribute(new Float32Array(36), 3));
    this.sparks = new T.Points(
      sg,
      new T.PointsMaterial({
        color: 0xffd07a,
        size: 0.065,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
      }),
    );
    this.sparks.visible = false;
    this.scene.add(this.sparks);
    this.buildWork();
    this.buildEnv();
    this.workshop.add(this.stand, this.vehicle);
    this.setMode('workshop');
  }
  buildWork() {
    const ground = new T.Mesh(
      new T.PlaneGeometry(36, 36),
      new T.MeshStandardMaterial({ color: 0x38464a, roughness: 0.88 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.72;
    ground.receiveShadow = true;
    this.stand.add(ground);
    const plate = new T.Mesh(
      new T.CylinderGeometry(2.1, 2.18, 0.18, 64),
      new T.MeshStandardMaterial({ color: 0x3d565a, metalness: 0.4, roughness: 0.71 }),
    );
    plate.position.y = -0.62;
    plate.receiveShadow = true;
    this.stand.add(plate);
    const grid = new T.GridHelper(18, 36, 0x718b87, 0x4b5e5d);
    grid.position.y = -0.615;
    this.stand.add(grid);
    const ring = new T.Mesh(
      new T.TorusGeometry(2.06, 0.012, 6, 96),
      new T.MeshStandardMaterial({ color: 0xeeb55b, emissive: 0x8c571e, emissiveIntensity: 0.8 }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = -0.525;
    this.stand.add(ring);
  }
  buildEnv() {
    const back = new T.Mesh(
      new T.PlaneGeometry(140, 80),
      new T.MeshBasicMaterial({ map: makeSky(), depthWrite: false }),
    );
    back.position.set(0, 17, -36);
    this.environment.add(back);
    for (let layer = 0; layer < 3; layer++) {
      const g = new T.BufferGeometry(),
        vs: number[] = [];
      for (let x = -50; x < 50; x += 2) {
        let y = (v: number) =>
          2.3 + layer * 1.2 + Math.sin(v * 0.15 + layer * 2) * 1.6 + Math.sin(v * 0.27 + layer) * 0.81;
        vs.push(x, -5, 0, x + 2, -5, 0, x + 2, y(x + 2), 0, x, -5, 0, x + 2, y(x + 2), 0, x, y(x), 0);
      }
      g.setAttribute('position', new T.Float32BufferAttribute(vs, 3));
      const hills = new T.Mesh(
        g,
        new T.MeshBasicMaterial({ color: [0x708e76, 0x88a7a1, 0xa6bfc0][layer], side: T.DoubleSide }),
      );
      hills.position.z = -10 - layer * 7;
      this.environment.add(hills);
    }
    const far = new T.Mesh(
      new T.PlaneGeometry(68, 18),
      new T.MeshStandardMaterial({ color: 0x617b42, roughness: 1 }),
    );
    far.rotation.x = -Math.PI / 2;
    far.position.set(0, -0.36, -11);
    this.environment.add(far);
    const tree = texTree(),
      treeMat = new T.MeshBasicMaterial({
        map: tree,
        transparent: true,
        alphaTest: 0.35,
        side: T.DoubleSide,
        depthWrite: true,
      });
    for (let i = 0; i < 35; i++) {
      let h = 2.9 + seed(i + 99) * 4.8;
      let mesh = new T.Mesh(new T.PlaneGeometry(h * 0.5, h), treeMat);
      mesh.position.set(-32 + seed(i + 30) * 64, h * 0.5 - 0.2, -5 - seed(i + 300) * 9);
      this.environment.add(mesh);
    }
    // Nearby 3D rocks, trunk/leaf trees; distant vegetation is textured billboards.
    const rockGeo = new T.DodecahedronGeometry(0.31, 0);
    const rockMat = new T.MeshStandardMaterial({ color: 0x979088, roughness: 0.95 });
    const rocks = new T.InstancedMesh(rockGeo, rockMat, 52);
    const o = new T.Object3D(),
      col = new T.Color();
    for (let i = 0; i < 52; i++) {
      o.position.set((seed(i + 2) - 0.5) * 29, -0.04, 2.2 + seed(i + 91) * 1.5);
      o.rotation.set(seed(i + 5), seed(i + 13), seed(i));
      o.scale.setScalar(0.4 + seed(i + 72) * 0.9);
      o.updateMatrix();
      rocks.setMatrixAt(i, o.matrix);
      col.setHex(i % 2 ? 0x969183 : 0xb09f85);
      rocks.setColorAt(i, col);
    }
    rocks.receiveShadow = true;
    this.environment.add(rocks);
    // Big foreground grass silhouettes, sparse actual 3D clumps with shared geometry.
    const blades = new T.BufferGeometry();
    blades.setAttribute(
      'position',
      new T.Float32BufferAttribute(
        [-0.04, 0, 0, 0.04, 0, 0, 0.08, 0.75, 0.03, -0.05, 0, 0.03, 0, 0, -0.04, -0.16, 0.55, 0.04],
        3,
      ),
    );
    blades.computeVertexNormals();
    const inst = new T.InstancedMesh(
      blades,
      new T.MeshStandardMaterial({ color: 0x617f36, side: T.DoubleSide }),
      150,
    );
    for (let i = 0; i < 150; i++) {
      o.position.set((seed(i + 33) - 0.5) * 37, -0.6, 3.15 + seed(i + 21) * 0.8);
      o.rotation.set(0, seed(i + 1) * 6.28, 0);
      o.scale.setScalar(0.55 + seed(i + 55) * 2.2);
      o.updateMatrix();
      inst.setMatrixAt(i, o.matrix);
    }
    this.environment.add(inst);
  }
  setMode(mode: 'workshop' | 'arena') {
    this.mode = mode;
    this.workshop.visible = mode === 'workshop';
    this.environment.visible = mode === 'arena';
    this.scene.background = new T.Color(mode === 'workshop' ? 0x27363b : 0xabc9ce);
    this.scene.fog = mode === 'arena' ? new T.Fog(0xb9d1cd, 18, 48) : new T.Fog(0x27363b, 13, 29);
  }
  setBlueprint(cells: Cell[]) {
    this.vehicle.clear();
    for (const c of cells) {
      const p = createPart(c.id);
      p.position.set(c.x * CELL, c.y * CELL, c.z * CELL);
      this.vehicle.add(p);
    }
    if (cells.length) {
      const box = new T.Box3().setFromObject(this.vehicle);
      box.getCenter(this.workFocus);
      const size = box.getSize(new T.Vector3());
      this.workRadius = Math.max(1.35, Math.max(size.x, size.y, size.z) * 0.68 + 0.55);
      this.stand.position.y = Math.min(0, box.min.y + 0.39);
    }
  }
  setMatch(match: Match | null) {
    if (this.match) {
      this.scene.remove(this.match.scene);
      this.match.dispose();
    }
    this.match = match;
    if (match) {
      this.scene.add(match.scene);
      this.camX = (match.player.x + match.enemy.x) / 2;
      this.camSize = 2.6;
      this.setMode('arena');
    } else this.setMode('workshop');
  }
  render(now: number) {
    const dt = Math.min(0.06, (now - this.lastTick) / 1000);
    this.lastTick = now;
    this.clock += dt;
    this.fpsFrames++;
    this.fpsTime += dt;
    if (this.fpsTime >= 2.5) {
      this.fps = Math.round(this.fpsFrames / this.fpsTime);
      this.fpsFrames = 0;
      this.fpsTime = 0;
      this.onFPS(this.fps);
      if (this.quality === 'auto') {
        if (this.fps < 28) this.detail = Math.max(0.4, this.detail - 0.15);
        else if (this.fps > 48) this.detail = Math.min(1, this.detail + 0.1);
      }
    }
    const w = Math.max(1, this.canvas.clientWidth),
      h = Math.max(1, this.canvas.clientHeight),
      aspect = w / h;
    const detail = this.quality === 'low' ? 0.4 : this.quality === 'high' ? 1 : this.detail;
    const ratio = Math.min(devicePixelRatio, detail < 0.6 ? 1 : 1.6);
    if (w !== this.width || h !== this.height || Math.abs(this.renderer.getPixelRatio() - ratio) > 0.1) {
      this.width = w;
      this.height = h;
      this.renderer.setPixelRatio(ratio);
      this.renderer.setSize(w, h, false);
    }
    let half: number;
    if (this.mode === 'workshop') {
      half = Math.max(this.workRadius * 0.75, this.workRadius / aspect) / this.zoom;
      const r = 8;
      this.camera.position.set(
        this.workFocus.x + Math.cos(this.yaw) * Math.cos(this.pitch) * r,
        this.workFocus.y + Math.sin(this.pitch) * r,
        this.workFocus.z + Math.sin(this.yaw) * Math.cos(this.pitch) * r,
      );
      this.camera.lookAt(this.workFocus);
      this.sun.position.set(-6, 10, 7);
      this.sun.target.position.set(0, 0, 0);
    } else if (this.match) {
      const p = this.match.player.body.translation(),
        e = this.match.enemy.body.translation();
      const desired = (p.x + e.x) / 2;
      this.camX += (desired - this.camX) * Math.min(1, dt * 3.2);
      const size = Math.max(1.55, (Math.abs(p.x - e.x) + 3.6) / (2 * aspect));
      this.camSize += (size - this.camSize) * Math.min(1, dt * 2.8);
      half = this.camSize;
      let y = Math.max(0.8, (p.y + e.y) * 0.5);
      this.camera.position.set(this.camX, y + 3.0, 12);
      this.camera.lookAt(this.camX, y - 0.22, 0);
      this.sun.position.set(this.camX - 6, 12, 8);
      this.sun.target.position.set(this.camX, 0, 0);
      if (this.frame % 5 === 0) this.match.terrain.updateGeometry(this.clock, detail);
    } else half = 3;
    this.sparks.visible = this.mode === 'arena' && !!this.match && this.match.lastHit > 0;
    if (this.sparks.visible && this.match) {
      this.sparks.position.copy(this.match.hitPoint);
      let a = this.sparks.geometry.attributes.position as T.BufferAttribute;
      for (let i = 0; i < 12; i++) {
        const k = i + Math.floor(now / 55) * 12;
        a.setXYZ(i, (seed(k + 3) - 0.5) * 0.9, seed(k + 7) * 0.48, (seed(k + 11) - 0.5) * 0.7);
      }
      a.needsUpdate = true;
      this.sparks.geometry.computeBoundingSphere();
    }
    this.camera.left = -half * aspect;
    this.camera.right = half * aspect;
    this.camera.top = half;
    this.camera.bottom = -half;
    this.camera.updateProjectionMatrix();
    this.renderer.shadowMap.enabled = detail > 0.6;
    this.renderer.render(this.scene, this.camera);
    this.frame++;
  }
}
