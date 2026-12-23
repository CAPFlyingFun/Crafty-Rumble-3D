/**
 * Materials (v0.1.18) — every part is a real household object, so every part gets real material numbers.
 *
 * Numbers come from the material research doc (sources listed there). A value marked ≈ in the doc is an
 * estimate, not a measured value. What the game uses:
 *  - density  (kg/m³)  → part weight: mass = density × fill × MASS_PER_DENSITY
 *  - strength (MPa)    → how easily a part gets hurt: weak materials take more damage (toughness)
 *  - hardness (relative, about Brinell) → who WEARS when two parts rub: only the softer one does
 *  - fails             → how it breaks (used by the damage visuals in a later version)
 *
 * Game scale: the real numbers set how materials COMPARE to each other; one toy factor in combat.ts keeps
 * fights about as long as before.
 */
import type { PartId } from "./catalog";

export type Failure = "splinter" | "crumble" | "dent" | "hole" | "split" | "tear" | "bend" | "shatter";

export interface Material {
  name: string;
  /** kg per m³ */
  density: number;
  /** breaking stress in MPa (bending for wood, tensile for metals/plastics, crush for foams) */
  strength: number;
  /** relative hardness (≈ Brinell). Only the softer side of a rubbing contact wears. */
  hardness: number;
  fails: Failure;
}

export const MATERIALS = {
  hss: { name: "High-speed steel", density: 8140, strength: 2100, hardness: 750, fails: "split" },
  spring: { name: "Spring steel", density: 7850, strength: 1700, hardness: 450, fails: "bend" },
  stainless: { name: "Stainless steel 304", density: 8030, strength: 560, hardness: 200, fails: "bend" },
  steel: { name: "Mild steel", density: 7850, strength: 400, hardness: 150, fails: "bend" },
  /** v0.1.24: a sewing thimble — hard plated steel that dents (it's a shell, not a wire, so it doesn't bend) */
  thimble: { name: "Plated steel (thimble)", density: 7850, strength: 420, hardness: 180, fails: "dent" },
  tinplate: { name: "Tinplate steel", density: 7850, strength: 350, hardness: 150, fails: "dent" },
  brass: { name: "Brass", density: 8500, strength: 370, hardness: 110, fails: "dent" },
  zamak: { name: "Zinc die-cast", density: 6600, strength: 270, hardness: 100, fails: "split" },
  aluminum: { name: "Aluminum can", density: 2700, strength: 275, hardness: 70, fails: "hole" },
  cuni: { name: "Copper-nickel", density: 8900, strength: 400, hardness: 110, fails: "dent" },
  glass: { name: "Soda-lime glass", density: 2500, strength: 50, hardness: 500, fails: "shatter" },
  birch: { name: "Birch wood", density: 585, strength: 100, hardness: 3.5, fails: "splinter" },
  pine: { name: "Pine", density: 450, strength: 70, hardness: 2.5, fails: "split" },
  abs: { name: "ABS plastic", density: 1070, strength: 45, hardness: 9, fails: "split" },
  pp: { name: "Polypropylene", density: 900, strength: 30, hardness: 6, fails: "bend" },
  pet: { name: "PET plastic", density: 1380, strength: 60, hardness: 8, fails: "tear" },
  rubber: { name: "Natural rubber", density: 1100, strength: 18, hardness: 0.6, fails: "tear" },
  vinyl: { name: "Eraser vinyl", density: 1250, strength: 10, hardness: 0.4, fails: "crumble" },
  cardboard: { name: "Corrugated cardboard", density: 125, strength: 3, hardness: 1, fails: "dent" },
  cork: { name: "Cork", density: 180, strength: 1, hardness: 0.4, fails: "crumble" },
  foam: { name: "Polyurethane foam", density: 30, strength: 0.8, hardness: 0.05, fails: "tear" },
  sugar: { name: "Sugar cube", density: 650, strength: 0.3, hardness: 1.5, fails: "crumble" },
  /** toy batteries and motors: a thin steel shell around a mixed inside */
  shell: { name: "Steel-shell toy part", density: 3000, strength: 300, hardness: 150, fails: "dent" },
  /** fuel bottle: PET bottle full of fuel (liquid is most of its weight) */
  fuel: { name: "Fuel bottle (PET)", density: 1000, strength: 60, hardness: 8, fails: "tear" },
} satisfies Record<string, Material>;
export type MaterialId = keyof typeof MATERIALS;

/**
 * Every part's material, and `fill` = how much of its space is solid material (a toothpick bundle is
 * mostly air; a wood cube is solid). Weight comes from density × fill.
 */
export const PART_MATERIAL: Record<PartId, { mat: MaterialId; fill: number }> = {
  core: { mat: "pine", fill: 4.2 }, // pine block with steel corner brackets (heavy on purpose)
  // ── v0.1.24 cockpits: weight = real material × how solid the shell is ──
  matchbox: { mat: "cardboard", fill: 0.6 }, // a thin cardboard tray + sleeve: almost nothing (0.09)
  bubble: { mat: "pet", fill: 0.2 }, // a clear PET bottle dome on a cap ring (0.34)
  wedge: { mat: "tinplate", fill: 0.09 }, // a tin truck cab + glass windshield (0.86)
  thimble: { mat: "thimble", fill: 0.22 }, // a solid steel thimble: heavy (2.11)
  canopy: { mat: "abs", fill: 0.35 }, // ABS toy-plane fuselage + clear canopy (0.46)
  sugar: { mat: "sugar", fill: 0.18 }, // v0.1.27: a real 1.6 cm cube is under a fifth of a wood block's volume (was heavier than wood!)
  wood: { mat: "pine", fill: 1 },
  cardboard: { mat: "cardboard", fill: 1 },
  stick: { mat: "birch", fill: 0.5 },
  popsicle: { mat: "birch", fill: 0.28 },
  lego: { mat: "abs", fill: 0.3 },
  cork: { mat: "cork", fill: 1 },
  eraser: { mat: "vinyl", fill: 0.28 },
  sponge: { mat: "foam", fill: 1 },
  spring: { mat: "spring", fill: 0.037 },
  band: { mat: "rubber", fill: 0.11 },
  can: { mat: "aluminum", fill: 0.115 }, // several flattened cans layered into a plate
  cardarmor: { mat: "cardboard", fill: 0.85 },
  coin: { mat: "cuni", fill: 0.072 },
  tin: { mat: "tinplate", fill: 0.1 },
  cap: { mat: "tinplate", fill: 0.04 },
  button: { mat: "abs", fill: 0.12 },
  spool: { mat: "pine", fill: 0.69 },
  lid: { mat: "tinplate", fill: 0.073 },
  tire_s: { mat: "rubber", fill: 0.37 },
  tire: { mat: "rubber", fill: 0.55 },
  tire_l: { mat: "rubber", fill: 0.93 },
  track: { mat: "rubber", fill: 0.9 },
  tread: { mat: "rubber", fill: 0.63 },
  tread_l: { mat: "rubber", fill: 1.19 },
  gear: { mat: "brass", fill: 0.037 },
  axle: { mat: "steel", fill: 0.033 },
  battery: { mat: "shell", fill: 0.15 },
  aa: { mat: "shell", fill: 0.082 },
  nine: { mat: "shell", fill: 0.136 },
  fuel: { mat: "fuel", fill: 0.9 },
  motor: { mat: "shell", fill: 0.14 },
  windup: { mat: "shell", fill: 0.07 },
  engine: { mat: "zamak", fill: 0.143 },
  ram: { mat: "birch", fill: 0.3 },
  pencil: { mat: "birch", fill: 0.28 },
  drill: { mat: "hss", fill: 0.07 },
  saw: { mat: "hss", fill: 0.06 },
  fork: { mat: "stainless", fill: 0.035 },
  whisk: { mat: "stainless", fill: 0.043 },
  stapler: { mat: "zamak", fill: 0.12 }, // steel jaws on a zinc body
  tape: { mat: "pp", fill: 0.37 },
  flipper: { mat: "spring", fill: 0.063 },
  bander: { mat: "abs", fill: 0.23 },
  magnifier: { mat: "glass", fill: 0.12 },
} as Record<PartId, { mat: MaterialId; fill: number }>;

/** Game kilograms per (kg/m³ × fill). Set so a solid pine wood cube weighs what it always did (0.55). */
export const MASS_PER_DENSITY = 0.55 / 450;

export const materialOf = (id: PartId): Material => MATERIALS[PART_MATERIAL[id]?.mat ?? "pine"];

/** A part's weight from its real material. */
export function materialMass(id: PartId) {
  const m = PART_MATERIAL[id];
  if (!m) return 0.5;
  return Math.round(MATERIALS[m.mat].density * m.fill * MASS_PER_DENSITY * 100) / 100;
}

/**
 * Toughness: how much more (or less) damage a part takes because of its material.
 * Weak materials (sugar, cardboard, foam) take up to 1.8×; steel takes 0.6×. A 60 MPa material takes 1×.
 */
export function toughness(id: PartId) {
  const s = materialOf(id).strength;
  return Math.min(1.8, Math.max(0.6, Math.pow(60 / s, 0.3)));
}

/**
 * Rubbing contact (a tool grinding a part): who wears, by hardness.
 * Returns the share of the hit that lands on the TARGET and the share that wears the TOOL itself.
 *  - tool 2× harder or more → the target takes it all (a drill into a toothpick)
 *  - target 2× harder or more → the tool wears instead (a toothpick against a drill)
 *  - in between → split, the softer side taking more (two steel blades: half each)
 */
export function wearSplit(toolId: PartId, targetId: PartId) {
  const r = materialOf(toolId).hardness / materialOf(targetId).hardness;
  const k = Math.min(1, Math.max(0, (Math.log2(r) + 1) / 2)); // 0 at r ≤ ½, 0.5 at r = 1, 1 at r ≥ 2
  return { target: k, tool: 1 - k };
}

/**
 * Joint glue (v0.1.20): how well a material HOLDS onto its neighbour (glue, screws and tape bite into it).
 * Pine = 1. Strong materials hold better (steel up to 1.3×); crumbly or squishy ones (sugar, cardboard,
 * cork, foam) hold worse (down to 0.6×). A joint between two parts uses the WEAKER side's glue: a steel
 * drill glued to cardboard is only as well-held as the cardboard lets it be.
 */
export function glue(id: PartId) {
  return Math.min(1.3, Math.max(0.6, Math.pow(materialOf(id).strength / 70, 0.2)));
}
export const jointGlue = (a: PartId, b: PartId) => Math.min(glue(a), glue(b));
