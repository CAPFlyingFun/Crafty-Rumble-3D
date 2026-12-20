/**
 * Battle AI (v0.1.7 battle redo, plan section 6).
 *
 * The same brain drives the rival AND the player's machine when Auto is on.
 * Each machine gets its own little "brain" (a state object) that remembers what it is doing.
 *
 * The idea in plain words — a simple state machine that loops:
 *
 *    CHARGE ──touch──▶ FIGHT ──stalemate / tool gone──▶ BACKOFF ──far enough──▶ CHARGE ...
 *
 *  - CHARGE:  drive at the enemy. On the last few metres use boost (if there is energy for it),
 *             so we arrive fast and land a real crash hit (crash damage needs a hard hit, not a push).
 *  - FIGHT:   we are touching. Keep the nose on the enemy with the tool running.
 *             Every few seconds check: did we actually hurt them? If not (a pushing contest),
 *             or if our tool has been destroyed, go to BACKOFF.
 *  - BACKOFF: reverse away 1.5–3 m (machines always face one way, so this is driving backwards),
 *             tool off to save energy. Stop early if our own wall is close behind us.
 *  - RIGHTING: we are tipped over and self-righting — wait, don't waste energy.
 *
 * Timings are a little random (from a small seeded random generator per machine), so two AIs in
 * a mirror match don't do exactly the same thing at exactly the same time. The randomness is
 * seeded, so the same match plays out the same way every time (handy for tests).
 */
import { CELL } from "./catalog";
import { TOOLS } from "./parts";
import { ARENA_HALF } from "./terrain";
import type { Input, Rover } from "./simulation";
// ── weapons: weapon range hints (v0.1.11) ──
import { maxReach, preferredRange } from "./weapons/defs";
// ── end weapons ──

/* ───────────── AI numbers (tune here) ───────────── */
/** Tool rays only reach a little past the machine's nose: turn the tool on when the gap is below this (m). */
const TOOL_ON_GAP = 0.45;
/** Gap (m) at or below which we count as "in contact" even if the physics hasn't reported a touch. */
const CONTACT_GAP = 0.08;
/** In FIGHT, if the gap opens wider than this for a moment (they backed off / we bounced), charge again. */
const LOST_CONTACT_GAP = 0.5;
/** Start boosting when the gap is below this (the final run-up). Boosting from far away wastes energy. */
const BOOST_START_GAP = 4;
/** Don't reverse closer than this (m) to our own wall. */
const WALL_MARGIN = 0.7;
/** Fight check window (s): random between these. After each window we judge the fight. */
const FIGHT_MIN = 2.2,
  FIGHT_MAX = 3.8;
/** With no tool left, only crashes do damage — so stay in contact only briefly before backing off again. */
const NO_TOOL_FIGHT_MIN = 0.5,
  NO_TOOL_FIGHT_MAX = 1.1;
/** If, in one fight window, we took away less than this share of the enemy's whole-machine HP, it's a stalemate. */
const STALEMATE_DEALT = 0.03;
/** How far to back off before charging (m): random between these. */
const BACKOFF_MIN = 1.5,
  BACKOFF_MAX = 3;
/** Never reverse for longer than this (s) — e.g. if the enemy chases us. */
const BACKOFF_TIMEOUT = 2.2;
/**
 * CHARGE but not getting any closer (slower than BLOCKED_SPEED m/s toward them) for BLOCKED_TIME s
 * while not touching = something is in the way (usually a broken-off part lying between the machines,
 * or the enemy shoving us backwards). Then we back off and take a fresh run-up instead of pushing forever.
 */
const BLOCKED_SPEED = 0.3,
  BLOCKED_TIME = 0.8;
/** Energy shares (of max): boost only above BOOST_ENERGY; below LOW_ENERGY go into "save energy" mode. */
const BOOST_ENERGY = 0.3,
  LOW_ENERGY = 0.1;

/** Weapon clash handling: remember a clash this long; rock in cycles of ROCK_PERIOD s, pulling back for ROCK_BACK s. */
const CLASH_MEMORY = 0.5,
  ROCK_PERIOD = 0.75,
  ROCK_BACK = 0.22;

type State = "CHARGE" | "FIGHT" | "BACKOFF" | "RIGHTING";

/** Everything one machine's AI remembers between frames. */
export interface Brain {
  state: State;
  /** Seconds spent in the current state. */
  timer: number;
  /** FIGHT: how long this fight window lasts, and the enemy's / our HP share when it started. */
  window: number;
  enemyHPAtStart: number;
  myHPAtStart: number;
  /** FIGHT: how long the gap has been open (to notice lost contact without flickering). */
  apart: number;
  /** BACKOFF: how far (gap in m) to back away this time. */
  backTo: number;
  /** Seeded random number state (each machine gets its own, so they don't mirror each other). */
  seed: number;
  /** CHARGE: how long we have been blocked (not closing in) without touching. */
  blocked: number;
  /** How many times we have charged (handy for debugging / logs). */
  charges: number;
}

/** Each machine's brain. A WeakMap lets a brain disappear on its own when its machine is gone. */
const brains = new WeakMap<Rover, Brain>();

/** Tiny seeded random generator (mulberry32). Returns 0..1 and moves the seed on. */
function rand(b: Brain) {
  b.seed = (b.seed + 0x6d2b79f5) | 0;
  let t = b.seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
/** Random number between lo and hi. */
const between = (b: Brain, lo: number, hi: number) => lo + (hi - lo) * rand(b);

/** Extra seed mixed into every new brain (each real match gets its own, so fights don't replay identically). */
let aiSalt = 0;
export function setAISalt(n: number) {
  aiSalt = n | 0;
}
/** Get (or make) the brain for a machine. The player (+1) and the rival (-1) get different seeds. */
export function brainOf(rover: Rover): Brain {
  let b = brains.get(rover);
  if (!b) {
    b = {
      state: "CHARGE",
      timer: 0,
      window: 0,
      enemyHPAtStart: 1,
      myHPAtStart: 1,
      apart: 0,
      blocked: 0,
      backTo: 2,
      // well-mixed seed per side + match salt, so neither side gets a 'luckier' random stream
      seed:
        Math.imul(
          (aiSalt * 2 + (rover.facing > 0 ? 1 : 2)) ^ 0x5bd1e995,
          0x9e3779b1,
        ) | 0,
      charges: 1,
    };
    brains.set(rover, b);
  }
  return b;
}

/** Switch state and reset the state timer. */
function go(b: Brain, state: State) {
  b.state = state;
  b.timer = 0;
}

/**
 * How far a machine reaches in world direction `dir` (+1 = right, -1 = left), as an x coordinate × dir.
 * We look at every part still attached and take the one furthest that way, plus half a cell
 * (part centres are in the middle of their cell). Rotation is included because we use real positions.
 */
function reach(rover: Rover, dir: number) {
  let best = -Infinity;
  for (const p of rover.active)
    best = Math.max(best, rover.position(p).x * dir);
  return best + CELL / 2;
}

/**
 * Empty space (m) between the two machines along x: from our nearest edge to theirs.
 * About 0 when they touch (can go slightly negative when parts squash together).
 */
export function gapBetween(rover: Rover, other: Rover) {
  const dir = Math.sign(other.x - rover.x) || rover.facing;
  return -reach(other, -dir) - reach(rover, dir);
}

/** True while the machine still has a working tool (ram/drill/saw) attached. */
function hasTool(rover: Rover) {
  return rover.active.some((p) => TOOLS[p.cell.id]);
}

/**
 * Decide this frame's controls for `rover` fighting `other`.
 * @param touching  true if the physics engine says parts of the two machines touch right now
 * @param dt        frame length in seconds
 */
export function think(
  rover: Rover,
  other: Rover,
  touching: boolean,
  dt: number,
): Input {
  const b = brainOf(rover);
  b.timer += dt;

  // Which way is the enemy? `drive` is in world x (+1 = drive right), so "forward toward the enemy"
  // is `dir` and "back off" is `-dir`.
  const dir = Math.sign(other.x - rover.x) || rover.facing;
  const gap = gapBetween(rover, other);
  const inContact = touching || gap < CONTACT_GAP;
  const energy = rover.maxEnergy > 0 ? rover.energy / rover.maxEnergy : 0;
  const canBoost = energy > BOOST_ENERGY;
  const tool = hasTool(rover);
  // ── weapons: each weapon says how far it reaches and where it likes to fight (weapons/defs.ts) ──
  const weaponIds = rover.active.map((p) => p.cell.id),
    reachGap = Math.max(TOOL_ON_GAP, maxReach(weaponIds)),
    keepAway = preferredRange(weaponIds);
  // ── end weapons ──
  // Tool on only when its rays can actually reach — saves energy when far away.
  const toolOn = tool && gap < reachGap;
  // Room (m) between our back and our own wall (the wall behind us, away from the enemy).
  const wallRoom = ARENA_HALF - reach(rover, -dir);

  // ── Tipped over: the machine is self-righting. Sit still and wait. ──
  if (rover.righting) {
    if (b.state !== "RIGHTING") go(b, "RIGHTING");
    return { drive: 0, tool: false, boost: false };
  }
  if (b.state === "RIGHTING") go(b, "CHARGE");

  // ── Almost out of energy: "save energy" mode. No more back-off/charge runs (they cost a lot). ──
  // Energy does not refill during a match, and with 0 energy the machine can't move at all.
  if (energy < LOW_ENERGY) {
    if (inContact) return { drive: 0, tool: toolOn, boost: false }; // hold still, let the tool work
    // creep in slowly if the enemy is near, otherwise wait for them to come to us
    return { drive: gap < 3 ? dir * 0.6 : 0, tool: toolOn, boost: false };
  }

  // ── weapons: ranged weapons (rubber-band shooter, magnifier beam) hang back at their favourite gap ──
  // Too far: roll closer. Too close: reverse (if our wall allows). In between: hold still and fire.
  if (tool && keepAway > 0.5) {
    const tooClose = gap < keepAway * 0.6 && wallRoom > WALL_MARGIN;
    return {
      drive: gap > keepAway * 1.15 ? dir : tooClose ? -dir : 0,
      tool: toolOn,
      boost: false,
    };
  }
  // ── end weapons ──
  switch (b.state) {
    case "CHARGE": {
      // Hit them! Count it as a fight from the moment we touch.
      if (inContact) {
        startFight(b, rover, other, tool);
        return { drive: dir, tool: toolOn, boost: false };
      }
      // Not getting closer although we drive at them? Something is in the way: back off, take a run-up.
      const closing = rover.body.linvel().x * dir; // our speed toward the enemy (m/s)
      b.blocked = closing < BLOCKED_SPEED && b.timer > 0.5 ? b.blocked + dt : 0;
      if (b.blocked > BLOCKED_TIME && wallRoom > WALL_MARGIN + 0.4)
        return backOff(b, dir);
      // Full speed at them; boost on the final run-up if we can afford it.
      return {
        drive: dir,
        tool: toolOn,
        boost: canBoost && gap < BOOST_START_GAP,
      };
    }

    case "FIGHT": {
      // Did we lose contact (they backed off, or the crash bounced us apart)? Then charge again.
      b.apart = gap > LOST_CONTACT_GAP ? b.apart + dt : 0;
      if (b.apart > 0.3) {
        go(b, "CHARGE");
        b.charges++;
        return { drive: dir, tool: toolOn, boost: false };
      }
      if (b.timer >= b.window) {
        // Judge the fight window: how much of the enemy's HP did we take away?
        const dealt = b.enemyHPAtStart - other.remaining;
        const taken = b.myHPAtStart - rover.remaining;
        const stalemate = dealt < STALEMATE_DEALT;
        const losing = taken > dealt * 1.5 + 0.02; // they hurt us clearly more than we hurt them
        if ((stalemate || losing || !tool) && wallRoom > WALL_MARGIN + 0.4) {
          // Back away and get a run-up for a crash hit.
          return backOff(b, dir);
        }
        // Either the fight is going fine, or we're pinned against our wall (no room to back off):
        // keep pushing and judge again after the next window.
        startFight(b, rover, other, tool);
      }
      // Blade-to-blade? Our weapon keeps hitting theirs (only 25% damage). Rock the machine:
      // a quick pull back, then a hard boosted shove. The sudden push lifts the nose a little,
      // so our weapon rides up past theirs into the body behind it.
      if (rover.clashAge < CLASH_MEMORY && tool) {
        const t = b.timer % ROCK_PERIOD;
        if (t < ROCK_BACK)
          return { drive: -dir * 0.7, tool: toolOn, boost: false };
        return { drive: dir, tool: toolOn, boost: canBoost };
      }
      // Keep the nose on them. Pinned against our wall? Push out hard (full drive + boost if we can).
      const pinned = wallRoom < WALL_MARGIN + 0.4;
      return {
        drive: pinned ? dir : dir * 0.6,
        tool: toolOn,
        boost: pinned && canBoost,
      };
    }

    case "BACKOFF": {
      // Stop backing off when far enough, when our wall is close behind us, or after a timeout.
      if (
        gap >= b.backTo ||
        wallRoom < WALL_MARGIN ||
        b.timer > BACKOFF_TIMEOUT
      ) {
        go(b, "CHARGE");
        b.charges++;
        return { drive: dir, tool: false, boost: canBoost };
      }
      return { drive: -dir, tool: false, boost: false };
    }
  }
  return { drive: 0, tool: false, boost: false };
}

/** Start backing off: pick how far to go this time, and reverse (tool off). */
function backOff(b: Brain, dir: number): Input {
  go(b, "BACKOFF");
  b.blocked = 0;
  b.backTo = between(b, BACKOFF_MIN, BACKOFF_MAX);
  return { drive: -dir, tool: false, boost: false };
}

/** Begin a new fight window: pick its length and remember both machines' HP right now. */
function startFight(b: Brain, rover: Rover, other: Rover, tool: boolean) {
  go(b, "FIGHT");
  b.window = tool
    ? between(b, FIGHT_MIN, FIGHT_MAX)
    : between(b, NO_TOOL_FIGHT_MIN, NO_TOOL_FIGHT_MAX);
  b.enemyHPAtStart = other.remaining;
  b.myHPAtStart = rover.remaining;
  b.apart = 0;
}
