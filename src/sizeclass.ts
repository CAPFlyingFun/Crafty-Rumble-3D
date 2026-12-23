/*
 * Crafty Rumble 3D — vehicle size classes (agent: parts, v0.1.11).
 *
 * Machines come in five classes, from a palm-sized Micro to a garage-filling Monster.
 * A class sets:
 *  - maxBlocks:  how many parts a machine of this class may use (cockpit included),
 *  - grid:       the build space (cells) — the same shape as FIELD in catalog.ts,
 *  - trophies:   Trophy Road trophies needed to unlock the class,
 *  - banned:     parts too big for the class (e.g. a Micro can't carry a jar lid or a car engine).
 *
 * PARTS ARE THE SAME REAL SIZE IN EVERY CLASS (v0.1.31). A sugar cube is a sugar cube: a bigger class gives you
 * room for more of them, it never blows them up. (The old plan to scale up whole cells is gone.)
 *
 * SMALL IS THE CLASSIC GAME: its grid is exactly FIELD and it has no block limit beyond the grid, so
 * every existing save and blueprint stays valid as a Small machine.
 * MICRO is the same physics with a tight 10-block budget and a smaller grid (the starter fits).
 * MEDIUM (v0.1.31) is two blocks longer and two blocks WIDER, with a 40-part budget and its own rivals
 * (MEDIUM_RIVALS in rivals.ts). The budget also keeps phones fast: 40 + 40 parts is about the most they draw well.
 * LARGE / MONSTER are defined but still marked `comingSoon`.
 */
import {BY_ID, FIELD, type BuildSpace, type Cell, type PartId, buildCheck} from './catalog';

export type SizeClassId = 'micro' | 'small' | 'medium' | 'large' | 'monster';
export interface SizeClass {
  id: SizeClassId;
  name: string;
  /** Short line for the UI. */
  blurb: string;
  /** Most parts allowed on one machine (core included). */
  maxBlocks: number;
  /** Build space in cells (inclusive), same shape as FIELD. */
  grid: BuildSpace;
  /** Trophies needed to unlock (Trophy Road). */
  trophies: number;
  /** Not playable yet: show it locked with a "coming soon" tag. */
  comingSoon: boolean;
  /** Parts that don't fit this class. */
  banned: PartId[];
}

/** Parts that are too big for the smallest machines. */
const BULKY: PartId[] = ['lid', 'tire_l', 'tread_l', 'engine', 'tin', 'fuel'];

export const SIZE_CLASSES: SizeClass[] = [
  {
    id: 'micro',
    name: 'Micro',
    blurb: 'Palm-sized. 10 parts, quick and nimble.',
    maxBlocks: 10,
    grid: {minX: -2, maxX: 2, minY: -1, maxY: 2, minZ: -1, maxZ: 1},
    trophies: 0,
    comingSoon: false,
    banned: BULKY,
  },
  {
    id: 'small',
    name: 'Small',
    blurb: 'The classic backyard brawler.',
    maxBlocks: (FIELD.maxX - FIELD.minX + 1) * (FIELD.maxY - FIELD.minY + 1) * (FIELD.maxZ - FIELD.minZ + 1),
    grid: {...FIELD},
    trophies: 0,
    comingSoon: false,
    banned: [],
  },
  {
    id: 'medium',
    name: 'Medium',
    blurb: 'Longer and wider: 40 parts and room for big wheels.',
    maxBlocks: 40,
    grid: {minX: -5, maxX: 5, minY: -1, maxY: 5, minZ: -2, maxZ: 2},
    trophies: 1200,
    comingSoon: false,
    banned: [],
  },
  {
    id: 'large',
    name: 'Large',
    blurb: 'Toy-chest titans.',
    maxBlocks: 300,
    grid: {minX: -6, maxX: 6, minY: -1, maxY: 6, minZ: -2, maxZ: 2},
    trophies: 2500,
    comingSoon: true,
    banned: ['button'],
  },
  {
    id: 'monster',
    name: 'Monster',
    blurb: 'Garage-filling monsters. Jar lids for wheels!',
    maxBlocks: 480,
    grid: {minX: -8, maxX: 8, minY: -1, maxY: 7, minZ: -3, maxZ: 3},
    trophies: 4500,
    comingSoon: true,
    banned: ['button', 'sugar'],
  },
];
export const SIZE_BY_ID = Object.fromEntries(SIZE_CLASSES.map((c) => [c.id, c])) as Record<SizeClassId, SizeClass>;
/** The class every existing save plays in. */
export const DEFAULT_CLASS: SizeClassId = 'small';

/** Can this class be picked right now? (unlocked by trophies and not "coming soon") */
export function classPlayable(id: SizeClassId, trophies: number) {
  const c = SIZE_BY_ID[id];
  return !c.comingSoon && trophies >= c.trophies;
}
/** May this part be used in this class? */
export function partAllowed(id: SizeClassId, part: PartId) {
  return !SIZE_BY_ID[id].banned.includes(part);
}
/**
 * Check a machine against a class: block budget, build space and banned parts, on top of the
 * normal rules (validate() in catalog.ts). Returns a message for the player, or null when fine.
 */
export function validateClass(cells: Cell[], id: SizeClassId): string | null {
  const c = SIZE_BY_ID[id];
  if (cells.length > c.maxBlocks) return `${c.name} machines can use at most ${c.maxBlocks} parts.`;
  const g = c.grid;
  if (cells.some((p) => p.x < g.minX || p.x > g.maxX || p.y < g.minY || p.y > g.maxY || p.z < g.minZ || p.z > g.maxZ))
    return `That part is outside the ${c.name} build space.`;
  const bad = cells.find((p) => !partAllowed(id, p.id));
  if (bad) return `${BY_ID[bad.id].name} is too big for a ${c.name} machine.`;
  // (v0.1.23: the building rule — the core may be moved or missing while you build; a battle still needs it)
  return buildCheck(cells, g);
}
/** The build space the Workshop checks against. (Micro uses Small's, so its own friendlier message shows instead.) */
export const classSpace = (id: SizeClassId): BuildSpace => (id === 'micro' ? FIELD : SIZE_BY_ID[id].grid);
/** The smallest playable-shape class a machine fits in (for showing a "Micro" / "Small" badge). */
export function smallestClass(cells: Cell[]): SizeClassId | null {
  for (const c of SIZE_CLASSES) if (!validateClass(cells, c.id)) return c.id;
  return null;
}
