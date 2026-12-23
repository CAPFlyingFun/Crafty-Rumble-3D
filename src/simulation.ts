import * as R from "@dimforge/rapier3d-compat";
import * as T from "three";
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
  BASE_ENERGY,
  adjacent,
  cellScale,
  scaleHp,
  partStats,
  ramPicks,
  isMotor, // ── parts ──
  isBattery, // ── parts ──
  isCockpit, // v0.1.24
  partVolume, // v0.1.27
} from "./catalog";
import { createPart, rotQuat, TOOLS, WHEELS } from "./parts";
import { addPegs, fitMachine } from "./snug";
import { ARENA_HALF, Terrain, seed } from "./terrain";
// ── env: experimental hills arena (opt-in in Settings; flat arena otherwise) ──
import { createTerrain } from "./environment/hills";
// ── end env ──
import { partCollider, partColliders, partOutline, collisionDebug, HIT_INSET, type WearShape } from "./collision";
import { wearStep, WEAR_STEPS } from "./fx/wearFx";
import {
  afterDefense,
  crashDamage,
  toolStats,
  CRASH_FORCE_THRESHOLD,
  HIT_MARK_SECONDS,
  CRASH_HP_SHARE,
  TOOL_BOND_SHARE,
  TOOL_CRASH_BOND_FACTOR,
  RAMMER_SHARE,
  RAM_CRASH_BONUS,
  RAM_KNOCKBACK,
  isTool,
  type HitMark,
  lightBonus,
  MAX_PROJECTILES,
  MAX_LAUNCH,
  SLAM_DAMAGE,
  SLAM_MIN_SPEED,
  SLAM_BOND_FACTOR,
  WEAR_BACK,
  JOINT_FLOOR,
  WEAPON_GUARD,
  MOUNT_SHOCK,
  bigPunch,
  BLADE_DPS,
  BLADE_GRACE,
  BLADE_BITE,
} from "./combat";
// ── weapons: weapon behaviours + effect events (v0.1.11) ──
import { WEAPONS, type WeaponFx } from "./weapons/defs";
import { pushFx, type FxEvent } from "./fx/events";
import { hitLuck, luck } from "./weapons/luck";
// ── end weapons ──
import { think } from "./ai";
import { toughness, wearSplit, jointGlue, materialOf } from "./materials";
/**
 * v0.1.24: a contact only counts when the parts REALLY touch. Rapier also reports "about to touch" points a
 * little apart (its prediction distance); counting those made hits land with a visible gap.
 * v0.1.27: "touch" is measured on the MODELS you see. Each hitbox sits HIT_INSET inside its model, so two
 * models meet when their hitboxes are still 2 × HIT_INSET apart. (v0.1.24 used 0.002, and the physics engine
 * holds pressing shapes further apart than that, so most real hits were thrown away and fights ran to time-up.)
 */
const TOUCH_DIST = 2 * HIT_INSET;
function touchingNow(man: R.TempContactManifold) {
  for (let i = 0; i < man.numContacts(); i++) if (man.contactDist(i) <= TOUCH_DIST) return true;
  return false;
}

/** v0.1.27: both machines out of energy for this long → the fight is decided on HP. */
export const FLAT_SECONDS = 2.5;
/** v0.1.30: faster than this is a physics glitch, not driving (boost ≈ 7, the biggest flipper launch ≈ 9). */
const MAX_SPEED = 11,
  MAX_SPIN = 14;
/** v0.1.27: each machine's motors run up to this much stronger or weaker in a match. */
const MOTOR_LUCK = 0.05;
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
  /** The part's 3D model. Chassis parts sit inside Rover.chassis; wheels sit inside their own `holder`. */
  mesh: T.Group;
  collider: R.Collider;
  /** lead (v0.1.12): a weapon's other pieces (each toothpick / prong has its own shape). */
  pieces?: R.Collider[];
  /** v0.1.24: the wear step its hitbox was last built for (0 = new). The hitbox shrinks with the model. */
  wearStep?: number;
  outline: T.LineSegments;
  active: boolean;
  /** Round wheels only (cap, tire): the wheel's own physics body, the hinge joining it to the chassis… */
  wheelBody?: R.RigidBody;
  joint?: R.RevoluteImpulseJoint;
  /** …and the group that holds its mesh + outline and follows the wheel body every frame. */
  holder?: T.Group;
  /** Weapons (v0.1.11): seconds since this weapon last landed a hit (drives the stapler / flipper swing). */
  swing?: number;
  /** Weapons (v0.1.11): a beam's own wobble phase (picked by luck, so two beams never sweep in step). */
  phase?: number;
  /**
   * Joints (v0.1.20): how well this part is still held on, 0..1 = its STRONGEST unbroken joint's
   * strength left (it falls off when every joint path to the core is gone). The view can show a loose
   * part wobbling or cracking at its seam. The core is always 1.
   */
  jointHealth?: number;
}
// ── weapons: things in flight and beams (v0.1.11) ──
/** A projectile (rubber band) in flight. Simple custom motion: no physics body, a ray each step. */
export interface Projectile {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  /** seconds left before it drops out of the air */
  life: number;
  gravity: number;
  atk: number;
  owner: Rover;
  target: Rover;
  style: WeaponFx;
}
/** A beam drawn this step (magnifier): from the lens to where it stops. `hit` = it touched the rival. */
export interface Beam {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  z: number;
  hit: boolean;
}
// ── end weapons ──
interface Debris {
  body: R.RigidBody;
  mesh: T.Group;
  time: number;
  /** Destroyed parts (HP 0) crumble: they shrink away over BREAK_TIME s instead of lying around. */
  shrink?: number;
  scale?: T.Vector3;
  /** v0.1.24: the part's own turn on the machine (rotation / rival facing), kept while it falls */
  turn?: T.Quaternion;
}
/** How long a destroyed part takes to crumble away. */
const BREAK_TIME = 0.45;
/** Damage colour: a part fills in with this red as it loses HP (Craft Clash style), full red just before it breaks. */
const HURT_RED = new T.Color(0xff2414);
/**
 * Tint one part by how hurt it is: 0 = its normal colours, 1 = almost solid red, glowing a little.
 * The part's materials are cloned the first time (they are shared between parts), and the original
 * colours are kept in userData so the tint is always measured from them.
 */
export function tintPart(mesh: T.Object3D, hurt: number) {
  const f = Math.max(0, Math.min(1, hurt));
  mesh.traverse((o) => {
    if (!(o instanceof T.Mesh) || !(o.material instanceof T.MeshStandardMaterial)) return;
    if (!o.userData.base) {
      o.material = o.material.clone();
      o.userData.base = o.material.color.clone();
    }
    const m = o.material as T.MeshStandardMaterial;
    m.color.copy(o.userData.base as T.Color).lerp(HURT_RED, f * 0.85);
    m.emissive.copy(HURT_RED).multiplyScalar(f * f * 0.35);
  });
}
type V3 = { x: number; y: number; z: number };

/* ───────────── driving numbers (tune here) ───────────── */
/** Defaults for the optional part stats (catalog.ts may add power / grip / topSpeed to parts). */
const DEFAULT_POWER = 30;
const DEFAULT_GRIP: Partial<Record<PartId, number>> = {
  cap: 0.9,
  tire: 1.2,
  track: 1.4,
};
const DEFAULT_TOP_SPEED: Partial<Record<PartId, number>> = {
  cap: 3.1,
  tire: 3.4,
  track: 2.6,
};
/** Boost multiplies the target speed by this. */
const BOOST_SPEED = 1.6;
/** How much wheel torque one point of motor Power gives (shared by all driven wheels). */
/** Tool spin: full turns per second for each point of ATK (Joshua: one third — ATK 3 → 1 turn/s). */
const SPIN_TURNS_PER_ATK = 1 / 3; // ATK 3 = 1 turn/s, ATK 30 = 10, ATK 120 = 40
const TORQUE_PER_POWER = 0.2;
/** Traction assist (see drive()): a wheel spinning this much faster (m/s) than the machine counts as slipping… */
const SLIP_SPEED = 0.6,
  /** …and this share of its push is given to the chassis directly. */
  TRACTION_ASSIST = 1;
/** Wheel bodies use this density multiplier (a bit heavier than other parts so the hinge stays stiff). */
const WHEEL_DENSITY = 10;
/** lead (v0.1.12): closing speed (m/s) the two machines need for a contact to count as a crash. */
const CRASH_MIN_CLOSING = 0.35;
/** lead (v0.1.12): extra ray reach (cells) past a weapon's tip, so touching counts as a hit. */
/** v0.1.21: a toothpick ram scratches the dirt at most this often (s), wearing this much HP each time */
const PICK_DIG_EVERY = 0.35,
  /** a pick tip this close above the ground (m) scratches it */
  PICK_DIG_NEAR = 0.04,
  PICK_DIG_WEAR = 0.15;
const RAY_SLACK = 0.12;
/** Self-righting: start when tipped more than this angle (radians, ~60°) for longer than RIGHT_DELAY s. */
const TIP_ANGLE = Math.PI / 3,
  RIGHT_DELAY = 1,
  RIGHT_DONE = Math.PI / 7, // stop helping once back within ~25° of upright
  TIP_SLANT = 0.75; // (~43°) below this the wheels can usually still push
/** v0.1.30: driving but going nowhere for this long (s) = beached: scrape the dirt away (see plow). */
const BEACHED_AFTER = 0.8,
  BEACHED_MOVE = 0.35, // …within this distance (units)
  PLOW_EVERY = 0.2,
  PLOW_BITE = 0.025,
  NOSE_UP = 10;

/** Read an optional number field from a catalog part (Agent B adds these), or use a default. */
function stat(
  id: PartId,
  field: "power" | "grip" | "topSpeed",
  fallback: number,
): number {
  const v = (BY_ID[id] as unknown as Record<string, unknown>)[field];
  return typeof v === "number" ? v : fallback;
}

/**
 * One machine in battle.
 *
 * How it's built (v0.1.7 "real driving"):
 *  - `body` is the CHASSIS: one rigid body holding the collision shapes of every part except round wheels.
 *  - Every round wheel (cap, tire) is its OWN rigid body, joined to the chassis by a hinge
 *    ("revolute joint") whose axle points along z (sideways, into the screen).
 *  - The hinge has a MOTOR. Driving = asking the motor to spin the wheels. The tires grip the ground
 *    with friction, and that friction pushes the whole machine. We never shove the chassis directly.
 *  - Tracks stay part of the chassis (with high friction) to keep things simple.
 *  - Everything only moves in x/y and only turns around z (side-view game): the chassis is locked
 *    that way, and the hinges keep the wheels in the same plane.
 */
/** A bolt-on connection between two touching parts (v0.1.7). */
interface Bond {
  a: Live;
  b: Live;
  /** strength left; snaps at 0 */
  hp: number;
  max: number;
}
/**
 * Collision groups (Rapier: membership bits << 16 | filter bits). Broken-off parts (debris) still land on
 * the ground and bump each other, but pass through the machines, so a loose piece can never wedge
 * itself between the two fighters and freeze the battle.
 */
const MACHINE_GROUPS = (0x0004 << 16) | 0xfffd,
  DEBRIS_GROUPS = (0x0002 << 16) | 0xfffb;

export class Rover {
  /** Upgrade levels of this machine's parts (tool spin speed follows ATK). */
  levels: Partial<Record<PartId, number>> = {};
  /** Seconds since this machine's weapon last hit the enemy's weapon (a clash). The AI reads it. */
  clashAge = 99;
  root = new T.Group();
  /** Follows the chassis body; chassis part meshes are placed inside it at their spot on the machine. */
  chassis = new T.Group();
  parts: Live[] = [];
  body: R.RigidBody;
/**
   * v0.1.27: how strong this machine's motors feel in this match (1 ± MOTOR_LUCK). Two identical machines shoving
   * nose to nose are a perfect deadlock, and tiny rounding errors in the physics always tipped it the same way
   * (toward the player's wall). No two toy motors are exactly alike, so now it can go either way.
   */
  form = 1;
  /** v0.1.30: which way it is trying to drive right now (−1…1), and how long it has been beached. */
  command = 0;
  beached = 0;
  beachedAt = 0;
  /** Has been on its nose, tail or roof for a moment. */
  get isTipped() {
    return this.tipped > 0.3 || this.righting;
  }
  /** v0.1.28: where the arena's end walls (the bulldozers' blades) are now, for the AI. */
  wallHalf = ARENA_HALF;
  /**
   * v0.1.28: how long this machine is, nose to tail, weapon tips included. Measured as if it stood on its
   * wheels, so a machine that got tipped onto its nose still keeps enough room between the blades to come down.
   */
  length() {
    let lo = Infinity, hi = -Infinity;
    for (const p of this.active) {
      const x = p.cell.x * CELL, s = cellScale(p.cell), r = (WHEELS[p.cell.id]?.radius ?? 0.5) * CELL * s;
      lo = Math.min(lo, x - r);
      hi = Math.max(hi, x + r);
      // the weapon's tip (long-range weapons' rays go on for metres: only count the part itself)
      if (isTool(p.cell.id)) hi = Math.max(hi, x + Math.min(1.7, Math.max(0.5, ...(TOOLS[p.cell.id]?.rays.map((q) => q.from[0] + q.length) ?? [0]))) * CELL * s);
    }
    return lo < hi ? hi - lo : 0;
  }
  energy = 100;
  maxEnergy = 100;
  facing: number;
  spin = 0;
  toolActive = false;
  totalHP = 0;
  lastDir = 0;
  /** How long the machine has been tipped over (seconds), and whether it is currently self-righting. */
  tipped = 0;
  righting = false;
  // ── weapons: sticky tape (v0.1.11) — seconds left gummed up, and the drive share it keeps meanwhile ──
  sticky = 0;
  stickyFactor = 1;
  stickyWeapon = 1;
  /** Flipper: seconds since this machine was flung (0 = not flying), and the fastest it fell meanwhile. */
  flung = 0;
  fall = 0;
  // ── end weapons ──
  constructor(
    public world: R.World,
    cells: Cell[],
    x: number,
    face: number,
    levels: Partial<Record<PartId, number>> = {},
  ) {
    this.facing = face;
    this.levels = levels;
    // ── parts: big wheels / low wheels must not spawn inside the floor. Lift the machine so its
    // lowest wheel rim starts at least 0.1 above the ground (the normal 1.05 is plenty for most builds).
    const lowest = Math.min(
      0,
      // (v0.1.21: a resized part reaches lower by its scale — a 2× wheel's rim sits twice as far down)
      ...cells.map((c) => (c.y - (WHEELS[c.id]?.radius ?? (c.id === "tread_l" ? 0.8 : 0.62)) * cellScale(c)) * CELL),
    );
    const spawnY = Math.max(1.05, -lowest + 0.1);
    // ── end parts ──
    this.body = world.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setTranslation(x, spawnY, 0)
        .enabledTranslations(true, true, false) // no sliding in z
        .enabledRotations(false, false, true) // only turn around z
        .setLinearDamping(0.1)
        .setAngularDamping(0.6)
        .setCcdEnabled(true),
    );
    this.root.add(this.chassis);
    const fits = fitMachine(cells, face); // v0.1.27: small parts sit snug against their neighbour
    for (const [i, cell] of copyCells(cells).entries()) {
      // v0.1.21 resize: size = this part's scale (1 = normal). A thicker part is sturdier: HP × s².
      // (Weight needs no extra code: the collider's density stays the same and its volume grows × s³.)
      const size = cellScale(cell),
        p = BY_ID[cell.id],
        max = p.hp * (1 + 0.22 * ((levels[p.id] || 1) - 1)) * scaleHp(size);
      const lvl = levels[p.id] || 1; // v0.1.21: the ram's look and shapes follow its level (1 pick per level)
      const mesh = createPart(cell.id, lvl);
      // v0.1.22 fix: MULTIPLY. The model already carries the grid scale (CELL); setting it to `size` made every
      // 1× part draw 1/CELL ≈ 1.8× too big (big wheels sinking into the ground, outlines smaller than the model).
      mesh.scale.multiplyScalar(size);
      // v0.1.24: the part's Rotate-tool turn, and the rival faces left (an extra 180° around Y)
      mesh.quaternion.copy(rotQuat(cell, face));
      const turnR = cell.r ?? 0;
      if (face < 0 && wheel(cell.id)) {
        // rival wheels get blue paint instead of red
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
      // The part's spot on the machine (mirrored in x for the rival), in physics units.
      const off = fits[i].offset;
      const at = {
        x: (cell.x + off[0]) * CELL * face,
        y: (cell.y + off[1]) * CELL,
        z: (cell.z + off[2]) * CELL,
      };
      if (WHEELS[cell.id]) {
        // ── round wheel: its own body + hinge to the chassis ──
        const grip = stat(cell.id, "grip", DEFAULT_GRIP[cell.id] ?? 1);
        // NOTE: the wheel body gets NO axis locks of its own. The hinge already holds it to the
        // (locked) chassis, and locking both bodies made the hinge solver blow up in Rapier.
        const wb = world.createRigidBody(
          R.RigidBodyDesc.dynamic()
            .setTranslation(x + at.x, spawnY + at.y, at.z)
            .setAngularDamping(0.05)
            .setCcdEnabled(true),
        );
        const col = world.createCollider(
          partCollider(cell.id, face, { x: 0, y: 0, z: 0 }, lvl, size, turnR)
            .setDensity(p.mass * WHEEL_DENSITY)
            .setFriction(grip) // wheel friction = the wheel's Grip stat
            .setRestitution(p.bounce ?? 0.05), // ── parts: bouncy parts
          wb,
        );
        // Hinge: point `at` on the chassis is glued to the wheel's centre; the wheel may only spin around z.
        const joint = world.createImpulseJoint(
          R.JointData.revolute(at, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }),
          this.body,
          wb,
          true,
        ) as R.RevoluteImpulseJoint;
        joint.setContactsEnabled(false); // the wheel and its own chassis never bump each other
        const holder = new T.Group();
        holder.add(mesh);
        const outline = partOutline(cell.id, face, { x: 0, y: 0, z: 0 }, lvl, size, turnR);
        holder.add(outline);
        this.root.add(holder);
        this.parts.push({
          cell,
          hp: max,
          max,
          mesh,
          collider: col,
          outline,
          active: true,
          wheelBody: wb,
          joint,
          holder,
        });
      } else {
        // ── every other part (tracks included): a collision shape on the chassis body ──
        mesh.position.set(at.x, at.y, at.z);
        addPegs(mesh, fits[i], face);
        this.chassis.add(mesh);
        // lead (v0.1.12): weapons get one collider per piece; the first is the part's main collider
        const descs = partColliders(cell.id, face, at, lvl, size, turnR);
        const all = descs.map((d) => world.createCollider(
          d
            .setDensity((p.mass / partVolume(cell.id)) * 4) // v0.1.27: a small object's weight is packed in less space
            .setFriction(
              wheel(cell.id)
                ? stat(cell.id, "grip", DEFAULT_GRIP[cell.id] ?? 1.4)
                : 0.48,
            )
            .setRestitution(p.bounce ?? 0.08), // ── parts: springs bounce rammers back
          this.body,
        ));
        const col = all[0];
        const outline = partOutline(cell.id, face, at, lvl, size, turnR);
        this.chassis.add(outline);
        this.parts.push({
          cell,
          hp: max,
          max,
          mesh,
          collider: col,
          pieces: all.slice(1),
          outline,
          active: true,
        });
      }
      this.totalHP += max;
    }
    // energy = base + every battery's Energy stat (catalog.ts)
    this.maxEnergy =
      BASE_ENERGY +
      this.parts.reduce((sum, p) => sum + (BY_ID[p.cell.id].energyCap ?? 0), 0);
    this.energy = this.maxEnergy;
  }
  get core() {
    return this.parts.find((p) => isCockpit(p.cell.id))!; // v0.1.24: whichever cockpit this machine has
  }
  get x() {
    return this.body.translation().x;
  }
  get remaining() {
    return (
      this.parts.reduce((s, p) => s + (p.active ? p.hp : 0), 0) / this.totalHP
    );
  }
  get active() {
    return this.parts.filter((p) => p.active);
  }
  /** World position of a part. Wheels report their own body's centre; others are turned with the chassis. */
  position(p: Live): T.Vector3 {
    if (p.wheelBody) {
      const w = p.wheelBody.translation();
      return new T.Vector3(w.x, w.y, w.z);
    }
    const v = this.body.translation(),
      q = this.body.rotation();
    return new T.Vector3(
      p.mesh.position.x,
      p.mesh.position.y,
      p.mesh.position.z,
    )
      .applyQuaternion(new T.Quaternion(q.x, q.y, q.z, q.w))
      .add(new T.Vector3(v.x, v.y, v.z));
  }
  /** Chassis tilt around z in radians, -π..π (0 = upright, ±π = upside down). */
  angle() {
    const q = this.body.rotation();
    let a = 2 * Math.atan2(q.z, q.w);
    if (a > Math.PI) a -= 2 * Math.PI;
    if (a < -Math.PI) a += 2 * Math.PI;
    return a;
  }
  /** Whole machine mass: chassis + every wheel still attached. */
  mass() {
    return this.active.reduce(
      (m, p) => m + (p.wheelBody ? p.wheelBody.mass() : 0),
      this.body.mass(),
    );
  }
  /**
   * Apply this frame's controls. Driving works ONLY through the wheel motors.
   * (`_terrain` is unused on the flat arena; kept so callers don't change.)
   */
  drive(input: Input, dt: number, _terrain?: Terrain) {
    this.body.resetForces(true);
    this.body.resetTorques(true);
    const p = this.active,
      // ── parts: any energy store counts as a battery, any part with Power as a motor ──
      hasBattery = p.some((a) => isBattery(a.cell.id)),
      charged = hasBattery && this.energy > 0,
      // a motor runs while there is energy; a wind-up (selfPowered) motor runs on its own spring
      motors = p.filter(
        (a) => isMotor(a.cell.id) && (charged || BY_ID[a.cell.id].selfPowered),
      ),
      // ── end parts ──
      wheels = p.filter((a) => a.wheelBody),
      tracks = p.filter((a) => wheel(a.cell.id) && !a.wheelBody);
    this.toolActive = hasBattery && input.tool && this.energy > 0;
    // No motor, no battery, no energy or no wheels/tracks → no drive at all.
    const canDrive =
      motors.length > 0 && wheels.length + tracks.length > 0; // ── parts: `motors` already only holds running motors
    const drive = canDrive ? Math.max(-1, Math.min(1, input.drive)) : 0;
    const boost = drive !== 0 && input.boost;
    this.command = drive;
    // ── weapons: taped up? Wheels turn slower and push weaker until the tape wears off ──
    const gum = this.sticky > 0 ? this.stickyFactor : 1;
    this.sticky = Math.max(0, this.sticky - dt);
    // ── end weapons ──
    // Total motor Power, shared out between the driven wheels as a maximum torque each.
    const power = motors.reduce(
      (s, m) => s + stat(m.cell.id, "power", DEFAULT_POWER),
      0,
    );
    const torque = wheels.length
      ? (power * TORQUE_PER_POWER * gum * this.form) / wheels.length
      : 0;
    for (const w of wheels) {
      // a resized wheel rolls on its real (scaled) radius: same motor torque, so a 2× wheel pushes with
      // half the force at its rim but climbs over bumps twice as tall — real physics, no extra rule
      const r = WHEELS[w.cell.id]!.radius * CELL * cellScale(w.cell);
      const top =
        stat(w.cell.id, "topSpeed", DEFAULT_TOP_SPEED[w.cell.id] ?? 3) *
        (boost ? BOOST_SPEED : 1) *
        gum;
      // Rolling to +x means turning clockwise seen from the camera (negative spin around z).
      // Wheel spin speed (radians/s) = ground speed / radius.
      const target = (-drive * top) / r;
      if (drive !== 0) {
        w.joint!.configureMotorVelocity(target, 30);
        w.joint!.setMotorMaxForce(torque);
        // Traction assist: with a stiff chassis on 4 hinged wheels, the physics engine often lets two
        // wheels carry all the weight while the others just spin in the air-thin gap above the ground.
        // A real car keeps all 4 tyres loaded, so when a driven wheel spins out (its rim moves much
        // faster than the machine), we add that wheel's push straight to the chassis instead.
        // Both machines get the same rule, so a head-on shove is decided by power and grip, not by luck.
        const rim = -w.wheelBody!.angvel().z * r,
          vx = this.body.linvel().x;
        if (
          Math.sign(rim - vx) === Math.sign(drive) &&
          Math.abs(rim - vx) > SLIP_SPEED &&
          // ── env: ground height for the hills arena (always 0 on the flat arena, as before) ──
          w.wheelBody!.translation().y < (_terrain?.assistHeight(w.wheelBody!.translation().x) ?? 0) + r + 0.05
        )
          this.body.addForce(
            {
              x: Math.sign(drive) * (torque / r) * TRACTION_ASSIST,
              y: 0,
              z: 0,
            },
            true,
          );
      } else if (canDrive) {
        // Not driving but powered: the motor gently holds the wheel still (a soft brake).
        w.joint!.configureMotorVelocity(0, 2);
        w.joint!.setMotorMaxForce(torque * 0.25);
      } else {
        // No power at all: wheels roll freely.
        w.joint!.configureMotorVelocity(0, 0);
        w.joint!.setMotorMaxForce(0);
      }
    }
    // Machines with only tracks (no round wheels) push with a force at the chassis, limited by grip.
    if (!wheels.length && tracks.length && drive !== 0) {
      const top =
        stat(tracks[0].cell.id, "topSpeed", 2.6) * (boost ? BOOST_SPEED : 1) * gum;
      const vx = this.body.linvel().x,
        push =
          Math.max(-1, Math.min(1, (drive * top - vx) * 2)) *
          power *
          TORQUE_PER_POWER *
          3;
      this.body.addForce({ x: push, y: 0, z: 0 }, true);
    }
    if (drive !== 0) this.lastDir = Math.sign(drive);
    // Self-righting: only after being tipped over (> ~60°) for more than ~1 second.
    const a = this.angle();
    // v0.1.30: once tipped, the clock keeps running until it's really back up. (It used to restart at every wobble
    // under 60°, so a machine propped at about 60° never righted itself.)
    if (Math.abs(a) > TIP_ANGLE) this.tipped += dt;
    else if (Math.abs(a) < RIGHT_DONE) this.tipped = 0;
    else if (this.tipped > 0) this.tipped += dt;
    if (this.tipped > RIGHT_DELAY) this.righting = true;
    // wedged at a slant on a slope, but its wheels can reach the ground: stop heaving and drive out of it
    const wedged = this.tipped > RIGHT_DELAY + 2 && Math.abs(a) < TIP_SLANT && Math.abs(this.body.angvel().z) < 0.3;
    if (wedged) this.tipped = 0;
    if (Math.abs(a) < RIGHT_DONE || wedged) this.righting = false;
    if (this.righting) {
      // Twist back toward upright (the shorter way round). It starts gentle and slowly gets stronger
      // the longer the machine stays stuck, plus a little damping so it doesn't overshoot.
      const dir = a > 0 ? -1 : 1,
        m = this.mass(),
        // v0.1.28: still on end after 3 s, jammed against the rival or a blade? Heave harder and harder.
        jam = 30 * Math.max(0, Math.min(1, (this.tipped - 3) / 3)),
        strength = 5 + 10 * Math.min(1, (this.tipped - RIGHT_DELAY) / 2) + jam,
        // past the halfway point gravity helps, so push softly and brake the spin harder (no overshoot)
        nearlyUp = Math.abs(a) < Math.PI / 2;
      const twist = nearlyUp
        ? dir * (1.5 + jam) - this.body.angvel().z * 3
        : dir * strength - this.body.angvel().z * 0.8;
      this.body.addTorque({ x: 0, y: 0, z: twist * m }, true);
    }
    // Energy: driving costs a little, boosting a lot more, a running tool a bit.
    // ── parts: thirsty engines burn their energyUse on top while driving (only when there is energy) ──
    const thirst = charged
      ? motors.reduce((s, m) => s + (BY_ID[m.cell.id].energyUse ?? 0), 0)
      : 0;
    this.energy = Math.max(
      0,
      this.energy -
        dt *
          (Math.abs(drive) * ((boost ? 1.15 : 0.34) + thirst) +
            (this.toolActive ? 0.25 : 0)),
    );
  }
  /** Copy physics positions onto the 3D models (called once per frame after the physics step). */
  sync(dt = STEP) {
    const p = this.body.translation(),
      q = this.body.rotation();
    this.chassis.position.set(p.x, p.y, p.z);
    this.chassis.quaternion.set(q.x, q.y, q.z, q.w);
    for (const part of this.active) {
      part.outline.visible = collisionDebug.show;
      if (part.wheelBody && part.holder) {
        // the wheel's group follows its own body — position AND real spin
        const w = part.wheelBody.translation(),
          r = part.wheelBody.rotation();
        part.holder.position.set(w.x, w.y, w.z);
        part.holder.quaternion.set(r.x, r.y, r.z, r.w);
      } else if (WEAPONS[part.cell.id]?.spin) {
        // Tools spin the whole battle: SPIN_TURNS_PER_ATK full turns per second for each point of ATK
        // (Joshua's rule: ATK 3 = 1 turn/s), so an upgraded tool visibly spins faster.
        // v0.1.11: which axis and which way comes from the weapon's spec (weapons/defs.ts):
        // drill & whisk turn around x (the flutes travel back toward the mount),
        // saw turns around z with its front edge running DOWN into whatever it cuts.
        const rotor = part.mesh.getObjectByName("rotor"),
          spin = WEAPONS[part.cell.id]!.spin!;
        if (rotor) {
          const atk = partStats(part.cell.id, this.levels[part.cell.id] || 1).atk,
            turn = Math.PI * 2 * atk * SPIN_TURNS_PER_ATK * dt * spin.sign;
          rotor.rotation[spin.axis] = (rotor.rotation[spin.axis] + turn) % (Math.PI * 2);
        }
      }
      // ── weapons: swinging weapons (v0.1.11) ──
      // The stapler's jaw and the flipper's paddle are an 'arm' that moves each time the weapon lands a hit.
      const arm = WEAPONS[part.cell.id]?.kind === "smash" || WEAPONS[part.cell.id]?.kind === "flipper"
        ? part.mesh.getObjectByName("arm")
        : undefined;
      if (arm) {
        part.swing = (part.swing ?? 9) + dt;
        const t = part.swing;
        if (WEAPONS[part.cell.id]!.kind === "smash")
          // stapler: rests open (jaw up), CHOMPS shut in 0.06 s, then slowly opens again for the next bite
          arm.rotation.z = t < 0.06 ? 0.38 * (1 - t / 0.06) : 0.38 * Math.min(1, (t - 0.06) / 0.9);
        else
          // flipper: rests flat, SNAPS up in 0.05 s, holds a moment, then lowers
          arm.rotation.z = t < 0.05 ? 0.9 * (t / 0.05) : t < 0.25 ? 0.9 : 0.9 * Math.max(0, 1 - (t - 0.25) / 0.35);
      }
      // ── end weapons ──
    }
  }
}
// ── weapons: aiming a lobbed projectile ──
/**
 * Launch angle (radians above level) for a projectile at `speed` with gravity `g` to land on a point
 * `dx` ahead (either way) and `dy` up. Uses the LOW arc (the faster, flatter one). Out of range → 45°.
 */
export function lobAngle(dx: number, dy: number, speed: number, g: number) {
  const x = Math.abs(dx),
    v2 = speed * speed,
    root = v2 * v2 - g * (g * x * x + 2 * dy * v2);
  if (root < 0 || x < 1e-3) return Math.PI / 4;
  return Math.atan((v2 - Math.sqrt(root)) / (g * x));
}
// ── end weapons ──
export class Match {
  world = new R.World({ x: 0, y: -9.81, z: 0 });
  terrain: Terrain;
  player!: Rover;
  enemy!: Rover;
  scene = new T.Group();
  debris: Debris[] = [];
  time = MATCH_SECONDS;
  elapsed = 0;
  result: null | "VICTORY" | "DEFEAT" | "DRAW" = null;
  /** Seconds since the result was decided. The world keeps moving a moment (parts falling) before the results screen. */
  finish = 0;
  /** Why the match ended, shown under the result title (e.g. "Cockpit destroyed"). */
  reason = "";
  /** Did each machine start the match with at least one weapon? (for the weapon rule) */
  armedAtStart = new Map<Rover, boolean>();
  /** lead (v0.1.12): whether each machine started with a battery (only those can suffer a power cut). */
  batteryAtStart = new Map<Rover, boolean>();
  lastHit = 0;
  input: Input = { drive: 0, tool: false, boost: false };
  auto = true;
  paused = false;
  dirtCooldown = 0;
  /** v0.1.21: seconds until each ram may scratch the dirt again */
  pickDig = new Map<Live, number>();
  damageEvents = 0;
  hitPoint = new T.Vector3();
  /** Which machine and part each collider belongs to (collider handle → owner). */
  owner = new Map<number, { rover: Rover; part: Live }>();
  /** Recent hits (newest last) for floating damage numbers; old ones drop off after HIT_MARK_SECONDS. */
  hits: HitMark[] = [];
  /** Seconds until each tool may land its next hit (tools hit in beats, not every frame). */
  toolTimers = new Map<Live, number>();
  /**
   * Bonds (v0.1.7): one for every pair of touching parts on a machine. Each bond has its own
   * strength (the weaker of the two parts' holding strength). Crash stress wears bonds down;
   * a part falls off only when no chain of unbroken bonds connects it to the core any more.
   */
  bonds = new Map<Rover, Bond[]>();
  /** Upgrade levels of each machine's parts (tool ATK grows with level). */
  levels = new Map<Rover, Partial<Record<PartId, number>>>();
  /** Collects the physics engine's "these two colliders pushed hard on each other" reports each step. */
  events = new R.EventQueue(true);
  // ── weapons: v0.1.11 ──
  /** Effect notes for the renderer (sparks, chips, dust…). The view empties this list every frame. */
  fx: FxEvent[] = [];
  /** Rubber bands (and future projectiles) in flight. */
  projectiles: Projectile[] = [];
  /** Beams being fired this step (magnifier), for drawing. Cleared at the start of every step. */
  beams: Beam[] = [];
  /** Style of the weapon whose hit is being applied right now (so damage() can tag its effect). */
  private fxStyle: WeaponFx | "crash" | undefined;
  /** v0.1.31: how much harder every blow lands in this match, for both sides (see bigPunch in combat.ts). */
  punch = 1;
  /** Step counter for the fair strike order (see tick). */
  private turn = 0;
  // ── end weapons ──
  constructor(
    cells: Cell[],
    levels: Partial<Record<PartId, number>>,
    enemyTier = 1,
    rivalCells?: Cell[],
    // ── ai: rival roster (src/rivals.ts) passes the rival's own part levels ──
    rivalLevelsIn?: Partial<Record<PartId, number>>,
    // ── end ai ──
    /** v0.1.30: which ground (src/arenas.ts): −1 = flat lawn, 0… = a hill map. */
    arena?: number,
  ) {
    this.world.timestep = STEP;
    this.terrain = createTerrain(this.world, arena); // ── env ──
    this.scene.add(this.terrain.group);
    // Rival grows step by step with your rank, so the next fight is always a bit harder but fair:
    //  tier 1 = starter (ram) · tier 2 = starter with every part at level 2 · tier 3 = swaps the ram for a drill
    //  · tier 4+ = drill machine with parts at level (tier − 2).
    const enemy = copyCells(rivalCells || STARTER).map((c) =>
        c.id === "ram" && enemyTier >= 3 ? { ...c, id: "drill" as const } : c,
      ),
      rivalLevel = enemyTier === 2 ? 2 : enemyTier >= 4 ? enemyTier - 2 : 1,
      rivalLevels: Partial<Record<PartId, number>> = {};
    if (rivalLevel > 1) for (const c of enemy) rivalLevels[c.id] = rivalLevel;
    // ── ai: an explicit rival level list (from the roster) replaces the tier levels ──
    if (rivalLevelsIn) {
      for (const k of Object.keys(rivalLevels)) delete rivalLevels[k as PartId];
      Object.assign(rivalLevels, rivalLevelsIn);
    }
    // ── end ai ──
    // v0.1.27: the physics engine solves machines in the order they were built, which gives the later one a
    // slightly stronger shove. A coin flip decides who is built first, so neither side always gets it.
    const you = () => (this.player = new Rover(this.world, cells, -4.6, 1, levels)),
      foe = () => (this.enemy = new Rover(this.world, enemy, 4.6, -1, rivalLevels));
    if (luck() < 0.5) (you(), foe());
    else (foe(), you());
    for (const rover of [this.player, this.enemy])
      for (const part of rover.parts)
        for (const c of [part.collider, ...(part.pieces ?? [])]) this.owner.set(c.handle, { rover, part });
    for (const r of [this.player, this.enemy]) r.form = 1 + (luck() * 2 - 1) * MOTOR_LUCK;
    this.levels.set(this.player, levels);
    this.levels.set(this.enemy, rivalLevels);
    this.punch = bigPunch(cells, enemy);
    // Crash damage: ask the physics engine to report contacts on every machine part whose force is
    // above the crash threshold (it then skips the gentle ones for us). The colliders themselves are
    // built by Rover; we only switch the reports on here.
    for (const { part } of this.owner.values())
      for (const c of [part.collider, ...(part.pieces ?? [])]) {
        c.setActiveEvents(R.ActiveEvents.CONTACT_FORCE_EVENTS);
        c.setContactForceEventThreshold(CRASH_FORCE_THRESHOLD);
        c.setCollisionGroups(MACHINE_GROUPS);
      }
    this.buildBonds(this.player);
    this.armedAtStart.set(this.player, this.weapons(this.player) > 0);
    this.armedAtStart.set(this.enemy, this.weapons(this.enemy) > 0);
    for (const r of [this.player, this.enemy]) this.batteryAtStart.set(r, r.active.some((x) => isBattery(x.cell.id)));
    this.buildBonds(this.enemy);
    this.scene.add(this.player.root, this.enemy.root);
    this.player.sync();
    this.enemy.sync();
  }
  detach(rover: Rover, part: Live) {
    if (!part.active) return;
    // ── weapons: a part coming off throws chips in its own colour ──
    {
      const at = rover.position(part);
      pushFx(this.fx, {
        kind: "break", x: at.x, y: at.y, z: at.z,
        dir: Math.sign(rover.x - (rover === this.player ? this.enemy : this.player).x) || 1,
        power: part.hp > 0 ? 0.5 : 1, color: BY_ID[part.cell.id].color,
      });
    }
    // ── end weapons ──
    if (part.wheelBody) {
      // A wheel is already its own body: just cut its hinge and let it roll away as debris.
      part.active = false;
      this.owner.delete(part.collider.handle);
      if (part.joint) this.world.removeImpulseJoint(part.joint, true);
      part.collider.setCollisionGroups(DEBRIS_GROUPS);
      part.joint = undefined;
      part.outline.removeFromParent();
      const holder = part.holder!;
      holder.removeFromParent();
      this.scene.add(holder);
      this.debris.push({ body: part.wheelBody, mesh: holder, time: 7 });
      return;
    }
    const pos = rover.position(part),
      q = rover.body.rotation(),
      v = rover.body.linvel();
    part.active = false;
    part.mesh.removeFromParent();
    part.outline.removeFromParent();
    for (const c of [part.collider, ...(part.pieces ?? [])]) {
      this.owner.delete(c.handle);
      this.world.removeCollider(c, true);
    }
    part.pieces = [];
    const b = this.world.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setTranslation(pos.x, pos.y, pos.z)
        .setRotation(q)
        .setLinvel(
          v.x +
            (seed(this.damageEvents + part.cell.x * 13 + part.cell.z * 29) -
              0.5) *
              0.8,
          v.y + 1.1,
          (seed(this.damageEvents + part.cell.y * 17 + 40) - 0.5) * 0.8,
        )
        .setAngularDamping(0.25),
    );
    this.world.createCollider(
      // a broken-off part keeps its real (resized) shape
      partCollider(part.cell.id, rover.facing, { x: 0, y: 0, z: 0 }, (this.levels.get(rover) || {})[part.cell.id] || 1, cellScale(part.cell), part.cell.r ?? 0)
        .setDensity(0.4)
        .setRestitution(0.2)
        .setCollisionGroups(DEBRIS_GROUPS),
      b,
    );
    /* debris keeps its real shape too */ this.scene.add(part.mesh);
    // v0.1.24: remember the part's own turn (Rotate tool / rival facing) so the falling model keeps it
    this.debris.push({ body: b, mesh: part.mesh, time: 7, turn: part.mesh.quaternion.clone() });
    // Anything that was only held on through this part (e.g. its wheels) is dropped by dropLoose(),
    // which damage() and stress() call right after a detach.
  }
  /** Make a bond between every two parts that touch face to face. Strength = the weaker part's hold (with upgrades). */
  buildBonds(rover: Rover) {
    const lv = this.levels.get(rover) || {},
      hold = (part: Live) =>
        partStats(part.cell.id, lv[part.cell.id] || 1).hold,
      list: Bond[] = [];
    for (let i = 0; i < rover.parts.length; i++)
      for (let j = i + 1; j < rover.parts.length; j++) {
        const a = rover.parts[i],
          b = rover.parts[j];
        if (!adjacent(a.cell, b.cell)) continue;
        // a weapon's mount is as strong as the weapon itself; any other bond = the weaker part
        let max = isTool(a.cell.id)
          ? hold(a)
          : isTool(b.cell.id)
            ? hold(b)
            : Math.min(hold(a), hold(b));
        // ── parts: rubber-band bundles tie the bonds around them tighter. A band boosts every bond that
        // touches it or touches one of its neighbours (bonuses from several bands add up, max +100%).
        let bonus = 0;
        for (const band of rover.parts) {
          const bb = BY_ID[band.cell.id].bondBonus;
          if (!bb) continue;
          if (
            band === a ||
            band === b ||
            adjacent(band.cell, a.cell) ||
            adjacent(band.cell, b.cell)
          )
            bonus += bb;
        }
        max *= 1 + Math.min(1, bonus);
        // ── end parts ──
        // ── joints (v0.1.20): real materials. The joint is only as good as the WEAKER material's
        // grip (materials.ts glue): steel and wood hold well, sugar/cardboard/foam hold poorly. ──
        max *= jointGlue(a.cell.id, b.cell.id);
        list.push({ a, b, hp: max, max });
      }
    this.bonds.set(rover, list);
    this.updateJointHealth(rover);
  }
  /**
   * Joints (v0.1.20): refresh every part's `jointHealth` (its strongest unbroken joint, 0..1).
   * A machine has at most ~40 joints, so a full pass is cheap; it only runs when something changes.
   */
  updateJointHealth(rover: Rover) {
    const best = new Map<Live, number>();
    for (const k of this.bonds.get(rover) || []) {
      if (!(k.hp > 0 && k.a.active && k.b.active)) continue;
      const f = k.hp / k.max;
      for (const p of [k.a, k.b]) best.set(p, Math.max(best.get(p) ?? 0, f));
    }
    for (const p of rover.parts) p.jointHealth = p === rover.core ? 1 : p.active ? (best.get(p) ?? 0) : 0;
  }
  /**
   * Joints (v0.1.20): a hurt part can't grip as hard. Cap each of its joints at
   * JOINT_FLOOR + (1 − JOINT_FLOOR) × (its health). Never snaps a joint by itself (floor > 0).
   */
  weakenJoints(rover: Rover, part: Live) {
    const grip = JOINT_FLOOR + (1 - JOINT_FLOOR) * (part.hp / part.max);
    for (const k of this.bondsOf(rover, part)) k.hp = Math.min(k.hp, k.max * grip);
  }
  /** Unbroken bonds of one part (to parts still on the machine). */
  bondsOf(rover: Rover, part: Live) {
    return (this.bonds.get(rover) || []).filter(
      (k) =>
        k.hp > 0 && k.a.active && k.b.active && (k.a === part || k.b === part),
    );
  }
  /** Every part still connected to the core through unbroken bonds. */
  attached(rover: Rover) {
    const ok = new Set<Live>([rover.core]),
      todo = [rover.core],
      live = (this.bonds.get(rover) || []).filter(
        (k) => k.hp > 0 && k.a.active && k.b.active,
      );
    while (todo.length) {
      const p = todo.pop()!;
      for (const k of live) {
        const other = k.a === p ? k.b : k.b === p ? k.a : null;
        if (other && !ok.has(other)) {
          ok.add(other);
          todo.push(other);
        }
      }
    }
    return ok;
  }
  /** Drop every part that lost its connection to the core. It keeps its HP and falls as solid debris. */
  dropLoose(rover: Rover) {
    if (!rover.core.active) return;
    const ok = this.attached(rover);
    for (const p of rover.active) if (!ok.has(p)) this.detach(rover, p);
    this.updateJointHealth(rover);
  }
  /**
   * Shake a part: `amount` of stress is shared between its unbroken bonds (more bonds = each takes less,
   * so a well-braced part holds on longer). A bond at 0 snaps; then loose parts fall off.
   */
  stress(rover: Rover, part: Live, amount: number) {
    if (!part.active || isCockpit(part.cell.id) || !(amount > 0)) return;
    const mine = this.bondsOf(rover, part);
    if (!mine.length) return;
    let snapped = false;
    for (const k of mine) {
      k.hp = Math.max(0, k.hp - amount / mine.length);
      if (k.hp === 0) snapped = true;
    }
    if (snapped) this.dropLoose(rover);
    else this.updateJointHealth(rover);
  }
  /**
   * Hurt one part. `dmg` is the raw damage; the part's defense blocks its share first
   * (e.g. soda-can armor blocks 30%). Returns the damage that really got through.
   */
  /**
   * v0.1.24 (Joshua: "as the weapons/objects fade, the collision should also adjust to the new vertices"):
   * when a part reaches a new wear step (fx/wearFx.ts draws it shorter / smaller / dented), rebuild its hitbox
   * the same way, so a frayed toothpick ram can't hit from where its tips USED to be. Only shapes that change
   * size do this (splinter tools, crumbling blocks, dented / holed faces); wheels keep their round disc.
   */
  /** Parts whose wear step may have changed; rebuilt at the start of the next tick (not while contacts are being read). */
  private wornQueue = new Map<Live, Rover>();
  private flushWear() {
    if (!this.wornQueue.size) return;
    // a fixed order (player then rival, in part order) keeps replays deterministic
    for (const rover of [this.player, this.enemy])
      for (const part of rover.parts) if (this.wornQueue.get(part) === rover) this.rewear(rover, part);
    this.wornQueue.clear();
  }
  rewear(rover: Rover, part: Live) {
    if (!part.active || part.wheelBody) return;
    const fails = materialOf(part.cell.id).fails;
    if (fails !== "splinter" && fails !== "crumble" && fails !== "dent" && fails !== "hole") return;
    const step = part.hp > 0 ? wearStep(1 - part.hp / part.max) : WEAR_STEPS;
    if (step === (part.wearStep ?? 0)) return;
    part.wearStep = step;
    const shape: WearShape = { fails, step, tool: isTool(part.cell.id) },
      at = part.mesh.position,
      lvl = (this.levels.get(rover) || {})[part.cell.id] || 1,
      size = cellScale(part.cell),
      turnR = part.cell.r ?? 0,
      old = [part.collider, ...(part.pieces ?? [])],
      first = old[0];
    // keep the old hitbox's feel: density, grip, bounce, groups and crash reports
    const density = first.density(), friction = first.friction(), bounce = first.restitution(),
      groups = first.collisionGroups(), events = first.activeEvents(), threshold = first.contactForceEventThreshold();
    const made = partColliders(part.cell.id, rover.facing, { x: at.x, y: at.y, z: at.z }, lvl, size, turnR, shape).map((d) =>
      this.world.createCollider(d.setDensity(density).setFriction(friction).setRestitution(bounce), rover.body));
    if (!made.length) return;
    for (const c of old) {
      this.owner.delete(c.handle);
      this.world.removeCollider(c, true);
    }
    for (const c of made) {
      c.setCollisionGroups(groups);
      c.setActiveEvents(events);
      c.setContactForceEventThreshold(threshold);
      this.owner.set(c.handle, { rover, part });
    }
    part.collider = made[0];
    part.pieces = made.slice(1);
    // the debug outline follows the new hitbox
    const outline = partOutline(part.cell.id, rover.facing, { x: at.x, y: at.y, z: at.z }, lvl, size, turnR, shape);
    const parent = part.outline.parent;
    part.outline.removeFromParent();
    part.outline.geometry.dispose();
    part.outline = outline;
    parent?.add(outline);
  }
  damage(
    rover: Rover,
    part: Live,
    dmg: number,
    bondStress = 0,
    clash = false,
    armorPierce = 0,
  ) {
    if (!part.active || !(dmg > 0)) return 0;
    // v0.1.31: big machines hit harder (both sides alike). Weapons feel less of it, so they don't snap at first touch.
    const punch = isTool(part.cell.id) ? Math.sqrt(this.punch) : this.punch;
    dmg *= punch;
    bondStress *= punch;
    const real = Math.min(part.hp, afterDefense(part.cell.id, dmg, armorPierce));
    part.hp = Math.max(0, part.hp - real);
    this.wornQueue.set(part, rover); // v0.1.24: its hitbox shrinks like its model (rebuilt next tick, never mid-contact)
    this.damageEvents++;
    this.lastHit = 0.14;
    this.hitPoint.copy(rover.position(part));
    // remember the hit for floating damage numbers
    this.hits.push({
      x: this.hitPoint.x,
      y: this.hitPoint.y,
      z: this.hitPoint.z,
      amount: real,
      time: this.elapsed,
      who: rover === this.player ? "player" : "enemy",
      clash,
    });
    // ── weapons: effect note (sparks / chips) for the renderer ──
    pushFx(this.fx, {
      kind: this.fxStyle === "crash" ? "crash" : clash ? "clash" : "hit",
      x: this.hitPoint.x, y: this.hitPoint.y, z: this.hitPoint.z,
      dir: Math.sign(rover.x - (rover === this.player ? this.enemy : this.player).x) || 1,
      power: real, color: BY_ID[part.cell.id].color, style: this.fxStyle,
    });
    // ── end weapons ──
    // fill the part in with red as it gets hurt
    tintPart(part.mesh, 1 - part.hp / part.max);
    if (part.hp === 0 && !isCockpit(part.cell.id)) {
      // destroyed: it breaks away (crumbling, see moveDebris), and anything only held on through it falls too
      this.detach(rover, part);
      const d = this.debris[this.debris.length - 1];
      if (d) {
        d.shrink = BREAK_TIME;
        d.scale = d.mesh.scale.clone(); // (x, y, z: a flat eraser stays flat while it crumbles)
        d.time = Math.min(d.time, BREAK_TIME);
      }
      this.dropLoose(rover);
    } else {
      // joints (v0.1.20): the hurt part's joints can't hold as hard any more
      this.weakenJoints(rover, part);
      if (bondStress > 0) this.stress(rover, part, bondStress);
      else this.updateJointHealth(rover);
    }
    return real;
  }

  /**
   * Weapon attacks (v0.1.7 rules, v0.1.11 weapon kinds).
   *
   * Ray weapons (melee / spin / smash / flipper): each weapon casts its damage rays (TOOLS in parts.ts)
   * forward from its real tip. Only a part that a ray actually touches takes damage. A ray that reaches
   * the ground first digs instead (drill, saw). A weapon lands one hit of ATK damage, then waits
   * 1 / hitsPerSec seconds before it can hit again. What a hit DOES besides damage (shove, launch, tape…)
   * comes from the weapon's spec in weapons/defs.ts.
   *
   * Projectile weapons fire a band every 1 / hitsPerSec s while switched on (moveProjectiles flies it).
   * Beam weapons hit the first rival part along a long straight line.
   */
  strike(attacker: Rover, target: Rover, dt: number) {
    // hit timers count down even while the tool is off, so a tool is ready the moment it touches
    // (weapons v0.1.11: a machine gummed up by tape reloads slower)
    const reload = attacker.sticky > 0 ? attacker.stickyWeapon : 1;
    for (const tool of attacker.parts) {
      const left = this.toolTimers.get(tool);
      if (left) this.toolTimers.set(tool, Math.max(0, left - dt * reload));
    }
    if (!attacker.toolActive) return;
    const q = attacker.body.rotation(),
      turn = new T.Quaternion(q.x, q.y, q.z, q.w),
      t = attacker.body.translation(),
      at = new T.Vector3(t.x, t.y, t.z);
    const forward = new T.Vector3(attacker.facing, 0, 0).applyQuaternion(turn);
    // The rays must never hit the attacker's own parts. Wheels may live on their own bodies, so
    // excluding the main body is not enough: also skip every collider whose owner is the attacker.
    const notMine = (c: R.Collider) =>
      this.owner.get(c.handle)?.rover !== attacker;
    /** Where a ray offset (cell units, for a machine facing +x) sits in the world, for this weapon part. */
    // v0.1.24: a rotated / resized weapon's points turn and grow with it (Rotate + Size tools)
    const worldPoint = (tool: Live, from: [number, number, number]) =>
      new T.Vector3(...from)
        .multiplyScalar(cellScale(tool.cell))
        .applyQuaternion(rotQuat(tool.cell, attacker.facing))
        .multiplyScalar(CELL)
        .add(tool.mesh.position)
        .applyQuaternion(turn)
        .add(at);
    /** Which way this weapon points in the world (its own +x after its rotation, then the machine's turn). */
    const aimOf = (tool: Live) => new T.Vector3(1, 0, 0).applyQuaternion(rotQuat(tool.cell, attacker.facing)).applyQuaternion(turn);
    for (const tool of attacker.active) {
      const spec = TOOLS[tool.cell.id],
        w = WEAPONS[tool.cell.id],
        stat = toolStats(
          tool.cell.id,
          this.levels.get(attacker)?.[tool.cell.id] || 1,
        );
      if (!stat.atk || !spec || !w) continue;
      const ready = !(this.toolTimers.get(tool)! > 0);

      // ── projectile (rubber-band shooter): fire one band when ready ──
      if (w.kind === "projectile") {
        if (ready && w.projectile && this.projectiles.length < MAX_PROJECTILES) {
          const muzzle = worldPoint(tool, spec.rays[0].from),
            p = w.projectile,
            g = 9.81 * p.gravity,
            aim = target.body.translation(),
            // lob: the low arc that lands a little above the rival's core, with ±0.08 rad of wobble
            angle = lobAngle(aim.x - muzzle.x, aim.y + 0.2 - muzzle.y, p.speed, g) + (hitLuck() - 1) * 0.8;
          this.projectiles.push({
            x: muzzle.x, y: muzzle.y, z: muzzle.z,
            vx: Math.cos(angle) * p.speed * Math.sign(aim.x - muzzle.x || attacker.facing),
            vy: Math.sin(angle) * p.speed,
            life: p.life, gravity: p.gravity, atk: stat.atk,
            owner: attacker, target, style: w.fx,
          });
          pushFx(this.fx, { kind: "shoot", x: muzzle.x, y: muzzle.y, z: muzzle.z, dir: Math.sign(forward.x) || 1, power: 0.6, color: BY_ID[tool.cell.id].color, style: w.fx });
          attacker.energy = Math.max(0, attacker.energy - stat.energyPerHit);
          this.toolTimers.set(tool, stat.interval);
          tool.swing = 0;
        }
        continue;
      }

      // ── beam (magnifier): one long ray from the lens; hits the first rival part in line ──
      if (w.kind === "beam") {
        const from = worldPoint(tool, spec.rays[0].from),
          len = w.beam ?? 3,
          // aim at the rival's core, wobbling up and down (sweep); never more than ~50° off our nose
          core = target.body.translation(),
          side = Math.sign(core.x - from.x) || attacker.facing,
          tilt = Math.max(-0.9, Math.min(0.9, Math.atan2(core.y - from.y, Math.abs(core.x - from.x)))) +
            (w.sweep ?? 0) * Math.sin(this.elapsed * 2.3 + (tool.phase ??= luck() * Math.PI * 2)),
          ray = new T.Vector3(Math.cos(tilt) * side, Math.sin(tilt), 0),
          hit = this.world.castRay(
            new R.Ray(from, ray), len, true,
            undefined, undefined, undefined, attacker.body,
            // the beam passes through loose debris; it stops at the rival or the ground
            (c: R.Collider) => notMine(c) && (this.owner.has(c.handle) || this.terrain.bodies.includes(c)),
          );
        const dist = hit ? hit.timeOfImpact : len,
          owner = hit && this.owner.get(hit.collider.handle),
          onTarget = !!owner && owner.rover === target && owner.part.active;
        this.beams.push({
          x1: from.x, y1: from.y, z: from.z,
          x2: from.x + ray.x * dist, y2: from.y + ray.y * dist,
          hit: onTarget,
        });
        if (onTarget && ready) {
          // heat beam: no rubbing, so no wear rule; weak materials still suffer more (v0.1.18)
          const clash = isTool(owner!.part.cell.id),
            amount = stat.atk * toughness(owner!.part.cell.id) * hitLuck();
          this.fxStyle = w.fx;
          this.damage(target, owner!.part, amount, amount * TOOL_BOND_SHARE, clash, w.armorPierce ?? 0);
          this.fxStyle = undefined;
          attacker.energy = Math.max(0, attacker.energy - stat.energyPerHit);
          this.toolTimers.set(tool, stat.interval);
        }
        continue;
      }

      // ── contact weapons: melee, spin, smash, flipper (v0.1.18: real contact, no damage rays) ──
      /** rival part → how many pieces of this weapon touch it (the fork lands one hit per prong) */
      const hitParts = this.toolContacts(tool, target);
      const picks = ramPicks(this.levels.get(attacker)?.[tool.cell.id] || 1);
      // digging still looks along the tool's first ray: a drill or saw pointed at the ground digs.
      // v0.1.21: toothpicks scratch the dirt too (weaker — see the ram branch further down)
      const picksDig = tool.cell.id === "ram";
      let ground: T.Vector3 | null = null;
      if (w.digs || picksDig) {
        const r = spec.rays[0],
          origin = worldPoint(tool, r.from),
          aim = aimOf(tool), // v0.1.24: a drill turned to point down digs straight down
          hit = this.world.castRay(new R.Ray(origin, aim), (r.length + RAY_SLACK) * CELL * cellScale(tool.cell), true,
            undefined, undefined, undefined, attacker.body, notMine);
        if (hit && !this.owner.get(hit.collider.handle) && this.terrain.bodies.includes(hit.collider) && !this.terrain.isWall(hit.collider))
          ground = origin.clone().addScaledVector(aim, hit.timeOfImpact);
      }
      if (picksDig && !ground) {
        // the lowest toothpick's tip (cell units, as drawn in parts.ts) dragging along the dirt or a bump
        const tip = worldPoint(tool, [0.74, picks >= 3 ? -0.2 : 0, 0]);
        if (tip.y < this.terrain.at(tip.x) + PICK_DIG_NEAR) ground = tip;
        // …or any toothpick shape physically pressing into the dirt (a bump in the way)
        else if (this.touchesDirt(tool)) ground = new T.Vector3(tip.x, this.terrain.at(tip.x), tip.z);
      }
      // Land a hit only when the tool is ready (its timer is 0). The ATK is shared between the parts it
      // touches, so a tool never does more than its ATK per hit — except a perRay weapon (fork),
      // where every prong that touches lands its own share.
      if (hitParts.size && ready) {
        this.fxStyle = w.fx;
        const bondShare = w.bondShare ?? TOOL_BOND_SHARE,
          hitsTool = w.kind === "spin" || w.kind === "melee";
        for (const [part, pieces] of hitParts) {
          // v0.1.21: every toothpick of a ram is its own piece and lands its own 5 ATK — a rival part
          // touched by 2 of your 6 picks takes 2/6 of the ram's ATK (the mount touching counts as one)
          const share = tool.cell.id === "ram" ? Math.min(pieces, picks) / picks
              : w.perRay ? Math.min(pieces, spec.rays.length) : 1 / hitParts.size,
            raw = stat.atk * share * lightBonus(part.cell.id, w.lightBonus) * hitLuck(),
            // grinding / stabbing tools: the softer material wears. Smash and flip are impacts: no wear.
            split = hitsTool ? wearSplit(tool.cell.id, part.cell.id) : { target: 1, tool: 0 },
            guard = isTool(part.cell.id) ? WEAPON_GUARD : 1,
            onTarget = raw * split.target * toughness(part.cell.id) * guard,
            onTool = raw * split.tool * WEAR_BACK * toughness(tool.cell.id) * WEAPON_GUARD;
          const armed = isTool(part.cell.id);
          if (armed) attacker.clashAge = 0; // tells the AI it's stuck blade-to-blade
          if (onTarget > 0.05) this.damage(target, part, onTarget, onTarget * bondShare, armed, w.armorPierce ?? 0);
          // v0.1.27: the blow carries through a weapon into the block holding it
          if (armed) {
            const mount = this.mountOf(target, part);
            if (mount) this.damage(target, mount, raw * MOUNT_SHOCK, raw * MOUNT_SHOCK * TOOL_BOND_SHARE);
          }
          // the toothpick frays: a blocked grind wears the attacker's own tool
          if (onTool > 0.05 && tool.active) this.damage(attacker, tool, onTool, 0, true);
        }
        this.fxStyle = undefined;
        attacker.energy = Math.max(0, attacker.energy - stat.energyPerHit);
        this.toolTimers.set(tool, stat.interval);
        tool.swing = 0; // stapler chomp / flipper snap animation (Rover.sync)
        const push = Math.sign(target.x - attacker.x) || attacker.facing;
        // shove (battering ram 3.2, stapler 5.5, flipper 1.5): the target is pushed back, the attacker a little the other way
        if (w.knockback) {
          target.body.applyImpulse(
            { x: push * w.knockback, y: w.knockback * 0.15, z: 0 },
            true,
          );
          attacker.body.applyImpulse(
            { x: -push * w.knockback * 0.3, y: 0, z: 0 },
            true,
          );
        }
        // flipper: throw the rival up and tip it over backwards (away from us)
        if (w.launch) this.launch(target, push, w.launch.up, w.launch.spin);
        // tape: gum up the rival's wheels for a while
        if (w.sticky) {
          target.sticky = Math.max(target.sticky, w.sticky.seconds);
          target.stickyFactor = w.sticky.factor;
          target.stickyWeapon = w.sticky.weapon;
        }
      }
      if (ground && picksDig && !w.digs && (this.pickDig.get(tool) ?? 0) <= 0) {
        // v0.1.21 toothpicks chip the dirt: a much smaller bite than a drill (drill 0.04 every 0.13 s;
        // picks 0.012–0.03 every 0.35 s, more picks = a wider scratch), and birch on soil wears the
        // picks a little (0.15 HP a scratch → the stubs slowly get shorter, see fx/wearFx.ts)
        this.terrain.carve(ground.x, 0.01 + 0.002 * picks);
        this.pickDig.set(tool, PICK_DIG_EVERY);
        if (tool.active) tool.hp = Math.max(1, tool.hp - PICK_DIG_WEAR);
        attacker.energy = Math.max(0, attacker.energy - 0.15);
        pushFx(this.fx, { kind: "dig", x: ground.x, y: ground.y, z: ground.z, dir: Math.sign(forward.x) || 1, power: 0.35, color: 0x8a6a45 });
      }
      if (ground && w.digs && this.dirtCooldown <= 0) {
        this.terrain.carve(ground.x);
        this.dirtCooldown = 0.13;
        attacker.energy = Math.max(0, attacker.energy - 0.5);
        pushFx(this.fx, { kind: "dig", x: ground.x, y: ground.y, z: ground.z, dir: Math.sign(forward.x) || 1, power: 0.7, color: 0x8a6a45 });
      }
    }
  }
  /**
   * Flipper launch (v0.1.11): give the whole machine (chassis AND every wheel) an upward speed and a spin
   * that tips it over away from the flipper. Uses speeds, not forces, so heavy and light machines fly alike;
   * capped by MAX_LAUNCH. Landing hard afterwards can cause crash damage, and a machine left on its back
   * self-rights after ~1 s (the existing rule).
   */
  launch(target: Rover, push: number, up: number, spin: number) {
    const lift = Math.min(MAX_LAUNCH, up);
    const bodies = [target.body, ...target.active.flatMap((p) => (p.wheelBody ? [p.wheelBody] : []))];
    for (const b of bodies) {
      const v = b.linvel();
      b.setLinvel({ x: v.x + push * lift * 0.25, y: Math.max(v.y, 0) + lift, z: v.z }, true);
    }
    const w = target.body.angvel();
    // seen from the camera: a rival to our right (push +1) tips clockwise (negative z spin)
    target.body.setAngvel({ x: w.x, y: w.y, z: w.z - push * spin }, true);
    target.flung = 1e-3; // start watching for the landing (see slams)
    target.fall = 0;
    const p = target.body.translation();
    pushFx(this.fx, { kind: "launch", x: p.x - push * 0.4, y: p.y - 0.3, z: p.z, dir: push, power: 1, color: 0x7fbf5a, style: "spring" });
  }
  /**
   * Flipper landings (v0.1.11): a flung machine is watched until it comes down. When it lands
   * (falling fast, then suddenly stopped), the part lowest to the ground takes slam damage — on its
   * back, that's whatever is on top (battery, motor…). Wheels are skipped: they're built to land.
   */
  slams(dt: number) {
    for (const r of [this.player, this.enemy]) {
      if (!r.flung) continue;
      r.flung += dt;
      const vy = r.body.linvel().y;
      r.fall = Math.max(r.fall, -vy);
      const landed = r.flung > 0.2 && r.fall > SLAM_MIN_SPEED && vy > -0.4;
      if (landed) {
        let low: Live | undefined,
          lowY = Infinity;
        for (const p of r.active) {
          if (wheel(p.cell.id)) continue;
          const y = r.position(p).y;
          if (y < lowY) {
            lowY = y;
            low = p;
          }
        }
        const dmg = SLAM_DAMAGE * (r.fall - SLAM_MIN_SPEED);
        if (low && dmg > 0) {
          this.fxStyle = "crash";
          this.damage(r, low, dmg * hitLuck(), dmg * SLAM_BOND_FACTOR);
          this.fxStyle = undefined;
        }
      }
      // lead (v0.1.11): a soft landing (barely fell) also ends the watch, with no slam
      const soft = r.flung > 0.5 && r.fall <= SLAM_MIN_SPEED && vy > -0.4;
      if (landed || soft || r.flung > 3) r.flung = 0;
    }
  }
  /**
   * Fly every projectile one step (v0.1.11). No physics bodies: each band moves in a straight line
   * this step (plus a little gravity) and a ray along that line finds the first thing it meets —
   * a rival part (damage, the weapon-clash rule applies) or the ground (it drops). Debris is ignored.
   */
  moveProjectiles(dt: number) {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const b = this.projectiles[i];
      b.life -= dt;
      b.vy -= 9.81 * b.gravity * dt;
      const dx = b.vx * dt,
        dy = b.vy * dt,
        len = Math.hypot(dx, dy);
      let done = b.life <= 0;
      if (!done && len > 0) {
        const hit = this.world.castRay(
          new R.Ray({ x: b.x, y: b.y, z: b.z }, { x: dx / len, y: dy / len, z: 0 }),
          len, true, undefined, undefined, undefined, undefined,
          (c: R.Collider) => {
            const o = this.owner.get(c.handle);
            return o ? o.rover !== b.owner : this.terrain.bodies.includes(c);
          },
        );
        if (hit) {
          const owner = this.owner.get(hit.collider.handle),
            hx = b.x + (dx / len) * hit.timeOfImpact,
            hy = b.y + (dy / len) * hit.timeOfImpact;
          if (owner && owner.rover === b.target && owner.part.active) {
            // a band is an impact: weak materials take more (v0.1.18 materials; no clash rule)
            const clash = isTool(owner.part.cell.id),
              amount = b.atk * toughness(owner.part.cell.id) * hitLuck();
            this.fxStyle = b.style;
            this.damage(b.target, owner.part, amount, amount * TOOL_BOND_SHARE, clash);
            this.fxStyle = undefined;
            // a little sting of a shove
            b.target.body.applyImpulse({ x: Math.sign(b.vx) * 0.5, y: 0, z: 0 }, true);
          } else pushFx(this.fx, { kind: "splat", x: hx, y: hy, z: b.z, dir: Math.sign(b.vx) || 1, power: 0.5, color: 0x8a6a45, style: b.style });
          done = true;
        } else {
          b.x += dx;
          b.y += dy;
        }
      }
      if (done) this.projectiles.splice(i, 1);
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
    const found: {
      a: { rover: Rover; part: Live };
      b: { rover: Rover; part: Live };
      force: number;
    }[] = [];
    this.events.drainContactForceEvents((e) => {
      const a = this.owner.get(e.collider1()),
        b = this.owner.get(e.collider2());
      // ignore the ground, debris, and a machine touching itself
      if (!a || !b || a.rover === b.rover) return;
      // lead (v0.1.12): a weapon is now several colliders (one per toothpick…), so one bump can report
      // several piece-to-piece contacts. Count each PART pair once, with its strongest push.
      const f = e.totalForceMagnitude(),
        same = found.find((x) => (x.a.part === a.part && x.b.part === b.part) || (x.a.part === b.part && x.b.part === a.part));
      if (same) same.force = Math.max(same.force, f);
      else found.push({ a, b, force: f });
    });
    for (const { a, b, force } of found) {
      const dmg = crashDamage(force, dt);
      if (dmg <= 0) continue;
      // crashes mostly shake parts loose (bond stress) and only partly break them (HP)
      // weapons resist being shaken loose (TOOL_CRASH_BOND_FACTOR)
      const shake = (part: Live) =>
        isTool(part.cell.id) ? TOOL_CRASH_BOND_FACTOR : 1;
      // ── parts: squishy parts (sponge, eraser, spring, cork) soak up part of every crash ──
      const soak = (part: Live) => 1 - Math.min(0.9, BY_ID[part.cell.id].absorb ?? 0);
      // Who drove into whom? Closing speed of each machine toward the other.
      const pa = a.rover.body.translation(),
        pb = b.rover.body.translation(),
        dx = Math.sign(pb.x - pa.x) || 1,
        va = a.rover.body.linvel().x * dx,
        vb = -b.rover.body.linvel().x * dx,
        // only a REAL ram counts: one machine charging in (> 0.8 m/s) while the other isn't driving at it.
        // Head-on (both closing) = both take the full crash, like two cars meeting.
        aRams = va > 0.8 && vb < 0.3,
        bRams = vb > 0.8 && va < 0.3;
      // lead (v0.1.12): a crash is an IMPACT. Two machines just leaning on each other (thin toothpick
      // shapes pressing together) push hard without closing in — that's not a crash, the weapons do that work.
      if (va + vb < CRASH_MIN_CLOSING) continue;
      // the rammer feels less of it; a RAM part hitting first hurts the other side more
      const onA =
          dmg *
          (aRams ? RAMMER_SHARE : 1) *
          (bRams && b.part.cell.id === "ram" ? RAM_CRASH_BONUS : 1),
        onB =
          dmg *
          (bRams ? RAMMER_SHARE : 1) *
          (aRams && a.part.cell.id === "ram" ? RAM_CRASH_BONUS : 1);
      this.fxStyle = "crash";
      // weapons (v0.1.11): a little luck on each side too, so identical machines don't snap on the same step
      // (parts: soak() softens the hit on shock-absorbing parts)
      // v0.1.18: a crash hurts weak materials (sugar, cardboard) more than steel
      const la = hitLuck() * soak(a.part) * toughness(a.part.cell.id),
        lb = hitLuck() * soak(b.part) * toughness(b.part.cell.id);
      this.damage(a.rover, a.part, onA * CRASH_HP_SHARE * la, onA * shake(a.part) * la);
      this.damage(b.rover, b.part, onB * CRASH_HP_SHARE * lb, onB * shake(b.part) * lb);
      this.fxStyle = undefined;
    }
  }
  /**
   * v0.1.18: which rival parts this weapon is REALLY touching (physics contacts), and with how many of
   * its pieces (each toothpick / prong is its own shape). Replaces the old damage rays.
   */
  /** v0.1.21: is any piece of this tool (a toothpick) touching the ground's collision shape right now? */
  touchesDirt(tool: Live) {
    let hit = false;
    for (const mine of [tool.collider, ...(tool.pieces ?? [])]) {
      this.world.contactPairsWith(mine, (other) => {
        if (hit || !this.terrain.bodies.includes(other) || this.terrain.isWall(other)) return;
        this.world.contactPair(mine, other, (man) => {
          if (man.numContacts() > 0) hit = true;
        });
      });
      if (hit) break;
    }
    return hit;
  }
  /**
   * v0.1.30 safety net. Parts jammed into the ground or a wall can make the physics engine "pop" a machine out at
   * absurd speed (found by scripts/fuzz.ts: 36 units a second, then through the floor). Nothing in the game moves
   * faster than about 10, so anything beyond MAX_SPEED is a glitch: cap it. And a machine that still ends up under
   * the ground is put back on top.
   */
  private keepSane() {
    for (const r of [this.player, this.enemy]) {
      const bodies = [r.body, ...r.active.flatMap((p) => (p.wheelBody ? [p.wheelBody] : []))],
        v = r.body.linvel(),
        speed = Math.hypot(v.x, v.y);
      if (speed > MAX_SPEED) {
        const k = MAX_SPEED / speed;
        for (const b of bodies) {
          const w = b.linvel();
          b.setLinvel({ x: w.x * k, y: w.y * k, z: w.z * k }, true);
        }
      }
      const spin = r.body.angvel().z;
      if (Math.abs(spin) > MAX_SPIN) r.body.setAngvel({ x: 0, y: 0, z: Math.sign(spin) * MAX_SPIN }, true);
      const at = r.body.translation(),
        ground = this.terrain.at(at.x);
      if (at.y > ground - 0.5) continue;
      const lift = ground + 1 - at.y;
      for (const b of bodies) {
        const t = b.translation();
        b.setTranslation({ x: t.x, y: t.y + lift, z: t.z }, true);
        b.setLinvel({ x: 0, y: 0, z: 0 }, true);
      }
    }
  }
  /**
   * v0.1.30: BEACHED? On the hills a low belly or a long nose can hang up on the ground: the wheels push, nothing
   * moves. Real dirt would give way, so it does: the parts resting on it scrape a little off until they're free.
   */
  private plow(dt: number) {
    if (!this.terrain.diggable) return;
    for (const [r, other] of [[this.player, this.enemy], [this.enemy, this.player]] as const) {
      // getting anywhere? (measured by ground covered, not speed: a stuck machine rocks and jitters a lot)
      if (Math.abs(r.x - r.beachedAt) > BEACHED_MOVE || Math.abs(r.command) < 0.4 || r.righting || this.touching(r, other).length) {
        // it moved a little: keep digging almost at once, until it is really rolling again
        const rolling = Math.abs(r.command) < 0.4 || r.righting || Math.abs(r.body.linvel().x) > 1.2 || Math.abs(r.x - r.beachedAt) <= BEACHED_MOVE;
        r.beached = !rolling && r.beached >= BEACHED_AFTER * 0.8 ? BEACHED_AFTER * 0.8 : 0;
        r.beachedAt = r.x;
        continue;
      }
      const before = r.beached;
      r.beached += dt;
      // rock the nose up onto the bump (or it would only dig itself a hole)
      if (r.beached > BEACHED_AFTER && Math.abs(r.angle()) < 0.45) r.body.applyTorqueImpulse({ x: 0, y: 0, z: Math.sign(r.command) * NOSE_UP * r.mass() * dt }, true);
      if (r.beached < BEACHED_AFTER || Math.floor(before / PLOW_EVERY) === Math.floor(r.beached / PLOW_EVERY)) continue;
      // where do the parts that AREN'T wheels touch the ground?
      const spots: number[] = [];
      for (const part of r.active) {
        if (part.wheelBody) continue;
        for (const mine of [part.collider, ...(part.pieces ?? [])])
          this.world.contactPairsWith(mine, (ground) => {
            if (!this.terrain.bodies.includes(ground) || this.terrain.isWall(ground)) return;
            this.world.contactPair(mine, ground, (man, flipped) => {
              if (!touchingNow(man)) return;
              // the contact point is in the part's own space: turn it into a place in the world
              const at = flipped ? man.localContactPoint2(0) : man.localContactPoint1(0), q = mine.rotation(), c = mine.translation();
              if (at) spots.push(new T.Vector3(at.x, at.y, at.z).applyQuaternion(new T.Quaternion(q.x, q.y, q.z, q.w)).x + c.x);
            });
          });
      }
      // the spots furthest along the way it wants to go are what's holding it up (three bites at most)
      spots.sort((a, b) => (b - a) * Math.sign(r.command));
      for (const x of spots.filter((x, i) => spots.findIndex((y) => Math.abs(x - y) < 0.25) === i).slice(0, 3)) {
        this.terrain.carve(x, PLOW_BITE);
        pushFx(this.fx, { kind: "dig", x, y: this.terrain.at(x), z: 0.4, dir: -Math.sign(r.command), power: 0.5, color: 0x8a6a45 });
      }
    }
  }
  /** v0.1.29: seconds each machine has been pressed against a blade, and until its next bite. */
  private pressed = new Map<Rover, { time: number; next: number }>();
  /** v0.1.29: total damage the blades did to each machine (for tests and balance checks). */
  bladeDamage = new Map<Rover, number>();
  /**
   * v0.1.29: parts pinned against a bulldozer's blade get ground down (numbers in combat.ts). Only while the
   * bulldozers are moving in, and never while they're backing off to help a tipped machine.
   */
  blades(dt: number) {
    if (!this.terrain.closing || this.terrain.dozeSpeed < -0.01) return;
    for (const rover of [this.player, this.enemy]) {
      const hit = new Set<Live>();
      for (const blade of this.terrain.wallColliders)
        this.world.contactPairsWith(blade, (other) => {
          const o = this.owner.get(other.handle);
          if (!o || o.rover !== rover || !o.part.active || hit.has(o.part)) return;
          this.world.contactPair(blade, other, (man) => {
            if (touchingNow(man)) hit.add(o.part);
          });
        });
      let p = this.pressed.get(rover);
      if (!p) this.pressed.set(rover, (p = { time: 0, next: 0 }));
      if (!hit.size) {
        // a bounce off the steel doesn't reset the clock at once, getting away does
        p.time = Math.max(0, p.time - dt * 2);
        continue;
      }
      p.time += dt;
      p.next -= dt;
      if (p.time < BLADE_GRACE || p.next > 0) continue;
      p.next = BLADE_BITE;
      this.fxStyle = "metal";
      // (in part order, so a replay always goes the same way)
      for (const part of rover.active.filter((x) => hit.has(x))) {
        const bite = ((BLADE_DPS * BLADE_BITE) / hit.size) * toughness(part.cell.id),
          real = this.damage(rover, part, bite, bite * TOOL_BOND_SHARE);
        this.bladeDamage.set(rover, (this.bladeDamage.get(rover) ?? 0) + real);
        // sparks fly off the steel where the part rubs it
        const at = rover.position(part), side = Math.sign(at.x) || 1;
        pushFx(this.fx, { kind: "clash", x: side * this.terrain.half, y: at.y, z: at.z, dir: -side, power: 9, color: 0xffc46b, style: "metal" });
      }
      this.fxStyle = undefined;
    }
  }
  /** v0.1.27: the block a weapon is bolted to: the one behind it if there is one, else any touching block. */
  mountOf(rover: Rover, tool: Live) {
    const c = tool.cell;
    let best: Live | undefined;
    for (const p of rover.active) {
      if (p === tool || p.wheelBody || isTool(p.cell.id)) continue;
      const dx = p.cell.x - c.x, dy = p.cell.y - c.y, dz = p.cell.z - c.z;
      if (Math.abs(dx) + Math.abs(dy) + Math.abs(dz) !== 1) continue;
      if (dx === -1) return p;
      best ??= p;
    }
    return best;
  }
  toolContacts(tool: Live, target: Rover) {
    const hits = new Map<Live, number>();
    for (const mine of [tool.collider, ...(tool.pieces ?? [])]) {
      const touched = new Set<Live>();
      this.world.contactPairsWith(mine, (other) => {
        const o = this.owner.get(other.handle);
        if (!o || o.rover !== target || !o.part.active || touched.has(o.part)) return;
        let real = false;
        this.world.contactPair(mine, other, (man) => {
          if (touchingNow(man)) real = true;
        });
        if (real) touched.add(o.part);
      });
      for (const part of touched) hits.set(part, (hits.get(part) || 0) + 1);
    }
    return hits;
  }
  /** Parts of the two machines that are really touching right now (from the physics engine's contacts). */
  touching(a: Rover, b: Rover) {
    const pairs: [Live, Live][] = [];
    for (const pa of a.active)
      for (const mine of [pa.collider, ...(pa.pieces ?? [])]) // lead v0.1.12: every piece of a weapon
        this.world.contactPairsWith(mine, (other) => {
          const o = this.owner.get(other.handle);
          if (!o || o.rover !== b || !o.part.active) return;
          let real = false;
          this.world.contactPair(mine, other, (m) => {
            if (touchingNow(m)) real = true;
          });
          if (real && !pairs.some(([x, y]) => x === pa && y === o.part)) pairs.push([pa, o.part]);
        });
    return pairs;
  }
  /**
   * Battle AI for one machine (the rival, or the player when Auto is on).
   * The real brain lives in ai.ts: charge in, fight with the tool, back off and charge again.
   */
  ai(rover: Rover, other: Rover, dt = STEP): Input {
    return think(rover, other, this.touching(rover, other).length > 0, dt);
  }
  tick(dt = STEP) {
    for (const r of [this.player, this.enemy]) r.clashAge += dt;
    if (this.paused) return;
    this.flushWear();
    if (this.result) {
      // The fight is decided: no more damage, both machines roll to a stop and loose parts finish falling.
      this.finish += dt;
      const stop = { drive: 0, tool: false, boost: false };
      this.player.drive(stop, dt, this.terrain);
      this.enemy.drive(stop, dt, this.terrain);
      this.world.step(this.events);
      this.events.drainContactForceEvents(() => {});
      this.projectiles.length = 0; // weapons: nothing left flying once the fight is decided
      this.beams.length = 0;
      this.moveDebris(dt);
      this.player.sync();
      this.enemy.sync();
      return;
    }
    this.elapsed += dt;
    this.time = Math.max(0, this.time - dt);
    this.lastHit = Math.max(0, this.lastHit - dt);
    this.dirtCooldown -= dt;
    for (const [k, v] of this.pickDig) this.pickDig.set(k, v - dt);
    this.player.drive(
      this.auto ? this.ai(this.player, this.enemy, dt) : this.input,
      dt,
      this.terrain,
    );
    this.enemy.drive(this.ai(this.enemy, this.player, dt), dt, this.terrain);
    // v0.1.28: the bulldozers close in
    this.terrain.closeIn(this.elapsed, dt, this.player.length() + this.enemy.length(),
      Math.max(-1, ...[this.player, this.enemy].map((r) => (r.isTipped ? Math.abs(r.x) : -1))));
    this.player.wallHalf = this.enemy.wallHalf = this.terrain.half;
    this.world.step(this.events);
    this.keepSane(); // v0.1.30
    // tool hits: each machine's tool timers tick down in its own strike() call
    this.beams.length = 0; // weapons: beams are redrawn every step
    // ── weapons: fair turn order — the two machines take turns striking first each step, so when
    // both weapons would land the final blow on the same step, neither side always wins the tie ──
    // (v0.1.27: a coin flip, not every-other-step: a drill hits every 12 steps, so the same side always got the first blow)
    if (luck() < 0.5) {
      this.strike(this.enemy, this.player, dt);
      this.strike(this.player, this.enemy, dt);
    } else {
      this.strike(this.player, this.enemy, dt);
      this.strike(this.enemy, this.player, dt);
    }
    // ── end weapons ──
    this.moveProjectiles(dt); // weapons: rubber bands fly and hit
    this.slams(dt); // weapons: flipped machines crash down on their own parts
    this.terrain.afterStep(this.player, this.enemy, dt); // ── env: digging in the experimental hills arena (no-op on the flat arena) ──
    this.crashes(dt);
    this.plow(dt); // v0.1.30: a beached machine digs itself out
    this.blades(dt); // v0.1.29: the bulldozers grind whatever is pinned against them
    // forget hits that are too old to show as floating numbers
    while (
      this.hits.length &&
      this.elapsed - this.hits[0].time > HIT_MARK_SECONDS
    )
      this.hits.shift();
    this.moveDebris(dt);
    this.player.sync();
    this.enemy.sync();
    this.decide();
  }
  /** Age broken-off parts, remove old ones, and move their meshes with their physics bodies. */
  moveDebris(dt: number) {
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
        if (d.turn) d.mesh.quaternion.multiply(d.turn); // body turn × the part's own turn (its collider has it too)
        if (d.shrink !== undefined) {
          // crumble: a quick pop bigger, then shrink to nothing
          d.shrink -= dt;
          const t = 1 - Math.max(0, d.shrink) / BREAK_TIME,
            k = t < 0.2 ? 1 + t * 0.6 : 1.12 * (1 - (t - 0.2) / 0.8);
          if (d.scale) d.mesh.scale.copy(d.scale).multiplyScalar(Math.max(0.001, k));
        }
      }
    }
  }
  /** How many damage-dealing parts (any weapon with ATK: ram, drill, saw, pencil, fork…) a machine still has on. */
  weapons(rover: Rover) {
    return rover.active.filter((part) => isTool(part.cell.id)).length;
  }
  /**
   * End-of-match rules, checked every step (first one that applies wins):
   *  1. A core destroyed → that machine loses (both at once = draw).
   *  2. Weapon rule (Joshua, v0.1.7): once a machine LOSES its last weapon during the match —
   *     neither machine has a weapon left → DRAW; only one still has a weapon → that one WINS. Ends right away.
   *     (A machine built with no weapon doesn't trigger this by itself; it can still win on HP.)
   *  3. Time up → more whole-machine HP % wins (within 0.1% = draw).
   */
  /** v0.1.27: how long both machines have been out of energy. */
  private flatTime = 0;
  decide() {
    if (this.result) return;
    const p = this.player,
      e = this.enemy;
    if (p.core.hp <= 0 || e.core.hp <= 0) {
      this.result = resultFor(p.core.hp, e.core.hp, p.remaining, e.remaining);
      this.reason =
        p.core.hp <= 0 && e.core.hp <= 0
          ? "Both cockpits destroyed"
          : "Cockpit destroyed";
      return;
    }
    // lead (v0.1.12): a weapon with no battery left can't run, so it no longer counts ("power cut").
    // Before, a machine whose battery was knocked off sat dead until time-up.
    const powered = (r: Rover) => !this.batteryAtStart.get(r) || r.active.some((x) => isBattery(x.cell.id)),
      pw = powered(p) ? this.weapons(p) : 0,
      ew = powered(e) ? this.weapons(e) : 0,
      lostAll =
        (this.armedAtStart.get(p) && pw === 0) ||
        (this.armedAtStart.get(e) && ew === 0);
    if (lostAll) {
      if (pw === 0 && ew === 0) {
        this.result = "DRAW";
        this.reason = "Both machines lost their weapons or power";
      } else if (pw > 0) {
        this.result = "VICTORY";
        this.reason = this.weapons(e) > 0 ? "Rival's battery knocked out" : "Rival has no weapons left";
      } else {
        this.result = "DEFEAT";
        this.reason = this.weapons(p) > 0 ? "Your battery was knocked out" : "Your machine has no weapons left";
      }
      return;
    }
    // v0.1.27: nobody can move or swing any more → decide it now instead of waiting out the clock
    const flat = (r: Rover) => r.energy <= 0 && !r.active.some((x) => BY_ID[x.cell.id].selfPowered);
    this.flatTime = flat(p) && flat(e) ? this.flatTime + STEP : 0;
    if (this.flatTime > FLAT_SECONDS) {
      this.result = resultFor(p.core.hp, e.core.hp, p.remaining, e.remaining);
      this.reason = "Both batteries flat · more HP left wins";
      return;
    }
    if (this.time <= 0) {
      this.result = resultFor(p.core.hp, e.core.hp, p.remaining, e.remaining);
      this.reason = "Time up · more HP left wins";
    }
  }
  dispose() {
    this.terrain.dispose();
    this.scene.clear();
    this.events.free();
    this.world.free();
  }
}
