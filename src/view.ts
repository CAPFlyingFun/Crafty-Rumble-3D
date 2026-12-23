import * as T from 'three';
import { type Cell, CELL, cellScale } from './catalog';
import { createPart, lookKey, rotQuat, cellSeat } from './parts';
import { addPegs, fitMachine } from './snug';
import { tickPartAnimations } from './partkit'; // ── parts ──
import { type Match } from './simulation';
import { isCockpit } from './catalog';
import { Director, seatFor, shotFor, type CamView, type Shot } from './cameraRig'; // v0.1.25 cameras
import { stabilize } from './cameraRig';
import { seed } from './terrain';
import { getQuality, onQualityChange, type QualityPreset } from './perf';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
// ── sky: procedural sky, weather, lights & fog for the arena ──
import { Atmosphere } from './atmosphere';
// ── end sky ──
// ── weapons: combat effects (sparks, chips, dust, smoke, bands, beams, shake) ──
import { playFx } from './audio/sound';
import { CombatFX } from './fx/combatFx';
import { WearFX } from './fx/wearFx';
import { AntFarm } from './environment/antFarm'; // v0.1.26 ant farm life
// ── end weapons ──
// ── env: backyard environment (ground, props, grass, creatures) ──
import { buildBackdrop, buildHomeDiorama, type Backdrop } from './environment/backyard';
import { currentEnvironment } from './environment/defs';
import { qualityFromDetail, setQuality, setWind, tickWind } from './environment/wind';
import { wind as skyWind } from './atmosphere/wind'; // lead: the weather's wind drives the grass
// ── end env ──
// ── sky: the old painted gradient sky (makeSky) was replaced by src/atmosphere/sky.ts ──
export class View {
  renderer: T.WebGLRenderer;
  scene = new T.Scene();
  camera = new T.OrthographicCamera(-5, 5, 3, -3, 0.1, 100);
  // ── v0.1.25 cameras: chase / first person / Workshop "Sit in cockpit" use a perspective camera.
  // The orthographic `camera` above is still worked out every frame (the side view, the sky's rain box and
  // the Workshop editor's picking use it); `active` is the one actually drawn.
  pcam = new T.PerspectiveCamera(60, 1, 0.05, 140);
  active: T.Camera = this.camera;
  /** The player's chosen view (main.ts sets it from Settings / the camera button). */
  camView: CamView = 'side';
  /** First person: level horizon + smoothed bounce. */
  fpvStable = false;
  /** Camera shake multiplier (Settings slider: 60% = 1, the normal amount). */
  shakeAmount = 1;
  /** The shot being drawn right now (the director changes it by itself). */
  shot: Shot = 'side';
  director = new Director();
  /** Workshop: looking out of the cockpit ("Sit in cockpit"); main.ts sets the cockpit cell + look offset. */
  sitting = false;
  sitCell: Cell | null = null;
  sitLook = { yaw: 0, pitch: 0 };
  private chaseAt = new T.Vector3();
  private chaseLook = new T.Vector3();
  private chaseReady = false;
  private orthoHalf = 2.6;
  private stablePitch = 0;
  private lastGap = 0;
  private tmpV = new T.Vector3();
  private tmpV2 = new T.Vector3();
  private tmpQ = new T.Quaternion();
  private tmpE = new T.Euler(0, 0, 0, 'YXZ');
  private sitMat = new T.Matrix4();
  private lookQ = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), -Math.PI / 2); // camera −z → part +x
  workshop = new T.Group();
  stand = new T.Group();
  workFocus = new T.Vector3(0, 0.28, 0);
  workRadius = 1.7;
  environment = new T.Group();
  vehicle = new T.Group();
  mode: 'workshop' | 'arena' | 'home' = 'workshop';
  // ── env ──
  backdrop: Backdrop | null = null;
  /** v0.1.26: the ant colony living in the soil face (an independent little simulation; reads the battle, never changes it) */
  ants = new AntFarm();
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
  /** v0.1.19: material wear & damage looks (fraying toothpicks, dents, holes, cracks, debris) */
  wear = new WearFX();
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
    this.scene.add(this.wear.group);
    this.scene.add(this.ants.group); // v0.1.26 ant farm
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
    this.wear.setQuality(q.particles); // v0.1.19: fewer wear bits on lower tiers
    this.ants.setQuality(q.level); // v0.1.26: 40 / 24 / 10 ants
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
    ring.userData.flat = true; // (a torus lies in its own x/y plane)
    this.plateParts = [plate, ring];
  }
  private plateParts: T.Object3D[] = [];
  /** v0.1.31 battle framing: how much width and half-height this pair of machines needs (refreshed 4× a second). */
  private fitMatch: Match | null = null;
  private fitLen = 5.2;
  private fitTall = 2;
  buildEnv() {
    // ── sky: the flat painted backdrop plane was removed; src/atmosphere draws the sky now ──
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
    this.scene.background = mode === 'workshop' ? this.bgWork : this.bgArena;
    this.scene.fog = mode === 'arena' ? this.fogArena : this.fogWork;
    this.shadowDirty = true;
    // ── sky: in the arena the Atmosphere takes over the fog and lights (and gives them back in the Workshop) ──
    this.atmosphere.setActive(mode === 'arena');
    // ── end sky ──
  }
  setBlueprint(cells: Cell[]) {
    // ── ui: skip the rebuild when nothing changed (main.ts calls this on every UI redraw) ──
    // (v0.1.21: the ram's pick count is part of its look, so an upgrade redraws the machine too)
    const key = JSON.stringify(cells) + "|" + lookKey("ram");
    if (key === this.blueprintKey && this.vehicle.children.length) return;
    this.blueprintKey = key;
    this.shadowDirty = true;
    this.vehicle.clear();
    for (const g of this.mergedGeos) g.dispose();
    this.mergedGeos = [];
    const parts = new T.Group();
    const fits = fitMachine(cells); // v0.1.27: small parts sit snug against their neighbour
    for (const [i, c] of cells.entries()) {
      const p = createPart(c.id), o = fits[i].offset;
      p.position.set((c.x + o[0]) * CELL, (c.y + o[1]) * CELL, (c.z + o[2]) * CELL);
      p.scale.multiplyScalar(cellScale(c)); // v0.1.22 fix: multiply — the model already carries the grid scale
      p.quaternion.copy(rotQuat(c)); // v0.1.24: Rotate tool
      addPegs(p, fits[i]);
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
      // v0.1.31: the round plate grows with the machine, so long and wide builds never hang over its edge
      const reach = Math.max(...cells.map((c) => Math.hypot(c.x, c.z))) * CELL + 0.4, wide = Math.max(1, reach / 2.06);
      for (const o of this.plateParts) o.scale.set(wide, o.userData.flat ? wide : 1, o.userData.flat ? 1 : wide);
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
    this.wear.reset(); // v0.1.19: no leftover splinters either
    if (match) {
      this.scene.add(match.scene);
      this.camX = (match.player.x + match.enemy.x) / 2;
      this.camSize = 2.6;
      this.orthoHalf = 2.6;
      this.director.reset(); // v0.1.25
      this.chaseReady = false;
      this.lastGap = Math.abs(match.player.x - match.enemy.x);
      this.atmosphere.startBattle(); // ── sky: each battle gets its own weather ──
      this.ants.attach((x) => match.terrain.surfaceHeight(x), match.terrain.soilFaceZ); // v0.1.26: a colony in this arena's soil
      this.setMode('arena');
    } else this.setMode('workshop');
  }
  // ── v0.1.25 cameras ──
  /** The shot for this frame: the player's view, or the director's pick. */
  private pickShot(dt: number, gap: number): Shot {
    const m = this.match!;
    const cockpit = m.player.parts.find((q) => isCockpit(q.cell.id));
    const alive = !!cockpit?.active;
    const closing = dt > 0 ? (this.lastGap - gap) / dt : 0;
    this.lastGap = gap;
    if (this.camView !== 'director') return shotFor(this.camView, alive);
    return this.director.update(dt, {
      gap,
      closing,
      events: m.fx.map((e) => ({ kind: e.kind, power: e.power })),
      over: !!m.result,
      fpvOk: alive,
    });
  }
  /** Perspective camera settings (only touches the projection when something changed). */
  private setPersp(fov: number, aspect: number, near: number) {
    const c = this.pcam;
    if (c.fov !== fov || Math.abs(c.aspect - aspect) > 1e-4 || c.near !== near) {
      c.fov = fov;
      c.aspect = aspect;
      c.near = near;
      c.updateProjectionMatrix();
    }
  }
  /**
   * Chase: low behind your machine, a little to the side, looking ahead past it (smoothed over bumps).
   * First person: at your cockpit's SEAT, using the cockpit part's live world transform — so it moves,
   * tilts, bounces and flips with the cockpit, and follows its size (and rotation once parts can rotate).
   * Nothing is hidden: the cockpit's own walls/windshield and the parts around it are what you see past.
   */
  private placeClose(dt: number, aspect: number) {
    const m = this.match!, me = m.player, p = me.body.translation(), f = me.facing || 1;
    if (this.shot === 'chase') {
      const k = this.chaseReady ? Math.min(1, dt * 5) : 1;
      this.tmpV.set(p.x - f * 3.3, p.y + 1.25, p.z + 1.5);
      // v0.1.28: with a bulldozer right behind you, the camera goes over its blade instead of inside its engine
      const back = m.terrain.half - 0.3, bump = Math.max(0, -(p.x - f * 3.3) * f - back);
      this.tmpV.x += f * bump * 0.55;
      this.tmpV.y += Math.min(1.5, bump * 1.1);
      this.chaseAt.lerp(this.tmpV, k);
      this.chaseLook.lerp(this.tmpV2.set(p.x + f * 2.6, p.y + 0.3, p.z * 0.5), k);
      this.chaseReady = true;
      this.pcam.position.copy(this.chaseAt);
      this.pcam.up.set(0, 1, 0);
      this.pcam.lookAt(this.chaseLook);
      this.setPersp(60, aspect, 0.05);
      this.active = this.pcam;
      return;
    }
    const cockpit = me.parts.find((q) => isCockpit(q.cell.id));
    if (!cockpit) return;
    const seat = seatFor(cockpit.cell.id), mesh = cockpit.mesh;
    mesh.updateWorldMatrix(true, false);
    this.pcam.position.copy(mesh.localToWorld(this.tmpV.set(seat.at[0], seat.at[1], seat.at[2])));
    mesh.getWorldQuaternion(this.tmpQ);
    if (this.fpvStable) {
      const fw = this.tmpV2.set(1, 0, 0).applyQuaternion(this.tmpQ);
      const [yaw, pitch] = stabilize(fw.x, fw.y, fw.z, this.stablePitch, dt);
      this.stablePitch = pitch;
      this.tmpE.set(pitch, yaw - Math.PI / 2, 0, 'YXZ');
      this.pcam.quaternion.setFromEuler(this.tmpE);
    } else this.pcam.quaternion.copy(this.tmpQ).multiply(this.lookQ);
    this.setPersp(seat.fov, aspect, 0.01); // tiny near plane: the inside of the cockpit draws right up close
    this.chaseReady = false;
    this.active = this.pcam;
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
    // ── env: wind clock + quality for grass/props/creatures ──
    tickWind(this.clock);
    // lead (v0.1.11): the grass leans with the weather's wind (sky 0.25 calm → 0.35 breeze; storms ~2)
    setWind(Math.atan2(skyWind.z, skyWind.x), skyWind.now * 1.4);
    setQuality(qualityFromDetail(detail));
    if (this.mode === 'home') this.diorama?.update(this.clock, dt, 0);
    // ── end env ──
    let half: number;
    this.active = this.camera; // v0.1.25: the branches below may switch to the perspective camera
    let shiftX = 0,
      shiftY = 0; // ui: frustum shift (world units) that moves the machine to the middle of the free area
    if (this.mode !== 'arena') {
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
      // ── v0.1.25 Workshop "Sit in cockpit": look out from the cockpit seat of the current blueprint ──
      this.active = this.camera;
      if (this.sitting && this.sitCell && this.mode === 'workshop') {
        // cellSeat (parts.ts): the seat in machine space, already following the cell's size and rotation
        const c = this.sitCell, seat = cellSeat(c, 1) ?? { pos: this.tmpV2.set(c.x * CELL, (c.y + 0.1) * CELL, c.z * CELL), forward: new T.Vector3(1, 0, 0), up: new T.Vector3(0, 1, 0), fov: 75 };
        this.workshop.updateMatrixWorld(true);
        this.pcam.position.copy(this.workshop.localToWorld(this.tmpV.copy(seat.pos)));
        // face the seat's forward with its up, then turn by the player's look-around drag
        this.sitMat.lookAt(this.tmpV.set(0, 0, 0), this.tmpV2.copy(seat.forward), seat.up); // (camera's −z → forward)
        this.pcam.quaternion.setFromRotationMatrix(this.sitMat);
        this.tmpE.set(this.sitLook.pitch, this.sitLook.yaw, 0, 'YXZ');
        this.pcam.quaternion.multiply(this.tmpQ.setFromEuler(this.tmpE));
        const fov = seat.fov;
        this.setPersp(fov, aspect, 0.01);
        this.active = this.pcam;
      }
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
      // v0.1.31: longer machines (Medium) need more room than the usual 5.2 units, and tall ones more height.
      if (this.frame % 15 === 0 || this.fitMatch !== this.match) {
        this.fitMatch = this.match;
        const two = [this.match.player, this.match.enemy];
        this.fitLen = Math.max(5.2, (two[0].length() + two[1].length()) / 2 + 2.2);
        this.fitTall = Math.max(2, 1.25 + 0.42 * CELL * Math.max(...two.map((r) => Math.max(...r.active.map((q) => q.cell.y + 1)))));
      }
      const size = Math.max(this.fitTall, (Math.abs(p.x - e.x) + this.fitLen) / (2 * aspect));
      this.camSize += (size - this.camSize) * Math.min(1, dt * 2.8);
      // ── v0.1.25: which shot? (the director reads this frame's battle notes BEFORE the effects use them up)
      this.shot = this.pickShot(dt, Math.abs(p.x - e.x));
      const goal = this.shot === 'arena' ? Math.max(3.6, this.camSize * 1.55) : this.shot === 'ko' ? 1.7 : this.camSize;
      this.orthoHalf += (goal - this.orthoHalf) * Math.min(1, dt * 4);
      half = this.orthoHalf;
      // Look a bit BELOW the machines so they sit slightly above the middle of the screen
      // (the drive / tool buttons sit along the bottom edge in landscape).
      let y = Math.max(0.8, (p.y + e.y) * 0.5);
      if (this.shot === 'arena') y += 0.8; // a touch more sky and backyard in the wide shot
      this.camera.position.set(this.camX, y + 3.0, 12);
      this.camera.lookAt(this.camX, y - 0.5, 0);
      this.active = this.camera;
      if (this.shot === 'chase' || this.shot === 'fpv') this.placeClose(dt, aspect);
      // ── sky: the sun comes from where the weather puts it (lower and warmer at golden hour) ──
      this.atmosphere.sunOffset(this.sunOffset);
      this.sun.position.set(this.camX + this.sunOffset.x, this.sunOffset.y, this.sunOffset.z);
      // ── end sky ──
      this.sun.target.position.set(this.camX, 0, 0);
      if (this.frame % 5 === 0) this.match.terrain.updateGeometry(this.clock, detail);
      // ── env: dirt clods every frame; butterflies/motes follow the camera ──
      this.match.terrain.tick(dt);
      this.backdrop?.update(this.clock, dt, this.camX, this.match ? (x) => this.match!.terrain.surfaceHeight(x) : undefined);
      // ── end env ──
    } else half = 3;
    // ── weapons: combat effects + light screen shake (arena only) ──
    this.fx.group.visible = this.mode === 'arena';
    this.ants.group.visible = this.mode === 'arena';
    if (this.mode === 'arena') {
      // (fx quality is set from the preset in setQuality(), ui)
      // v0.1.26 ant farm: the ants hear this frame's hits/crashes/digs and see the machines (read only), then walk
      if (this.match) this.ants.update(dt, this.camX, half * aspect, this.match.fx, [this.match.player.x, this.match.enemy.x]);
      if (this.match) playFx(this.match.fx); // lead v0.1.15: the same notes make the sounds (before the sparks empty the list)
      this.wear.update(dt, this.match); // v0.1.19: material wear looks (reads hp, never touches physics)
      const bufH = this.renderer.getDrawingBufferSize(this.bufSize).y;
      let pxPerUnit = bufH / (2 * half);
      if (this.active === this.pcam && this.match) {
        // perspective: particle size at the distance of the fight
        const p = this.match.player.body.translation(), e = this.match.enemy.body.translation();
        const d = Math.max(0.6, this.pcam.position.distanceTo(this.tmpV.set((p.x + e.x) / 2, (p.y + e.y) / 2, 0)));
        pxPerUnit = bufH / (2 * d * Math.tan((this.pcam.fov * Math.PI) / 360));
      }
      this.fx.update(dt, this.match, pxPerUnit);
      // v0.1.25: shake follows the Settings slider. Side/arena: the camera slides; chase: it jolts;
      // first person: the view jerks (a small turn), which reads as the cockpit being hit.
      const sx = this.fx.offset.x * this.shakeAmount, sy = this.fx.offset.y * this.shakeAmount;
      if (this.active === this.pcam) {
        if (this.shot === 'fpv') {
          this.tmpE.set(sy * 2.2, sx * 2.2, 0, 'YXZ');
          this.pcam.quaternion.multiply(this.tmpQ.setFromEuler(this.tmpE));
        } else this.pcam.position.add(this.tmpV.set(sx * 1.4, sy * 1.4, 0));
      } else {
        this.camera.position.x += sx;
        this.camera.position.y += sy;
      }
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
    this.renderer.render(this.scene, this.active);
    this.frame++;
  }
}
