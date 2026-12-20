import * as T from 'three';
import { type Cell, CELL } from './catalog';
import { createPart } from './parts';
import { tickPartAnimations } from './partkit'; // ── parts ──
import { type Match } from './simulation';
import { seed } from './terrain';
import { getQuality, onQualityChange, type QualityPreset } from './perf';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
// ── sky: procedural sky, weather, lights & fog for the arena ──
import { Atmosphere } from './atmosphere';
// ── end sky ──
// ── weapons: combat effects (sparks, chips, dust, smoke, bands, beams, shake) ──
import { CombatFX } from './fx/combatFx';
// ── end weapons ──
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
// ── sky: the old painted gradient sky (makeSky) was replaced by src/atmosphere/sky.ts ──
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
  lastTick = performance.now();
  // ── ui: graphics quality (src/perf.ts) ──
  /** The active quality preset (pixel ratio, shadows, particles, grass). Changed by perf.ts. */
  q: QualityPreset = getQuality();
  /** Old name kept for other modules: 0..1 grass/scenery density. */
  get detail() {
    return this.q.grass;
  }
  /** Workshop/home: the scene only changes when the blueprint does, so the shadow map is redrawn on demand. */
  private shadowDirty = true;
  private blueprintKey = '';
  private mergedGeos: T.BufferGeometry[] = [];
  // pre-made so setMode() doesn't allocate (it runs on every UI re-render)
  private bgWork = new T.Color(0x0c1424);
  private bgArena = new T.Color(0xabc9ce);
  private fogWork = new T.Fog(0x0c1424, 13, 29);
  private fogArena = new T.Fog(0xb9d1cd, 18, 48);
  // ── end ui ──
  private bufSize = new T.Vector2(); // weapons: reused for the effect particle scale
  private width = 0;
  private height = 0;
  private sun: T.DirectionalLight;
  // ── sky: the sky light is kept so the weather can recolour it; the Atmosphere owns sky/weather/fog ──
  private hemi: T.HemisphereLight;
  atmosphere: Atmosphere;
  private sunOffset = new T.Vector3();
  // ── end sky ──
  // ── weapons: combat effects (replaces the old 12-point spark cloud) ──
  fx = new CombatFX();
  // ── end weapons ──
  constructor(public canvas: HTMLCanvasElement) {
    this.renderer = new T.WebGLRenderer({
      canvas,
      // antialias can only be chosen when the canvas is created, so a new preset's value applies next launch
      antialias: this.q.antialias,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, this.q.pixelRatio));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = T.PCFSoftShadowMap;
    this.renderer.outputColorSpace = T.SRGBColorSpace;
    this.renderer.toneMapping = T.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    // ── sky: (kept in a field so the Atmosphere can tint it per weather) ──
    this.hemi = new T.HemisphereLight(0xdcecf3, 0x746c4e, 2.1);
    this.scene.add(this.hemi);
    // ── end sky ──
    this.sun = new T.DirectionalLight(0xffe8c3, 2.7);
    this.sun.position.set(-8, 12, 8);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(1024, 1024);
    Object.assign(this.sun.shadow.camera, { left: -13, right: 13, top: 10, bottom: -10, near: 0.5, far: 45 });
    this.sun.shadow.bias = -0.0003;
    this.scene.add(this.sun, this.sun.target);
    // ── sky: procedural sky + weather (arena only; Workshop/Home keep their own lighting) ──
    this.atmosphere = new Atmosphere(this.scene, this.renderer, this.sun, this.hemi);
    (globalThis as { __sky?: Atmosphere }).__sky = this.atmosphere; // debug: __sky.setWeather('rain')
    // ── end sky ──
    this.scene.add(this.workshop, this.environment);
    // ── weapons ──
    this.scene.add(this.fx.group);
    // ── end weapons ──
    this.buildWork();
    this.buildEnv();
    this.workshop.add(this.stand, this.vehicle);
    this.setMode('workshop');
    onQualityChange((q) => this.setQuality(q));
  }
  // ── ui: apply a quality preset ──
  /** Pixel ratio is applied on the next frame (render() compares it); shadows and sparks change now. */
  setQuality(q: QualityPreset) {
    const softChanged = q.softShadows !== this.q.softShadows;
    this.q = q;
    this.sun.castShadow = q.shadows;
    if (this.sun.shadow.mapSize.x !== q.shadowMapSize) {
      this.sun.shadow.mapSize.set(q.shadowMapSize, q.shadowMapSize);
      this.sun.shadow.map?.dispose(); // three.js makes a new map at the new size
      this.sun.shadow.map = null;
    }
    this.renderer.shadowMap.type = q.softShadows ? T.PCFSoftShadowMap : T.PCFShadowMap;
    if (softChanged) this.scene.traverse((o) => { if (o instanceof T.Mesh) for (const m of [o.material].flat()) m.needsUpdate = true; });
    // other systems' detail follows the preset (lead: wire more here, or have them use perf.onQualityChange)
    this.fx.setQuality(q.particles); // weapons: particles per effect + pool cap (0.3..1)
    this.atmosphere.setQuality(q.level === 'medium' ? 'med' : q.level); // sky: cloud octaves, rain/motes
    this.shadowDirty = true;
  }
  // ── end ui ──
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
    // ── ui: the floor grid now matches the build grid. Before, its squares were 0.5 wide while a block is
    // CELL (0.56) wide, and its lines ran through block centres, so parts drifted off the lines.
    // Now one square = one block and the lines sit on block edges (offset by half a cell).
    const grid = new T.GridHelper(CELL * 32, 32, 0x3a5078, 0x22324f);
    grid.position.set(CELL / 2, -0.615, CELL / 2);
    // ── end ui ──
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
    // ── sky: the flat painted backdrop plane was removed; src/atmosphere draws the sky now ──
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
    // A few small rocks BEHIND the fighting strip (z < -1), never between the camera and the machines.
    const rockGeo = new T.DodecahedronGeometry(0.31, 0);
    const rockMat = new T.MeshStandardMaterial({ color: 0x979088, roughness: 0.95 });
    const rocks = new T.InstancedMesh(rockGeo, rockMat, 24);
    const o = new T.Object3D(),
      col = new T.Color();
    for (let i = 0; i < 24; i++) {
      o.position.set((seed(i + 2) - 0.5) * 29, 0, -1.35 - seed(i + 91) * 0.55);
      o.rotation.set(seed(i + 5), seed(i + 13), seed(i));
      o.scale.setScalar(0.25 + seed(i + 72) * 0.4); // small, so they never hide the machines
      o.updateMatrix();
      rocks.setMatrixAt(i, o.matrix);
      col.setHex(i % 2 ? 0x969183 : 0xb09f85);
      rocks.setColorAt(i, col);
    }
    rocks.receiveShadow = true;
    this.environment.add(rocks);
    // (v0.1.7: the big foreground grass and the front rocks were removed — they hid the fight.)
  }
  setMode(mode: 'workshop' | 'arena') {
    this.mode = mode;
    this.workshop.visible = mode === 'workshop';
    this.environment.visible = mode === 'arena';
    this.scene.background = mode === 'workshop' ? this.bgWork : this.bgArena;
    this.scene.fog = mode === 'arena' ? this.fogArena : this.fogWork;
    this.shadowDirty = true;
    // ── sky: in the arena the Atmosphere takes over the fog and lights (and gives them back in the Workshop) ──
    this.atmosphere.setActive(mode === 'arena');
    // ── end sky ──
  }
  setBlueprint(cells: Cell[]) {
    // ── ui: skip the rebuild when nothing changed (main.ts calls this on every UI redraw) ──
    const key = JSON.stringify(cells);
    if (key === this.blueprintKey && this.vehicle.children.length) return;
    this.blueprintKey = key;
    this.shadowDirty = true;
    this.vehicle.clear();
    for (const g of this.mergedGeos) g.dispose();
    this.mergedGeos = [];
    const parts = new T.Group();
    for (const c of cells) {
      const p = createPart(c.id);
      p.position.set(c.x * CELL, c.y * CELL, c.z * CELL);
      parts.add(p);
    }
    // The display machine never moves, so its ~7 meshes per part are merged into ONE mesh per material
    // (a 10-part machine goes from ~70 draw calls to ~12, and the shadow pass gets the same saving).
    // A part can opt out (e.g. a spinning model) with userData.noMerge = true on any of its objects.
    this.mergeStatic(parts);
    // ── end ui ──
    if (cells.length) {
      const box = new T.Box3().setFromObject(this.vehicle);
      box.getCenter(this.workFocus);
      const size = box.getSize(new T.Vector3());
      this.workRadius = Math.max(1.35, Math.max(size.x, size.y, size.z) * 0.68 + 0.55);
      this.stand.position.y = Math.min(0, box.min.y + 0.39);
    }
  }
  // ── ui: static mesh merging for the Workshop / home display machine ──
  private mergeStatic(root: T.Group) {
    root.updateMatrixWorld(true);
    const byMat = new Map<T.Material, T.BufferGeometry[]>();
    const keep: T.Object3D[] = [];
    for (const part of [...root.children]) {
      let optOut = false;
      // parts with moving pieces (spinning gears / rotors from partkit) stay whole so they keep animating
      part.traverse((o) => { if (o.userData.noMerge || o.userData.spin) optOut = true; });
      if (optOut) { keep.push(part); continue; }
      part.traverse((o) => {
        if (!(o instanceof T.Mesh) || Array.isArray(o.material) || !o.visible) return;
        const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
        // keep only what every part has, so all of them can be merged together
        for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name);
        if (!g.attributes.uv) { g.dispose(); keep.push(o); return; } // odd geometry: leave it as its own mesh
        g.applyMatrix4(o.matrixWorld);
        const list = byMat.get(o.material) || [];
        list.push(g);
        byMat.set(o.material, list);
      });
    }
    for (const [mat, list] of byMat) {
      const merged = list.length === 1 ? list[0] : mergeGeometries(list, false);
      if (list.length > 1) for (const g of list) g.dispose();
      if (!merged) continue;
      const mesh = new T.Mesh(merged, mat);
      mesh.castShadow = mesh.receiveShadow = true;
      this.mergedGeos.push(merged);
      this.vehicle.add(mesh);
    }
    for (const o of keep) {
      // re-parent with its world transform (opted-out parts / meshes that couldn't merge)
      o.matrixWorld.decompose(o.position, o.quaternion, o.scale);
      this.vehicle.add(o);
    }
  }
  // ── end ui ──
  // ── ui: keep the display machine clear of the buttons drawn over the canvas ──
  /** Screen space (px, from each canvas edge) covered by buttons/panels. The Workshop/home camera frames
   *  the machine inside what's left, so long builds never hide under a panel. Eases to new values. */
  insets = { left: 0, top: 0, right: 0, bottom: 0 };
  private insetGoal = { left: 0, top: 0, right: 0, bottom: 0 };
  setInsets(left: number, top: number, right: number, bottom: number) {
    Object.assign(this.insetGoal, { left, top, right, bottom });
  }
  // ── end ui ──
  setMatch(match: Match | null) {
    if (this.match) {
      this.scene.remove(this.match.scene);
      this.match.dispose();
    }
    this.match = match;
    this.fx.reset(); // weapons: no leftover sparks from the last fight
    if (match) {
      this.scene.add(match.scene);
      this.camX = (match.player.x + match.enemy.x) / 2;
      this.camSize = 2.6;
      this.atmosphere.startBattle(); // ── sky: each battle gets its own weather ──
      this.setMode('arena');
    } else this.setMode('workshop');
  }
  render(now: number) {
    const dt = Math.min(0.06, (now - this.lastTick) / 1000);
    this.lastTick = now;
    this.clock += dt;
    // (FPS is measured in perf.ts now: a 5-second average, see perfFrame() in main.ts)
    const w = Math.max(1, this.canvas.clientWidth),
      h = Math.max(1, this.canvas.clientHeight),
      aspect = w / h;
    const detail = this.q.grass;
    const ratio = Math.min(devicePixelRatio, this.q.pixelRatio);
    if (w !== this.width || h !== this.height || Math.abs(this.renderer.getPixelRatio() - ratio) > 0.1) {
      this.width = w;
      this.height = h;
      this.renderer.setPixelRatio(ratio);
      this.renderer.setSize(w, h, false);
      this.shadowDirty = true;
    }
    let half: number;
    let shiftX = 0,
      shiftY = 0; // ui: frustum shift (world units) that moves the machine to the middle of the free area
    if (this.mode === 'workshop') {
      // ── ui: frame the machine inside the canvas minus the overlay insets ──
      const k = Math.min(1, dt * 8), I = this.insets, G = this.insetGoal;
      I.left += (G.left - I.left) * k; I.top += (G.top - I.top) * k; I.right += (G.right - I.right) * k; I.bottom += (G.bottom - I.bottom) * k;
      const innerW = Math.max(w * 0.35, w - I.left - I.right),
        innerH = Math.max(h * 0.35, h - I.top - I.bottom);
      half = Math.max((this.workRadius * 0.75 * h) / innerH, (this.workRadius * h) / innerW) / this.zoom;
      const u = (2 * half) / h; // world units per pixel
      shiftX = -(I.left + innerW / 2 - w / 2) * u;
      shiftY = (I.top + innerH / 2 - h / 2) * u;
      // ── end ui ──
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
      // ── sky: the sun comes from where the weather puts it (lower and warmer at golden hour) ──
      this.atmosphere.sunOffset(this.sunOffset);
      this.sun.position.set(this.camX + this.sunOffset.x, this.sunOffset.y, this.sunOffset.z);
      // ── end sky ──
      this.sun.target.position.set(this.camX, 0, 0);
      if (this.frame % 5 === 0) this.match.terrain.updateGeometry(this.clock, detail);
    } else half = 3;
    // ── weapons: combat effects + light screen shake (arena only) ──
    this.fx.group.visible = this.mode === 'arena';
    if (this.mode === 'arena') {
      // (fx quality is set from the preset in setQuality(), ui)
      this.fx.update(dt, this.match, this.renderer.getDrawingBufferSize(this.bufSize).y / (2 * half));
      this.camera.position.x += this.fx.offset.x;
      this.camera.position.y += this.fx.offset.y;
    }
    // ── end weapons ──
    this.camera.left = -half * aspect + shiftX;
    this.camera.right = half * aspect + shiftX;
    this.camera.top = half + shiftY;
    this.camera.bottom = -half + shiftY;
    this.camera.updateProjectionMatrix();
    // ── sky: weather, sky and effects follow the camera (quality comes from setQuality(), ui) ──
    if (this.mode === 'arena' && this.match) {
      this.camera.updateMatrixWorld();
      this.atmosphere.update(dt, this.camera, this.camX, 0);
    }
    // ── end sky ──
    // ── ui: cheaper shadows ──
    // Arena: things move, so the shadow map is redrawn every frame on High, every 2nd frame on Medium.
    // Workshop/home: the machine and light stand still (only the camera orbits, which doesn't change a
    // sun shadow), so it is redrawn only after a change (new blueprint, resize, mode, ghost) + every 10th frame
    // (that also catches the little spinning gears now and then).
    const sm = this.renderer.shadowMap;
    sm.enabled = this.q.shadows;
    sm.autoUpdate = false;
    if (this.mode === 'arena') sm.needsUpdate = this.frame % this.q.shadowEvery === 0;
    else sm.needsUpdate = this.shadowDirty || this.frame % 10 === 0;
    this.shadowDirty = false;
    // ── end ui ──
    tickPartAnimations(now); // ── parts: motor gears, wind-up keys, battery LEDs ──
    this.renderer.render(this.scene, this.camera);
    this.frame++;
  }
}
