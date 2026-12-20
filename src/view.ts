import * as T from 'three';
import { type Cell, CELL } from './catalog';
import { createPart } from './parts';
import { type Match } from './simulation';
import { seed } from './terrain';
// ── env: backyard environment (ground, props, grass, creatures) ──
import { buildBackdrop, buildHomeDiorama, type Backdrop } from './environment/backyard';
import { currentEnvironment } from './environment/defs';
import { qualityFromDetail, setQuality, tickWind } from './environment/wind';
// ── end env ──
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
  mode: 'workshop' | 'arena' | 'home' = 'workshop';
  // ── env ──
  backdrop: Backdrop | null = null;
  diorama: Backdrop | null = null;
  // ── end env ──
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
      new T.MeshStandardMaterial({ color: 0x111b2e, roughness: 0.9 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.72;
    ground.receiveShadow = true;
    this.stand.add(ground);
    const plate = new T.Mesh(
      new T.CylinderGeometry(2.1, 2.18, 0.18, 64),
      new T.MeshStandardMaterial({ color: 0x1c2b47, metalness: 0.35, roughness: 0.7 }),
    );
    plate.position.y = -0.62;
    plate.receiveShadow = true;
    this.stand.add(plate);
    const grid = new T.GridHelper(18, 36, 0x3a5078, 0x22324f);
    grid.position.y = -0.615;
    this.stand.add(grid);
    const ring = new T.Mesh(
      new T.TorusGeometry(2.06, 0.012, 6, 96),
      new T.MeshStandardMaterial({ color: 0xffcc33, emissive: 0x8c6a10, emissiveIntensity: 0.8 }),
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
    // ── env: the backyard behind the arena (lawn, giant props, fence, creatures) — src/environment/ ──
    // (v0.1.11: replaces the old hills, tree cards, flat far ground and rocks)
    this.backdrop = buildBackdrop(currentEnvironment());
    this.environment.add(this.backdrop.group);
    // the Home screen's little round patch of backyard (shown instead of the Workshop plate)
    this.diorama = buildHomeDiorama(currentEnvironment());
    this.diorama.group.position.y = -0.53; // its lawn top sits where the Workshop plate's top is
    this.diorama.group.visible = false;
    this.stand.add(this.diorama.group);
    // ── end env ──
  }
  setMode(mode: 'workshop' | 'arena' | 'home') {
    this.mode = mode;
    this.workshop.visible = mode !== 'arena';
    // ── env: Home shows the machine on a patch of backyard; the Workshop keeps its midnight plate ──
    if (this.diorama) {
      this.diorama.group.visible = mode === 'home';
      for (const o of this.stand.children) if (o !== this.diorama.group && !(o instanceof T.Mesh && o.geometry instanceof T.PlaneGeometry)) o.visible = mode !== 'home';
    }
    // ── end env ──
    this.environment.visible = mode === 'arena';
    this.scene.background = new T.Color(mode === 'workshop' ? 0x0c1424 : 0xabc9ce);
    this.scene.fog = mode === 'arena' ? new T.Fog(0xb9d1cd, 18, 48) : new T.Fog(0x0c1424, 13, 29);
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
    // ── env: wind clock + quality for grass/props/creatures ──
    tickWind(this.clock);
    setQuality(qualityFromDetail(detail));
    if (this.mode === 'home') this.diorama?.update(this.clock, dt, 0);
    // ── end env ──
    let half: number;
    if (this.mode !== 'arena') {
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
      // Zoom so both whole machines fit side by side: the gap between their centres, plus ~1.5 units
      // of machine behind each centre, plus a little air on both sides. Never zoom in closer than 2.0
      // (half-height), so the bottom buttons don't cover the machines when they're nose to nose.
      const size = Math.max(2.0, (Math.abs(p.x - e.x) + 5.2) / (2 * aspect));
      this.camSize += (size - this.camSize) * Math.min(1, dt * 2.8);
      half = this.camSize;
      // Look a bit BELOW the machines so they sit slightly above the middle of the screen
      // (the drive / tool buttons sit along the bottom edge in landscape).
      let y = Math.max(0.8, (p.y + e.y) * 0.5);
      this.camera.position.set(this.camX, y + 3.0, 12);
      this.camera.lookAt(this.camX, y - 0.5, 0);
      this.sun.position.set(this.camX - 6, 12, 8);
      this.sun.target.position.set(this.camX, 0, 0);
      if (this.frame % 5 === 0) this.match.terrain.updateGeometry(this.clock, detail);
      // ── env: dirt clods every frame; butterflies/motes follow the camera ──
      this.match.terrain.tick(dt);
      this.backdrop?.update(this.clock, dt, this.camX);
      // ── end env ──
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
