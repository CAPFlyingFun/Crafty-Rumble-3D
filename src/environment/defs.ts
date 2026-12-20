/*
 * ENVIRONMENTS AS DATA (env agent, v0.1.11).
 *
 * A location is just a description: its ground colours, how much grass, which giant props lie
 * around, which little creatures live there and what the far backdrop looks like. The builders in
 * this folder turn a description into 3D. A new place (another garden, a beach, a sand pit, the
 * Moon…) is a new entry in ENVIRONMENTS — no new code needed unless it has a brand-new kind of prop.
 *
 * Coordinates are arena units (the machines are ~1–1.5 units long; 1 unit ≈ 3 cm in the story,
 * so a bottle cap is ~1 unit across and a blade of lawn grass is 2–5 units tall).
 * The camera looks from +z toward −z. The fighting strip is z = −2 … +2 around x = −13.7 … +13.7.
 * Props must stay BEHIND it (z < −2.2) so nothing ever hides the action; only very low things
 * (ground grass under 0.3 tall) may sit at the front lip, where they show below the machines.
 * And they must stay IN FRONT of the lawn's end (z > −6.9) and low, so a band of sky stays
 * visible at the top of the battle view (the camera looks ~16° down: far things climb the screen).
 */
import type { SoilPalette } from "./textures";

/** Kinds of big props the builder knows how to make. */
export type PropKind =
  | "giantBlade" // a huge grass blade (3D, sways)
  | "clover" // a clover plant: stem + three heart leaves (3D, sways)
  | "pebble" // a rounded stone (3D)
  | "leaf" // a fallen leaf lying on the ground (textured)
  | "bottleCap" // a dropped crimped bottle cap (3D)
  | "matchstick" // a burnt-out match (3D)
  | "dandelion" // a seed-puff flower (billboard picture, far back)
  | "daisy"; // a daisy (billboard picture, far back)

export interface PropPlacement {
  kind: PropKind;
  x: number;
  z: number;
  /** size multiplier (1 = natural size for that kind) */
  scale?: number;
  /** turn around the vertical axis (radians) */
  rot?: number;
  /** extra colour (cap colour, leaf colour, pebble colour…) */
  color?: number;
  /** drop on low quality (decoration that isn't needed to read the scene) */
  optional?: boolean;
}

export interface EnvironmentDef {
  id: string;
  name: string;
  /** Which world it's on (for future planets). */
  planet: "Earth" | string;
  /** Ground colours (top soil, deep soil, pebbles, lawn). */
  soil: SoilPalette;
  /** Colour of the worn track the machines drive on (tints the dirt texture; white = as painted). */
  trackTint: number;
  /** Colour of the grassy strips beside the track (tints the lawn texture). */
  grassTint: number;
  grass: {
    /** blades per square unit on the lawn behind the arena (thinned on low quality) */
    density: number;
    /** shortest / tallest ground blade (units) */
    height: [number, number];
    /** blade colours (dark → light), picked at random per blade */
    colors: number[];
  };
  /** Hand-placed props (behind the arena) plus `scatter` random ones made from a seed. */
  props: PropPlacement[];
  scatter: { kind: PropKind; count: number; zRange: [number, number]; scale: [number, number] }[];
  creatures: { butterflies: number; ladybugs: number; motes: number; butterflyColors: number[] };
  /**
   * Far background: fence planks colour and bush colours (null / [] = none). Off for the Earth
   * locations so the procedural sky shows; kept for places that want a wall or hedge horizon.
   */
  backdrop: { fence: number | null; bushes: number[] };
}

/** BACKYARD (Earth): the default. A lawn edge with a worn dirt patch where the machines fight. */
export const BACKYARD: EnvironmentDef = {
  id: "backyard",
  name: "Backyard",
  planet: "Earth",
  soil: {
    top: 0xa77c52,
    deep: 0x5a3a24,
    pebbles: [0x9c958a, 0xb4a690, 0x8a8278, 0xc8bba2, 0x7a6f62],
    lawn: 0x5d8a3c,
  },
  trackTint: 0xffffff,
  grassTint: 0xe8f0d8,
  grass: {
    density: 36,
    height: [0.18, 0.62],
    colors: [0x3f6e2c, 0x4f8435, 0x67a043, 0x7fb552, 0x92c060],
  },
  props: [
    { kind: "bottleCap", x: -9.8, z: -5.4, rot: 0.4, color: 0xd23a2c },
    { kind: "leaf", x: 5.2, z: -3.6, scale: 1.1, rot: 0.9, color: 0xc9822e },
    { kind: "leaf", x: -15.5, z: -4.6, scale: 0.9, rot: -1.2, color: 0xb6a040, optional: true },
    { kind: "matchstick", x: 10.5, z: -2.9, rot: 0.25 },
    { kind: "pebble", x: -2.6, z: -2.7, scale: 1.3, color: 0xa79f92 },
    { kind: "pebble", x: -2.0, z: -3.1, scale: 0.7, color: 0x8f877b },
    { kind: "pebble", x: 13.8, z: -3.5, scale: 1.7, color: 0xb9ac95 },
    { kind: "pebble", x: -12.0, z: -2.8, scale: 1.0, color: 0x9a8e7e },
    { kind: "clover", x: 1.4, z: -4.2, scale: 1.2 },
    { kind: "clover", x: 2.6, z: -5.0, scale: 1.0 },
    { kind: "clover", x: -10.2, z: -4.4, scale: 1.3 },
    { kind: "clover", x: 8.0, z: -5.4, scale: 1.1, optional: true },
    { kind: "clover", x: -4.8, z: -5.8, scale: 0.9, optional: true },
    { kind: "dandelion", x: -5.5, z: -6.2, scale: 1.0 },
    { kind: "dandelion", x: 12.5, z: -6.2, scale: 1.15, optional: true },
    { kind: "daisy", x: 3.5, z: -6.2, scale: 0.85 },
    { kind: "daisy", x: -14.0, z: -6.2, scale: 1.0, optional: true },
    { kind: "daisy", x: 18.0, z: -6.2, scale: 1.1, optional: true },
  ],
  scatter: [
    { kind: "giantBlade", count: 70, zRange: [-3.2, -6.5], scale: [0.6, 1.3] },
    { kind: "pebble", count: 26, zRange: [-2.3, -6.5], scale: [0.25, 0.7] },
  ],
  creatures: { butterflies: 2, ladybugs: 2, motes: 40, butterflyColors: [0xf2b134, 0x7fb6e8, 0xf5f0e6] },
  backdrop: { fence: null, bushes: [] },
};

/** GARDEN PATH (Earth): paler gravelly ground beside the vegetable patch, fewer blades, more stones. */
export const GARDEN_PATH: EnvironmentDef = {
  ...BACKYARD,
  id: "garden-path",
  name: "Garden Path",
  soil: {
    top: 0xb9a587,
    deep: 0x6b5643,
    pebbles: [0xd8d2c6, 0xc2b8a8, 0xa9a197, 0xe6dfd0, 0x8f877c],
    lawn: 0x6b8f44,
  },
  grass: { density: 22, height: [0.15, 0.5], colors: [0x4c7a33, 0x5e8f3c, 0x78a84c, 0x9bbd64] },
  props: [
    { kind: "pebble", x: -6, z: -2.8, scale: 2.0, color: 0xd2cabb },
    { kind: "pebble", x: -4.6, z: -3.3, scale: 1.2, color: 0xbab0a0 },
    { kind: "pebble", x: 7.5, z: -3.0, scale: 1.8, color: 0xc9bfae },
    { kind: "leaf", x: 1.5, z: -3.8, rot: 2.2, color: 0x7d9a3a },
    { kind: "bottleCap", x: 12, z: -5.4, rot: 1.1, color: 0x2f74e0 },
    { kind: "clover", x: -1.5, z: -4.6, scale: 1.1 },
    { kind: "daisy", x: -8, z: -6.2, scale: 1.0 },
    { kind: "daisy", x: 9, z: -6.2, scale: 1.1 },
  ],
  scatter: [
    { kind: "giantBlade", count: 45, zRange: [-3.4, -6.5], scale: [0.5, 1.1] },
    { kind: "pebble", count: 60, zRange: [-2.3, -6.5], scale: [0.25, 0.9] },
  ],
  creatures: { butterflies: 3, ladybugs: 1, motes: 30, butterflyColors: [0xffffff, 0xf2b134] },
};

export const ENVIRONMENTS: Record<string, EnvironmentDef> = {
  [BACKYARD.id]: BACKYARD,
  [GARDEN_PATH.id]: GARDEN_PATH,
};

let current = BACKYARD;
/** The location the next match is built in (Backyard unless something picks another one). */
export const currentEnvironment = () => current;
/** Pick the location for the next match by id (unknown ids are ignored). */
export function setEnvironment(id: string) {
  if (ENVIRONMENTS[id]) current = ENVIRONMENTS[id];
}
