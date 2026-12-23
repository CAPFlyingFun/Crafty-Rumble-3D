/**
 * Progression screens (v0.1.11, agent ai): chest slots, chest sheet, chest opening (loot),
 * daily missions, daily bonus + gem deals, Trophy Road, and the reward rows on the results screen.
 *
 * Everything here just BUILDS HTML strings from the save; main.ts puts them on screen and handles the
 * taps. Buttons carry data-prog="<action>" (+ data-arg) and main.ts's progAction() does the work.
 * Styling: the shared Liquid Glass classes (.modal, .card, .btn …) plus a few extras in progress.css.
 */
import { SIZE_CLASSES } from './sizeclass';
import { BY_ID, PARTS, type PartId } from './catalog';
import {
  CHEST_INFO, CHEST_SLOTS, REROLL_GEMS, FIRST_WIN, ALL_MISSIONS_GEMS, TROPHY_NEED, LOSS_HELP, PRACTICE_COINS, DUPLICATE_CAP,
  chestReady, openNowCost, chestOdds, missionText, roadSteps, dealsFor, dayKey, commanderLevel, streakBonus,
  type Chest, type ChestKind, type ChestLoot, type ProgressSave, type RewardSummary, type RoadStep,
} from './progression';
import { STYLE_TIPS, type RivalSetup } from './rivals';
import { STREAK_CHEST_EVERY, STREAK_CHEST, ALL_MISSIONS_CHEST, nextRoadStep } from './progression';
import './progress.css';

/** Which progression sheet (modal) is open. */
export type Sheet =
  | { kind: 'chest'; i: number }
  | { kind: 'loot' }
  | { kind: 'missions' }
  | { kind: 'daily' }
  | { kind: 'road' }
  | null;

/** What these builders need from main.ts. */
export interface UICtx {
  save: ProgressSave & { commander: string };
  icon: { coin: string; gem: string; trophy: string };
  commanders: readonly { id: string; name: string; type: string; color: string }[];
  /** ids of the parts on the current machine (for the level-up deal) */
  buildParts: PartId[];
  now: number;
}

const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const hex = (n: number) => '#' + n.toString(16).padStart(6, '0');
/** Fist icon for POWER ratings. */
export const FIST = '<svg class="fist" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 10V7.5a1.5 1.5 0 0 1 3 0V10V6.5a1.5 1.5 0 0 1 3 0V10V7a1.5 1.5 0 0 1 3 0v3.2V8.5a1.5 1.5 0 0 1 3 0V14a6 6 0 0 1-6 6h-1a5 5 0 0 1-5-5v-2.2a2 2 0 0 1 1-1.7z" fill="#ffc48a" stroke="#7a3d0a" stroke-width="1.5" stroke-linejoin="round"/></svg>';
export const powerTag = (n: number) => `<span class="power-tag">${FIST}${fmt(n)}</span>`;
const battlesText = (n: number) => `${n} battle${n > 1 ? 's' : ''}`;

/** Chest picture, tinted per kind (wood / silver / gold). */
export function chestArt(kind: ChestKind) {
  const body = CHEST_INFO[kind].color,
    lid = kind === 'wood' ? '#A86B36' : kind === 'silver' ? '#8FA3B8' : '#E0A419',
    edge = kind === 'gold' ? '#7A4E00' : kind === 'silver' ? '#3E4F63' : '#4B2C14';
  return `<svg class="chest-art ${kind}" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="9" width="18" height="12" rx="2" fill="${body}" stroke="${edge}" stroke-width="1.8"/><path d="M3 9a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4" fill="${lid}" stroke="${edge}" stroke-width="1.8"/><rect x="10" y="11" width="4" height="4" rx="1" fill="${kind === 'gold' ? '#FFF2B0' : '#FFC83D'}" stroke="${edge}" stroke-width="1.5"/></svg>`;
}

/** One chest slot on the home screen. Ready chests pulse; others show how many battles are left. */
export function chestSlot(c: Chest | undefined, i: number) {
  if (!c) return `<div class="slot empty" aria-label="Empty chest slot"></div>`;
  const name = CHEST_INFO[c.kind].name;
  if (chestReady(c)) return `<button class="slot ready" data-prog="chest" data-arg="${i}" aria-label="${name} ready to open">${chestArt(c.kind)}<b>OPEN!</b></button>`;
  return `<button class="slot waiting" data-prog="chest" data-arg="${i}" aria-label="${name}: ${battlesText(c.battles)} to go">${chestArt(c.kind)}<b>${battlesText(c.battles)}</b></button>`;
}
export const chestSlots = (s: ProgressSave) =>
  Array.from({ length: CHEST_SLOTS }, (_, i) => chestSlot(s.chests[i], i)).join('');

/** How many things on a tile are waiting to be claimed (for the little red badge). */
export const missionsReady = (s: ProgressSave) =>
  s.daily.missions.filter((m) => !m.claimed && m.progress >= m.goal).length + (s.daily.missions.length && s.daily.missions.every((m) => m.claimed) && !s.daily.bonusClaimed ? 1 : 0);
export const badge = (n: number) => (n > 0 ? `<i class="prog-badge">${n}</i>` : '');

/** The open sheet as a modal (or '' when none). */
export function sheetHTML(sheet: Sheet, x: UICtx) {
  if (!sheet) return '';
  const body = sheet.kind === 'chest' ? chestSheet(sheet.i, x) : sheet.kind === 'loot' ? lootSheet(x) : sheet.kind === 'missions' ? missionsSheet(x) : sheet.kind === 'daily' ? dailySheet(x) : roadSheet(x);
  if (!body) return '';
  return `<div class="modal-bg prog-bg"><section class="modal card prog-sheet sheet-${sheet.kind}">${body}</section></div>`;
}
const head = (title: string, close = true) =>
  `<div class="row-gap spread"><h2 class="lil">${title}</h2>${close ? '<button class="icon-btn small" data-prog="close" aria-label="Close">✕</button>' : ''}</div>`;

/* ── Chest sheet: the odds (shown up front, no hidden gambling), open free or now with gems ── */
export function oddsHTML(kind: ChestKind, x: Pick<UICtx, 'icon'>) {
  const o = chestOdds(kind);
  return `<div class="odds">
   <span>${x.icon.coin}<b>${o.coins[0]}–${o.coins[1]}</b> coins</span>
   <span><b>${o.parts[0]}–${o.parts[1]}</b> parts · 1 new or useful guaranteed</span>
   <span><b>${o.shardChance}%</b> commander shards (${o.shards[0]}–${o.shards[1]})</span>
   <span><b>${o.gemChance}%</b> ${x.icon.gem}${o.gems[0]}–${o.gems[1]} gems</span></div>`;
}
function chestSheet(i: number, x: UICtx) {
  const c = x.save.chests[i];
  if (!c) return '';
  const info = CHEST_INFO[c.kind],
    ready = chestReady(c),
    cost = openNowCost(c);
  return `${head(info.name)}
  <div class="chest-hero">${chestArt(c.kind)}<div><b>${ready ? 'Ready to open!' : `Opens free after ${battlesText(c.battles)}`}</b>
   <small class="tip">${ready ? 'No waiting, ever.' : 'Any battle counts — win, lose, draw or practice.'} Parts you already have ${DUPLICATE_CAP}+ of turn into coins.</small></div></div>
  ${oddsHTML(c.kind, x)}
  <div class="prog-actions">
   ${ready ? `<button class="btn green lil" data-prog="open" data-arg="${i}">Open!</button>` : `<button class="btn green" data-prog="open" data-arg="${i}" ${x.save.gems < cost ? 'disabled' : ''}>Open now ${x.icon.gem}${cost}</button>`}
  </div>
  ${!ready && x.save.gems < cost ? `<p class="small center">You have ${x.save.gems} gems. A win gives 6.</p>` : ''}`;
}

/* ── Opened chest: show the loot, reroll once, collect ── */
export function lootRows(l: ChestLoot, x: Pick<UICtx, 'icon' | 'commanders'>) {
  const parts = (Object.entries(l.parts) as [PartId, number][]).map(
    ([id, n]) => `<div class="loot part-loot" style="--part-color:${hex(BY_ID[id].color)}"><i class="swatch"></i><b>×${n}</b><small>${esc(BY_ID[id].name)}</small></div>`,
  );
  const shards = Object.entries(l.shards).map(([id, n]) => {
    const k = x.commanders.find((c) => c.id === id);
    return `<div class="loot shard-loot" style="--part-color:${k?.color ?? '#888'}"><i class="swatch"></i><b>×${n}</b><small>${esc(k?.name ?? id)} shards</small></div>`;
  });
  // Cards pop in one at a time (Craft Clash style): parts, shards, gems, and the coins card last.
  const gems = l.gems ? [`<div class="loot gem-loot">${x.icon.gem}<b>+${l.gems}</b><small>gems</small></div>`] : [];
  const coins = `<div class="loot coin-loot">${x.icon.coin}<b>+${l.coins}</b><small>coins${l.dupeCoins ? ` (${l.dupeCoins} from spare parts)` : ''}</small></div>`;
  // (each card gets its place in line as --i; cards that already have a style get it added to theirs)
  return [...parts, ...shards, ...gems, coins]
    .map((h, i) => (h.includes('style="') ? h.replace('style="', `style="--i:${i};`) : h.replace('class="loot ', `style="--i:${i}" class="loot `)))
    .join('');
}
function lootSheet(x: UICtx) {
  const l = x.save.pendingChest;
  if (!l) return '';
  return `${head(CHEST_INFO[l.kind].name + ' opened!', false)}
  <div class="loot-burst">${chestArt(l.kind)}</div>
  <div class="loot-grid">${lootRows(l, x)}</div>
  <div class="prog-actions">
   <button class="btn dark" data-prog="reroll" ${l.rerolled || x.save.gems < REROLL_GEMS ? 'disabled' : ''}>${l.rerolled ? 'Rerolled' : `Reroll ${x.icon.gem}${REROLL_GEMS}`}</button>
   <button class="btn green lil" data-prog="collect">Collect</button>
  </div>`;
}

/* ── Daily missions ── */
function missionsSheet(x: UICtx) {
  const d = x.save.daily,
    all = d.missions.length > 0 && d.missions.every((m) => m.claimed);
  return `${head('Daily missions')}
  <div class="mission-list">${d.missions
    .map((m, i) => {
      const done = m.progress >= m.goal;
      return `<div class="mission ${m.claimed ? 'claimed' : done ? 'done' : ''}"><div class="grow"><b>${missionText(m)}</b>
     <div class="bar"><i style="width:${Math.min(100, (100 * m.progress) / m.goal)}%"></i></div><small>${fmt(m.progress)} / ${fmt(m.goal)}</small></div>
     <span class="mission-prize">${x.icon.coin}${m.coins} ${x.icon.gem}${m.gems}</span>
     <button class="btn ${done && !m.claimed ? 'green' : 'dark'} small" data-prog="claim" data-arg="${i}" ${done && !m.claimed ? '' : 'disabled'}>${m.claimed ? '✓' : 'Claim'}</button></div>`;
    })
    .join('')}
  <div class="mission bonus ${d.bonusClaimed ? 'claimed' : all ? 'done' : ''}"><div class="grow"><b>Finish all three</b><small>New missions every day at midnight</small></div>
   <span class="mission-prize">${chestArt(ALL_MISSIONS_CHEST)} + ${x.icon.gem}${ALL_MISSIONS_GEMS}</span>
   <button class="btn ${all && !d.bonusClaimed ? 'green' : 'dark'} small" data-prog="bonus" ${all && !d.bonusClaimed ? '' : 'disabled'}>${d.bonusClaimed ? '✓' : 'Claim'}</button></div></div>`;
}

/* ── Daily: first-win bonus, streak, gem deals, commander shards ── */
function dailySheet(x: UICtx) {
  const s = x.save,
    today = dayKey(new Date(x.now)),
    won = s.firstWinDay === today,
    deals = dealsFor(today, s.trophies, s.levels, x.buildParts);
  const cmd = x.commanders.map((c) => {
    const n = s.shards[c.id] || 0,
      { level, next } = commanderLevel(n);
    return `<div class="cmd-shard" style="--part-color:${c.color}"><i class="swatch"></i><b>${esc(c.name)} LV ${level}</b><small>${next == null ? 'MAX' : `${n}/${next} shards`}</small></div>`;
  });
  return `${head('Daily')}
  <div class="daily-top">
   <div class="daily-box ${won ? 'claimed' : ''}"><b>First Win of the Day</b><small>${won ? 'Collected today ✓' : `Win a battle: ${x.icon.coin}${FIRST_WIN.coins} ${x.icon.gem}${FIRST_WIN.gems}`}</small></div>
   <div class="daily-box"><b>Win streak ${s.streak}</b><small>${s.streak ? `Next win +${streakBonus(s.streak + 1)} coins` : 'Win in a row for bonus coins'} · best ${s.bestStreak}</small></div>
  </div>
  <small class="section">GEM DEALS · new every day</small>
  <div class="deal-list">${deals
    .map((d) => {
      const bought = s.daily.deals.includes(d.id);
      return `<div class="deal"><b>${esc(d.label)}</b><button class="btn ${bought ? 'dark' : 'green'} small" data-prog="deal" data-arg="${d.id}" ${bought || s.gems < d.gems ? 'disabled' : ''}>${bought ? 'Bought ✓' : `${x.icon.gem}${d.gems}`}</button></div>`;
    })
    .join('')}</div>
  <small class="section">COMMANDER SHARDS · from chests</small>
  <div class="cmd-shards">${cmd.join('')}</div>`;
}

/* ── Trophy Road: part unlocks + reward steps ── */
function roadSheet(x: UICtx) {
  const t = x.save.trophies;
  type Row = { at: number; html: string };
  const rows: Row[] = [];
  const unlocks = new Map<number, string[]>();
  for (const p of PARTS) {
    const need = TROPHY_NEED[p.unlock] ?? 0;
    if (need > 0) unlocks.set(need, [...(unlocks.get(need) || []), `<span class="new-part" style="--part-color:${hex(p.color)}"><i class="swatch"></i><b>New: ${esc(p.name)}</b><small>${esc(p.desc)}</small></span>`]);
  }
  for (const [at, cards] of unlocks) rows.push({ at, html: cards.join('') });
  for (const r of roadSteps(Math.max(1000, t + 300))) rows.push({ at: r.at, html: stepText(r, x) });
  // v0.1.31: new machine sizes are on the road too
  for (const c of SIZE_CLASSES) if (c.trophies && !c.comingSoon) rows.push({ at: c.trophies, html: `<span class="new-part" style="--part-color:#f0b429"><i class="swatch"></i><b>New size: ${c.name} machines</b><small>${esc(c.blurb)}</small></span>` });
  rows.sort((a, b) => a.at - b.at);
  const next = rows.findIndex((r) => r.at > t);
  return `${head('Trophy Road')}
  <div class="road-now">${x.icon.trophy}<b>${fmt(t)}</b><small>trophies · rewards are given automatically when you pass them</small></div>
  <div class="road-list">${rows
    .map((r, i) => `<div class="road-step ${r.at <= t ? 'passed' : i === next ? 'next' : ''}"><span class="road-at">${x.icon.trophy}${fmt(r.at)}</span><span class="grow">${r.html}</span>${r.at <= t ? '<b class="ok">✓</b>' : ''}</div>`)
    .join('')}</div>`;
}
const stepText = (r: RoadStep, x: Pick<UICtx, 'icon'>) =>
  [r.coins ? `${x.icon.coin}${fmt(r.coins)}` : '', r.gems ? `${x.icon.gem}${r.gems}` : '', r.chest ? `${chestArt(r.chest)}${CHEST_INFO[r.chest].name}` : ''].filter(Boolean).join(' ');

/* ── Results screen rows ── */
/**
 * The rewards part of the results screen, compact enough for a 390-px-tall landscape phone:
 *  row 1: coin / gem / trophy chips · row 2: bonus chips (streak, first win, road, missions) · chest line.
 */
export function resultRows(sum: RewardSummary, x: Pick<UICtx, 'icon'>, rival: (RivalSetup & { playerPower?: number }) | null, trophies = 0) {
  const bonus: string[] = [];
  if (sum.streakChest) bonus.push(`<span class="bonus-chip">${STREAK_CHEST_EVERY} wins in a row! ${chestArt(STREAK_CHEST)} bonus chest</span>`);
  if (sum.firstWin) bonus.push(`<span class="bonus-chip">First win today ${x.icon.coin}+${FIRST_WIN.coins} ${x.icon.gem}+${FIRST_WIN.gems}</span>`);
  if (sum.streakCoins) bonus.push(`<span class="bonus-chip">${sum.streak} win streak ${x.icon.coin}+${sum.streakCoins}</span>`);
  for (const r of sum.road) bonus.push(`<span class="bonus-chip roadc">Trophy Road ${x.icon.trophy}${r.at}: ${stepText(r, x)}</span>`);
  if (sum.roadOverflowCoins) bonus.push(`<span class="bonus-chip">Slots full: chest → ${x.icon.coin}+${sum.roadOverflowCoins}</span>`);
  for (const m of sum.missionsDone) bonus.push(`<span class="bonus-chip mission">✓ ${missionText(m)}</span>`);
  const opens = (k: ChestKind) => (CHEST_INFO[k].battles ? `Opens free after ${battlesText(CHEST_INFO[k].battles)}` : 'Ready to open now!');
  const chest = sum.chest
    ? `<div class="reward chest-row prog-chest">${chestArt(sum.chest)}<div class="grow"><b class="lil">${CHEST_INFO[sum.chest].name} earned!</b><small>${opens(sum.chest)}</small></div></div>`
    : sum.overflowCoins
      ? `<div class="reward"><small>Chest slots are full, so you got ${x.icon.coin}+${sum.overflowCoins} instead. Open a chest to make room.</small></div>`
      : '';
  // Lost a few in a row: say the next rival will be easier, and give a tip against this one.
  const tip =
    !sum.practice && sum.result === 'DEFEAT' && rival
      ? `<div class="reward tip-row"><small>${sum.lossStreak >= LOSS_HELP ? '<b>Next rival will be an easier one.</b> ' : ''}Tip: ${esc(STYLE_TIPS[rival.style.id])}</small></div>`
      : '';
  if (sum.practice)
    return `${rival ? `<div class="rival-line">Practice vs <b style="color:${rival.rival.color}">${esc(rival.rival.name)}</b> · no trophies at stake</div>` : ''}
  <div class="reward-chips"><span class="chip-val coin">${x.icon.coin}+${sum.coins}</span></div>
  ${bonus.length ? `<div class="bonus-row">${bonus.join('')}</div>` : ''}`;
  // Two progress bars: the next Trophy Road reward, and the win-streak bar (5 in a row → bonus chest).
  const next = nextRoadStep(trophies),
    from = Math.max(0, ...roadSteps(trophies + 300).filter((r) => r.at <= trophies).map((r) => r.at));
  const
    roadPct = next ? (100 * (trophies - from)) / Math.max(1, next.at - from) : 100,
    st = sum.streak % STREAK_CHEST_EVERY || (sum.streakChest ? STREAK_CHEST_EVERY : 0);
  const bars = `<div class="prog-bars">
   <div class="pbar"><span>Next reward ${next ? `<em>${x.icon.trophy}${fmt(trophies)}/${fmt(next.at)}</em> ${stepText(next, x)}` : ''}</span><i class="track"><i style="width:${roadPct}%"></i></i></div>
   <div class="pbar streak"><span>Win streak <em>${st}/${STREAK_CHEST_EVERY}</em> ${chestArt(STREAK_CHEST)}</span><i class="track"><i style="width:${(100 * st) / STREAK_CHEST_EVERY}%"></i></i></div></div>`;
  const rows = [
    rival ? `<div class="rival-line">vs <b style="color:${rival.rival.color}">${esc(rival.rival.name)}</b> · ${esc(rival.style.label)}${rival.level > 1 ? ` · LV ${rival.level}` : ''} · ${powerTag(rival.power)}${rival.playerPower ? ` <small>you ${powerTag(rival.playerPower)}</small>` : ''}</div>` : '',
    `<div class="reward-chips"><span class="chip-val coin">${x.icon.coin}+${sum.coins}</span><span class="chip-val gem">${x.icon.gem}+${sum.gems}</span><span class="chip-val trophy">${x.icon.trophy}${sum.trophies >= 0 ? '+' : ''}${sum.trophies}</span></div>`,
    bonus.length ? `<div class="bonus-row">${bonus.join('')}</div>` : '',
    chest,
    tip,
    bars,
  ].filter(Boolean);
  // each row slides in a moment after the one before it
  return rows.map((h, i) => `<div class="pop-row" style="--i:${i}">${h}</div>`).join('');
}
