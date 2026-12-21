import { UNLOCK_TROPHIES } from './catalog';
/**
 * Progression & rewards (v0.1.11, agent ai).
 *
 * The whole "Earn → Upgrade" half of the loop lives here as small, testable functions that read and
 * change the save object. main.ts calls them; nothing here touches the screen.
 *
 * Rules we keep (approved):
 *  - No real money, no paywalls, no forced waiting walls. Everything is earned by playing.
 *  - Gems: loss 1 / draw 2 / win 6. Trophies: +25 / +10 / −8 (never below 0).
 *
 * What's new in v0.1.11:
 *  - Chest kinds: Wooden, Silver and Golden. Wins hand them out in a fixed, fair cycle.
 *  - NO real-time timers anywhere (player reviews of similar games hate 2-hour boxes). A Wooden Chest
 *    opens instantly; Silver needs 1 more battle, Golden 2 more battles (ANY result counts, all chests
 *    count down together). Or open any chest right now for 2 gems per battle left (one win = 6 gems).
 *  - Chest odds are shown on the chest, and every chest guarantees a useful part: one you don't own
 *    yet (or one on your machine). Parts you already have lots of turn into coins instead.
 *  - Opened chests show their loot first; you may reroll the loot once for a few gems, then Collect.
 *  - Practice battles: an easy rival, coins only, no trophies to lose — there's always a fight you can win.
 *  - Loss-streak helper: after 2 losses in a row the next rival is the easiest one in your band.
 *  - Win streak bonus coins, a First Win of the Day bonus, daily missions (3 a day), Trophy Road
 *    rewards (coins, gems, chests at trophy milestones), daily gem deals (coins, part bundles, level-ups),
 *    and commander shards that raise your commanders' levels.
 *  - Old saves get the new fields with safe defaults (migrateProgress).
 */
import { PARTS, BY_ID, reward, isCockpit, type PartId } from './catalog';

/* ───────────── Economy numbers (tune here) ───────────── */
export type Result = 'VICTORY' | 'DRAW' | 'DEFEAT';
/** Gems per match result (approved). */
export const GEMS: Record<Result, number> = { VICTORY: 6, DRAW: 2, DEFEAT: 1 };
/** Trophies per match result (approved; never below 0). */
export const TROPHIES: Record<Result, number> = { VICTORY: 25, DRAW: 10, DEFEAT: -8 };
/** Part "unlock" tier → trophies needed (Trophy Road part unlocks). */
// lead (v0.1.11): one source of truth with the parts agent's tiers (1:0 2:100 3:250 4:450 5:700)
export const TROPHY_NEED: Record<number, number> = UNLOCK_TROPHIES;
/** Chest slots on the home screen. */
export const CHEST_SLOTS = 4;
/** Open-now price: gems per battle still needed. */
export const GEMS_PER_BATTLE = 2;
/** You own this many of a part already? Then a chest pays its price in coins instead (no useless duplicates). */
export const DUPLICATE_CAP = 8;
/** Losses in a row before the next rival is picked from the easy end of your band. */
export const LOSS_HELP = 2;
/** Practice battle coins (no trophies, no gems, no chest). */
export const PRACTICE_COINS: Record<'VICTORY' | 'DRAW' | 'DEFEAT', number> = { VICTORY: 40, DRAW: 20, DEFEAT: 10 };
/** Gems to reroll an opened chest's loot (once per chest). */
export const REROLL_GEMS = 3;
/** Coins you get instead of a chest when all slots are full (so a win always pays something extra). */
export const OVERFLOW_COINS = 25;
/** First Win of the Day bonus. */
export const FIRST_WIN = { coins: 100, gems: 5 };
/** Win streak bonus: +10 coins for each win in a row after the first, at most +50. */
export const streakBonus = (streak: number) => Math.min(50, Math.max(0, streak - 1) * 10);
/** Bonus for claiming all three daily missions. */
export const ALL_MISSIONS_GEMS = 5;
/** Finishing all three daily missions also gives this chest (ready to open; coins if the slots are full). */
export const ALL_MISSIONS_CHEST: 'silver' = 'silver';
/** Win-streak bar: every this-many wins in a row gives a bonus chest (ready to open). */
export const STREAK_CHEST_EVERY = 5;
export const STREAK_CHEST: 'silver' = 'silver';

/* ───────────── Chests ───────────── */
export type ChestKind = 'wood' | 'silver' | 'gold';
/** A chest in a slot. `battles` = battles still to play before it opens for free (0 = ready). */
export interface Chest {
  kind: ChestKind;
  battles: number;
}
export interface ChestInfo {
  name: string;
  /** Battles to play before it opens for free (no real-time waiting). */
  battles: number;
  coins: [number, number];
  /** How many parts inside (min..max). */
  parts: [number, number];
  /** Commander shards: chance (0..1), min, max. */
  shards: [number, number, number];
  /** Bonus gems: chance (0..1), min, max. */
  gems: [number, number, number];
  /** Panel colour for the chest art. */
  color: string;
}
export const CHEST_INFO: Record<ChestKind, ChestInfo> = {
  wood: { name: 'Wooden Chest', battles: 0, coins: [30, 80], parts: [1, 2], shards: [0.4, 1, 3], gems: [0.1, 1, 3], color: '#C8874A' },
  silver: { name: 'Silver Chest', battles: 1, coins: [80, 160], parts: [2, 3], shards: [0.75, 3, 6], gems: [0.35, 2, 5], color: '#B7C6D4' },
  gold: { name: 'Golden Chest', battles: 2, coins: [200, 350], parts: [3, 5], shards: [1, 6, 10], gems: [0.7, 5, 10], color: '#FFC83D' },
};
/** Wins hand out chests in this repeating order (no luck needed for the good ones). */
export const CHEST_CYCLE: ChestKind[] = ['wood', 'wood', 'silver', 'wood', 'wood', 'silver', 'wood', 'gold'];

/** What an opened chest gave (shown on the chest screen, applied on Collect). */
export interface ChestLoot {
  kind: ChestKind;
  coins: number;
  gems: number;
  parts: Partial<Record<PartId, number>>;
  shards: Record<string, number>;
  /** True once the loot was rerolled (only one reroll per chest). */
  rerolled: boolean;
  /** Coins that came from duplicates (parts you already had plenty of). */
  dupeCoins: number;
}

/* ───────────── Missions ───────────── */
export type MissionKind = 'win' | 'play' | 'damage' | 'parts' | 'ko' | 'chest' | 'upgrade';
export interface Mission {
  kind: MissionKind;
  goal: number;
  progress: number;
  coins: number;
  gems: number;
  claimed: boolean;
}
/** The mission menu. Each day 3 different kinds are picked from here. */
const MISSION_POOL: Record<MissionKind, { goal: number; coins: number; gems: number }> = {
  win: { goal: 2, coins: 80, gems: 3 },
  play: { goal: 3, coins: 60, gems: 2 },
  damage: { goal: 1500, coins: 70, gems: 2 },
  parts: { goal: 6, coins: 70, gems: 2 },
  ko: { goal: 1, coins: 90, gems: 3 },
  chest: { goal: 1, coins: 50, gems: 2 },
  upgrade: { goal: 1, coins: 50, gems: 2 },
};
/** Text for a mission, e.g. "Win 2 battles". */
export function missionText(m: Pick<Mission, 'kind' | 'goal'>) {
  const n = m.goal;
  switch (m.kind) {
    case 'win': return `Win ${n} battle${n > 1 ? 's' : ''}`;
    case 'play': return `Play ${n} battles`;
    case 'damage': return `Deal ${n.toLocaleString('en-US')} damage`;
    case 'parts': return `Knock off ${n} rival parts`;
    case 'ko': return 'Destroy a rival cockpit (K.O.)';
    case 'chest': return 'Open a chest';
    case 'upgrade': return 'Upgrade a part';
  }
}

/* ───────────── Daily gem deals ───────────── */
export interface Deal {
  id: string;
  label: string;
  gems: number;
  coins?: number;
  part?: { id: PartId; n: number };
  levelUp?: PartId;
}

/* ───────────── Trophy Road rewards ───────────── */
export interface RoadStep {
  at: number;
  coins?: number;
  gems?: number;
  chest?: ChestKind;
}
const ROAD_FIXED: RoadStep[] = [
  { at: 30, coins: 100 },
  { at: 60, chest: 'wood' },
  { at: 100, gems: 10 },
  { at: 150, chest: 'silver' },
  { at: 200, coins: 300 },
  { at: 250, chest: 'gold' },
  { at: 320, gems: 15 },
  { at: 400, chest: 'silver' },
  { at: 500, coins: 600 },
  { at: 600, chest: 'gold' },
  { at: 750, gems: 25 },
  { at: 1000, chest: 'gold', coins: 1000 },
];
/**
 * All Trophy Road reward steps up to `upTo` trophies. The road never ends: after 1000 there's a
 * Silver Chest + 5 gems every 100 trophies, and every 500th a Golden Chest + 10 gems instead.
 */
export function roadSteps(upTo = 1000): RoadStep[] {
  const out = [...ROAD_FIXED];
  for (let at = 1100; at <= upTo; at += 100)
    out.push(at % 500 === 0 ? { at, chest: 'gold', gems: 10 } : { at, chest: 'silver', gems: 5 });
  return out;
}
/** The next Trophy Road reward above your trophies. */
export const nextRoadStep = (trophies: number) => roadSteps(trophies + 200).find((r) => r.at > trophies) ?? null;

/* ───────────── Save fields ───────────── */
/** Everything v0.1.11 adds to the save. */
export interface ProgressFields {
  /** Wins in a row right now, and the best ever. */
  streak: number;
  bestStreak: number;
  /** Losses in a row right now (the loss-streak helper picks an easier rival). */
  lossStreak: number;
  /** Day (YYYY-MM-DD) of the last First Win bonus. */
  firstWinDay: string;
  /** Battles played (rewarded matches) — also seeds rival picks. */
  battles: number;
  /** Position in CHEST_CYCLE. */
  chestCycle: number;
  daily: { day: string; missions: Mission[]; bonusClaimed: boolean; deals: string[] };
  /** Trophy Road reward steps already given (their `at` values). */
  roadClaimed: number[];
  /** Commander shards per commander id. */
  shards: Record<string, number>;
  /** Last rivals fought (newest last, max 5). */
  recentRivals: string[];
  /** An opened chest waiting for Collect (survives closing the app). */
  pendingChest: ChestLoot | null;
  /** Lifetime totals. */
  totals: { damage: number; partsBroken: number; kos: number };
}
/** The parts of the full save these functions read and change. */
export interface ProgressSave extends ProgressFields {
  credits: number;
  gems: number;
  trophies: number;
  xp: number;
  wins: number;
  losses: number;
  inventory: Partial<Record<PartId, number>>;
  levels: Partial<Record<PartId, number>>;
  chests: Chest[];
}

/** Local calendar day as YYYY-MM-DD (missions and the first-win bonus reset at local midnight). */
export const dayKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const KINDS: ChestKind[] = ['wood', 'silver', 'gold'];
/** Old chests ({readyAt}) become ready-to-open chests; new ones keep their battle count. */
const fixChest = (c: Record<string, unknown>): Chest => ({
  kind: KINDS.includes(c.kind as ChestKind) ? (c.kind as ChestKind) : 'wood',
  battles: typeof c.battles === 'number' && Number.isFinite(c.battles) ? Math.max(0, c.battles) : 0,
});
/**
 * Upgrade any older save: add the v0.1.11 fields with defaults, never drop anything.
 * Trophy Road rewards already passed count as claimed (no surprise flood of rewards).
 * Safe to call on an already-migrated save (it keeps valid values).
 */
export function migrateProgress<T extends object>(s: T): T & ProgressFields {
  const o = s as Record<string, unknown> & Partial<ProgressSave>;
  const trophies = num(o.trophies, 0);
  const daily = o.daily && typeof o.daily === 'object' && Array.isArray(o.daily.missions) ? o.daily : null;
  return Object.assign(s, {
    streak: num(o.streak, 0),
    lossStreak: num(o.lossStreak, 0),
    bestStreak: num(o.bestStreak, 0),
    firstWinDay: typeof o.firstWinDay === 'string' ? o.firstWinDay : '',
    battles: num(o.battles, num(o.wins, 0) + num(o.losses, 0)),
    chestCycle: num(o.chestCycle, 0),
    daily: daily
      ? { day: String(daily.day || ''), missions: daily.missions, bonusClaimed: !!daily.bonusClaimed, deals: Array.isArray(daily.deals) ? daily.deals : [] }
      : { day: '', missions: [], bonusClaimed: false, deals: [] },
    roadClaimed: Array.isArray(o.roadClaimed) ? o.roadClaimed.filter((n) => Number.isFinite(n)) : roadSteps(trophies).filter((r) => r.at <= trophies).map((r) => r.at),
    shards: o.shards && typeof o.shards === 'object' ? o.shards : {},
    recentRivals: Array.isArray(o.recentRivals) ? o.recentRivals.slice(-5) : [],
    pendingChest: o.pendingChest && typeof o.pendingChest === 'object' ? o.pendingChest : null,
    totals: {
      damage: num(o.totals?.damage, 0),
      partsBroken: num(o.totals?.partsBroken, 0),
      kos: num(o.totals?.kos, 0),
    },
    // old chests had real-time timers; they all become ready to open now
    chests: Array.isArray(o.chests)
      ? (o.chests as unknown[]).filter((c) => c && typeof c === 'object').map((c) => fixChest(c as Record<string, unknown>))
      : [],
  }) as T & ProgressFields;
}

/* ───────────── Seeded random ───────────── */
/** A seeded random generator (mulberry32): same seed → same numbers. */
export function rng(seed: number) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const daySeed = (day: string) => [...day].reduce((h, ch) => Math.imul(h ^ ch.charCodeAt(0), 16777619), 2166136261);
const int = (r: () => number, lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));

/* ───────────── Daily missions & deals ───────────── */
/** The 3 missions for a day (the same for everyone on that day; always 3 different kinds). */
export function missionsFor(day: string): Mission[] {
  const r = rng(daySeed(day));
  const kinds = Object.keys(MISSION_POOL) as MissionKind[];
  // Fisher–Yates shuffle with the day's seed, then take the first 3
  for (let i = kinds.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [kinds[i], kinds[j]] = [kinds[j], kinds[i]];
  }
  return kinds.slice(0, 3).map((kind) => ({ kind, ...MISSION_POOL[kind], progress: 0, claimed: false }));
}
/** Start a new day's missions (and deals) when the day changed. Returns true if it reset. */
export function ensureDaily(s: ProgressSave, now: Date) {
  const day = dayKey(now);
  if (s.daily.day === day && s.daily.missions.length) return false;
  s.daily = { day, missions: missionsFor(day), bonusClaimed: false, deals: [] };
  return true;
}
/** Add progress to today's missions of one kind. Returns the missions that just got completed. */
export function addMission(s: ProgressSave, kind: MissionKind, amount: number, now: Date) {
  ensureDaily(s, now);
  const done: Mission[] = [];
  for (const m of s.daily.missions)
    if (m.kind === kind && m.progress < m.goal) {
      m.progress = Math.min(m.goal, m.progress + amount);
      if (m.progress >= m.goal) done.push(m);
    }
  return done;
}
/** Claim a finished mission's reward. */
export function claimMission(s: ProgressSave, index: number) {
  const m = s.daily.missions[index];
  if (!m || m.claimed || m.progress < m.goal) return null;
  m.claimed = true;
  s.credits += m.coins;
  s.gems += m.gems;
  return m;
}
/** Claim the all-missions bonus (when all three are claimed). */
export function claimMissionBonus(s: ProgressSave) {
  if (s.daily.bonusClaimed || !s.daily.missions.length || !s.daily.missions.every((m) => m.claimed)) return false;
  s.daily.bonusClaimed = true;
  s.gems += ALL_MISSIONS_GEMS;
  if (!addChest(s, ALL_MISSIONS_CHEST, true)) s.credits += CHEST_INFO[ALL_MISSIONS_CHEST].coins[1];
  return true;
}

/** Parts you can get right now (unlocked on the Trophy Road; never the core). */
export const unlockedParts = (trophies: number) =>
  PARTS.filter((p) => !isCockpit(p.id) && trophies >= (TROPHY_NEED[p.unlock] ?? 0)).map((p) => p.id); // v0.1.24: cockpits are bought, never piled up from chests

/**
 * Today's 3 gem deals: a coin pack, a part bundle and a level-up for one of your machine's parts.
 * @param buildParts ids of the parts on your current machine (the level-up picks one of them)
 */
export function dealsFor(day: string, trophies: number, levels: Partial<Record<PartId, number>>, buildParts: PartId[]): Deal[] {
  const r = rng(daySeed(day) ^ 0x51ed27);
  const pool = unlockedParts(trophies);
  const bundle = pool[Math.floor(r() * pool.length)] ?? 'wood';
  const n = BY_ID[bundle].price >= 50 ? 2 : 4;
  const deals: Deal[] = [
    { id: 'coins', label: '300 coins', gems: 10, coins: 300 },
    { id: 'bundle', label: `${n}× ${BY_ID[bundle].name}`, gems: Math.max(4, Math.round((BY_ID[bundle].price * n) / 25)), part: { id: bundle, n } },
  ];
  const upgradable = [...new Set(buildParts)].filter((id) => (levels[id] || 1) < 10);
  if (upgradable.length) {
    const id = upgradable[Math.floor(r() * upgradable.length)];
    const lv = levels[id] || 1;
    deals.push({ id: 'level', label: `${BY_ID[id].name} → LV ${lv + 1}`, gems: 3 + lv * 2, levelUp: id });
  }
  return deals;
}
/** Buy a deal with gems (each deal once per day). Returns an error message or null. */
export function buyDeal(s: ProgressSave, deal: Deal, now: Date): string | null {
  ensureDaily(s, now);
  if (s.daily.deals.includes(deal.id)) return 'Already bought today';
  if (s.gems < deal.gems) return `Needs ${deal.gems} gems`;
  s.gems -= deal.gems;
  s.daily.deals.push(deal.id);
  if (deal.coins) s.credits += deal.coins;
  if (deal.part) s.inventory[deal.part.id] = (s.inventory[deal.part.id] || 0) + deal.part.n;
  if (deal.levelUp) {
    s.levels[deal.levelUp] = Math.min(10, (s.levels[deal.levelUp] || 1) + 1);
    addMission(s, 'upgrade', 1, now);
  }
  return null;
}

/* ───────────── Commander shards ───────────── */
/** Total shards needed for each commander level (LV 1 … 6). */
export const COMMANDER_LEVELS = [0, 10, 25, 50, 90, 150];
export function commanderLevel(shards: number) {
  let lv = 1;
  for (let i = 1; i < COMMANDER_LEVELS.length; i++) if (shards >= COMMANDER_LEVELS[i]) lv = i + 1;
  const next = COMMANDER_LEVELS[lv] ?? null; // shards needed for the next level (null = max)
  return { level: lv, next };
}

/* ───────────── Chest helpers ───────────── */
export const chestReady = (c: Chest) => c.battles <= 0;
/** Gems to open this chest right now (0 when it's ready). */
export const openNowCost = (c: Chest) => Math.max(0, c.battles) * GEMS_PER_BATTLE;
/** Every battle played (any result) counts down every chest. */
export function countDownChests(s: ProgressSave) {
  for (const c of s.chests) c.battles = Math.max(0, c.battles - 1);
}
/** Put a chest into a free slot. Returns false if every slot is full. */
export function addChest(s: ProgressSave, kind: ChestKind, ready = false) {
  if (s.chests.length >= CHEST_SLOTS) return false;
  s.chests.push({ kind, battles: ready ? 0 : CHEST_INFO[kind].battles });
  return true;
}
/** The odds printed on a chest (so opening one never feels like hidden gambling). */
export function chestOdds(kind: ChestKind) {
  const i = CHEST_INFO[kind];
  return {
    coins: i.coins,
    parts: [i.parts[0] + (kind === 'wood' ? 0 : 1), i.parts[1] + (kind === 'wood' ? 0 : 1)] as [number, number],
    shardChance: Math.round(i.shards[0] * 100),
    shards: [i.shards[1], i.shards[2]] as [number, number],
    gemChance: Math.round(i.gems[0] * 100),
    gems: [i.gems[1], i.gems[2]] as [number, number],
  };
}

/**
 * Roll a chest's loot.
 * Parts come from what's unlocked for you, cheaper parts more often; Silver and Golden chests always
 * include at least one part from your highest unlocked tier.
 */
export function rollChest(
  kind: ChestKind,
  seed: number,
  trophies: number,
  commanderIds: string[],
  owned: Partial<Record<PartId, number>> = {},
  buildParts: PartId[] = [],
): ChestLoot {
  const info = CHEST_INFO[kind],
    r = rng(seed);
  const loot: ChestLoot = { kind, coins: int(r, info.coins[0], info.coins[1]), gems: 0, parts: {}, shards: {}, rerolled: false, dupeCoins: 0 };
  /** Add a part — or its price in coins if you already own plenty of it. */
  const give = (id: PartId) => {
    if ((owned[id] || 0) + (loot.parts[id] || 0) >= DUPLICATE_CAP) {
      loot.dupeCoins += BY_ID[id].price;
      loot.coins += BY_ID[id].price;
    } else loot.parts[id] = (loot.parts[id] || 0) + 1;
  };
  const pool = unlockedParts(trophies);
  const weight = (id: PartId) => 100 / (BY_ID[id].price + 20);
  const total = pool.reduce((a, id) => a + weight(id), 0);
  const pick = () => {
    let roll = r() * total;
    for (const id of pool) if ((roll -= weight(id)) < 0) return id;
    return pool[pool.length - 1];
  };
  // The guaranteed useful part: one you don't own yet, else one that's on your machine (spares/repairs).
  const fresh = pool.filter((id) => !(owned[id] || 0));
  const useful = fresh.length ? fresh : buildParts.filter((id) => !isCockpit(id) && pool.includes(id));
  const n = int(r, info.parts[0], info.parts[1]);
  for (let i = 0; i < n; i++) give(i === 0 && useful.length ? useful[Math.floor(r() * useful.length)] : pick());
  if (kind !== 'wood') {
    // Silver and Golden add one part from your highest unlocked tier
    const top = Math.max(...pool.map((id) => BY_ID[id].unlock));
    const best = pool.filter((id) => BY_ID[id].unlock === top);
    give(best[Math.floor(r() * best.length)]);
  }
  if (commanderIds.length && r() < info.shards[0]) {
    const who = commanderIds[Math.floor(r() * commanderIds.length)];
    loot.shards[who] = int(r, info.shards[1], info.shards[2]);
  }
  if (r() < info.gems[0]) loot.gems = int(r, info.gems[1], info.gems[2]);
  return loot;
}

/**
 * Open the chest in slot i: free when ready, otherwise for 2 gems per battle left.
 * The loot waits in s.pendingChest until collectChest() (so the player sees it, and may reroll once).
 */
export function openChest(
  s: ProgressSave,
  i: number,
  seed: number,
  commanderIds: string[],
  buildParts: PartId[] = [],
  now = new Date(),
): { loot?: ChestLoot; paid?: number; error?: string } {
  const c = s.chests[i];
  if (!c) return { error: 'No chest there' };
  if (s.pendingChest) return { error: 'Collect your last chest first' };
  const cost = openNowCost(c);
  if (cost > s.gems) return { error: `Needs ${cost} gems — or play ${c.battles} more battle${c.battles > 1 ? 's' : ''}` };
  s.gems -= cost;
  s.chests.splice(i, 1);
  s.pendingChest = rollChest(c.kind, seed, s.trophies, commanderIds, s.inventory, buildParts);
  addMission(s, 'chest', 1, now);
  return { loot: s.pendingChest, paid: cost };
}
/** Reroll the opened chest's loot once for REROLL_GEMS. */
export function rerollChest(s: ProgressSave, seed: number, commanderIds: string[], buildParts: PartId[] = []) {
  const p = s.pendingChest;
  if (!p || p.rerolled || s.gems < REROLL_GEMS) return false;
  s.gems -= REROLL_GEMS;
  s.pendingChest = { ...rollChest(p.kind, seed, s.trophies, commanderIds, s.inventory, buildParts), rerolled: true };
  return true;
}
/** Add the opened chest's loot to the save. */
export function collectChest(s: ProgressSave) {
  const p = s.pendingChest;
  if (!p) return null;
  s.credits += p.coins;
  s.gems += p.gems;
  for (const [id, n] of Object.entries(p.parts) as [PartId, number][]) s.inventory[id] = (s.inventory[id] || 0) + n;
  for (const [id, n] of Object.entries(p.shards)) s.shards[id] = (s.shards[id] || 0) + n;
  s.pendingChest = null;
  return p;
}

/* ───────────── After a battle ───────────── */
/** What happened in the battle (measured by main.ts from the Match). */
export interface MatchStats {
  result: Result;
  /** Damage your machine dealt (HP taken off the rival's parts). */
  damage: number;
  /** Rival parts knocked off or destroyed. */
  partsBroken: number;
  /** True if you destroyed the rival's core. */
  ko: boolean;
  rivalId?: string;
  /** Practice battle: coins only (no trophies, gems, chests or streaks), but it counts for missions and chests. */
  practice?: boolean;
}
/** Everything the results screen shows. */
export interface RewardSummary {
  result: Result;
  coins: number;
  gems: number;
  trophies: number;
  xp: number;
  chest: ChestKind | null;
  /** Coins given instead of a chest when the slots were full. */
  overflowCoins: number;
  streak: number;
  streakCoins: number;
  /** True when this win completed the win-streak bar (bonus chest). */
  streakChest: boolean;
  firstWin: boolean;
  road: RoadStep[];
  /** Road chests that didn't fit, paid as coins instead. */
  roadOverflowCoins: number;
  /** Missions this battle completed (ready to claim). */
  missionsDone: Mission[];
  /** Losses in a row after this battle (≥ LOSS_HELP → the next rival is an easier one). */
  lossStreak: number;
  practice: boolean;
}

/**
 * Hand out a battle's rewards and update streaks, missions, Trophy Road and chests.
 * Call once per real (non-sandbox, non-test-drive) battle.
 */
export function applyMatch(s: ProgressSave, m: MatchStats, now: Date): RewardSummary {
  ensureDaily(s, now);
  const r = m.result,
    base = reward(r),
    day = dayKey(now);
  const sum: RewardSummary = {
    result: r, coins: base.credits, gems: GEMS[r], trophies: Math.max(-s.trophies, TROPHIES[r]), xp: base.xp,
    chest: null, overflowCoins: 0, streak: 0, streakCoins: 0, streakChest: false, firstWin: false, road: [], roadOverflowCoins: 0, missionsDone: [],
    lossStreak: s.lossStreak, practice: !!m.practice,
  };
  // every battle (any result, practice too) counts down the chests in your slots
  countDownChests(s);
  s.battles++;
  if (m.rivalId) s.recentRivals = [...s.recentRivals, m.rivalId].slice(-5);
  s.totals.damage += Math.round(m.damage);
  s.totals.partsBroken += m.partsBroken;
  if (m.ko) s.totals.kos++;
  const missions = () => [
    ...addMission(s, 'play', 1, now),
    ...(r === 'VICTORY' ? addMission(s, 'win', 1, now) : []),
    ...addMission(s, 'damage', Math.round(m.damage), now),
    ...addMission(s, 'parts', m.partsBroken, now),
    ...(m.ko ? addMission(s, 'ko', 1, now) : []),
  ];
  if (m.practice) {
    // Practice: a small, sure payout. Nothing to lose.
    Object.assign(sum, { coins: PRACTICE_COINS[r], gems: 0, trophies: 0, xp: 0, streak: s.streak });
    s.credits += sum.coins;
    sum.missionsDone = missions();
    return sum;
  }
  // loss streak (drives the easier-rival helper)
  if (r === 'DEFEAT') s.lossStreak++;
  else if (r === 'VICTORY') s.lossStreak = 0;
  sum.lossStreak = s.lossStreak;
  // win streak (a draw keeps it, a loss ends it)
  if (r === 'VICTORY') s.streak++;
  else if (r === 'DEFEAT') s.streak = 0;
  s.bestStreak = Math.max(s.bestStreak, s.streak);
  sum.streak = s.streak;
  if (r === 'VICTORY') {
    sum.streakCoins = streakBonus(s.streak);
    // win-streak bar: 5 in a row → a bonus chest, ready to open (coins if every slot is full)
    if (s.streak % STREAK_CHEST_EVERY === 0) {
      sum.streakChest = true;
      if (!addChest(s, STREAK_CHEST, true)) sum.overflowCoins += CHEST_INFO[STREAK_CHEST].coins[1];
    }
    if (s.firstWinDay !== day) {
      s.firstWinDay = day;
      sum.firstWin = true;
    }
    // chest from the cycle, or coins if the slots are full
    const kind = CHEST_CYCLE[s.chestCycle % CHEST_CYCLE.length];
    if (addChest(s, kind)) {
      sum.chest = kind;
      s.chestCycle++;
    } else sum.overflowCoins += OVERFLOW_COINS;
  }
  // wallet
  s.credits += sum.coins + sum.streakCoins + sum.overflowCoins + (sum.firstWin ? FIRST_WIN.coins : 0);
  s.gems += sum.gems + (sum.firstWin ? FIRST_WIN.gems : 0);
  s.trophies += sum.trophies;
  s.xp += base.xp;
  if (r === 'VICTORY') s.wins++;
  else if (r === 'DEFEAT') s.losses++;
  // Trophy Road: give every reward step reached for the first time
  for (const step of roadSteps(s.trophies + 1))
    if (step.at <= s.trophies && !s.roadClaimed.includes(step.at)) {
      s.roadClaimed.push(step.at);
      sum.road.push(step);
      s.credits += step.coins || 0;
      s.gems += step.gems || 0;
      if (step.chest && !addChest(s, step.chest, true)) {
        const c = CHEST_INFO[step.chest].coins[1];
        s.credits += c;
        sum.roadOverflowCoins += c;
      }
    }
  sum.missionsDone = missions();
  return sum;
}
