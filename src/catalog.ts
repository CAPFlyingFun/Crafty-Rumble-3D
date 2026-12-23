import { materialMass } from "./materials";
export type PartId =
  | 'core'
  | 'sugar'
  | 'wood'
  | 'cardboard'
  | 'stick'
  | 'cap'
  | 'tire'
  | 'track'
  | 'battery'
  | 'motor'
  | 'can'
  | 'ram'
  | 'drill'
  | 'saw'
  | 'gear'
  | 'axle'
  // ── parts: household part ids (v0.1.11, see the HOUSEHOLD section below) ──
  | HouseholdId
  // ── end parts ──
  // ── weapons: new household weapons (v0.1.11) ──
  | 'pencil'
  | 'fork'
  | 'whisk'
  | 'stapler'
  | 'flipper'
  | 'tape'
  | 'bander'
  | 'magnifier'
  // ── end weapons ──
  // ── v0.1.24 cockpits (the Starter cockpit keeps the old id 'core' so every save still loads) ──
  | CockpitId;
/**
 * One buildable part. Every part has HP and Mass; the other stats only matter for some part types
 * (v0.1.7 battle redo). Agents A (driving) and D (Workshop) read these exact field names.
 */
export interface Part {
  id: PartId;
  name: string;
  category: 'Frame' | 'Drive' | 'Power' | 'Tool';
  hp: number;
  mass: number;
  price: number;
  unlock: number;
  color: number;
  desc: string;
  // ── Tools (ram / drill / saw) ──
  /** ATK: damage dealt by one hit (before the target part's defense). */
  atk?: number;
  /** How many hits the tool lands per second while it touches the enemy. */
  hitsPerSec?: number;
  /** Energy spent each time the tool lands a hit. */
  energyPerHit?: number;
  // ── Motor ──
  /** Drive strength of a motor (bigger = stronger push). */
  power?: number;
  // ── Battery ──
  /** Energy this battery adds to the machine's energy pool. */
  energyCap?: number;
  // ── Wheels (cap / tire / track) ──
  /** Wheel friction against the ground (bigger = more traction). */
  grip?: number;
  /** Fastest speed this wheel can roll the machine (normal driving, before boost). */
  topSpeed?: number;
  // ── Holding strength (every part) ──
  /** How well this part is bolted to its neighbours. Each bond between two parts is as strong as the weaker one. */
  hold?: number;
  // ── Armor ──
  /** Fraction (0..1) of incoming damage this part blocks. 0.3 = blocks 30%. */
  defense?: number;
  /** Old name, kept so older code still works: damage per second = atk × hitsPerSec (filled in automatically). */
  damage?: number;
  /** Old name: tool energy per second = energyPerHit × hitsPerSec (filled in automatically). */
  energy?: number;
  // ── parts: household-part stats (v0.1.11) ──
  /** Wheel/track marker: 'wheel' = round wheel on a hinge, 'track' = tread on the chassis. (cap/tire/track are wheels by id.) */
  drive?: 'wheel' | 'track';
  /** Motor that runs on its own spring (wind-up): it still drives with no battery / no energy left. */
  selfPowered?: boolean;
  /** Extra energy per second this motor burns while the machine is driving (thirsty engines). */
  energyUse?: number;
  /** Share (0..1) of CRASH damage this part soaks up (sponge, eraser, spring). Weapon hits are not reduced. */
  absorb?: number;
  /** Bounciness of this part's collision shape (0..1). Springs bounce rammers back. */
  bounce?: number;
  /** Rubber bands: every bond touching this part, or touching a neighbour of it, gets this much stronger (0.3 = +30%). */
  bondBonus?: number;
  // ── end parts ──
}
/** Extra stats a part can have (everything that is not the basic name/HP/mass info). */
type Extra = Pick<Part, 'atk' | 'hitsPerSec' | 'energyPerHit' | 'power' | 'energyCap' | 'grip' | 'topSpeed' | 'defense'>
  // ── parts: household stats can be passed to p() too ──
  & Pick<Part, 'hold' | 'drive' | 'selfPowered' | 'energyUse' | 'absorb' | 'bounce' | 'bondBonus'>;
// ── end parts ──
/**
 * v0.1.7: every part's HP is 3× the original numbers, so a single crash can't pop a part off.
 * (The numbers in the PARTS list below are the original ones; this multiplies them.)
 */
export const HP_SCALE = 3;
/** Weapons (parts with ATK) get double HP on top of that, so they last a good part of the match. */
export const TOOL_HP_BONUS = 2;
const p = (
  id: PartId,
  name: string,
  category: Part['category'],
  hp: number,
  mass: number,
  price: number,
  unlock: number,
  color: number,
  desc: string,
  extra: Extra = {},
): Part => ({
  id,
  name,
  category,
  hp: hp * HP_SCALE * (extra.atk ? TOOL_HP_BONUS : 1),
  mass,
  price,
  unlock,
  color,
  desc,
  ...extra,
  // per-second helpers for older code (Workshop DPS etc.)
  damage: extra.atk && extra.hitsPerSec ? extra.atk * extra.hitsPerSec : undefined,
  energy: extra.energyPerHit && extra.hitsPerSec ? extra.energyPerHit * extra.hitsPerSec : undefined,
});
export const PARTS: Part[] = [
  // Frame / armor parts. `defense` = share of damage blocked.
  p('core', 'Starter cockpit', 'Frame', 110, 2.3, 0, 1, 0x9fbbaf, 'Keep this alive! You drive from here.', {
    defense: 0.2,
  }),
  p('sugar', 'Sugar cube', 'Frame', 18, 0.24, 8, 1, 0xfff3d6, 'Light and crumbly; very fragile.'),
  p('wood', 'Wood cube', 'Frame', 46, 0.55, 20, 1, 0xb77e46, 'Tougher, heavier structural block.', {
    defense: 0.1,
  }),
  p('cardboard', 'Cardboard cube', 'Frame', 25, 0.17, 9, 1, 0xbfa47b, 'Lightweight and forgiving.'),
  p('stick', 'Craft-stick frame', 'Frame', 38, 0.36, 14, 1, 0xd0a06a, 'A compact cross-braced frame segment.'),
  // Wheels: `grip` = friction, `topSpeed` = how fast they roll the machine.
  p('cap', 'Bottle-cap wheel', 'Drive', 32, 0.4, 18, 1, 0xd94c3d, 'Starter wheel made from a metal cap.', {
    grip: 0.9,
    topSpeed: 3.1,
  }),
  p('tire', 'Rubber tire', 'Drive', 60, 0.72, 52, 2, 0x303536, 'Better traction and durability.', {
    grip: 1.2,
    topSpeed: 3.4,
  }),
  p('track', 'Mini tracked wheel', 'Drive', 86, 1.18, 85, 3, 0x4f5c55, 'Heavy, high-traction rolling unit.', {
    grip: 1.4,
    topSpeed: 2.6,
  }),
  // Power parts.
  p('battery', 'Toy battery', 'Power', 42, 0.55, 27, 1, 0x64ac94, 'Adds energy capacity.', { energyCap: 50 }),
  p('motor', 'Toy motor', 'Power', 35, 0.52, 28, 1, 0x9baab0, 'Electric drive motor.', { power: 30 }),
  p('can', 'Soda-can armor', 'Frame', 53, 0.38, 31, 1, 0xb0bec5, 'Thin metal shielding.', { defense: 0.3 }),
  // Tools: ATK per hit × hits per second = damage per second (ram 8, drill 22, saw 27 — same as v0.1.6).
  // energyPerHit × hitsPerSec ≈ the old energy-per-second (ram 0.35, drill 1.8, saw 2.6).
  p('ram', 'Toothpick ram', 'Tool', 30, 0.22, 17, 1, 0xdab688, 'Toothpick spikes, one more with every upgrade (up to 10). Every hit shoves the rival back.', {
    atk: 5, // per toothpick: partStats gives 5 × picks
    hitsPerSec: 2,
    energyPerHit: 0.175,
  }),
  p('drill', 'Twist drill', 'Tool', 50, 0.72, 65, 1, 0xe6aa60, 'Spinning bit: steady damage that bores through weapons into the part behind. Digs dirt.', {
    atk: 4.4,
    hitsPerSec: 5,
    energyPerHit: 0.36,
  }),
  p('saw', 'Rotary blade', 'Tool', 44, 0.6, 77, 3, 0xb4c5c7, 'Fast spinning blade: the most damage up close, but hungry for energy.', {
    atk: 9,
    hitsPerSec: 3,
    energyPerHit: 0.87,
  }),
  // ── weapons: new household weapons (v0.1.11) ──
  // Each one has its own job (see src/weapons/defs.ts for HOW it attacks). They are NOT balanced to be
  // equal on purpose: pick the one that suits your machine. DPS = atk × hitsPerSec when every hit lands.
  p('pencil', 'Pencil lance', 'Tool', 22, 0.2, 24, 1, 0xf2c23a,
    'Longest reach. Pokes first and punches through weapons and armor, but weak hits and a brittle shaft.', {
    atk: 5, hitsPerSec: 1.6, energyPerHit: 0.3,
  }),
  p('fork', 'Fork prongs', 'Tool', 34, 0.34, 38, 1, 0xc9d1d4,
    'Four prongs, each lands its own hit. Shreds wide, flat bodies; poor against a narrow tip.', {
    atk: 2, hitsPerSec: 3, energyPerHit: 0.18, // lead v0.1.12: was 1.6 (prongs now meet weapons for real)
  }),
  p('whisk', 'Egg-beater whisk', 'Tool', 36, 0.42, 58, 2, 0xd8dde0,
    'Whirls fast with tiny hits. Double damage on light parts, half on armor.', {
    atk: 1.5, hitsPerSec: 8, energyPerHit: 0.1,
  }),
  p('stapler', 'Stapler smasher', 'Tool', 52, 0.95, 70, 2, 0x3b6fb6,
    'Slow, heavy CHOMP. Big hits that shake parts loose and shove the rival back. Heavy and hungry.', {
    atk: 12, hitsPerSec: 0.55, energyPerHit: 2.6, // lead v0.1.11: was 16 / 0.6, before its jaw could reach past wheels
  }),
  p('tape', 'Tape roller', 'Tool', 40, 0.4, 30, 1, 0xe9e4cf,
    'Sticky! Each hit gums up the rival for 2 s: slower wheels, weaker pushes and a slower weapon. Low damage.', {
    atk: 7, hitsPerSec: 2, energyPerHit: 0.25, // lead v0.1.11: was 4 (too weak alone)
  }),
  p('flipper', 'Spring flipper', 'Tool', 28, 0.6, 82, 3, 0x7fbf5a,
    'A spatula on a spring: FLINGS the rival into the air; it slams down on its own parts. Little direct damage.', {
    atk: 11, hitsPerSec: 0.5, energyPerHit: 1.2, // lead v0.1.12: was 6 / 0.25 / 3 energy and 34 HP (fights ran to time-up)
  }),
  p('bander', 'Rubber-band shooter', 'Tool', 34, 0.3, 88, 3, 0xe0604a,
    'Shoots rubber bands from range. Hits before they reach you, but drinks energy and is flimsy.', {
    atk: 9, hitsPerSec: 1.3, energyPerHit: 1,
  }),
  p('magnifier', 'Magnifier heat beam', 'Tool', 24, 0.36, 110, 3, 0x9fd8ff,
    'Focuses sunlight into a long beam that ignores armor. Low damage, very energy hungry, fragile glass.', {
    atk: 2.2, hitsPerSec: 6, energyPerHit: 0.2,
  }),
  // ── end weapons ──
  // ── v0.1.24 COCKPITS: see the COCKPITS section below ──
  p('gear', 'Brass gear', 'Drive', 34, 0.38, 39, 2, 0xc2924a, 'Decorative transmission block for now.'),
  p('axle', 'Mini axle', 'Drive', 32, 0.32, 21, 1, 0x909fa6, 'Structural axle adapter for now.'),
  // ── parts: household parts are added from HOUSEHOLD (below) ──
];
// ── end parts ──
// ───────────── parts: HOUSEHOLD PARTS (v0.1.11, agent: parts) ─────────────
/**
 * Everyday-object parts. Every one has a clear strength AND a weakness, so there is no single
 * "best" part — light vs tough, grip vs speed, power vs thirst.
 * (HP numbers here are the original scale; p() multiplies them by HP_SCALE like every other part.)
 * Unlock tiers: 1 = start, 2 = 100 trophies, 3 = 250, 4 = 450, 5 = 700 (see UNLOCK_TROPHIES).
 * Their 3D models live in household.ts; wheel sizes in HOUSEHOLD_WHEELS there.
 */
export type HouseholdId =
  | 'popsicle' | 'band' | 'lego' | 'cork' | 'eraser' | 'sponge' | 'spring'
  | 'cardarmor' | 'coin' | 'tin'
  | 'button' | 'spool' | 'tire_s' | 'tire_l' | 'lid' | 'tread' | 'tread_l'
  | 'aa' | 'nine' | 'fuel' | 'windup' | 'engine';
export const HOUSEHOLD: Part[] = [
  // ── structure: light vs tough vs squishy ──
  p('popsicle', 'Popsicle-stick crib', 'Frame', 30, 0.2, 12, 1, 0xe9c98f, 'Light log-cabin frame. Cheap and springy, but splinters fast.', { hold: 65 }),
  p('band', 'Rubber-band bundle', 'Frame', 26, 0.15, 24, 1, 0xd9534a, 'Ties everything around it on tighter: +30% holding strength nearby. Weak itself.', { hold: 70, bondBonus: 0.3 }),
  p('lego', 'Toy brick', 'Frame', 44, 0.4, 26, 2, 0x2f6fd6, 'Studs click in tight: the strongest hold of any block.', { hold: 120, defense: 0.05 }),
  p('cork', 'Cork block', 'Frame', 28, 0.08, 16, 1, 0xc59a63, 'Featherweight and a little cushiony (soaks 25% of crashes).', { hold: 45, absorb: 0.25 }),
  p('eraser', 'Eraser block', 'Frame', 40, 0.42, 22, 2, 0xf29bb0, 'Rubbery: soaks up 40% of crash damage. Heavy for its size.', { hold: 60, absorb: 0.4 }),
  p('sponge', 'Sponge bumper', 'Frame', 20, 0.05, 18, 2, 0xf5d547, 'Squishes crashes away (−65%), but drills and saws tear right through.', { hold: 40, absorb: 0.65 }),
  p('spring', 'Spring block', 'Frame', 34, 0.36, 34, 3, 0x8fb4c9, 'Boing! Bounces rammers back and soaks 35% of crash damage.', { hold: 70, absorb: 0.35, bounce: 0.7 }),
  // ── armor: block more damage, carry more weight ──
  p('cardarmor', 'Cardboard armor', 'Frame', 30, 0.13, 14, 1, 0xb08a5a, 'Cheap layered shielding. Blocks 15%.', { hold: 45, defense: 0.15 }),
  p('coin', 'Coin-mail plate', 'Frame', 58, 0.78, 48, 3, 0xc98a4b, 'Overlapping coins block 40% of damage. Heavy!', { hold: 100, defense: 0.4 }),
  p('tin', 'Tin-can bulwark', 'Frame', 75, 0.95, 64, 4, 0xc7ccd0, 'A whole can of beans: blocks 45%, but it is a brick to haul.', { hold: 105, defense: 0.45 }),
  // ── wheels & treads: grip vs speed vs size ──
  p('button', 'Button wheel', 'Drive', 22, 0.16, 14, 1, 0xe0573f, 'Tiny and quick, but low grip and almost no ground clearance.', { hold: 45, grip: 0.85, topSpeed: 3.8, drive: 'wheel' }),
  p('spool', 'Thread-spool wheel', 'Drive', 40, 0.38, 24, 1, 0xd8b07a, 'Wide wooden flanges: steady grip, modest speed.', { hold: 65, grip: 1.0, topSpeed: 2.9, drive: 'wheel' }),
  p('tire_s', 'Small rubber tire', 'Drive', 45, 0.5, 34, 2, 0x2d3233, 'A compact grippy tire for light builds.', { hold: 70, grip: 1.15, topSpeed: 3.1, drive: 'wheel' }),
  p('tire_l', 'Large rubber tire', 'Drive', 95, 1.25, 95, 4, 0x2a2f30, 'Big, grippy and fast. Needs a clear ring of space in its row.', { hold: 85, grip: 1.35, topSpeed: 3.9, drive: 'wheel' }),
  p('lid', 'Jar-lid wheel', 'Drive', 55, 0.7, 60, 3, 0xc93a2e, 'Huge and fast, but slippery metal. Needs a clear ring of space.', { hold: 70, grip: 0.95, topSpeed: 4.3, drive: 'wheel' }),
  p('tread', 'Toy tank tread', 'Drive', 70, 0.85, 58, 2, 0x56635b, 'Line several up in a row for a full tank track. Slow, huge grip.', { hold: 85, grip: 1.55, topSpeed: 2.4, drive: 'track' }),
  p('tread_l', 'Heavy tank tread', 'Drive', 120, 1.6, 110, 5, 0x4a5550, 'Monster tread: the most grip there is, armored (10%), very heavy.', { hold: 100, grip: 1.75, topSpeed: 2.2, defense: 0.1, drive: 'track' }),
  // ── power: energy vs weight, push vs thirst ──
  p('aa', 'AA battery pack', 'Power', 30, 0.3, 16, 1, 0x3fa66b, 'Two AA cells: a little energy, very light.', { hold: 60, energyCap: 32 }),
  p('nine', '9V battery', 'Power', 40, 0.5, 40, 2, 0x2e6fb0, 'Compact and punchy: lots of energy for its size.', { hold: 70, energyCap: 80 }),
  p('fuel', 'Fuel bottle', 'Power', 26, 0.9, 55, 3, 0xe0743a, 'A huge energy tank, but heavy and fragile. Protect it!', { hold: 45, energyCap: 150 }),
  p('windup', 'Wind-up motor', 'Power', 30, 0.26, 22, 1, 0x4c8fd6, 'Clockwork: keeps driving even with no energy left. Weak push.', { hold: 65, power: 16, selfPowered: true }),
  p('engine', 'Toy-car engine', 'Power', 64, 1.15, 90, 4, 0xb8402f, 'Big push, big thirst: burns extra energy while driving.', { hold: 90, power: 58, energyUse: 0.4 }),
];
PARTS.push(...HOUSEHOLD);
// ───────────── v0.1.24 COCKPITS ─────────────
/**
 * Six cockpits (Joshua: "make each unique rather than simply stronger than the previous one").
 * Each one's strengths and weaknesses come from what it's really made of (materials.ts: weight and
 * strength), its shape (its hitbox is its real shape: slopes and domes make hits glance off) and what
 * you can see out of it (its windows — the first-person camera sits at its seat, see SEATS in parts.ts).
 * Exactly one cockpit per machine; whichever one it is, losing it is a K.O.
 * The Starter cockpit keeps the id 'core' so old saves, save codes and rival machines keep working.
 */
export type CockpitId = 'matchbox' | 'bubble' | 'wedge' | 'thimble' | 'canopy';
export const COCKPITS: Part[] = [
  // featherweight cardboard tray: almost free and super light (machines get faster), but it crumples
  p('matchbox', 'Matchbox cab', 'Frame', 40, 0.09, 20, 1, 0xd9473a,
    'A cardboard matchbox cab. Featherweight and cheap, but flimsy, with only a small front window.', { hold: 55 }),
  // clear bottle dome on a metal cap: see in every direction, but the plastic dome is thin
  p('bubble', 'Bottle-cap bubble', 'Frame', 60, 0.34, 45, 2, 0x8fd3ff,
    'A clear bottle dome on a metal cap. The widest view of all, and round so hits slide off; the thin dome cracks.', { hold: 70, defense: 0.05 }),
  // truck cab: sloped windshield on a tin body; sits on top of a block, rams ride up its slope
  p('wedge', 'Wedge windshield', 'Frame', 85, 0.86, 70, 3, 0x3f7fb6,
    'A truck cab with a sloped windshield. Put it ON TOP of your machine: head-on hits glance up its slope.', { hold: 95, defense: 0.15 }),
  // a steel thimble: a tank of a cockpit, heavy, with a narrow slit to peek through
  p('thimble', 'Thimble pod', 'Frame', 130, 2.1, 95, 4, 0xb9bfc4,
    'A steel sewing thimble. The toughest cockpit there is, but heavy, and you peek through a narrow slit.', { hold: 120, defense: 0.3 }),
  // toy airplane canopy: long and low, the best forward view, light plastic
  p('canopy', 'Toy-plane canopy', 'Frame', 70, 0.46, 120, 5, 0xe8b23a,
    'A toy airplane cockpit: long, low and sleek, with the best view forward. Light plastic body.', { hold: 80, defense: 0.1 }),
];
PARTS.push(...COCKPITS);
/** Every cockpit id (the Starter cockpit's id is 'core'). */
export const COCKPIT_IDS: readonly PartId[] = ['core', ...COCKPITS.map((p) => p.id)];
const COCKPIT_SET = new Set<PartId>(COCKPIT_IDS);
/** Is this part a cockpit? (Any cockpit is "the core": the one part a machine must keep alive.) */
export const isCockpit = (id: PartId) => COCKPIT_SET.has(id);
// ───────────── end cockpits ─────────────
/** Trophies needed for each part `unlock` tier (Trophy Road). Tiers 4–5 are new in v0.1.11. */
export const UNLOCK_TROPHIES: Record<number, number> = { 1: 0, 2: 100, 3: 250, 4: 450, 5: 700 };
/** Gives drive (motors / engines / wind-up). */
export const isMotor = (id: PartId) => (BY_ID[id]?.power || 0) > 0;
/** Stores energy (batteries, fuel). */
export const isBattery = (id: PartId) => (BY_ID[id]?.energyCap || 0) > 0;
// ───────────── end parts ─────────────
/**
 * v0.1.27 real sizes: how much of its grid cell a loose object really fills (length, height, width).
 * One cell = a 3 cm toy wood block. Anything not listed fills its cell (blocks, armor plates) or sits in a
 * mount that does (motors, batteries, weapons). Models, hitboxes and weight all follow this.
 */
export const PART_SIZE: Partial<Record<PartId, [number, number, number]>> = {
  sugar: [0.56, 0.56, 0.56], // a sugar cube is about 1.6 cm: just over half a wood block
  cork: [0.8, 0.8, 0.8], // a bottle cork is about 2.4 cm across
  band: [0.78, 0.78, 0.78], // a wound-up bundle of rubber bands
  lego: [1, 0.7, 1], // a big 2×2 toy brick: 3.2 cm wide but only 2 cm tall
  eraser: [1, 0.5, 0.72], // a flat, long eraser
};
export const partSize = (id: PartId): [number, number, number] => PART_SIZE[id] ?? [1, 1, 1];
/** Share of a full cell's volume a part fills (1 = the whole cell). */
export const partVolume = (id: PartId) => partSize(id).reduce((a, b) => a * b, 1);
/** v0.1.18: every part's weight now comes from its real material (density × how solid it is, see materials.ts). */
for (const part of PARTS) part.mass = materialMass(part.id);
export const BY_ID = Object.fromEntries(PARTS.map((p) => [p.id, p])) as Record<PartId, Part>;
/**
 * Holding strength per part (v0.1.7). Crashes mostly shake parts loose by stressing these bonds;
 * a bond snaps when its stress passes its strength. Soft materials hold weakly, metal/wood strongly.
 */
const HOLD: Partial<Record<PartId, number>> = {
  core: 140, sugar: 30, wood: 90, cardboard: 50, stick: 60, cap: 55, tire: 75, track: 90,
  battery: 70, motor: 75, can: 95, ram: 60, drill: 85, saw: 80, gear: 80, axle: 70,
  // ── weapons: holding strength of the new weapons (a weapon's mount is as strong as the weapon) ──
  pencil: 45, fork: 120, whisk: 70, stapler: 95, tape: 70, flipper: 85, bander: 80, magnifier: 75,
  // ── end weapons ──
};
for (const part of PARTS) part.hold ??= HOLD[part.id]; // parts: household parts bring their own hold
export interface Cell {
  x: number;
  y: number;
  z: number;
  id: PartId;
  /**
   * v0.1.21 resize (like Blender's scale): how big this one part is, 0.5× … 2×. Missing = 1×
   * (old saves and every rival machine). Real physics follows: weight × s³ (it's a volume),
   * HP × s² (a thicker part is sturdier), and the model and its collision shapes grow by s.
   */
  s?: number;
  /**
   * v0.1.24 rotation (Rotate tool): quarter turns, packed in one small number so old saves and
   * save codes stay tiny. r & 3 = turns around Y (yaw: facing forward/back/sideways),
   * (r >> 2) & 3 = turns around Z (tilt: nose up / down). Missing or 0 = the part's normal way up.
   * The model, collision shape, outline, wheel axle, weapon direction and cockpit seat all follow it.
   */
  r?: number;
}
/** A part's rotation as {yaw, tilt} quarter turns (0..3 each). */
export const cellRot = (c: Pick<Cell, 'r'>) => {
  const r = c.r !== undefined && Number.isInteger(c.r) ? c.r & 15 : 0;
  return { yaw: r & 3, tilt: (r >> 2) & 3 };
};
/** Pack yaw/tilt quarter turns into a cell's `r` (undefined when it's the normal orientation). */
export const packRot = (yaw: number, tilt: number) => {
  const r = (((yaw % 4) + 4) % 4) | ((((tilt % 4) + 4) % 4) << 2);
  return r === 0 ? undefined : r;
};
/** Resize limits for one part (v0.1.21). */
export const SCALE_MIN = 0.5,
  SCALE_MAX = 2,
  SCALE_STEP = 0.25;
/** A part's size (1 when it was never resized). Clamped, so a hand-edited save can't break physics. */
export const cellScale = (c: Pick<Cell, 's'>) =>
  c.s === undefined || !Number.isFinite(c.s) ? 1 : Math.min(SCALE_MAX, Math.max(SCALE_MIN, c.s));
/** Weight and HP multipliers for a part resized to s. */
export const scaleMass = (s: number) => s * s * s,
  scaleHp = (s: number) => s * s;
/** Build space in cells (inclusive). */
export interface BuildSpace { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number }
/** A Small machine's build space (today's game). Bigger classes bring their own (src/sizeclass.ts). */
export const FIELD: BuildSpace = { minX: -4, maxX: 4, minY: -1, maxY: 4, minZ: -1, maxZ: 1 };
/**
 * v0.1.31: the space the Workshop is building in right now. The game sets it when you pick a machine size, so the
 * editor, the ghost and the "ready to battle" check all agree without passing it around. Default = Small.
 */
export const buildSpace: { current: BuildSpace } = { current: FIELD };
export const CELL = 0.56; // normalized physics units; visual micro-grid nominally 1 cm
// v0.1.25: the cockpit sits on TOP at the FRONT, like a truck cab, so the first-person view looks out over the
// ram instead of into the wood block (the battery takes the cockpit's old middle spot, low and central).
export const STARTER: Cell[] = [
  { id: 'battery', x: 0, y: 0, z: 0 },
  { id: 'stick', x: -1, y: 0, z: 0 },
  { id: 'wood', x: 1, y: 0, z: 0 }, // v0.1.7: sturdy wood block holds the ram + front wheels (was sugar)
  { id: 'core', x: 1, y: 1, z: 0 }, // the Starter cockpit, on the wood block, nothing in front of its window
  { id: 'motor', x: 0, y: 1, z: 0 }, // v0.1.27: right behind the cockpit, so losing the wood block doesn't drop the whole machine
  { id: 'ram', x: 2, y: 0, z: 0 },
  ...[-1, 1].flatMap((x) => [-1, 1].map((z) => ({ id: 'cap' as const, x, y: 0, z }))),
];
/** The starter layout before v0.1.25 (cockpit in the middle). Older saves look like this; tests built on its
 * exact shape use it. */
export const CLASSIC_STARTER: Cell[] = [
  { id: 'core', x: 0, y: 0, z: 0 },
  { id: 'stick', x: -1, y: 0, z: 0 },
  { id: 'wood', x: 1, y: 0, z: 0 },
  { id: 'battery', x: 0, y: 1, z: 0 },
  { id: 'motor', x: -1, y: 1, z: 0 },
  { id: 'ram', x: 2, y: 0, z: 0 },
  ...[-1, 1].flatMap((x) => [-1, 1].map((z) => ({ id: 'cap' as const, x, y: 0, z }))),
];
export function copyCells(cells: Cell[]) {
  return cells.map((c) => ({ ...c }));
}
export const key = (c: Pick<Cell, 'x' | 'y' | 'z'>) => `${c.x},${c.y},${c.z}`;
export function adjacent(a: Cell, b: Cell) {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.z - b.z) === 1;
}
export function connected(cells: Cell[]): Set<string> {
  const core = cells.find((c) => isCockpit(c.id)); // v0.1.24: any cockpit
  const seen = new Set<string>();
  if (!core) return seen;
  const queue = [core];
  while (queue.length) {
    const c = queue.pop()!;
    if (seen.has(key(c))) continue;
    seen.add(key(c));
    for (const n of cells) if (adjacent(c, n) && !seen.has(key(n))) queue.push(n);
  }
  return seen;
}
export const wheel = (id: PartId) => id === 'cap' || id === 'tire' || id === 'track' || !!BY_ID[id]?.drive; // parts: + household wheels/treads
/** v0.1.23: every part reachable from `start` by touching faces (one connected machine). */
function groupFrom(cells: Cell[], start: Cell | undefined): Set<string> {
  const seen = new Set<string>();
  if (!start) return seen;
  const queue = [start];
  while (queue.length) {
    const c = queue.pop()!;
    if (seen.has(key(c))) continue;
    seen.add(key(c));
    for (const n of cells) if (adjacent(c, n) && !seen.has(key(n))) queue.push(n);
  }
  return seen;
}
export const TOUCH_RULE = 'Every part must touch another block.';
/**
 * v0.1.23 — the Workshop's building rule (Joshua: "place the core or any other part anywhere as long as it's
 * touching a block"). The core can be moved, swapped or removed like any part; the only rules are: inside the
 * grid, one part per cell, at most one core, and all parts form ONE touching group.
 * A battle still needs exactly one core (validate() / ready() below).
 */
export function buildCheck(cells: Cell[], space: BuildSpace = buildSpace.current): string | null {
  if (!cells.length) return 'Keep at least one block to build on.';
  if (cells.filter((c) => isCockpit(c.id)).length > 1) return 'A machine can only have one cockpit.';
  return shapeCheck(cells, space) || (groupFrom(cells, cells[0]).size !== cells.length ? TOUCH_RULE : null);
}
/** Grid bounds + one part per cell. */
function shapeCheck(cells: Cell[], space: BuildSpace): string | null {
  if (
    cells.some(
      (c) =>
        !Object.hasOwn(BY_ID, c.id) ||
        !Number.isInteger(c.x) ||
        !Number.isInteger(c.y) ||
        !Number.isInteger(c.z) ||
        c.x < space.minX ||
        c.x > space.maxX ||
        c.y < space.minY ||
        c.y > space.maxY ||
        c.z < space.minZ ||
        c.z > space.maxZ,
    )
  )
    return 'A component is outside the grid.';
  if (new Set(cells.map(key)).size !== cells.length) return 'Two parts occupy the same cell.';
  return null;
}
/** Ready for battle: exactly one core, and every part connected to it. */
export function validate(cells: Cell[], space: BuildSpace = buildSpace.current): string | null {
  if (cells.filter((c) => isCockpit(c.id)).length !== 1) return 'Add the cockpit: every machine needs exactly one.';
  return shapeCheck(cells, space) || (connected(cells).size !== cells.length ? 'Every part must connect to the cockpit.' : null);
}
export function ready(cells: Cell[], space: BuildSpace = buildSpace.current): string | null {
  return (
    validate(cells, space) ||
    (!cells.some((c) => wheel(c.id))
      ? 'Add a wheel or track.'
      : !cells.some((c) => isMotor(c.id)) // parts: any motor/engine counts
        ? 'Add a motor.'
        : !cells.some((c) => isBattery(c.id) || BY_ID[c.id]?.selfPowered) // a wind-up motor needs no battery
          ? 'Add a battery.'
          : null)
  );
}
export const rank = (xp: number) => 1 + Math.floor(xp / 100);
/** Upgrade bonus per level above 1: +22% HP and +20% tool ATK for each LV. */
export const HP_PER_LEVEL = 0.22,
  ATK_PER_LEVEL = 0.2,
  /** +15% holding strength per upgrade level */
  HOLD_PER_LEVEL = 0.15;
/**
 * The real numbers for one part at an upgrade level (what the UI should show).
 * Stats a part does not have come back as 0.
 */
// ── v0.1.21 (Joshua's idea): the toothpick ram is built one toothpick at a time ──
/** Damage each toothpick adds to the ram. */
export const RAM_PICK_ATK = 5;
/** Most toothpicks a ram can hold (= the top upgrade level). */
export const MAX_PICKS = 10;
/**
 * How many toothpicks a ram has at an upgrade level: LV 1 = 1 pick, every upgrade adds one, up to 10.
 * (Old saves keep their ram level, so a LV 4 ram simply has 4 picks.)
 */
export const ramPicks = (level = 1) => Math.max(1, Math.min(MAX_PICKS, Math.floor(level)));
export function partStats(id: PartId, level = 1) {
  const p = BY_ID[id],
    up = Math.max(0, level - 1),
    // ram: 5 ATK per toothpick (1 pick = 5 … 10 picks = 50). Every other tool: +20% ATK per level.
    atk = id === 'ram' ? RAM_PICK_ATK * ramPicks(level) : (p.atk || 0) * (1 + ATK_PER_LEVEL * up),
    hitsPerSec = p.hitsPerSec || 0;
  return {
    hp: p.hp * (1 + HP_PER_LEVEL * up),
    mass: p.mass,
    atk,
    hitsPerSec,
    /** damage per second = ATK × hits per second */
    dps: atk * hitsPerSec,
    energyPerHit: p.energyPerHit || 0,
    power: p.power || 0,
    energyCap: p.energyCap || 0,
    grip: p.grip || 0,
    topSpeed: p.topSpeed || 0,
    defense: p.defense || 0,
    /** how well it's bolted on (bond strength) */
    hold: (p.hold || 0) * (1 + HOLD_PER_LEVEL * up),
  };
}
/** Base energy every machine has, before batteries add their energyCap. */
export const BASE_ENERGY = 50;
/**
 * Totals for a whole machine (Workshop top bar).
 * grip / topSpeed are averages over the wheels; energy = base + every battery's energyCap.
 */
export function stats(cells: Cell[], levels: Partial<Record<PartId, number>> = {}) {
  const t = cells.reduce(
    (a, c) => {
      const s = partStats(c.id, levels[c.id] || 1),
        isWheel = wheel(c.id),
        size = cellScale(c); // v0.1.21: a resized part weighs s³ and has s² HP
      return {
        hp: a.hp + s.hp * scaleHp(size),
        mass: a.mass + s.mass * scaleMass(size),
        dps: a.dps + s.dps,
        atk: a.atk + s.atk,
        power: a.power + s.power,
        energy: a.energy + s.energyCap,
        wheels: a.wheels + Number(isWheel),
        grip: a.grip + (isWheel ? s.grip : 0),
        topSpeed: a.topSpeed + (isWheel ? s.topSpeed : 0),
      };
    },
    { hp: 0, mass: 0, dps: 0, atk: 0, power: 0, energy: BASE_ENERGY, wheels: 0, grip: 0, topSpeed: 0 },
  );
  // turn the wheel sums into averages (0 when there are no wheels)
  const n = Math.max(1, t.wheels);
  return { ...t, grip: t.grip / n, topSpeed: t.topSpeed / n };
}
export interface Save {
  credits: number;
  xp: number;
  wins: number;
  losses: number;
  inventory: Partial<Record<PartId, number>>;
  levels: Partial<Record<PartId, number>>;
  blueprints: { Fixed: Cell[]; Free: Cell[] };
  build: 'Fixed' | 'Free';
  mode: { portrait: 'auto' | 'manual'; landscape: 'auto' | 'manual' };
  quality: 'auto' | 'low' | 'high';
}
export function fresh(): Save {
  const inventory: Save['inventory'] = {};
  for (const c of STARTER) inventory[c.id] = (inventory[c.id] || 0) + 1;
  inventory.sugar = 8;
  inventory.wood = 4;
  inventory.cardboard = 4;
  inventory.stick = 4;
  inventory.cap = 6;
  inventory.battery = 2;
  inventory.motor = 2;
  inventory.ram = 2;
  inventory.can = 2;
  inventory.drill = 1;
  return {
    credits: 300,
    xp: 0,
    wins: 0,
    losses: 0,
    inventory,
    levels: {},
    blueprints: { Fixed: copyCells(STARTER), Free: copyCells(STARTER) },
    build: 'Fixed',
    mode: { portrait: 'auto', landscape: 'manual' },
    quality: 'auto',
  };
}
export function resultFor(
  pCore: number,
  eCore: number,
  pRemaining: number,
  eRemaining: number,
): 'VICTORY' | 'DEFEAT' | 'DRAW' {
  if (pCore <= 0 && eCore <= 0) return 'DRAW';
  if (eCore <= 0) return 'VICTORY';
  if (pCore <= 0) return 'DEFEAT';
  return Math.abs(pRemaining - eRemaining) < 0.001 ? 'DRAW' : pRemaining > eRemaining ? 'VICTORY' : 'DEFEAT';
}
export const reward = (r: 'VICTORY' | 'DEFEAT' | 'DRAW') =>
  r === 'VICTORY'
    ? { credits: 120, xp: 100 }
    : r === 'DRAW'
      ? { credits: 55, xp: 60 }
      : { credits: 35, xp: 45 };
