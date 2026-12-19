import * as R from '@dimforge/rapier3d-compat';
import * as T from 'three';
import {
  type Cell,
  type PartId,
  BY_ID,
  CELL,
  copyCells,
  connected,
  key,
  wheel,
  resultFor,
  STARTER,
} from './catalog';
import { createPart, TOOLS, WHEELS } from './parts';
import { Terrain, seed } from './terrain';
import { partCollider, partOutline, collisionDebug } from './collision';
import {
  afterDefense,
  crashDamage,
  toolStats,
  CRASH_FORCE_THRESHOLD,
  HIT_MARK_SECONDS,
  type HitMark,
} from './combat';
export const MATCH_SECONDS = 120,
  STEP = 1 / 60;
export interface Input {
  drive: number;
  tool: boolean;
  boost: boolean;
}
interface Live {
  cell: Cell;
  hp: number;
  max: number;
  mesh: T.Group;
  collider: R.Collider;
  outline: T.LineSegments;
  active: boolean;
}
interface Debris {
  body: R.RigidBody;
  mesh: T.Group;
  time: number;
}
type V3 = { x: number; y: number; z: number };
export class Rover {
  root = new T.Group();
  parts: Live[] = [];
  body: R.RigidBody;
  energy = 100;
  maxEnergy = 100;
  facing: number;
  spin = 0;
  toolActive = false;
  totalHP = 0;
  lastDir = 0;
  constructor(
    public world: R.World,
    cells: Cell[],
    x: number,
    face: number,
    levels: Partial<Record<PartId, number>> = {},
  ) {
    this.facing = face;
    this.body = world.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setTranslation(x, 1.05, 0)
        .enabledTranslations(true, true, false)
        .enabledRotations(false, false, true)
        .setLinearDamping(0.8)
        .setAngularDamping(2.2)
        .setCcdEnabled(true),
    );
    for (const cell of copyCells(cells)) {
      const p = BY_ID[cell.id],
        max = p.hp * (1 + 0.22 * ((levels[p.id] || 1) - 1));
      const mesh = createPart(cell.id);
      mesh.position.set(cell.x * CELL * face, cell.y * CELL, cell.z * CELL);
      if (face < 0) mesh.rotation.y = Math.PI;
      if (face < 0 && wheel(cell.id)) {
        mesh.traverse((o) => {
          if (
            o instanceof T.Mesh &&
            o.material instanceof T.MeshStandardMaterial &&
            o.material.color.r > o.material.color.g * 1.3
          ) {
            const material = o.material.clone();
            material.color.setHex(0x5598ad);
            o.material = material;
          }
        });
      }
      this.root.add(mesh);
      // Collision shape built from this part's own model (v0.1.4): cylinders for wheels, convex hulls for everything else
      const isWheel = wheel(cell.id),
        at = { x: cell.x * CELL * face, y: cell.y * CELL, z: cell.z * CELL };
      const col = world.createCollider(
        partCollider(cell.id, face, at)
          .setDensity(p.mass * 4)
          .setFriction(isWheel ? 0.12 : 0.48)
          .setRestitution(0.08),
        this.body,
      );
      const outline = partOutline(cell.id, face, at);
      this.root.add(outline);
      this.parts.push({ cell, hp: max, max, mesh, collider: col, outline, active: true });
      this.totalHP += max;
    }
    this.maxEnergy = 50 + 50 * this.parts.filter((p) => p.cell.id === 'battery').length;
    this.energy = this.maxEnergy;
  }
  get core() {
    return this.parts.find((p) => p.cell.id === 'core')!;
  }
  get x() {
    return this.body.translation().x;
  }
  get remaining() {
    return this.parts.reduce((s, p) => s + (p.active ? p.hp : 0), 0) / this.totalHP;
  }
  get active() {
    return this.parts.filter((p) => p.active);
  }
  position(p: Live): T.Vector3 {
    const v = this.body.translation(),
      q = this.body.rotation();
    return new T.Vector3(p.mesh.position.x, p.mesh.position.y, p.mesh.position.z)
      .applyQuaternion(new T.Quaternion(q.x, q.y, q.z, q.w))
      .add(new T.Vector3(v.x, v.y, v.z));
  }
  drive(input: Input, dt: number, terrain: Terrain) {
    this.body.resetForces(true);
    this.body.resetTorques(true);
    const p = this.active,
      hasMotor = p.some((a) => a.cell.id === 'motor'),
      hasBattery = p.some((a) => a.cell.id === 'battery'),
      w = p.filter((a) => wheel(a.cell.id)).length;
    this.toolActive = hasBattery && input.tool && this.energy > 0;
    const drive = hasMotor && hasBattery && this.energy > 0 && w > 0 ? input.drive : 0;
    const pos = this.body.translation(),
      vel = this.body.linvel();
    let grounded = p.some(
      (a) => wheel(a.cell.id) && this.position(a).y - terrain.at(this.position(a).x) < CELL * 1.15,
    );
    if (grounded && Math.abs(drive) > 0) {
      let speed = input.boost ? 5.1 : 3.1;
      let target = drive * speed;
      let vx = vel.x + (target - vel.x) * Math.min(1, dt * 12);
      const leading = p
        .filter((a) => wheel(a.cell.id))
        .sort((a, b) => Math.sign(drive) * (this.position(b).x - this.position(a).x))[0];
      const lead = this.position(leading);
      let bump = terrain.at(lead.x + Math.sign(drive) * CELL * 0.55) - terrain.at(lead.x);
      this.body.setLinvel(
        { x: vx, y: bump > 0.08 && vel.y < 0.6 ? Math.max(vel.y, Math.min(1.5, bump * 5)) : vel.y, z: 0 },
        true,
      );
      this.spin += drive * dt * 9;
      this.lastDir = Math.sign(drive);
    }
    // Stabilization keeps small rovers readable, but they still roll and collide.
    const q = this.body.rotation(),
      angle = 2 * Math.atan2(q.z, q.w);
    this.body.addTorque(
      {
        x: 0,
        y: 0,
        z: (-Math.sin(angle) * 2.8 - this.body.angvel().z * 0.36) * this.body.mass() * (grounded ? 1 : 0.2),
      },
      true,
    );
    if (pos.x > HALF_LIMIT || pos.x < -HALF_LIMIT) {
      this.body.setTranslation(
        { x: Math.max(-HALF_LIMIT, Math.min(HALF_LIMIT, pos.x)), y: pos.y, z: 0 },
        true,
      );
      this.body.setLinvel({ x: 0, y: vel.y, z: 0 }, true);
    }
    this.energy = Math.max(
      0,
      this.energy - dt * (Math.abs(drive) * (input.boost ? 1.15 : 0.34) + (this.toolActive ? 0.25 : 0)),
    );
  }
  sync() {
    const p = this.body.translation(),
      q = this.body.rotation();
    this.root.position.set(p.x, p.y, p.z);
    this.root.quaternion.set(q.x, q.y, q.z, q.w);
    for (const part of this.active) {
      part.outline.visible = collisionDebug.show;
      if (WHEELS[part.cell.id]) part.mesh.rotation.z = -this.spin;
      else if ((part.cell.id === 'drill' || part.cell.id === 'saw') && this.toolActive) {
        const rotor = part.mesh.getObjectByName('rotor');
        if (rotor) {
          if (part.cell.id === 'drill') rotor.rotation.x += 0.18;
          else rotor.rotation.z += 0.12;
        }
      }
    }
  }
}
const HALF_LIMIT = 13.7;
export class Match {
  world = new R.World({ x: 0, y: -9.81, z: 0 });
  terrain: Terrain;
  player: Rover;
  enemy: Rover;
  scene = new T.Group();
  debris: Debris[] = [];
  time = MATCH_SECONDS;
  elapsed = 0;
  result: null | 'VICTORY' | 'DEFEAT' | 'DRAW' = null;
  lastHit = 0;
  input: Input = { drive: 0, tool: false, boost: false };
  auto = true;
  paused = false;
  dirtCooldown = 0;
  damageEvents = 0;
  hitPoint = new T.Vector3();
  /** Which machine and part each collider belongs to (collider handle → owner). */
  owner = new Map<number, { rover: Rover; part: Live }>();
  /** Recent hits (newest last) for floating damage numbers; old ones drop off after HIT_MARK_SECONDS. */
  hits: HitMark[] = [];
  /** Seconds until each tool may land its next hit (tools hit in beats, not every frame). */
  toolTimers = new Map<Live, number>();
  /** Upgrade levels of each machine's parts (tool ATK grows with level). */
  levels = new Map<Rover, Partial<Record<PartId, number>>>();
  /** Collects the physics engine's "these two colliders pushed hard on each other" reports each step. */
  events = new R.EventQueue(true);
  constructor(cells: Cell[], levels: Partial<Record<PartId, number>>, enemyTier = 1) {
    this.world.timestep = STEP;
    this.terrain = new Terrain(this.world);
    this.scene.add(this.terrain.group);
    let enemy = copyCells(STARTER).map((c) =>
      c.id === 'ram' && enemyTier > 1 ? { ...c, id: 'drill' as const } : c,
    );
    this.player = new Rover(this.world, cells, -4.6, 1, levels);
    this.enemy = new Rover(this.world, enemy, 4.6, -1);
    for (const rover of [this.player, this.enemy])
      for (const part of rover.parts) this.owner.set(part.collider.handle, { rover, part });
    this.levels.set(this.player, levels);
    this.levels.set(this.enemy, {});
    // Crash damage: ask the physics engine to report contacts on every machine part whose force is
    // above the crash threshold (it then skips the gentle ones for us). The colliders themselves are
    // built by Rover; we only switch the reports on here.
    for (const { part } of this.owner.values()) {
      part.collider.setActiveEvents(R.ActiveEvents.CONTACT_FORCE_EVENTS);
      part.collider.setContactForceEventThreshold(CRASH_FORCE_THRESHOLD);
    }
    this.scene.add(this.player.root, this.enemy.root);
    this.player.sync();
    this.enemy.sync();
  }
  detach(rover: Rover, part: Live) {
    if (!part.active) return;
    const pos = rover.position(part),
      q = rover.body.rotation(),
      v = rover.body.linvel();
    part.active = false;
    part.mesh.removeFromParent();
    part.outline.removeFromParent();
    this.owner.delete(part.collider.handle);
    this.world.removeCollider(part.collider, true);
    const b = this.world.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setTranslation(pos.x, pos.y, pos.z)
        .setRotation(q)
        .setLinvel(
          v.x + (seed(this.damageEvents + part.cell.x * 13 + part.cell.z * 29) - 0.5) * 0.8,
          v.y + 1.1,
          (seed(this.damageEvents + part.cell.y * 17 + 40) - 0.5) * 0.8,
        )
        .setAngularDamping(0.25),
    );
    this.world.createCollider(
      partCollider(part.cell.id, rover.facing, { x: 0, y: 0, z: 0 }).setDensity(0.4).setRestitution(0.2),
      b,
    );
    /* debris keeps its real shape too */ this.scene.add(part.mesh);
    this.debris.push({ body: b, mesh: part.mesh, time: 14 });
  }
  /**
   * Hurt one part. `dmg` is the raw damage; the part's defense blocks its share first
   * (e.g. soda-can armor blocks 30%). Returns the damage that really got through.
   */
  damage(rover: Rover, part: Live, dmg: number) {
    if (!part.active || !(dmg > 0)) return 0;
    const real = Math.min(part.hp, afterDefense(part.cell.id, dmg));
    part.hp = Math.max(0, part.hp - real);
    this.damageEvents++;
    this.lastHit = 0.14;
    this.hitPoint.copy(rover.position(part));
    // remember the hit for floating damage numbers
    this.hits.push({ x: this.hitPoint.x, y: this.hitPoint.y, amount: real, time: this.elapsed });
    if (part.hp === 0 && part.cell.id !== 'core') {
      this.detach(rover, part);
      const component = connected(rover.active.map((p) => p.cell));
      for (const p of rover.active) if (!component.has(key(p.cell))) this.detach(rover, p);
    }
    return real;
  }

  /**
   * Tool damage (v0.1.7): each tool casts its damage rays (TOOLS in parts.ts) forward from its real tip.
   * Only a part that a ray actually touches takes damage. A ray that reaches the ground first digs instead.
   * A tool lands one hit of ATK damage, then waits 1 / hitsPerSec seconds before it can hit again.
   */
  strike(attacker: Rover, target: Rover, dt: number) {
    // hit timers count down even while the tool is off, so a tool is ready the moment it touches
    for (const tool of attacker.parts) {
      const left = this.toolTimers.get(tool);
      if (left) this.toolTimers.set(tool, Math.max(0, left - dt));
    }
    if (!attacker.toolActive) return;
    const q = attacker.body.rotation(),
      turn = new T.Quaternion(q.x, q.y, q.z, q.w),
      t = attacker.body.translation(),
      at = new T.Vector3(t.x, t.y, t.z);
    const forward = new T.Vector3(attacker.facing, 0, 0).applyQuaternion(turn);
    // The rays must never hit the attacker's own parts. Wheels may live on their own bodies, so
    // excluding the main body is not enough: also skip every collider whose owner is the attacker.
    const notMine = (c: R.Collider) => this.owner.get(c.handle)?.rover !== attacker;
    for (const tool of attacker.active) {
      const spec = TOOLS[tool.cell.id],
        stat = toolStats(tool.cell.id, this.levels.get(attacker)?.[tool.cell.id] || 1);
      if (!stat.atk || !spec) continue;
      const hitParts = new Set<Live>();
      let ground: T.Vector3 | null = null;
      for (const r of spec.rays) {
        // ray start: the tool's spot on the machine + the ray's offset (mirrored for the rival), turned with the machine
        const origin = new T.Vector3(r.from[0] * attacker.facing, r.from[1], r.from[2] * attacker.facing)
          .multiplyScalar(CELL)
          .add(tool.mesh.position)
          .applyQuaternion(turn)
          .add(at);
        const hit = this.world.castRay(
          new R.Ray(origin, forward),
          r.length * CELL,
          true,
          undefined,
          undefined,
          undefined,
          attacker.body,
          notMine,
        );
        if (!hit) continue;
        const owner = this.owner.get(hit.collider.handle);
        if (owner && owner.rover === target && owner.part.active) hitParts.add(owner.part);
        else if (!owner && this.terrain.bodies.includes(hit.collider))
          ground = origin.clone().addScaledVector(forward, hit.timeOfImpact);
      }
      // Land a hit only when the tool is ready (its timer is 0). The ATK is shared between the parts
      // the rays touched, so a tool never does more than its ATK per hit in total.
      if (hitParts.size && !(this.toolTimers.get(tool)! > 0)) {
        for (const part of hitParts) this.damage(target, part, stat.atk / hitParts.size);
        attacker.energy = Math.max(0, attacker.energy - stat.energyPerHit);
        this.toolTimers.set(tool, stat.interval);
      }
      if (ground && (tool.cell.id === 'drill' || tool.cell.id === 'saw') && this.dirtCooldown <= 0) {
        this.terrain.carve(ground.x);
        this.dirtCooldown = 0.13;
        attacker.energy = Math.max(0, attacker.energy - 0.5);
      }
    }
  }
  /**
   * Crash damage (v0.1.7): read the physics engine's contact-force reports from the last step.
   * When parts of the two different machines pressed on each other harder than CRASH_FORCE_THRESHOLD,
   * both touching parts take damage scaled by how hard (see crashDamage in combat.ts). Defense applies.
   */
  crashes(dt: number) {
    // First copy the reports out, then apply damage (damage can remove colliders, which is not
    // safe to do while the engine is still handing us its list).
    const found: { a: { rover: Rover; part: Live }; b: { rover: Rover; part: Live }; force: number }[] = [];
    this.events.drainContactForceEvents((e) => {
      const a = this.owner.get(e.collider1()),
        b = this.owner.get(e.collider2());
      // ignore the ground, debris, and a machine touching itself
      if (!a || !b || a.rover === b.rover) return;
      found.push({ a, b, force: e.totalForceMagnitude() });
    });
    for (const { a, b, force } of found) {
      const dmg = crashDamage(force, dt);
      if (dmg <= 0) continue;
      this.damage(a.rover, a.part, dmg);
      this.damage(b.rover, b.part, dmg);
    }
  }
  /** Parts of the two machines that are really touching right now (from the physics engine's contacts). */
  touching(a: Rover, b: Rover) {
    const pairs: [Live, Live][] = [];
    for (const pa of a.active)
      this.world.contactPairsWith(pa.collider, (other) => {
        const o = this.owner.get(other.handle);
        if (!o || o.rover !== b || !o.part.active) return;
        let real = false;
        this.world.contactPair(pa.collider, other, (m) => {
          if (m.numContacts() > 0) real = true;
        });
        if (real) pairs.push([pa, o.part]);
      });
    return pairs;
  }
  ai(rover: Rover, other: Rover): Input {
    const dx = other.x - rover.x;
    return {
      drive: Math.abs(dx) > 1.65 ? Math.sign(dx) : Math.sign(dx) * 0.52,
      tool: true,
      boost: Math.abs(dx) > 5 && rover.energy > 35,
    };
  }
  tick(dt = STEP) {
    if (this.paused || this.result) return;
    this.elapsed += dt;
    this.time = Math.max(0, this.time - dt);
    this.lastHit = Math.max(0, this.lastHit - dt);
    this.dirtCooldown -= dt;
    this.player.drive(this.auto ? this.ai(this.player, this.enemy) : this.input, dt, this.terrain);
    this.enemy.drive(this.ai(this.enemy, this.player), dt, this.terrain);
    this.world.step(this.events);
    // tool hits: each machine's tool timers tick down in its own strike() call
    this.strike(this.player, this.enemy, dt);
    this.strike(this.enemy, this.player, dt);
    this.crashes(dt);
    // forget hits that are too old to show as floating numbers
    while (this.hits.length && this.elapsed - this.hits[0].time > HIT_MARK_SECONDS) this.hits.shift();
    const p = this.player,
      e = this.enemy;
    for (let i = this.debris.length - 1; i >= 0; i--) {
      let d = this.debris[i];
      d.time -= dt;
      if (d.time <= 0 || d.body.translation().y < -5) {
        d.mesh.removeFromParent();
        this.world.removeRigidBody(d.body);
        this.debris.splice(i, 1);
      } else {
        const a = d.body.translation(),
          q = d.body.rotation();
        d.mesh.position.set(a.x, a.y, a.z);
        d.mesh.quaternion.set(q.x, q.y, q.z, q.w);
      }
    }
    p.sync();
    e.sync();
    if (p.core.hp <= 0 || e.core.hp <= 0 || this.time <= 0)
      this.result = resultFor(p.core.hp, e.core.hp, p.remaining, e.remaining);
  }
  dispose() {
    this.terrain.dispose();
    this.scene.clear();
    this.events.free();
    this.world.free();
  }
}
