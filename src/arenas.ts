/**
 * Which ground a battle is fought on (v0.1.30).
 *
 * Hills & digging used to be an experimental switch. Now battles ROTATE between the flat lawn and the hill maps
 * (like Craft Clash's changing battle maps), and Settings → Arena can lock it to one kind.
 */
import { HILL_MAPS } from "./environment/hills";

/** Settings → Arena. */
export type ArenaMode = "mix" | "flat" | "hills";
export const ARENA_MODES: ArenaMode[] = ["mix", "flat", "hills"];
export const isArenaMode = (v: unknown): v is ArenaMode => typeof v === "string" && (ARENA_MODES as string[]).includes(v);

/** The flat lawn. Hill maps are 0, 1, 2… (their place in HILL_MAPS). */
export const FLAT = -1;
/** A new player's first fights are on flat ground: one new thing at a time. */
export const FLAT_FIRST = 2;

export const arenaName = (arena: number) => (arena === FLAT ? "Backyard Lawn" : HILL_MAPS[arena].name);
/** One short line about the ground, for the battle intro. */
export const arenaHint = (arena: number) => (arena === FLAT ? "Flat ground" : HILL_MAPS[arena].hint);

/**
 * Pick the next arena.
 * @param mode    the player's setting
 * @param battles battles played so far
 * @param last    the arena of the last battle (never the same one twice in a row, unless it's the only choice)
 * @param roll    random number 0..1
 */
export function pickArena(mode: ArenaMode, battles: number, last: number | null, roll: number): number {
  if (mode === "flat" || (mode === "mix" && battles < FLAT_FIRST)) return FLAT;
  const all = [...(mode === "mix" ? [FLAT] : []), ...HILL_MAPS.keys()],
    fresh = all.filter((a) => a !== last);
  return fresh[Math.min(fresh.length - 1, Math.floor(Math.max(0, roll) * fresh.length))];
}
