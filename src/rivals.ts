/**
 * Rival roster (v0.1.11, agent ai).
 *
 * Every opponent is a named little machine with its own personality: a design (which parts, where),
 * a fighting style (see STYLES in ai.ts) and a line of trash talk. The roster is plain DATA, so new
 * rivals (with new parts and weapons from other updates) are added by writing one more entry.
 *
 * How a rival is chosen (pickRival):
 *  - Only rivals whose trophy range includes your trophies can show up.
 *  - Newer rivals (whose range starts close to your trophies) are a bit more likely, so new faces appear
 *    as you climb, but old ones still drop by.
 *  - The last two rivals you fought are skipped when there is anyone else, so battles keep changing.
 *  - The pick is seeded (same inputs → same rival), which keeps tests repeatable.
 *
 * How hard a rival is follows your TROPHIES (not XP): its parts get upgrade levels as trophies rise,
 * gently — +1 level every 250 trophies, never above level 6.
 *
 * FAIR PLAY (from player reviews of similar games: "bots have more parts than me", "destroyed in one hit"):
 *  - A rival only uses parts that are unlocked for YOU at its first trophy level (checked by tests).
 *  - Block count is capped by your trophy band (fairnessIssue), and low bands allow only one weapon,
 *    so there are no early "insta-kill" combos.
 *  - A rival's upgrade level is never more than one above the average level of your own machine.
 *  - Loss-streak helper: after 2 losses in a row, the next rival is the easiest one in your band.
 *  - Practice: an easy rival at level 1 for a small, sure coin payout.
 *
 * Build coordinates: x = front/back (+x is the FRONT, where weapons go), y = up, z = left/right.
 * The core sits at 0,0,0. Wheels go on the sides (z = ±1) at y = 0 and need one empty block between
 * them (the Workshop's "wheels can't touch" rule), so they sit at x = -1 and x = 1.
 */
import { BY_ID, copyCells, partStats, type Cell, type PartId } from './catalog';
import { TROPHY_NEED, LOSS_HELP } from './progression';
import { STYLES, type FightStyle, type StyleId } from './ai';

export interface RivalDef {
  id: string;
  /** Display name (original characters, not from any other game). */
  name: string;
  /** One line about them, shown before/after the battle. */
  taunt: string;
  style: StyleId;
  /** Trophy range in which this rival can be drawn. */
  minTrophies: number;
  maxTrophies?: number;
  /** The machine. 'mirror' = Copycat: builds an exact copy of YOUR machine. */
  cells: Cell[] | 'mirror';
  /** Avatar colour for the name plate. */
  color: string;
}

/** Four wheels of one kind at the usual spots (x = -1 and x = 1, both sides). */
const wheels4 = (id: PartId): Cell[] =>
  [-1, 1].flatMap((x) => [-1, 1].map((z) => ({ id, x, y: 0, z })));
/** Shorthand for one cell. */
const c = (id: PartId, x: number, y: number, z = 0): Cell => ({ id, x, y, z });

// v0.1.24 cockpits: Cardboard Carl drives a Matchbox cab, Drill Sergeant a Bottle-cap bubble, Buzzsaw Betty a
// Wedge windshield and Rumble Royale a Thimble pod — each only after the trophy level where you can unlock it too.
export const RIVALS: RivalDef[] = [
  {
    id: 'sugar-rush', name: 'Sugar Rush', style: 'rammer', minTrophies: 0, maxTrophies: 220, color: '#f2c6e0',
    taunt: 'Built it in five minutes. Sweet!',
    // Starter shape, but the frame is all sugar cubes: weak holding strength, parts pop off easily.
    cells: [c('core', 0, 0), c('sugar', -1, 0), c('sugar', 1, 0), c('battery', 0, 1), c('motor', -1, 1), c('ram', 2, 0), ...wheels4('cap')],
  },
  {
    id: 'cardboard-carl', name: 'Cardboard Carl', style: 'cautious', minTrophies: 0, maxTrophies: 320, color: '#bfa47b',
    taunt: "Careful now... I'm recyclable.",
    // Light and quick: an all-cardboard frame.
    cells: [c('matchbox', 0, 0), c('cardboard', -1, 0), c('cardboard', 1, 0), c('battery', 0, 1), c('motor', -1, 1), c('ram', 2, 0), ...wheels4('cap')],
  },
  {
    id: 'pencil-pusher', name: 'Pencil Pusher', style: 'feinter', minTrophies: 0, maxTrophies: 400, color: '#ffd866',
    taunt: 'Made you flinch!',
    // A long craft-stick nose: the ram reaches you a block earlier.
    cells: [c('core', 0, 0), c('stick', -1, 0), c('stick', 1, 0), c('stick', 2, 0), c('ram', 3, 0), c('battery', 0, 1), c('motor', -1, 1), ...wheels4('cap')],
  },
  {
    id: 'penny-pincher', name: 'Penny Pincher', style: 'saver', minTrophies: 50, maxTrophies: 500, color: '#64ac94',
    taunt: 'Every spark counts.',
    // Two batteries behind a ram: it never runs dry, so it can outlast you if you waste boost.
    cells: [c('core', 0, 0), c('stick', -1, 0), c('wood', 1, 0), c('battery', 0, 1), c('battery', 1, 1), c('motor', -1, 1), c('ram', 2, 0), ...wheels4('cap')],
  },
  {
    id: 'twin-pick', name: 'Twin Pick', style: 'berserker', minTrophies: 150, maxTrophies: 600, color: '#dab688',
    taunt: 'Two pokes are better than one!',
    // Two rams stacked on a light cardboard mount: knock one off and the other still counts as a weapon.
    cells: [c('core', 0, 0), c('stick', -1, 0), c('cardboard', 1, 0), c('sugar', 1, 1), c('ram', 2, 0), c('ram', 2, 1), c('battery', 0, 1), c('motor', -1, 1), ...wheels4('cap')],
  },
  {
    id: 'tin-turtle', name: 'Tin Turtle', style: 'turtle', minTrophies: 180, color: '#b0bec5',
    taunt: 'Slow and steady wins the rumble.',
    // Soda-can shell over the top and back, drill in front.
    cells: [c('core', 0, 0), c('can', -1, 0), c('wood', 1, 0), c('battery', 0, 1), c('motor', -1, 1), c('can', 1, 1), c('can', 0, 2), c('drill', 2, 0), ...wheels4('tire')],
  },
  {
    id: 'drill-sergeant', name: 'Drill Sergeant', style: 'berserker', minTrophies: 200, color: '#e6aa60',
    taunt: 'Drop and give me twenty... parts!',
    // Rubber tires (Trophy Road 100) for grip, a sugar-cube roof (it doesn't believe in armor).
    cells: [c('bubble', 0, 0), c('stick', -1, 0), c('wood', 1, 0), c('battery', 0, 1), c('motor', -1, 1), c('sugar', 1, 1), c('drill', 2, 0), ...wheels4('tire')],
  },
  {
    id: 'gear-grinder', name: 'Gear Grinder', style: 'feinter', minTrophies: 220, color: '#c2924a',
    taunt: 'Tick, tock, here comes the drill.',
    cells: [c('core', 0, 0), c('gear', -1, 0), c('wood', 1, 0), c('battery', 0, 1), c('motor', -1, 1), c('gear', -1, 2), c('drill', 2, 0), ...wheels4('tire')],
  },
  {
    id: 'copycat', name: 'Copycat', style: 'balanced', minTrophies: 160, color: '#9b8cff',
    taunt: 'Nice machine. I made one too!',
    // Builds an exact copy of your machine, at your upgrade levels: a true mirror match.
    cells: 'mirror',
  },
  {
    id: 'buzzsaw-betty', name: 'Buzzsaw Betty', style: 'rammer', minTrophies: 260, color: '#e06a1f',
    taunt: 'Let me trim those edges for you.',
    // Rotary blade (Trophy Road 250) on a wood mount, tires for speed.
    cells: [c('wedge', 0, 0), c('stick', -1, 0), c('wood', 1, 0), c('battery', 0, 1), c('motor', -1, 1), c('can', 1, 1), c('saw', 2, 0), ...wheels4('tire')],
  },
  {
    id: 'can-crusher', name: 'Can Crusher', style: 'saver', minTrophies: 320, color: '#8fb3c9',
    taunt: "I've got all the energy in the world. Do you?",
    // Rotary blade (Trophy Road 250) behind soda-can armor, with a spare battery on top.
    // (A tracked rival waits until tracks drive like the round wheels do.)
    cells: [c('core', 0, 0), c('can', -1, 0), c('wood', 1, 0), c('battery', 0, 1), c('motor', -1, 1), c('can', 1, 1), c('battery', 0, 2), c('saw', 2, 0), ...wheels4('tire')],
  },
  {
    id: 'rumble-royale', name: 'Rumble Royale', style: 'berserker', minTrophies: 500, color: '#ffc48a',
    taunt: 'Bow to the champion of the backyard!',
    // A rotary blade on a wood mount, can armor on top and two batteries. The boss of the backyard (for now).
    cells: [c('thimble', 0, 0), c('stick', -1, 0), c('wood', 1, 0), c('can', 1, 1), c('battery', 0, 1), c('battery', -1, 2), c('motor', -1, 1), c('saw', 2, 0), ...wheels4('tire')],
  },
  // ── lead (v0.1.11): rivals that use the weapons agent's household weapons ──
  {
    id: 'fork-lift', name: 'Fork Lift', style: 'rammer', minTrophies: 120, maxTrophies: 480, color: '#d9dde3',
    taunt: 'Four points, one of you.',
    // Fork prongs on a wood frame: four small hits instead of one big one.
    cells: [c('core', 0, 0), c('stick', -1, 0), c('wood', 1, 0), c('battery', 0, 1), c('motor', -1, 1), c('fork', 2, 0), ...wheels4('cap')],
  },
  {
    id: 'whisk-taker', name: 'Whisk Taker', style: 'berserker', minTrophies: 170, maxTrophies: 560, color: '#f3e6a2',
    taunt: "Let's beat some eggs... I mean, you.",
    // A spinning whisk: shreds light parts, struggles against armor.
    cells: [c('core', 0, 0), c('cardboard', -1, 0), c('wood', 1, 0), c('battery', 0, 1), c('motor', -1, 1), c('whisk', 2, 0), ...wheels4('cap')],
  },
  {
    id: 'staple-sam', name: 'Staple Sam', style: 'cautious', minTrophies: 190, maxTrophies: 640, color: '#c9433a',
    taunt: "Hold still, I'm filing you.",
    // A heavy stapler jaw: slow, but every chomp shakes parts loose.
    cells: [c('core', 0, 0), c('wood', -1, 0), c('wood', 1, 0), c('battery', 0, 1), c('motor', -1, 1), c('stapler', 2, 0), ...wheels4('cap')],
  },
  {
    id: 'sticky-vicky', name: 'Sticky Vicky', style: 'feinter', minTrophies: 260, color: '#7fd3c8',
    taunt: 'You look a little stuck.',
    // Tape slows you down while her drill does the work.
    cells: [c('core', 0, 0), c('stick', -1, 0), c('wood', 1, 0), c('battery', 0, 1), c('motor', -1, 1), c('drill', 2, 0), c('tape', 1, 1), ...wheels4('cap')],
  },
  {
    id: 'flip-side', name: 'Flip Side', style: 'rammer', minTrophies: 270, color: '#8bd17c',
    taunt: 'Ever seen the world upside down?',
    // A spring flipper and a ram: launch you, then finish the job.
    cells: [c('core', 0, 0), c('wood', -1, 0), c('wood', 1, 0), c('battery', 0, 1), c('motor', -1, 1), c('flipper', 2, 0), c('ram', 1, 1), ...wheels4('cap')],
  },
  {
    id: 'band-bandit', name: 'Band Bandit', style: 'cautious', minTrophies: 280, color: '#e7b04a',
    taunt: 'Snap! Snap! Snap!',
    // Lobs rubber bands over your front weapon from a distance.
    cells: [c('core', 0, 0), c('wood', -1, 0), c('can', 1, 0), c('battery', 0, 1), c('motor', -1, 1), c('bander', 1, 1), c('stick', 2, 0), ...wheels4('cap')],
  },
  {
    id: 'hot-spot', name: 'Hot Spot', style: 'saver', minTrophies: 300, color: '#ffae5c',
    taunt: "It's getting warm in here.",
    // A magnifier beam that ignores armor, with spare batteries to keep it burning.
    cells: [c('core', 0, 0), c('wood', -1, 0), c('wood', 1, 0), c('battery', 0, 1), c('battery', -1, 2), c('motor', -1, 1), c('magnifier', 2, 0), ...wheels4('cap')],
  },
  // ── end lead ──
];

/* ───────────── Medium rivals (v0.1.31) ───────────── */
/** A flat deck of one block: every cell from x0…x1 and z0…z1 at height y. */
const deck = (id: PartId, x0: number, x1: number, z0: number, z1: number, y = 0): Cell[] => {
  const out: Cell[] = [];
  for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) out.push(c(id, x, y, z));
  return out;
};
/** Wheels on both sides of a three-wide deck (z = ±2), one pair at each x. */
const wide = (id: PartId, ...xs: number[]): Cell[] => xs.flatMap((x) => [-2, 2].map((z) => c(id, x, 0, z)));
/** Put parts on top of a layout: a part at a taken spot replaces what was there. */
const build = (...layers: Cell[][]): Cell[] => {
  const at = new Map<string, Cell>();
  for (const l of layers) for (const p of l) at.set(`${p.x},${p.y},${p.z}`, p);
  return [...at.values()];
};
/**
 * Rivals for MEDIUM machines: three blocks wide with the wheels outside, 20 to 34 parts, up to three weapons.
 * Same rules as the Small roster (only parts you could have too, matched to your power).
 */
export const MEDIUM_RIVALS: RivalDef[] = [
  {
    id: 'crate-mate', name: 'Crate Mate', style: 'rammer', minTrophies: 1200, color: '#c9a26b',
    taunt: 'Special delivery! Sign here... with your face.',
    // The lightest one: an open cardboard delivery truck with two rams on wooden bumpers.
    cells: build(deck('cardboard', -2, 1, 0, 0), wide('tire', -2, 1).map((w) => ({ ...w, z: w.z / 2 })), [
      c('wood', 2, 0), c('wood', 2, 1), c('ram', 3, 0), c('ram', 3, 1),
      c('matchbox', 1, 1), c('battery', 0, 1), c('motor', -1, 1), c('motor', -2, 1), c('cardboard', -1, 2), c('cardarmor', 0, 2),
    ]),
  },
  {
    id: 'big-wheel-bill', name: 'Big-Wheel Bill', style: 'berserker', minTrophies: 1200, color: '#e0563f',
    taunt: 'Road? I AM the road.',
    // A monster truck: four large rubber tires, a saw up front and a ram on the hood.
    cells: build(deck('wood', -2, 1, -1, 1), wide('tire_l', -2, 1), [
      c('engine', -1, 0), c('fuel', -2, 0), c('bubble', 0, 1), c('battery', -1, 1), c('stick', -2, 1),
      c('wood', 2, 0), c('saw', 3, 0), c('can', 1, 1), c('ram', 2, 1),
    ]),
  },
  {
    id: 'tin-can-tank', name: 'Tin-Can Tank', style: 'turtle', minTrophies: 1280, color: '#9fb4bf',
    taunt: 'Knock knock. Nobody gets in.',
    // Soda-can armor all round, rolling on six toy treads, with a drill and a ram for cannons.
    cells: build(deck('stick', -1, 1, 0, 0), wide('tread', -1, 0, 1).map((w) => ({ ...w, z: w.z / 2 })), [
      c('motor', -1, 0), c('battery', 0, 0), c('can', -2, 0), c('can', 2, 0), c('drill', 3, 0),
      c('can', -1, 1), c('core', 0, 1), c('can', 1, 1), c('motor', -2, 1), c('can', 0, 2), c('can', 0, 1, -1), c('can', 0, 1, 1), c('can', 2, 1), c('ram', 3, 1),
    ]),
  },
  {
    id: 'forklift-fiona', name: 'Forklift Fiona', style: 'feinter', minTrophies: 1200, color: '#f0b429',
    taunt: 'Beep. Beep. Beep.',
    // Two fork prongs side by side on a tall mast, with a heavy counterweight behind.
    cells: build(deck('wood', -1, 1, -1, 1), wide('tire', -1, 1), [
      c('motor', -1, 0), c('motor', -1, 0, 1), c('battery', 0, 0), c('battery', -1, 1), c('wedge', 0, 1), c('eraser', -2, 0), c('eraser', -2, 1),
      c('wood', 1, 1), c('fork', 2, 0, -1), c('fork', 2, 0, 1), c('stick', 1, 2),
    ]),
  },
  {
    id: 'battery-barge', name: 'Battery Barge', style: 'saver', minTrophies: 1300, color: '#6fb98f',
    taunt: 'I can do this all day. Literally.',
    // Slow and wide, stacked with batteries. A magnifier beam up top and a whisk to keep you off.
    cells: build(deck('wood', -2, 1, -1, 1), wide('tire', -2, 0).concat(wide('tire', 2).map((w) => ({ ...w, x: 2 }))), [
      c('wood', 2, 0, -1), c('wood', 2, 0), c('wood', 2, 0, 1), c('motor', -1, 0), c('motor', 0, 0), c('battery', -2, 1), c('battery', -1, 1), c('battery', 0, 1),
      c('core', 1, 1), c('can', 2, 1), c('magnifier', 2, 2), c('stick', 1, 2), c('whisk', 3, 0),
    ]),
  },
  {
    id: 'pit-stop-pete', name: 'Pit-Stop Pete', style: 'rammer', minTrophies: 1400, color: '#5b8def',
    taunt: 'Four tires, no waiting.',
    // Long, low and quick: a pencil lance on each side of a flipper.
    cells: build(deck('stick', -3, 2, 0, 0), deck('stick', 1, 1, -1, 1), wide('tire', 1), wide('tire', -3).map((w) => ({ ...w, z: w.z / 2 })), [
      c('engine', -2, 0), c('fuel', -1, 0), c('battery', -2, 1), c('canopy', 0, 1), c('wood', 1, 0), c('wood', 2, 0), c('wood', 2, 0, -1), c('wood', 2, 0, 1),
      c('pencil', 3, 0, -1), c('flipper', 3, 0), c('pencil', 3, 0, 1), c('can', 1, 1),
    ]),
  },
  {
    id: 'tool-chest', name: 'Tool Chest', style: 'berserker', minTrophies: 1500, color: '#b0413e',
    taunt: 'I brought everything. Everything.',
    // The boss: tin bulwarks, heavy treads, and a drill, a saw and a stapler across its nose.
    cells: build(deck('wood', -2, 1, -1, 1), wide('tread_l', -2, -1, 0, 1), [
      c('engine', -1, 0), c('motor', -2, 0), c('battery', 0, 0), c('battery', -1, 1), c('fuel', -2, 1), c('thimble', 0, 1),
      c('tin', 2, 0, -1), c('tin', 2, 0), c('tin', 2, 0, 1), c('drill', 3, 0, -1), c('saw', 3, 0), c('stapler', 3, 0, 1), c('can', 1, 1),
    ]),
  },
  {
    id: 'copycat-xl', name: 'Copycat XL', style: 'balanced', minTrophies: 1300, color: '#9b8cff',
    taunt: 'Nice machine. I made a big one too!',
    cells: 'mirror',
  },
];
export const RIVAL_BY_ID = Object.fromEntries([...RIVALS, ...MEDIUM_RIVALS].map((r) => [r.id, r])) as Record<string, RivalDef>;
/** Most parts and weapons a Medium rival may have. */
export const MEDIUM_MAX_BLOCKS = 36,
  MEDIUM_MAX_WEAPONS = 3;

/* ───────────── Fair-play rules ───────────── */
/** Most blocks a rival may have at a trophy count (starter machine = 10 blocks, one spare block is easy to add from a new player's inventory). */
export const maxBlocks = (trophies: number) => Math.min(16, 11 + Math.floor(Math.max(0, trophies) / 100));
/** Most weapons a rival may carry: one below 150 trophies (no early double-weapon combos), then two. */
export const maxWeapons = (trophies: number) => (trophies < 150 ? 1 : 2);
/** Returns why a rival build would be unfair at this trophy count, or null if it's fair. */
export function fairnessIssue(cells: Cell[], trophies: number): string | null {
  const locked = cells.find((c) => partNeed(c.id) > trophies);
  if (locked) return `${BY_ID[locked.id].name} is not unlocked at ${trophies} trophies`;
  if (cells.length > maxBlocks(trophies)) return `${cells.length} blocks (max ${maxBlocks(trophies)})`;
  const weapons = cells.filter((c) => (BY_ID[c.id].atk || 0) > 0).length;
  if (weapons > maxWeapons(trophies)) return `${weapons} weapons (max ${maxWeapons(trophies)})`;
  return null;
}
/** Average upgrade level of the parts on a machine (1 when nothing is upgraded). */
export const averageLevel = (cells: Cell[], levels: Partial<Record<PartId, number>>) =>
  cells.length ? cells.reduce((a, c) => a + (levels[c.id] || 1), 0) / cells.length : 1;

/** One tip per fighting style, shown after a loss to that rival. */
export const STYLE_TIPS: Record<StyleId, string> = {
  balanced: 'Copycat fights like you. Try a different weapon or extra armor on the nose.',
  rammer: 'Rammers hit hardest after a long run-up. Stay close so they never get the room.',
  cautious: 'Cautious rivals back off when hurt. Keep pushing and use boost to catch them.',
  feinter: 'Tricksters fake their charges. Save your boost until they really commit.',
  turtle: 'Turtles hide behind armor. A drill or saw beats a ram against soda cans.',
  saver: 'Energy savers outlast you. Add a battery, and avoid boosting from far away.',
  berserker: "Berserkers never let go. A sturdy wood mount keeps your weapon on.",
};

/* ───────────── Difficulty ───────────── */
/** Rival part level for a trophy count: +1 every 250 trophies, LV 1 … 6. */
export const rivalLevel = (trophies: number) => Math.max(1, Math.min(6, 1 + Math.floor(Math.max(0, trophies) / 250)));

/** Small seeded random number (0..1) from an integer — same input, same output. */
export function hash01(n: number) {
  let t = (n | 0) + 0x6d2b79f5;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** Rivals that can show up at this trophy count. */
export const eligibleRivals = (trophies: number, roster: RivalDef[] = RIVALS) =>
  roster.filter((r) => trophies >= r.minTrophies && (r.maxTrophies == null || trophies <= r.maxTrophies));

/**
 * Pick the next rival.
 * @param trophies the player's trophies
 * @param seed     any integer that changes every battle (e.g. battles played)
 * @param recent   ids of the last rivals fought (newest last); the last two are avoided
 */
export function pickRival(trophies: number, seed: number, recent: string[] = [], lossStreak = 0): RivalDef {
  let pool = eligibleRivals(trophies);
  if (!pool.length) pool = [RIVALS[0]];
  const fresh = pool.filter((r) => !recent.slice(-2).includes(r.id));
  if (fresh.length) pool = fresh;
  // Loss-streak helper: lost 2+ in a row? Take the easiest rival(s) in the band (earliest start).
  if (lossStreak >= LOSS_HELP) {
    const easiest = Math.min(...pool.map((r) => r.minTrophies));
    pool = pool.filter((r) => r.minTrophies === easiest);
    return pool[Math.floor(hash01(seed * 31 + 7) * pool.length)];
  }
  // Newer rivals weigh up to 3×; the weight fades as you climb 200 trophies past their start.
  const weights = pool.map((r) => 1 + 2 * Math.exp(-(trophies - r.minTrophies) / 200));
  let roll = hash01(seed * 131 + trophies) * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < pool.length; i++) if ((roll -= weights[i]) < 0) return pool[i];
  return pool[pool.length - 1];
}

/** Practice rival: one of the first, easiest rivals (whatever your trophies), always at level 1. */
export function practiceRival(trophies: number, seed: number, roster: RivalDef[] = RIVALS): RivalDef {
  const first = Math.min(...roster.map((r) => r.minTrophies)),
    easy = roster.filter((r) => r.cells !== 'mirror' && r.minTrophies <= first + 50);
  return easy[Math.floor(hash01(seed * 17 + trophies + 3) * easy.length)] ?? roster[0];
}

/** Everything the battle needs to field a rival. */
export interface RivalSetup {
  rival: RivalDef;
  cells: Cell[];
  levels: Partial<Record<PartId, number>>;
  style: FightStyle;
  level: number;
  /** The rival machine's power rating (see machinePower). */
  power: number;
}

/* ───────────── Power rating ───────────── */
/** How much one point of damage-per-second counts compared to one HP in the power rating. */
export const POWER_PER_DPS = 15;
/**
 * POWER rating of a machine (shown with a fist icon for both sides): every part's HP (armor counts a bit
 * more, by its defense share) plus 15 × the weapons' damage per second, all at the parts' upgrade levels.
 * The starter machine is about 1,500.
 */
/**
 * lead (v0.1.11): how much harder each weapon hits than its raw damage-per-second says (multi-prong hits,
 * armor piercing, launches, beams). Measured against the starter ram in scripts/ai-probe.ts; without it the
 * matchmaker thought fork/flipper rivals were weak and fed them to new players.
 */
const WEAPON_EDGE: Partial<Record<PartId, number>> = { pencil: 2.5, fork: 4, whisk: 1.7, stapler: 2.6, flipper: 3, bander: 1.8, magnifier: 1.6 };
export function machinePower(cells: Cell[], levels: Partial<Record<PartId, number>> = {}) {
  let p = 0;
  for (const c of cells) {
    const st = partStats(c.id, levels[c.id] || 1);
    p += st.hp * (1 + st.defense) + st.dps * POWER_PER_DPS * (WEAPON_EDGE[c.id] ?? 1);
  }
  return Math.round(p);
}
/** Matchmaking band: rivals within ±15% of your power (Craft Clash-style 2× mismatches never happen). */
export const POWER_BAND = 0.15;
/** v0.1.27: a rival may be a bit weaker than that (25%), so Cardboard Carl keeps showing up and early fights vary more. */
export const POWER_BAND_BELOW = 0.25;
/** On a loss streak, aim this far under your power. */
export const LOSS_POWER = 0.88;
/**
 * Build the rival's machine for a match.
 * Copycat copies your machine (and levels) — but only if it's battle-ready; otherwise it borrows Sugar Rush's.
 */
export function setupRival(
  rival: RivalDef,
  trophies: number,
  player?: { cells: Cell[]; levels: Partial<Record<PartId, number>> },
  practice = false,
): RivalSetup {
  // Level from trophies, but never more than one above your own machine's average level.
  const cap = player ? Math.floor(averageLevel(player.cells, player.levels)) + 1 : 99;
  const level = practice ? 1 : Math.min(rivalLevel(trophies), cap);
  if (rival.cells === 'mirror') {
    if (player) return { rival, cells: copyCells(player.cells), levels: { ...player.levels }, style: STYLES[rival.style], level: 0, power: machinePower(player.cells, player.levels) };
    return setupRival({ ...rival, cells: (MEDIUM_RIVALS.includes(rival) ? MEDIUM_RIVALS : RIVALS)[0].cells }, trophies);
  }
  return atLevel(rival, level);
}
/** A roster rival with every part at one level (its weapons may be higher, see matchRival). */
function atLevel(rival: RivalDef, level: number, weaponLevel = level): RivalSetup {
  const cells = copyCells(rival.cells as Cell[]),
    levels: Partial<Record<PartId, number>> = {};
  for (const cell of cells) {
    const lv = (BY_ID[cell.id].atk || 0) > 0 ? weaponLevel : level;
    if (lv > 1) levels[cell.id] = lv;
  }
  return { rival, cells, levels, style: STYLES[rival.style], level, power: machinePower(cells, levels) };
}

/**
 * Matchmaking (what the game really uses): a rival from your trophy band whose POWER is within ±15% of
 * yours (aiming ~12% under after 2+ losses in a row). Each candidate may be fielded at a LOWER level than
 * its trophy level to fit the band, never higher. If nobody fits, the closest one is used. Seeded.
 */
export function matchRival(
  trophies: number,
  seed: number,
  recent: string[],
  lossStreak: number,
  player: { cells: Cell[]; levels: Partial<Record<PartId, number>> },
  /** Which list to draw from: RIVALS, or MEDIUM_RIVALS for a Medium machine (v0.1.31). */
  roster: RivalDef[] = RIVALS,
): RivalSetup & { playerPower: number } {
  const playerPower = machinePower(player.cells, player.levels),
    target = playerPower * (lossStreak >= LOSS_HELP ? LOSS_POWER : 1);
  let pool = eligibleRivals(trophies, roster);
  // (nobody that early: a Medium machine kept after a trophy slide still meets the first Medium rivals)
  if (!pool.length) pool = eligibleRivals(Math.min(...roster.map((r) => r.minTrophies)), roster);
  const fresh = pool.filter((r) => !recent.slice(-2).includes(r.id));
  if (fresh.length) pool = fresh;
  // best version (level) of each rival: closest to the target power
  // v0.1.31 (Medium): a rival with many parts fits your power with its BODY at a low level, but its weapons stay about
  // as good as your machine's. (At level 1 its only drill snapped in seconds and every fight was a free win.)
  const armed = roster !== RIVALS ? Math.max(1, Math.round(averageLevel(player.cells, player.levels))) : 1;
  const options = pool.map((r) => {
    const top = setupRival(r, trophies, player);
    let best = top;
    if (r.cells !== 'mirror')
      for (let lv = top.level - 1; lv >= 1; lv--) {
        const o = atLevel(r, lv, Math.max(lv, Math.min(armed, top.level)));
        if (Math.abs(o.power - target) < Math.abs(best.power - target)) best = o;
      }
    return best;
  });
  const off = (o: RivalSetup) => Math.abs(o.power / Math.max(1, target) - 1);
  let fits = options.filter((o) => off(o) <= (o.power < target ? POWER_BAND_BELOW : POWER_BAND));
  // On a loss streak, nobody stronger than you.
  if (lossStreak >= LOSS_HELP) fits = fits.filter((o) => o.power <= playerPower);
  if (!fits.length) {
    const closest = [...options].sort((a, b) => off(a) - off(b))[0];
    return { ...closest, playerPower };
  }
  const weights = fits.map((o) => 1 + 2 * Math.exp(-(trophies - o.rival.minTrophies) / 200));
  let roll = hash01(seed * 131 + trophies) * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < fits.length; i++) if ((roll -= weights[i]) < 0) return { ...fits[i], playerPower };
  return { ...fits[fits.length - 1], playerPower };
}

/** Trophies a part needs (Trophy Road) — used by tests to check rivals only use parts you could have too. */
export const partNeed = (id: PartId) => TROPHY_NEED[BY_ID[id].unlock] ?? 0;
