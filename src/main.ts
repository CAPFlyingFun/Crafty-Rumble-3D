/*
 * Crafty Rumble 3D — app shell, screens and economy.
 *
 * Screens (landscape only, Craft Clash–style layout):
 *   home    → backyard with your machine, currencies, chest slots, commander, RUMBLE!
 *   garage  → the Workshop: parts sidebar on the left, 3D build area on the right
 *   arena   → full-screen battle with a light HUD; results overlay when it ends
 *   shop    → buy parts / upgrade parts with coins
 *
 * The 3D canvas is ONE element that gets moved into whichever screen needs it.
 */
import * as R from '@dimforge/rapier3d-compat';
import {draggingPart} from './snug';
import { Quaternion, Vector3 } from 'three';
import { setAISalt, setStyle } from './ai';
// ── ai: rival roster + progression (src/rivals.ts, src/progression.ts, src/progress-ui.ts) ──
import {matchRival,practiceRival,setupRival,machinePower,RIVALS,MEDIUM_RIVALS,RIVAL_BY_ID,type RivalSetup} from './rivals';
import {TROPHY_NEED,migrateProgress,applyMatch,ensureDaily,openChest,PRACTICE_COINS,rerollChest,collectChest,claimMission,claimMissionBonus,dealsFor,buyDeal,dayKey,addMission,commanderLevel,type ProgressFields,type Chest} from './progression';
import {chestSlots,sheetHTML,resultRows,missionsReady,badge,powerTag,type Sheet} from './progress-ui';
// ── end ai ──
import type { HitMark } from './combat';
import {PARTS,BY_ID,STARTER,type PartId,type Cell,type Save,validate,buildCheck,ready,copyCells,rank,stats,reward,fresh,partStats,ramPicks,cellScale,scaleMass,scaleHp,SCALE_MIN,SCALE_MAX,SCALE_STEP,cellRot,isCockpit,buildSpace,FIELD} from './catalog';
import {partLevels,createPart,rotQuat,cellSeat} from './parts';
import {View} from './view';
import {nextView,VIEW_LABEL,VIEWS,shakeScale,type CamView} from './cameraRig'; // v0.1.25 battle cameras
import {WorkshopEditor,planResize,planRotate,ROT_LABEL,type EditorMode} from './editor';
import {Match,STEP} from './simulation';
import {collisionDebug} from './collision';
// v0.1.30: battles rotate between the flat lawn and the hill maps
import {FLAT,arenaHint,arenaName,isArenaMode,pickArena} from './arenas';
// ── lead (v0.1.12): machine size classes (Micro / Small playable; Medium+ coming soon) ──
// ── lead (v0.1.15): sound & music, and phone preferences (controls / sound) ──
import {unlock as unlockAudio,setVolumes,setMusic,setEngine,sfx} from './audio/sound';
import {getPrefs,setPref,applyBodyPrefs,canVibrate,buzz} from './prefs';
import {SIZE_CLASSES,SIZE_BY_ID,validateClass,classPlayable,classSpace,DEFAULT_CLASS,type SizeClassId} from './sizeclass';
// ── end env ──
import {initGraphics,getGraphics,setGraphics,onFps,perfFrame,averageFps,type QualitySetting} from './perf';
import './style.css';

// lead (v0.1.17): the version lives in src/version.ts (also shown on the loading splash)
import {VERSION} from './version';
import {loading} from './loading';
const app=document.getElementById(import.meta.env.MODE==='inline'?'cr-inline-root-011':'app') as HTMLDivElement;
const STORE='crafty-rumble-v0.1';

// ───────────── Economy rules ─────────────
// ── ai: gems, trophies, Trophy Road, chests, missions and rewards now live in src/progression.ts ──

// Commanders: placeholder characters until real artwork exists. Effects are shown but not applied in battle yet.
const COMMANDERS=[
 {id:'rusty',name:'Rusty',type:'Tank',perk:'+15% part HP',color:'#6A4CD6'},
 {id:'zippy',name:'Zippy',type:'Speedster',perk:'+15% drive speed',color:'#2F74E0'},
 {id:'sparky',name:'Sparky',type:'Mechanic',perk:'+15% tool damage',color:'#E06A1F'}
] as const;
type CommanderId=typeof COMMANDERS[number]['id'];

// Save data: the original v0.1 save plus the new currencies. Older saves are upgraded on load.
// ── ai: chests have kinds (wood/silver/gold); v0.1.11 progression fields (streak, missions, shards …) ──
interface FullSave extends Save,ProgressFields {gems:number;trophies:number;chests:Chest[];commander:CommanderId;
  /** ui v0.1.11: first-time guide — index of the next tip to show; GUIDE_DONE once finished or skipped */
  guide?:number;
  /** lead v0.1.12: the machine's size class (older saves: Small, today's game) */
  sizeClass?:SizeClassId;
  /** v0.1.31: every size keeps its own machine. Small stays in `blueprints` (where it always was), the others live here. */
  machines?:Partial<Record<SizeClassId,Cell[]>>}
const freshSave=():FullSave=>migrateProgress({...fresh(),gems:0,trophies:0,chests:[] as Chest[],commander:'rusty' as CommanderId});
let save:FullSave=freshSave();
try{collisionDebug.show=localStorage.getItem('crafty-rumble-debug-colliders')==='on'}catch{}
// v0.1.21: the Workshop/Home draw your parts at your upgrade levels (a LV 4 ram shows 4 toothpicks)
partLevels.get=id=>save.levels[id]||1;
// Checks a stored save and upgrades an older one (also used by "Import save code" in Settings).
// Returns null when the data isn't a usable save.
function upgradeSave(s:any):FullSave|null{
 if(!(s?.blueprints&&s.mode&&s.inventory&&s.levels&&Number.isFinite(s.credits)&&!buildCheck(s.blueprints.Fixed,FIELD)&&!buildCheck(s.blueprints.Free,FIELD)))return null; // v0.1.23: a machine mid-build (no core yet) is a fine save
 // Upgrade an older save: keep everything, add the new currencies.
 // Old saves unlocked parts by XP level, so give matching trophies so nothing gets re-locked.
 const out:FullSave={...s,gems:Number.isFinite(s.gems)?s.gems:0,trophies:Number.isFinite(s.trophies)?s.trophies:Math.max(0,(rank(s.xp)-1)*125),chests:Array.isArray(s.chests)?s.chests:[],commander:COMMANDERS.some(c=>c.id===s.commander)?s.commander:'rusty'};
 // v0.1.31: a machine per size. Drop any that break the rules; a Micro player from before keeps their machine as the Micro one.
 out.machines={};for(const c of SIZE_CLASSES){const m=s.machines?.[c.id];if(c.id!=='small'&&Array.isArray(m)&&!buildCheck(m,classSpace(c.id)))out.machines[c.id]=m}
 if(s.sizeClass==='micro'&&!out.machines.micro)out.machines.micro=copyCells(s.blueprints[s.build==='Fixed'?'Fixed':'Free']);
 if(!SIZE_BY_ID[s.sizeClass as SizeClassId]||SIZE_BY_ID[s.sizeClass as SizeClassId].comingSoon)out.sizeClass=DEFAULT_CLASS;
 // ui: players who already fought before the guide existed don't need it
 if(!Number.isFinite(out.guide))out.guide=(out.wins||0)+(out.losses||0)>0?GUIDE_DONE:0;
 return out}
const GUIDE_DONE=99;
try{const raw=localStorage.getItem(STORE);if(raw){const up=upgradeSave(JSON.parse(raw));if(up)save=up}}catch{}
// v0.1.7: the starter build now has a wood block behind the ram. Saves that still have the exact
// old starter (sugar cube there) get the same swap, so nobody is stuck with the weak mount.
{const old=JSON.stringify(STARTER.map(c=>c.x===1&&c.y===0&&c.z===0?{...c,id:'sugar'}:c));
 for(const b of ['Fixed','Free'] as const)if(JSON.stringify(save.blueprints[b])===old){save.blueprints[b]=copyCells(STARTER);save.inventory.wood=Math.max(save.inventory.wood||0,5)}}
// ── ai: add the v0.1.11 progression fields to older saves (keeps everything else) ──
save=migrateProgress(save);ensureDaily(save,new Date());
// ── end ai ──
const persist=()=>{try{localStorage.setItem(STORE,JSON.stringify(save))}catch{}};
// ───────────── Save slots (lead v0.1.16) ─────────────
// The game you're playing always lives in STORE (so nothing else changes). The other slots are kept,
// whole, under SLOTS_KEY. Switching slot = park the current game in its slot, load the other one into
// STORE, reload. Graphics / sound / controls are phone settings and stay the same in every slot.
const SLOTS_KEY='crafty-rumble-slots',SLOT_COUNT=3;
interface SlotBook{active:number;saves:Record<string,FullSave|null>;played:Record<string,number>}
function slotBook():SlotBook{try{const o=JSON.parse(localStorage.getItem(SLOTS_KEY)??'null');if(o&&Number.isInteger(o.active))return {active:o.active,saves:o.saves??{},played:o.played??{}}}catch{}
 return {active:1,saves:{},played:{}}}
function writeBook(b:SlotBook){try{localStorage.setItem(SLOTS_KEY,JSON.stringify(b));return true}catch{toast('Could not save on this device');return false}}
/** Switch to slot n: park this game, then load (or start) the other one. */
function switchSlot(n:number){const b=slotBook();if(n===b.active)return;
 const target=b.saves[n]?upgradeSave(b.saves[n]):null;
 if(!confirm(target?`Switch to Slot ${n}? Your current game stays safe in Slot ${b.active}.`:`Start a NEW game in Slot ${n}? Your current game stays safe in Slot ${b.active}.`))return;
 b.saves[b.active]=save;b.played[b.active]=Date.now();
 b.saves[n]=null;b.active=n;if(!writeBook(b))return;
 try{if(target)localStorage.setItem(STORE,JSON.stringify(target));else localStorage.removeItem(STORE)}catch{return toast('Could not save on this device')}
 location.reload()}
/** Delete a parked slot (never the one you're playing). */
function deleteSlot(n:number){const b=slotBook();if(n===b.active||!b.saves[n])return;
 if(!confirm(`Delete Slot ${n}? This can't be undone. (Export its save code first if you might want it back.)`))return;
 b.saves[n]=null;delete b.played[n];if(writeBook(b)){toast(`Slot ${n} deleted`);render()}}
/** Reset the game you're playing back to a brand-new start (asks twice). */
function resetAccount(){const b=slotBook();
 if(!confirm(`Reset Slot ${b.active}? All coins, gems, trophies, parts and machines in this slot are deleted and you start over. This can't be undone.`))return;
 if(!confirm('Are you really sure? Tip: Cancel, then "Export save code" first if you might want this game back.'))return;
 try{localStorage.removeItem(STORE)}catch{}location.reload()}
// ── ui: graphics settings (quality preset, glass blur, FPS badge) live in perf.ts with their own storage key.
// The old save.quality ('auto'|'low'|'high') is only read once, to start from the player's earlier choice.
initGraphics(save.quality);
// ── end ui ──

// ───────────── App state ─────────────
type Page='home'|'garage'|'arena'|'shop';
// v0.1.23 Workshop undo/redo history (whole-machine snapshots)
const UNDO_MAX=60;let undoStack:Cell[][]=[],redoStack:Cell[][]=[];
let page:Page='home',sandbox=false,testDrive=false,selection:PartId='sugar';
// v0.1.21: Fixed chassis is hidden for now (Joshua: "let's do free as it's more fun"). Everyone builds with Free
// blocks; a saved Fixed build stays in the save untouched, so flipping SHOW_FIXED back on brings it right back.
const SHOW_FIXED=false;
if(!SHOW_FIXED&&save.build==='Fixed'){save.build='Free'}
let editMode:EditorMode=save.build==='Fixed'?'replace':'place';
let category:'Frame'|'Drive'|'Power'|'Tool'='Frame',sideTab:'parts'|'commander'='parts',shopTab:'parts'|'upgrades'='parts';
/** lead (v0.1.14): which part type the Shop shows (Parts and Upgrades are both grouped by type). */
let shopCat:'Frame'|'Drive'|'Power'|'Tool'='Frame';
let settings=false,fps=0,match:Match|null=null,rewarded=false,toastTimer=0,readyPhysics=false,view:View|null=null,webGLError='';
// ── ai: results summary, the current rival, and which progression sheet is open ──
let lastRewards:ReturnType<typeof applyMatch>|null=null;
let rival:(RivalSetup&{playerPower?:number})|null=null,sheet:Sheet=null,practice=false;
// ── end ai ──
let physicsFailed=false; // ui: physics engine failed to start → show a Reload button instead of an endless "Loading…"
// ── v0.1.31: which machine is on the bench? Every size has its own; Sandbox works on throw-away copies of all of them. ──
type Garage={at:SizeClassId;small:Cell[];rest:Partial<Record<SizeClassId,Cell[]>>};
let sandboxGarage:Garage|null=null;
const openSandbox=()=>{sandboxGarage={at:save.sizeClass??DEFAULT_CLASS,small:copyCells(save.blueprints[save.build]),rest:Object.fromEntries(Object.entries(save.machines??{}).map(([k,m])=>[k,copyCells(m!)]))}};
const cls=():SizeClassId=>sandbox&&sandboxGarage?sandboxGarage.at:save.sizeClass??DEFAULT_CLASS;
function machineOf(id:SizeClassId):Cell[]|undefined{const g=sandbox?sandboxGarage:null;return id==='small'?(g?g.small:save.blueprints[save.build]):(g?g.rest:save.machines)?.[id]}
function keepMachine(id:SizeClassId,cells:Cell[]){const g=sandbox?sandboxGarage:null;
 if(id==='small'){if(g)g.small=cells;else save.blueprints[save.build]=cells}else if(g)g.rest[id]=cells;else save.machines={...save.machines,[id]:cells}}
const blueprint=()=>machineOf(cls())??machineOf('small')!;
const driving=()=>save.mode.landscape;   // landscape-only game: one driving setting

// ───────────── Small helpers ─────────────
const fmt=(n:number)=>Math.round(n).toLocaleString('en-US');
const text=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const $=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T|null;
const hex=(n:number)=>'#'+n.toString(16).padStart(6,'0');
function toast(msg:string){let e=$('toast');if(!e){e=document.createElement('div');e.id='toast';e.className='toast';document.body.append(e)}e.textContent=msg;clearTimeout(toastTimer);toastTimer=window.setTimeout(()=>e?.remove(),2400)}
const available=(id:PartId)=>save.trophies>=(TROPHY_NEED[BY_ID[id].unlock]??0);
const owned=(id:PartId)=>id==='core'?1:save.inventory[id]||0; // v0.1.23: you always own your one core (it can be removed and put back)
const count=(id:PartId)=>blueprint().filter(p=>p.id===id).length;
const commander=()=>COMMANDERS.find(c=>c.id===save.commander)!;

// Inline SVG icons (no image files needed, crisp at any size)
const ICON={
 coin:'<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="#FFC83D" stroke="#B9800F" stroke-width="2"/><circle cx="12" cy="12" r="5" fill="none" stroke="#B9800F" stroke-width="2"/></svg>',
 gem:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h12l4 6-10 12L2 9z" fill="#5FD3F3" stroke="#1C7FA6" stroke-width="2" stroke-linejoin="round"/><path d="M2 9h20" stroke="#1C7FA6" stroke-width="2"/></svg>',
 trophy:'<svg viewBox="0 0 24 24" fill="none" stroke="#FFD866" stroke-width="2.5" aria-hidden="true"><path d="M7 4h10v5a5 5 0 0 1-10 0z M7 6H4a3 3 0 0 0 3 4 M17 6h3a3 3 0 0 1-3 4 M12 14v4 M8 20h8"/></svg>',
 gear:'<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.2" aria-hidden="true"><circle cx="12" cy="12" r="3.2"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/></svg>',
 back:'<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.6" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
 cart:'<svg viewBox="0 0 24 24" fill="none" stroke="#FFC83D" stroke-width="2.2" aria-hidden="true"><path d="M3 4h2l2.5 11h11L21 7H6.5"/><circle cx="9" cy="19" r="1.6"/><circle cx="17" cy="19" r="1.6"/></svg>',
 cal:'<svg viewBox="0 0 24 24" fill="none" stroke="#5FD3F3" stroke-width="2.2" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
 list:'<svg viewBox="0 0 24 24" fill="none" stroke="#7FE06A" stroke-width="2.2" aria-hidden="true"><path d="M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2"/></svg>',
 wrench:'<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4" aria-hidden="true"><path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z"/></svg>',
 user:'<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c1-4.5 4.5-6.5 8-6.5s7 2 8 6.5"/></svg>',
 undo:'<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4" aria-hidden="true"><path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/></svg>',
 redo:'<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4" aria-hidden="true"><path d="M15 14l5-5-5-5"/><path d="M20 9H10a6 6 0 0 0 0 12h3"/></svg>',
 camera:'<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.2" aria-hidden="true"><rect x="3" y="7" width="13" height="10" rx="2"/><path d="M16 11l5-3v8l-5-3z"/></svg>',
 seat:'<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.2" aria-hidden="true"><path d="M2 12s4-6 10-6 10 6 10 6-4 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
 rotate:'<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5"/></svg>',
 house:'<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4" aria-hidden="true"><path d="M3 11l9-7 9 7M6 9v11h12V9"/></svg>',
 pause:'<svg viewBox="0 0 24 24" fill="#fff" aria-hidden="true"><rect x="5" y="4" width="5" height="16" rx="1"/><rect x="14" y="4" width="5" height="16" rx="1"/></svg>',
 play:'<svg viewBox="0 0 24 24" fill="#fff" aria-hidden="true"><path d="M7 4l13 8-13 8z"/></svg>',
 left:'<svg viewBox="0 0 24 24" fill="#fff" aria-hidden="true"><path d="M15 4L6 12l9 8z"/></svg>',
 right:'<svg viewBox="0 0 24 24" fill="#fff" aria-hidden="true"><path d="M9 4l9 8-9 8z"/></svg>',
 chest:'<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="9" width="18" height="12" rx="2" fill="#C8874A" stroke="#4B2C14" stroke-width="1.8"/><path d="M3 9a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4" fill="#A86B36" stroke="#4B2C14" stroke-width="1.8"/><rect x="10" y="11" width="4" height="4" rx="1" fill="#FFC83D" stroke="#4B2C14" stroke-width="1.5"/></svg>'
};
// ── ui: FPS badge (5 s average from perf.ts; text is filled in by onFps below) ──
const fpsBadge=()=>getGraphics().fps?`<div class="fps" id="fps" aria-hidden="true">${fps?fps+' FPS':'-- FPS'}</div>`:'';
const pill=(icon:string,value:string)=>`<div class="pill">${icon}<span>${value}</span></div>`;
const currencies=()=>`${pill(ICON.coin,fmt(save.credits))}${pill(ICON.gem,fmt(save.gems))}`;

// Trophy Road: the next part unlock above your trophies
function nextMilestone(){const needs=[...new Set(PARTS.map(p=>TROPHY_NEED[p.unlock]??0))].filter(n=>n>save.trophies).sort((a,b)=>a-b);if(!needs.length)return null;const need=needs[0];return {need,part:PARTS.find(p=>(TROPHY_NEED[p.unlock]??0)===need)!}}
function trophyRoad(){const m=nextMilestone();const prev=Math.max(0,...Object.values(TROPHY_NEED).filter(n=>n<=save.trophies));const pct=m?100*(save.trophies-prev)/Math.max(1,m.need-prev):100;return {m,pct}}

// ───────────── HOME ─────────────
// ── ai: chest slots come from progress-ui.ts (kinds, timers, open-now) ──
function home(){const c=commander(),{m,pct}=trophyRoad();return `<div class="screen home">
 <div class="scene" id="canvasMount"></div>
 <div class="topbar">
  <div class="player"><div class="avatar">YOU</div><div><b>Backyard Builder</b><span class="trophies">${ICON.trophy}${fmt(save.trophies)}</span></div></div>
  <div class="row-gap">${currencies()}<button class="icon-btn" data-act="settings" aria-label="Settings">${ICON.gear}</button></div>
 </div>
 <div class="left-col">
  <button class="tile" data-page="shop">${ICON.cart}Shop</button>
  <button class="tile" data-prog="daily">${ICON.cal}Daily</button>
  <button class="tile" data-prog="missions">${ICON.list}Missions${badge(missionsReady(save))}</button>
 </div>
 <div class="right-col">
  <button class="card commander-card" data-act="commander"><div class="portrait" style="background:${c.color}">${ICON.user}</div><div><small>COMMANDER</small><b>${c.type} · ${c.name} · LV ${commanderLevel(save.shards[c.id]||0).level}</b><em>${c.perk}</em></div></button>
  <div class="card"><small>CHEST SLOTS</small><div class="slots">${chestSlots(save)}</div></div>
 </div>
 <div class="bottom-bar">
  <button class="btn purple road" data-prog="road"><span class="road-top"><b class="lil">Trophy Road</b><span>${m?fmt(save.trophies)+' / '+fmt(m.need):'Complete'}</span></span><span class="bar"><i style="width:${pct}%"></i></span></button>
  <button class="btn orange lil" data-page="garage">${ICON.wrench}Workshop</button>
  <span class="grow"></span>
  <button class="btn dark small practice" data-act="practice" title="Easy rival · ${PRACTICE_COINS.VICTORY} coins for a win · no trophies at stake" ${!readyPhysics||!!ready(blueprint())?'disabled':''}>Practice</button>
  ${physicsFailed?`<button class="btn yellow lil rumble" data-act="reload">Reload</button>`:`<button class="btn yellow lil rumble" data-act="start" ${!readyPhysics||!!ready(blueprint())?'disabled':''}>${readyPhysics?'RUMBLE!':'Loading…'}</button>`}
 </div>
 ${ready(blueprint())?`<div class="home-notice">${text(ready(blueprint())!)} · open the Workshop</div>`:''}
 <div class="version">${VERSION}</div>
</div>`}

// ───────────── WORKSHOP ─────────────
const CAT_LABEL={Frame:'Frame',Drive:'Wheels',Power:'Power',Tool:'Tools'} as const;

// ── Part stats for the Workshop ──
// Agent B is adding these optional stat fields to Part (src/catalog.ts). We describe them here as
// optional too, so this code compiles both BEFORE and AFTER that change. If a field is missing we
// fall back to sensible starting numbers (the same ones written in docs/BATTLE-REDO-PLAN.md).
type PartWithStats=(typeof PARTS)[number]&{
 atk?:number;hitsPerSec?:number;energyPerHit?:number; // tools: damage per hit, hits per second, energy per hit
 power?:number;energyCap?:number;                       // motor drive strength, battery energy
 grip?:number;topSpeed?:number;                         // wheels: friction and top speed
 defense?:number;                                       // armor: 0..1 = share of damage blocked
};
const partInfo=(id:PartId)=>BY_ID[id] as PartWithStats;   // cast ONCE here, use everywhere below
const GRIP_FALLBACK:Partial<Record<PartId,number>>={cap:.9,tire:1.2,track:1.4};
const DEF_FALLBACK:Partial<Record<PartId,number>>={can:.30,wood:.10,core:.20};
const hpScale=(lv:number)=>1+.22*(lv-1);   // same upgrade rule as stats() in catalog.ts
const atkScale=(lv:number)=>1+.2*(lv-1);   // tools also hit harder per level
// Damage per second of one tool at a level. ATK × hits/s when B's fields exist, otherwise the old `damage` (already per second).
function toolDps(id:PartId,lv:number){const p=partInfo(id);if(p.category!=='Tool')return 0;
 const perSec=p.atk!=null&&p.hitsPerSec!=null?p.atk*p.hitsPerSec:(p.damage||0);return perSec*atkScale(lv)}
const motorPower=(id:PartId)=>{const p=partInfo(id);return id==='motor'?(p.power??30):(p.power??0)};
const wheelGrip=(id:PartId)=>partInfo(id).grip??GRIP_FALLBACK[id]??0;
const partDefense=(id:PartId)=>partInfo(id).defense??DEF_FALLBACK[id]??0;
// Turns 1.20 → "1.2" and 0.90 → "0.9" (no extra zeros).
const num=(n:number,d=1)=>String(Number(n.toFixed(d)));

// The ONE key stat shown next to HP on a part card: [label, value].
function keyStat(id:PartId,lv:number):[string,string]{const p=partInfo(id);
 if(p.category==='Tool')return p.atk!=null?['ATK',num(p.atk*atkScale(lv))]:['ATK',num(toolDps(id,lv))+'/s'];
 if(id==='battery'||p.energyCap!=null)return ['NRG',num(p.energyCap??50,0)];
 if(id==='motor'||p.power!=null)return ['PWR',num(motorPower(id),0)];
 if(p.category==='Drive')return ['GRIP',num(wheelGrip(id))];
 if(partDefense(id)>0)return ['DEF',Math.round(partDefense(id)*100)+'%'];
 return ['MASS',num(p.mass,2)];   // plain frame blocks: weight is what matters
}

// Totals for the whole machine, shown in the Workshop top bar.
function buildTotals(cells:Cell[]){const lv=(id:PartId)=>save.levels[id]||1;let grip=0,wheels=0;
 for(const c of cells){const g=wheelGrip(c.id);if(g>0){grip+=g;wheels++}}
 return {
  // v0.1.21: resized parts count at their size (HP × s², weight × s³)
  hp:cells.reduce((a,c)=>a+partInfo(c.id).hp*hpScale(lv(c.id))*scaleHp(cellScale(c)),0),
  mass:cells.reduce((a,c)=>a+partInfo(c.id).mass*scaleMass(cellScale(c)),0),
  dps:cells.reduce((a,c)=>a+toolDps(c.id,lv(c.id)),0),
  power:cells.reduce((a,c)=>a+motorPower(c.id),0),
  grip:wheels?grip/wheels:0,          // average grip of all wheels (0 = no wheels yet)
 }}

// One card in the parts list. Layout (top to bottom):
//   row 1: colour swatch ........ "×2 · LV 1"  (or the trophy needed, if locked)
//   row 2: part name (may wrap to 2 lines — the card simply grows taller)
//   row 3: small stat chips: "HP 18"  "GRIP 0.9"
function partCard(id:PartId){const p=BY_ID[id],lv=save.levels[id]||1,ok=available(id),left=sandbox?'∞':String(Math.max(0,owned(id)-count(id)));
 const [label,value]=keyStat(id,lv);
 const corner=ok?`×${left} · LV ${lv}`:`${ICON.trophy}${fmt(TROPHY_NEED[p.unlock]??0)}`;
 // ui: green ↑ = you can upgrade this part right now (tap the badge for the upgrade card)
 const up=!sandbox&&canUpgrade(id)?`<span class="up-badge" data-upcard="${id}" role="button" aria-label="Upgrade ${text(p.name)}">↑</span>`:'';
 return `<button data-select="${id}" class="part ${selection===id?'active':''} ${ok?'':'locked'}" style="--part-color:${hex(p.color)}">
 <span class="part-top"><i class="swatch"></i>${up}<span class="part-own">${corner}</span></span>
 <b class="part-name">${p.name}</b>
 <span class="part-stats"><em>HP ${fmt(p.hp*hpScale(lv))}</em><em title="Holding strength: how well it's bolted on">HOLD ${fmt(partStats(id,lv).hold)}</em><em>${label} ${value}</em></span></button>`}
// ── ui: Workshop upgrade card (same price rule as the Shop's Upgrades tab) ──
const upgradeCost=(id:PartId)=>Math.max(20,BY_ID[id].price)*(save.levels[id]||1);
const canUpgrade=(id:PartId)=>{const lv=save.levels[id]||1;return id!=='core'&&owned(id)>0&&available(id)&&lv<10&&save.credits>=upgradeCost(id)};
let upCard:PartId|null=null;
function upgradeCard(id:PartId){const p=BY_ID[id],lv=save.levels[id]||1,max=lv>=10,cost=upgradeCost(id),ok=canUpgrade(id);
 const row=(label:string,a:string,b:string)=>`<div class="up-row"><span>${label}</span><b>${a}</b>${max?'':`<i>→</i><b class="next">${b}</b>`}</div>`;
 const [kl,kv]=keyStat(id,lv),[,kn]=keyStat(id,Math.min(10,lv+1));
 return `<div class="modal-bg up-bg"><section class="modal card up-card" role="dialog" aria-label="Upgrade ${text(p.name)}" style="--part-color:${hex(p.color)}">
 <div class="row-gap spread"><div class="row-gap"><i class="swatch big"></i><div><b class="up-name">${text(p.name)}</b><small>LV ${lv}${max?' · MAX':` → LV ${lv+1}`}</small></div></div><button class="icon-btn" data-act="closeUp" aria-label="Close">✕</button></div>
 ${row('Health',fmt(p.hp*hpScale(lv)),fmt(p.hp*hpScale(lv+1)))}${row('Holding',fmt(partStats(id,lv).hold),fmt(partStats(id,Math.min(10,lv+1)).hold))}${kl!=='MASS'?row(kl,kv,kn):''}
 <button class="btn ${ok?'green':'dark'} lil" data-upgrade="${id}" ${ok?'':'disabled'}>${max?'Max level':`Upgrade · ${ICON.coin}${fmt(cost)}`}</button></section></div>`}
// ── end ui ──
function editorButtons(){const tools:[EditorMode,string][]=save.build==='Fixed'?[['replace','Replace'],['resize','Size'],['rotate','Rotate']]:[['place','Attach'],['move','Move'],['remove','Remove'],['replace','Replace'],['resize','Size'],['rotate','Rotate']];
 return `<div class="seg">${tools.map(([id,n])=>`<button data-edit="${id}" class="${editMode===id?'active':''}" aria-pressed="${editMode===id}">${n}</button>`).join('')}</div>`}
/** v0.1.30: a gentle heads-up (never blocks you) when a part hangs down to the ground, so the machine would drag. */
function dragWarning(){const c=draggingPart(blueprint());return c?`${BY_ID[c.id].name} drags on the ground. Raise it or use bigger wheels.`:''}
function editorHint(){return editMode==='rotate'?'Tap a part, then turn or tilt it.':editMode==='resize'?'Tap a part, then − / + to resize it (0.5× to 2×).':editMode==='move'?'Drag a block onto another face.':editMode==='remove'?'Tap a block to remove it.':editMode==='replace'?'Pick a part, then tap the block to swap.':'Drag a part onto your machine.'}
// Ghost panel: after you drop or tap a part it waits as a see-through ghost. Nudge it one block at a
// time with the X / Y / Z buttons (colours match the arrows on the ghost, like Blender), then ✓ Place or ✕.
// Keyboard: ←/→ = X, ↑/↓ = Y, Q/E = Z, Enter = place, Esc = cancel.
// ── v0.1.21 Resize (Size tool): tap a part, then − / + grows or shrinks it in 0.25× steps, like Blender's S key.
// Real physics: weight × size³ and HP × size², so a 2× wheel weighs 8× and climbs bumps twice as tall.
let sizeAt:{x:number;y:number;z:number}|null=null;
const sizeCell=()=>sizeAt?blueprint().find(c=>c.x===sizeAt!.x&&c.y===sizeAt!.y&&c.z===sizeAt!.z)??null:null;
function sizePanel(){const c=sizeCell();if(!c)return '';const s=cellScale(c),p=partStats(c.id,save.levels[c.id]||1),core=false; // every part can be resized, the core too
 return `<div class="size-title"><b>${text(BY_ID[c.id].name)}</b></div>
 <div class="nudge-row size"><button data-act="sizeDown" aria-label="Smaller" ${core||s<=SCALE_MIN?'disabled':''}>−</button><b class="size-val">${s}×</b><button data-act="sizeUp" aria-label="Bigger" ${core||s>=SCALE_MAX?'disabled':''}>+</button></div>
 <div class="ghost-msg ok">${core?'The cockpit stays its normal size.':`Weight ${(p.mass*scaleMass(s)).toFixed(2)} · HP ${Math.round(p.hp*scaleHp(s))}`}</div>
 <div class="ghost-actions three"><button class="btn dark small" data-act="sizeCancel" aria-label="Cancel">✕</button><button class="btn dark small" data-act="sizeReset" ${s===1||core?'disabled':''}>1×</button><button class="btn green small" data-act="sizeSet" aria-label="Set size">✓ Set</button></div>`}
function resizeBy(step:number,to?:number){const c=sizeCell();if(!c)return;
 const plan=planResize(blueprint(),c,to??cellScale(c)+step*SCALE_STEP,next=>classIssue(next));
 if(!plan.next){toast(plan.message);return}
 setCells(plan.next,false);editor?.highlight(sizeCell());syncGhostPanel();toast(plan.message)} // a preview: ✓ Set keeps it, ✕ puts it back
/** v0.1.23 Size tool: − / + / 1× only PREVIEW; ✓ Set keeps the size (one undo step) and closes, ✕ puts it back. */
let sizeStart:Cell[]|null=null;
function sizeOpen(cell:Cell|null){sizeFinish(true);sizeAt=cell?{x:cell.x,y:cell.y,z:cell.z}:null;sizeStart=cell?copyCells(blueprint()):null;syncGhostPanel()}
function sizeFinish(keep:boolean){const start=sizeStart;sizeStart=null;if(!start)return;
 const changed=JSON.stringify(start)!==JSON.stringify(blueprint());if(!changed)return;
 if(keep){undoStack.push(start);if(undoStack.length>UNDO_MAX)undoStack.shift();redoStack=[]}else setCells(start,false)}
function sizeClose(keep:boolean){const was=editMode;sizeFinish(keep);sizeAt=null;editor?.highlight(null);syncGhostPanel();render();if(keep)toast(was==='rotate'?'Rotation set':'Size set')}
// ── v0.1.24 Rotate tool: tap a part, then turn it a quarter around Y (it faces another way) or tilt it
// around Z (nose up / down). Works like Size: the buttons PREVIEW, ✓ Set keeps it (one undo step), ✕ puts it back.
// The model, its hitbox, a weapon's aim and a cockpit's first-person seat all turn with it.
/** Is a part-picking tool (Size / Rotate) showing its panel? */
const pickPanel=()=>(editMode==='resize'||editMode==='rotate')&&!!sizeCell();
function rotatePanel(){const c=sizeCell();if(!c)return '';const {yaw,tilt}=cellRot(c);
 return `<div class="size-title"><b>${text(BY_ID[c.id].name)}</b></div>
 <div class="nudge-row y"><button data-act="rotYawL" aria-label="Turn left">⟲</button><b>Turn</b><button data-act="rotYawR" aria-label="Turn right">⟳</button></div>
 <div class="nudge-row x"><button data-act="rotTiltD" aria-label="Tilt nose down">▼</button><b>Tilt</b><button data-act="rotTiltU" aria-label="Tilt nose up">▲</button></div>
 <div class="ghost-msg ok">${text(ROT_LABEL(yaw,tilt))}</div>
 <div class="ghost-actions three"><button class="btn dark small" data-act="sizeCancel" aria-label="Cancel">✕</button><button class="btn dark small" data-act="rotReset" ${yaw||tilt?'':'disabled'} aria-label="Normal way up">0°</button><button class="btn green small" data-act="sizeSet" aria-label="Set rotation">✓ Set</button></div>`}
function rotateBy(yaw:number,tilt:number,reset=false){const c=sizeCell();if(!c)return;const now=cellRot(c);
 const plan=reset?planRotate(blueprint(),c,-now.yaw,-now.tilt,next=>classIssue(next)):planRotate(blueprint(),c,yaw,tilt,next=>classIssue(next));
 if(!plan.next){toast(plan.message);return}
 setCells(plan.next,false);editor?.highlight(sizeCell());syncGhostPanel();toast(plan.message)} // a preview, like Size
function ghostPanel(){if(editMode==='resize'&&!editor?.pending)return sizePanel();if(editMode==='rotate'&&!editor?.pending)return rotatePanel();const p=editor?.pending;if(!p)return '';const ok=!!p.plan.next,rm=p.mode==='remove',lacking=!ok&&p.plan.message.includes('Shop');
 // (aimNudges() fills in which way each button goes, so its arrow always points where the part will move on screen)
 const row=(axis:'x'|'y'|'z')=>`<div class="nudge-row ${axis}" data-axis-row="${axis}"><button data-nudge="${axis},-1"></button><b>${axis.toUpperCase()}</b><button data-nudge="${axis},1"></button></div>`;
 const label=rm?'✓ Remove':p.mode==='replace'?'✓ Swap':p.mode==='move'?'✓ Move':'✓ Place';
 return `${rm?'':row('x')+row('y')+row('z')}
 <div class="ghost-msg ${ok?(rm?'warn':'ok'):'bad'}">${text(p.plan.message)}</div>
 ${lacking&&!sandbox?`<button class="btn yellow small shop-link" data-page="shop">Go to Shop</button>`:''}
 <div class="ghost-actions"><button class="btn dark small" data-act="ghostCancel" aria-label="Cancel">✕</button><button class="btn ${rm?'red':'green'} small" data-act="ghostPlace" ${ok?'':'disabled'}>${label}</button></div>`}
function syncGhostPanel(){const el=$('ghostPanel');if(el){el.innerHTML=ghostPanel();el.classList.toggle('on',!!editor?.pending||pickPanel());aimNudges()}frameInsets()}
// ── v0.1.30 (Joshua: "the X is reversed"): the X / Y / Z buttons follow the camera. Each axis has two directions;
// the one that goes left (or down) on YOUR screen is the left button, and its arrow is turned to the exact way the
// part will move. An axis pointing straight at you has no direction on screen: its buttons say Near and Far.
const NUDGE_ARROW='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h14M12 5.5 18.5 12 12 18.5" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const nudgeV=new Vector3(),nudgeQ=new Quaternion();
/** Where +axis points on screen: x right, y up, z toward you (each −1…1). */
function axisOnScreen(axis:string){nudgeQ.copy(view!.camera.quaternion).invert();return nudgeV.set(+(axis==='x'),+(axis==='y'),+(axis==='z')).applyQuaternion(nudgeQ)}
function aimNudges(){if(!view)return;for(const row of document.querySelectorAll<HTMLElement>('[data-axis-row]')){
 const axis=row.dataset.axisRow!,v=axisOnScreen(axis),flat=Math.hypot(v.x,v.y),depth=flat<.3,
  // which way does the LEFT button go: + or − along the axis?
  left=depth?(v.z>0?1:-1):(Math.abs(v.x)>=Math.abs(v.y)*.6?(v.x<0?1:-1):(v.y<0?1:-1));
 for(const [i,b] of [...row.querySelectorAll('button')].entries()){const step=i?-left:left,to=axis+','+step;if(b.dataset.nudge!==to)b.dataset.nudge=to;
  const turn=depth?'':Math.round(Math.atan2(-v.y*step,v.x*step)*180/Math.PI),look=depth?(i?'far':'near'):'a'+turn;if(b.dataset.look===look)continue;b.dataset.look=look;
  const says=depth?(i?'away from you':'toward you'):Math.abs(v.x)>=Math.abs(v.y)?(v.x*step>0?'right':'left'):(v.y*step>0?'up':'down');b.setAttribute('aria-label',`Move ${says} (${axis.toUpperCase()})`);
  if(depth)b.innerHTML=`<small>${i?'Far':'Near'}</small>`;else{if(!b.querySelector('svg'))b.innerHTML=NUDGE_ARROW;(b.firstElementChild as SVGElement).style.transform=`rotate(${turn}deg)`}}}}
/** The one-block step that best matches a direction on screen (for the arrow keys). */
function stepToward(sx:number,sy:number,sz:number):[number,number,number]{let best:[number,number,number]=[0,0,0],top=-9;
 for(const axis of ['x','y','z'])for(const s of [1,-1]){const v=axisOnScreen(axis),d=(v.x*sx+v.y*sy+v.z*sz)*s;if(d>top+1e-6){top=d;best=[axis==='x'?s:0,axis==='y'?s:0,axis==='z'?s:0]}}return best}
// ── ui: tell the 3D view which edges of the canvas are covered by buttons/panels, so the Workshop and
// home camera frames the machine in the free space (long builds never sit under a panel) ──
function frameInsets(){if(!view||!canvas.isConnected)return;const c=canvas.getBoundingClientRect();if(!c.width)return;
 const box=(sel:string)=>{const e=document.querySelector(sel);if(!e)return null;const r=e.getBoundingClientRect();return r.width&&r.height?r:null};
 let l=0,t=0,r=0,b=0;
 if(page==='garage'){const tools=box('.view-tools'),giz=box('.gizmo'),bar=box('.build-bar'),ghost=editor?.pending||pickPanel()?box('.ghost-panel'):null;
  r=Math.max(0,c.right-Math.min(tools?.left??c.right,giz?.left??c.right));b=bar?c.bottom-bar.top+6:0;l=ghost?ghost.right-c.left+4:0;t=8}
 else if(page==='home'){const lc=box('.left-col'),rc=box('.right-col'),tb=box('.home .topbar'),bb=box('.bottom-bar');
  l=lc?lc.right-c.left:0;r=rc?c.right-rc.left:0;t=tb?tb.bottom-c.top:0;b=bb?c.bottom-bb.top:0}
 view.setInsets(l,t,r,b)}
addEventListener('resize',()=>requestAnimationFrame(frameInsets));
// ── end ui ──
// ───────────── Size classes (lead v0.1.12) ─────────────
let sizePicker=false;
// ───────────── Settings tabs (lead v0.1.15) ─────────────
let settingsTab:'game'|'saves'|'controls'|'sound'|'stats'|'about'='game';
/** What's new, newest first (shown in Settings → About). */
const WHATS_NEW:[string,string[]][]=[
 ['v0.1.31',['Medium machines! 40 parts, a longer and wider build space with room for the big wheels, and eight new rivals. Unlocks at 1,200 trophies (Sandbox can try it right away)','Every machine size keeps its own machine, so switching never touches the others','Big machines hit harder, so big fights stay as quick as small ones','The battle camera and the Workshop plate make room for bigger builds']],
 ['v0.1.30',['Hills are a normal part of battles: fights rotate between the flat lawn, Muddy Hollow, Mole Mound and Rolling Lawn','Settings → Arena: Mix, Flat lawn or Hills & digging','Stuck on a bump? Your machine now scrapes the dirt away until it breaks free','Machines leaning at a slant get back up instead of freezing','Workshop: the X / Y / Z arrows now point the way the part really moves on your screen, from any angle','Workshop: outlines and ghost parts match the real size, turn and spot of each part','Workshop: a heads-up when a part hangs so low that it drags on the ground; all buttons fit on one row','Fixed: Mini tracked wheels hung in the air, so machines slid on their belly','Fixed: the wind-up key poked into the part above it']],
 ['v0.1.29',['Bulldozer blades bite: get pinned against one and it grinds your machine down, with sparks','A quick bump is still free, so push your rival into the steel and get off it yourself']],
 ['v0.1.28',['Two big toy bulldozers replace the wooden crates at the ends of the arena','After 12 seconds they drive toward each other and push the machines together, so there is nowhere to hide','Rivals know their room is shrinking and push out when a blade is behind them']],
 ['v0.1.27',['Fights are decisive again: hits land the moment two parts touch (many were being missed)','A blow on a weapon now shakes the block that holds it, so machines really come apart','Real sizes: sugar cubes, corks, erasers, toy bricks and rubber bands are their true size, with little toothpick pegs','Fairer rivals early on, and no more waiting around when both batteries are flat']],
 ['v0.1.26',['Ant farm: a living colony behind the glass digs tunnels, carries crumbs and tends its nest','Ants scatter from crashes and digging; deep craters open new doorways; machines on a doorway send them back inside']],
 ['v0.1.25',['Battle cameras: Side, Chase, First person, Arena and an optional Director — tap the camera button any time','First person looks out of your real cockpit; optional stabilized view and a camera shake slider (Settings → Controls)','Sit in cockpit (eye button) in the Workshop','New starter machine: the cockpit sits on top at the front so you can see out','Fixed: sound, buttons and other phone settings now stay saved after a reload']],
 ['v0.1.24',['Six cockpits: Starter, Matchbox cab, Bottle-cap bubble, Wedge windshield, Thimble pod, Toy-plane canopy — each built from its real material, with real windows','Rotate tool in the Workshop: turn and tilt any part (model, hitbox and seat follow)','Some rivals now drive the new cockpits','Worn parts shrink their hitboxes too: frayed toothpicks can no longer hit from where their tips used to be']],
 ['v0.1.23',['The core is now the Cockpit: move, swap or remove it like any block (put it back from Frame); parts just need to touch','Undo / Redo buttons in the Workshop','Size tool: − / + preview, ✓ Set keeps it and closes, ✕ puts the old size back']],
 ['v0.1.22',['Fixed: parts were drawn too big (wheels looked oversized and sank into the ground)','Bugs crawl now: legs step in a tripod gait while the body stays level (no more shaking)']],
 ['v0.1.21',['Resize parts in the Workshop: Size tool, 0.5× to 2× (bigger = heavier and sturdier; big wheels climb ridges)','Toothpick ram: 1 pick per level, 5 ATK each, up to 10 picks','Toothpicks scratch the dirt, and every pick has a collision outline','Ant-farm ground: soil fills the screen when the camera pulls back','Walking bugs no longer jitter in place']],
 ['v0.1.20',['Fixed: "New version available" no longer shows when you already have the newest version']],
 ['v0.1.19',['Parts show real damage: toothpicks fray shorter, sugar crumbles, cans dent and get holes, wood cracks, rubber tears, forks bend, glass shatters','Splinters, crumbs and broken chunks fly off, then fade','Joints between parts are as strong as the weaker material; hurt parts hold on less']],
 ['v0.1.18',['Real materials: every part has its real weight and strength','Weapons only hurt what they really touch','Soft tools wear on hard ones: toothpicks fray on a steel drill','No more damage passing through a weapon into the part behind']],
 ['v0.1.17',['Loading screen with the version, a progress bar and time left','Ready for background art (landscape + portrait)']],
 ['v0.1.16',['3 save slots: keep separate games and switch any time','Reset this slot (asks twice) in Settings → Saves']],
 ['v0.1.15',['Settings tabs: Game, Controls, Sound, Stats and About','Sound effects for every weapon, crash and K.O., plus music','Bigger or smaller battle buttons, left-handed layout, vibration','Your stats, and a Check for updates button']],
 ['v0.1.14',['Shop sorted by part type','Anthill Airways bugs walk and fly around the arena']],
 ['v0.1.13',['Smooth hills & digging arena (TCS density terrain)']],
 ['v0.1.12',['Machine size picker (Micro / Small)','Every toothpick collides on its own','Stuck machines back up and try again','Save code Copy / Paste buttons']],
];
function settingsBody(){const pr=getPrefs();
 const seg=(k:string,cur:string,opts:[string,string][])=>`<div class="seg">${opts.map(([v,l])=>`<button data-pref="${k}" data-val="${v}" class="${cur===v?'on':''}">${l}</button>`).join('')}</div>`;
 if(settingsTab==='saves'){const b=slotBook(),ago=(t?:number)=>{if(!t)return '';const m=Math.round((Date.now()-t)/60000);return m<60?`${m} min ago`:m<1440?`${Math.round(m/60)} h ago`:`${Math.round(m/1440)} d ago`};
  return `<div class="slots">${Array.from({length:SLOT_COUNT},(_,i)=>{const n=i+1,on=n===b.active,sv=on?save:b.saves[n];
   return `<article class="slot-card ${on?'on':''} ${sv?'':'empty'}"><h4>Slot ${n}${on?' · playing':''}</h4>${sv?`<p>${ICON.trophy} <b>${fmt(sv.trophies)}</b> · 🪙 ${fmt(sv.credits)} · 💎 ${fmt(sv.gems)}</p><small>${fmt(sv.wins)} wins · ${fmt(sv.losses)} losses${on?'':` · ${ago(b.played[n])}`}</small>`:'<p>Empty</p><small>Start a new game here</small>'}
    <div class="row-gap">${on?'':`<button class="btn ${sv?'green':'dark'} small" data-slot="${n}">${sv?'Play':'New game'}</button>`}${!on&&sv?`<button class="btn dark small" data-delslot="${n}" aria-label="Delete slot ${n}">Delete</button>`:''}</div></article>`}).join('')}</div>
  <div class="settings-actions"><button class="btn dark small" data-act="exportSave">Export save code</button><button class="btn dark small" data-act="importSave">Import save code</button><button class="btn red small" data-act="resetAccount">Reset this slot</button></div>
  <p class="small">Each slot is a whole separate game. Graphics, sound and controls stay the same in every slot.</p>`}
 if(settingsTab==='controls')return `<div class="settings-col wide"><h3>Battle buttons</h3>
  <div class="setting">Button size<small>drive, BOOST and TOOL</small>${seg('buttons',pr.buttons,[['small','Small'],['medium','Medium'],['large','Large']])}</div>
  <div class="setting">Layout<small>${pr.lefty?'drive on the right, TOOL on the left':'drive on the left, TOOL on the right'}</small>${seg('lefty',pr.lefty?'on':'off',[['off','Right-handed'],['on','Left-handed']])}</div>
  <div class="setting">Vibrate on big hits<small>${canVibrate()?'buzzes when your machine is hit hard':'not supported on this phone (iPhones block it for web games)'}</small>${seg('vibrate',pr.vibrate?'on':'off',[['on','On'],['off','Off']])}</div>
  <h3>Camera</h3>
  <div class="setting">Battle camera<small>also the 🎥 button in battle; works with AUTO on or off</small>${seg('camView',pr.camView,VIEWS.map(v=>[v,VIEW_LABEL[v]] as [string,string]))}</div>
  <div class="setting">First person<small>${pr.fpvStable?'stabilized: level horizon, smooth bounce':'raw: tilts and bounces with your cockpit'}</small>${seg('fpvStable',pr.fpvStable?'on':'off',[['off','Raw'],['on','Stabilized']])}</div>
  <label class="setting">Camera shake<small>hits, crashes and the K.O. (60 = normal)</small><span class="slider"><input type="range" min="0" max="100" step="5" value="${pr.shake}" data-setting="shake"><em id="shakeVal">${pr.shake}</em></span></label></div>`;
 if(settingsTab==='sound')return `<div class="settings-col wide"><h3>Sound</h3>
  <label class="setting">Sound effects<small>hits, crashes, countdown, K.O.</small><span class="slider"><input type="range" min="0" max="100" step="5" value="${pr.sfx}" data-setting="sfx"><em id="sfxVal">${pr.sfx}</em></span></label>
  <label class="setting">Music<small>calm on menus, drums in battle</small><span class="slider"><input type="range" min="0" max="100" step="5" value="${pr.music}" data-setting="music"><em id="musicVal">${pr.music}</em></span></label>
  <p class="small">Tip: if you hear nothing on iPhone, check the silent switch on the side of your phone.</p></div>`;
 if(settingsTab==='stats'){const b=save.battles??0,w=save.wins,l=save.losses,d=Math.max(0,b-w-l),t=save.totals??{damage:0,partsBroken:0,kos:0};
  const tile=(v:string,k:string)=>`<div class="stat-tile"><b>${v}</b><small>${k}</small></div>`;
  return `<div class="stats-grid">${tile(fmt(b),'Battles')}${tile(fmt(w),'Wins')}${tile(fmt(l),'Losses')}${tile(fmt(d),'Draws')}${tile(w+l?Math.round(100*w/(w+l))+'%':'–','Win rate')}${tile(fmt(save.bestStreak??0),'Best win streak')}${tile(fmt(save.trophies),'Trophies')}${tile(fmt(t.kos),'K.O.s')}${tile(fmt(Math.round(t.damage)),'Damage dealt')}${tile(fmt(t.partsBroken),'Parts broken')}</div>`}
 if(settingsTab==='about')return `<div class="about"><div class="about-head"><b class="lil">Crafty Rumble 3D</b><span class="ver">Version ${VERSION}</span><button class="btn green small" data-act="checkUpdate">Check for updates</button></div>
  <div class="whats-new">${WHATS_NEW.map(([v,items],i)=>`<div class="wn ${i?'':'latest'}"><h4>${v}${i?'':' · this version'}</h4><ul>${items.map(x=>`<li>${x}</li>`).join('')}</ul></div>`).join('')}</div>
  <p class="small">Progress is saved on this device · no real-money purchases</p></div>`;
 return '';
}
/** Settings → About: ask the service worker for a newer build right now. */
/** Ask a service worker which game version it carries (null if it doesn't answer within 1.5 s). */
function swVersion(w:ServiceWorker|null|undefined):Promise<string|null>{
 if(!w)return Promise.resolve(null);
 return new Promise(res=>{const ch=new MessageChannel();const t=setTimeout(()=>res(null),1500);
  ch.port1.onmessage=e=>{clearTimeout(t);res(typeof e.data==='string'?e.data:null)};
  try{w.postMessage('version',[ch.port2])}catch{clearTimeout(t);res(null)}})}
/** Wait until a newly found worker has finished installing (or 6 s pass). */
function settled(w:ServiceWorker){return new Promise<void>(res=>{if(w.state!=='installing')return res();
 const t=setTimeout(res,6000);w.addEventListener('statechange',()=>{if(w.state!=='installing'){clearTimeout(t);res()}})})}
async function checkUpdate(){
 if(!('serviceWorker'in navigator)||!location.protocol.startsWith('http'))return toast(`You're on ${VERSION}`);
 const reg=await navigator.serviceWorker.getRegistration().catch(()=>undefined);if(!reg)return toast(`You're on ${VERSION}`);
 toast('Checking for updates…');
 try{await reg.update()}catch{return toast('Couldn\'t check right now (offline?)')}
 // v0.1.20 fix: a worker being found isn't enough — reload only if it carries a version different from this page
 const w=reg.installing||reg.waiting;
 if(w){await settled(w);const v=await swVersion(w);
  if(v&&v!==VERSION){toast(`Update found (${v})! Reloading…`);setTimeout(()=>location.reload(),1200);return}}
 toast(`You have the latest version (${VERSION})`)}
/** The class's own rule for a layout (Small = today's rules, nothing extra). */
const classIssue=(cells:Cell[])=>cls()==='small'?null:validateClass(cells,cls());
function sizeChip(){const c=SIZE_BY_ID[cls()],n=blueprint().length;
 return `<button class="btn dark small size-chip" data-act="sizeClass" aria-label="Machine size class">${c.name}${cls()!=='small'?` · ${n}/${c.maxBlocks}`:''}</button>`}
/** Can you pick this size? Once you have a machine of that size it stays yours, even after losing trophies. */
const sizeOpenTo=(id:SizeClassId)=>!SIZE_BY_ID[id].comingSoon&&(sandbox||classPlayable(id,save.trophies)||!!save.machines?.[id]);
function sizeModal(){return `<div class="modal-bg"><section class="modal card size-modal" role="dialog" aria-label="Machine size"><div class="row-gap spread modal-head"><h2 class="lil">Machine size</h2><button class="icon-btn" data-act="sizeClass" aria-label="Close">✕</button></div>
 <div class="size-list">${SIZE_CLASSES.map(c=>{const on=c.id===cls(),ok=sizeOpenTo(c.id),soon=c.comingSoon;
  return `<button class="size-row ${on?'on':''} ${ok?'':'locked'}" data-size="${c.id}"><b>${c.name}</b><small>${c.blurb}</small><em>${on?'✓ Selected':soon?'Coming soon':ok?'Pick':`${ICON.trophy}${fmt(c.trophies)}`}</em></button>`}).join('')}</div>
 <p class="small">Every size keeps its own machine, and battles match you with rivals of the same size.</p></section></div>`}
function pickSize(id:SizeClassId){const c=SIZE_BY_ID[id];
 if(c.comingSoon)return toast(`${c.name} machines are coming soon!`);
 if(!sizeOpenTo(id))return toast(`${c.name} unlocks at ${fmt(c.trophies)} trophies`);
 sizePicker=false;if(id===cls())return render();
 // the first time, a size starts from your Small machine (or the starter, if that is too big for a Micro)
 const small=machineOf('small')!,first=!machineOf(id);
 if(first)keepMachine(id,copyCells(validateClass(small,id)?STARTER:small));
 sizeFinish(true);sizeAt=null;if(sandbox&&sandboxGarage)sandboxGarage.at=id;else{save.sizeClass=id;persist()}
 undoStack=[];redoStack=[];editor?.reset();render(); // another machine: a fresh undo history
 toast(first?`${c.name}: starts as a copy, so build away!`:`${c.name} machine selected`)}
function garage(){const s=buildTotals(blueprint()),c=commander();return `<div class="screen garage">
 <div class="topbar">
  <div class="row-gap"><button class="icon-btn" data-page="home" aria-label="Back to home">${ICON.back}</button><h1 class="lil">Workshop</h1>${sandbox?'<span class="tag">Sandbox</span>':''}</div>
  <div class="row-gap"><div class="statbar" aria-label="Machine totals"><span>HP <b>${fmt(s.hp)}</b></span><span>Mass <b>${s.mass.toFixed(1)}</b></span><span>DPS <b>${fmt(s.dps)}</b></span><span>PWR <b>${fmt(s.power)}</b></span><span>Grip <b>${s.grip?num(s.grip):'–'}</b></span></div>${currencies()}</div>
 </div>
 <aside class="sidebar">
  <div class="tabs2"><button data-side="parts" class="${sideTab==='parts'?'on':''}">Parts</button><button data-side="commander" class="${sideTab==='commander'?'on':''}">Commander</button></div>
  ${sideTab==='parts'?`
  <div class="cats">${(['Frame','Drive','Power','Tool'] as const).map(k=>`<button data-category="${k}" class="${category===k?'on':''}">${CAT_LABEL[k]}</button>`).join('')}</div>
  <div class="partgrid">${PARTS.filter(p=>p.category===category).map(p=>partCard(p.id)).join('')}</div>
  ${SHOW_FIXED?`<div class="seg build-seg"><button data-build="Fixed" class="${save.build==='Fixed'?'active':''}">Fixed<span class="wide"> chassis</span></button><button data-build="Free" class="${save.build==='Free'?'active':''}">Free<span class="wide"> blocks</span></button></div>`:''}`
  :`<div class="cmdlist">${COMMANDERS.map(k=>`<button data-commander="${k.id}" class="cmd ${k.id===c.id?'on':''}"><span class="portrait" style="background:${k.color}">${ICON.user}</span><span><b>${k.name}</b><small>${k.type}</small><em>${k.perk}</em></span></button>`).join('')}<p class="small">Placeholder commanders. Their perks will apply in battle soon.</p></div>`}
 </aside>
 <section class="build">
  <div class="scene" id="canvasMount"></div>
  <div class="view-tools"><button class="icon-btn ${sitting?'on':''}" data-act="sit" aria-label="${sitting?'Stand up':'Sit in cockpit'}" title="${sitting?'Stand up':'Sit in cockpit'}">${ICON.seat}</button><button class="icon-btn" data-act="undo" aria-label="Undo" ${undoStack.length?'':'disabled'}>${ICON.undo}</button><button class="icon-btn" data-act="redo" aria-label="Redo" ${redoStack.length?'':'disabled'}>${ICON.redo}</button><button class="icon-btn" data-act="rotate" aria-label="Rotate view">${ICON.rotate}</button><button class="icon-btn" data-act="homeView" aria-label="Reset camera">${ICON.house}</button></div>
  ${fpsBadge()}
  <div class="bp-tools">${sizeChip()}<button class="btn dark small" data-act="resetBlueprint">Reset</button>${save.build==='Free'?'<button class="btn dark small" data-act="clear">Cockpit only</button>':''}</div>
  <div class="gizmo" id="gizmo" aria-label="View axes: tap X, Y or Z to look along it"></div>
  <div class="ghost-panel ${editor?.pending||pickPanel()?'on':''}" id="ghostPanel">${ghostPanel()}</div>
  <div class="build-bar">
   ${editorButtons()}
   <div class="hint${dragWarning()?' warn':''}" id="editorHint" aria-live="polite">${ready(blueprint())?text(ready(blueprint())!):text(dragWarning())||editorHint()}</div>
   <button class="btn green lil test-btn" data-act="test" ${!readyPhysics||!!ready(blueprint())?'disabled':''}>Test drive</button>
  </div>
 </section>
 ${settings?settingsModal():''}${sizePicker?sizeModal():''}
 ${upCard&&!settings?upgradeCard(upCard):''}
</div>`}

// ───────────── BATTLE ─────────────
// Battle name plate (v0.1.7): big bar = whole-machine HP (every part's HP added up), small core badge = the core's HP,
// thin blue bar = energy. Losing the core loses the match at once, so the badge turns red when the core is low.
function plate(side:'you'|'rival'){const you=side==='you',k=you?'p':'e';return `<div class="plate ${side}">
 ${you?'<div class="avatar">YOU</div>':''}<div class="plate-body"><div class="plate-top">${you?`<b>You</b>${rival?.playerPower?powerTag(rival.playerPower):''}<span class="core-chip" id="${k}CoreChip" title="Cockpit HP"><i class="core-ico"></i><em id="${k}Core">100%</em></span><span id="${k}HP">100%</span>`:`<span id="${k}HP">100%</span><span class="core-chip" id="${k}CoreChip" title="Cockpit HP"><i class="core-ico"></i><em id="${k}Core">100%</em></span>${rival?powerTag(rival.power):''}<b>${text(rival?.rival.name??'Rival bot')}</b>`}</div>
 <div class="hp"><i id="${k}Bar" style="width:100%"></i></div><div class="thin"><i id="${k}Energy" class="energy" style="width:100%"></i></div></div>
 ${you?'':`<div class="avatar rival-av"${rival?` style="background:${rival.rival.color};color:#0c1424"`:''}>${rival?text(rival.rival.name.slice(0,3).toUpperCase()):'BOT'}</div>`}</div>`}
function arena(){const auto=driving()==='auto';return `<div class="screen arena">
 <div class="scene" id="canvasMount"></div>
 <div class="hud">${plate('you')}<div class="timer lil" id="time">2:00</div>${plate('rival')}</div>
 <div class="hud-right"><button class="chip cam-chip" data-act="camera" aria-label="Camera: ${VIEW_LABEL[getPrefs().camView]} (tap to change)">${ICON.camera}<span>${VIEW_LABEL[getPrefs().camView]}</span></button><button class="chip ${auto?'on':''}" data-mode="${auto?'manual':'auto'}">AUTO ${auto?'ON':'OFF'}</button><button class="icon-btn" data-act="pause" aria-label="${match?.paused?'Resume':'Pause'}">${match?.paused?ICON.play:ICON.pause}</button></div>
 <div class="dmg-layer" id="dmg"></div>
 ${intro?'<div class="intro" id="intro" role="button" aria-label="Skip intro"></div>':''}
 ${fpsBadge()}
 ${auto?`<button class="ai-pill" data-mode="manual">AI is driving · tap to drive</button>`:`<div class="pad left"><button data-hold="reverse" aria-label="Reverse">${ICON.left}</button><button data-hold="forward" aria-label="Forward">${ICON.right}</button></div>`}
 <div class="pad right">
  <button class="ability" data-act="soon" data-soon="Commander abilities">${ICON.user}<small>${commander().type.toUpperCase()}</small></button>
  ${auto?'':'<button class="boost lil" data-hold="boost" id="boostBtn" style="--e:1"><span>BOOST</span></button><button class="tool lil" data-hold="tool">TOOL</button>'}
 </div>
 ${match?.paused&&!match.result?`<div class="pause-cover"><div class="card pause-card"><h2 class="lil">Paused</h2><button class="btn green lil" data-act="pause">Resume</button><button class="btn dark" data-act="quit">Leave battle</button></div></div>`:''}
 ${match?.result&&match.finish>=FINISH_SHOW?results():''}
</div>`}

// ───────────── RESULTS ─────────────
function results(){const r=match!.result!,title=r==='VICTORY'?'VICTORY!':r==='DEFEAT'?'DEFEAT':'DRAW',{m,pct}=trophyRoad();
 if(sandbox||testDrive)return `<div class="results"><h1 class="lil result-title ${r.toLowerCase()}">${title}</h1><div class="result-reason">${text(match!.reason)}</div><div class="card note">${testDrive?'Test drive':'Sandbox match'} · no rewards</div><div class="row-gap"><button class="btn dark" data-page="garage">Workshop</button><button class="btn green lil" data-act="continue">Continue</button></div></div>`;
 // ── ai: reward rows (coins/gems/trophies, streak, first win, Trophy Road, missions, chest) from progress-ui.ts ──
 const g=lastRewards!;
 return `<div class="results"><h1 class="lil result-title ${r.toLowerCase()}">${title}</h1><div class="result-reason">${text(match!.reason)}</div>
 <div class="reward-list prog">
  ${resultRows(g,{icon:ICON},rival,save.trophies)}
 </div>
 <div class="row-gap">${r==='DEFEAT'&&!g.practice?'<button class="btn dark" data-act="practice">Practice</button>':''}<button class="btn green lil" data-act="continue">Continue</button></div></div>`}
 // ── end ai ──

// ───────────── SHOP ─────────────
function shop(){const upgrade=shopTab==='upgrades';return `<div class="screen shop">
 <div class="topbar"><div class="row-gap"><button class="icon-btn" data-page="home" aria-label="Back to home">${ICON.back}</button><h1 class="lil">Shop</h1><div class="tabs2 inline"><button data-shop="parts" class="${!upgrade?'on':''}">Parts</button><button data-shop="upgrades" class="${upgrade?'on':''}">Upgrades</button></div></div><div class="row-gap">${currencies()}</div></div>
 <!-- lead (v0.1.14): pick a part type (same groups as the Workshop); unlocked parts first, then by Trophy Road tier and price -->
 <div class="cats shop-cats">${(['Frame','Drive','Power','Tool'] as const).map(k=>`<button data-shopcat="${k}" class="${shopCat===k?'on':''}">${CAT_LABEL[k]} <small>${PARTS.filter(p=>p.category===k&&(p.id!=='core'||upgrade)).length}</small></button>`).join('')}</div>
 <div class="shop-grid">${PARTS.filter(p=>(p.id!=='core'||upgrade)&&p.category===shopCat).sort((a,b)=>(+!available(a.id))-(+!available(b.id))||a.unlock-b.unlock||a.price-b.price).map(p=>{const lv=save.levels[p.id]||1,cost=Math.max(20,p.price)*lv,ok=available(p.id),
  dis=!ok||save.credits<(upgrade?cost:p.price)||(upgrade&&(!owned(p.id)||lv>=10));
  return `<article class="shop-card" style="--part-color:${hex(p.color)}"><i class="swatch big"></i><div class="grow"><b>${p.name}</b><small>${upgrade?`LV ${lv} · ${fmt(p.hp*(1+.22*(lv-1)))} HP`:`Owned ${owned(p.id)} · ${p.hp} HP`}</small><small class="desc">${p.desc}</small></div>
  <button class="btn ${dis?'dark':'yellow'} small" data-${upgrade?'upgrade':'buy'}="${p.id}" ${dis?'disabled':''}>${!ok?`${ICON.trophy}${fmt(TROPHY_NEED[p.unlock]??0)}`:upgrade?lv>=10?'MAX':!owned(p.id)?'Buy first':`${ICON.coin}${fmt(cost)}`:`${ICON.coin}${fmt(p.price)}`}</button></article>`}).join('')}</div>
</div>`}

// ───────────── SETTINGS ─────────────
// Two columns in landscape so everything fits on a 375 px-tall phone without scrolling.
// Every option is a <select> (big native picker on iPhone, easy to tap).
function settingsModal(){const g=getGraphics(),onOff=(k:string,on:boolean)=>`<select data-setting="${k}"><option value="on" ${on?'selected':''}>On</option><option value="off" ${on?'':'selected'}>Off</option></select>`;
 return `<div class="modal-bg"><section class="modal card" role="dialog" aria-label="Settings"><div class="row-gap spread modal-head"><h2 class="lil">Settings</h2><button class="icon-btn" data-act="settings" aria-label="Close">✕</button></div>
 <div class="settings-tabs" ${saveMode?'hidden':''}>${([['game','Game'],['saves','Saves'],['controls','Controls'],['sound','Sound'],['stats','Stats'],['about','About']] as const).map(([k,l])=>`<button data-stab="${k}" class="${settingsTab===k?'on':''}">${l}</button>`).join('')}</div>
 ${saveMode?savePanel():settingsTab!=='game'?settingsBody():''}<div class="settings-grid" ${saveMode||settingsTab!=='game'?'hidden':''}>
 <div class="settings-col"><h3>Game</h3>
 <label class="setting">Battle driving<select data-setting="drive"><option value="manual" ${driving()==='manual'?'selected':''}>Manual</option><option value="auto" ${driving()==='auto'?'selected':''}>Auto (AI drives)</option></select></label>
 <label class="setting">Sandbox<small>all parts, no rewards</small>${onOff('sandbox',sandbox)}</label>
 <label class="setting">Collision shapes<small>debug</small>${onOff('collision',collisionDebug.show)}</label>
  <label class="setting">Arena<small>next battle</small><select data-setting="arena">${([['mix','Mix (rotates)'],['flat','Flat lawn'],['hills','Hills & digging']] as const).map(([v,l])=>`<option value="${v}" ${getPrefs().arena===v?'selected':''}>${text(l)}</option>`).join('')}</select></label></div>
 <div class="settings-col"><h3>Graphics</h3>
 <label class="setting">Quality<small>${g.quality==='auto'?'adjusts to keep it smooth':'fixed'}</small><select data-setting="quality">${(['auto','low','medium','high'] as const).map(v=>`<option value="${v}" ${g.quality===v?'selected':''}>${v[0].toUpperCase()+v.slice(1)}</option>`).join('')}</select></label>
 <label class="setting">Glass effects<small>blur behind panels</small>${onOff('glass',g.glass)}</label>
 <label class="setting">FPS counter<small>5-second average</small>${onOff('fps',g.fps)}</label></div>
 </div>
 <div class="settings-actions" ${saveMode||settingsTab!=='game'?'hidden':''}><button class="btn dark small" data-act="howto">How to play</button><button class="btn dark small" data-stab="saves">Save slots &amp; save codes</button></div>
 <div class="modal-foot"><p class="small ver-line">Version <b>${VERSION}</b></p><button class="btn green lil" data-act="settings">Done</button></div></section></div>`}

// ───────────── First-time guide (ui v0.1.11) ─────────────
// Reviews of games like ours say new players aren't told how to play. So: 4 short tips, each pointing at
// the button it talks about, shown once (save.guide), skippable, and replayable from Settings → How to play.
// The tip never blocks the game: only its own buttons take taps.
const GUIDE:{page:Page;target:string;title:string;body:string}[]=[
 {page:'home',target:'[data-page=garage]',title:'Build your machine',body:'Open the Workshop to add parts from everyday stuff: sugar cubes, bottle caps, toothpicks…'},
 {page:'garage',target:'.partgrid',title:'Drag parts on',body:'Drag a part onto your machine. It waits as a see-through ghost: nudge it with X / Y / Z, then tap ✓.'},
 {page:'garage',target:'[data-act=test]',title:'Try it out',body:'Test drive is a free practice fight. Back home, RUMBLE! battles for coins, gems and trophies.'},
 {page:'arena',target:'.pad.left,.ai-pill',title:'Fight!',body:'Hold ◀ ▶ to drive and TOOL to attack, or turn AUTO on and let the AI drive. Break the rival\'s cockpit or weapons to win.'},
];
function coach(){document.querySelector('.coach')?.remove();const i=save.guide??0,g=GUIDE[i];if(!g||g.page!==page||settings)return;
 if(document.getElementById('splash')){loading.onDone(coach);return} // lead v0.1.17: tips wait for the loading splash
 if(page==='arena'&&(match?.result||match?.paused||intro))return; // lead: never over the pause card or results
 const target=document.querySelector(g.target);const el=document.createElement('div');el.className='coach';el.setAttribute('role','dialog');
 el.innerHTML=`<small>Tip ${i+1} of ${GUIDE.length}</small><b>${g.title}</b><p>${g.body}</p><div class="row-gap"><button class="btn dark small" data-guide="skip">Skip tips</button><button class="btn green small" data-guide="next">${i===GUIDE.length-1?'Got it!':'Next'}</button></div>`;
 document.body.append(el);
 // place the card next to its target (above it if there is room, else below), kept on screen
 const r=target?.getBoundingClientRect(),cw=el.offsetWidth,ch=el.offsetHeight,W=innerWidth,H=innerHeight;
 let x=W/2-cw/2,y=H/2-ch/2;
 if(r&&r.width){x=Math.min(W-cw-8,Math.max(8,r.left+r.width/2-cw/2));
  if(r.width<W*.4&&r.right+cw+16<W&&g.target==='.partgrid')x=r.right+12,y=Math.max(8,r.top);   // tall list: beside it
  else y=r.top-ch-12>=8?r.top-ch-12:Math.min(H-ch-8,r.bottom+12);
  target!.classList.add('coach-target')}
 // battle: sit under the match clock instead, so the tip never covers your machine at the start line
 if(page==='arena'){x=W/2-cw/2;y=H-ch-10} // lead: bottom-centre, between the drive pads and TOOL, never on the machines
 el.style.left=x+'px';el.style.top=y+'px'}
function guideStep(next:number){save.guide=next;persist();document.querySelector('.coach-target')?.classList.remove('coach-target');coach()}
document.addEventListener('click',e=>{const b=(e.target as HTMLElement).closest<HTMLButtonElement>('[data-guide]');if(!b)return;
 guideStep(b.dataset.guide==='skip'?GUIDE_DONE:(save.guide??0)+1)});

// ───────────── Save code (ui v0.1.11) ─────────────
// No cloud save, so the player can copy their whole save as a text code and paste it back later
// (new phone, cleared browser data). It's base64 of the save JSON (UTF-8 safe).
const encodeSave=()=>btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(save))));
function decodeSave(code:string):FullSave|null{try{const bin=atob(code.replace(/\s+/g,''));return upgradeSave(JSON.parse(new TextDecoder().decode(Uint8Array.from(bin,c=>c.charCodeAt(0)))))}catch{return null}}
/** lead (v0.1.12): the save-code panel (Export = Copy; Import = Paste + Load), shown in place of the settings. */
let saveMode:null|'export'|'import'=null;
function savePanel(){const ex=saveMode==='export';
 return `<div class="save-box"><h3>${ex?'Your save code':'Load a save code'}</h3><p class="small">${ex?'Copy it and keep it somewhere safe (Notes, a message to yourself).':'Paste a save code, then load it. It replaces the progress on this device.'}</p>
  <textarea id="saveCode" class="save-code" aria-label="Save code" ${ex?'readonly':''} placeholder="Paste a save code here">${ex?encodeSave():''}</textarea>
  <div class="row-gap save-btns"><button class="btn dark small" data-act="saveBack">Back</button>${ex?'<button class="btn green small" data-act="copySave">Copy code</button>':'<button class="btn dark small" data-act="pasteSave">Paste</button><button class="btn green small" data-act="loadSave">Load this save</button>'}</div></div>`}
async function copyText(text:string){try{await navigator.clipboard.writeText(text);return true}catch{}
 // older Safari: select a hidden box and use the copy command
 const t=document.createElement('textarea');t.value=text;t.setAttribute('readonly','');t.style.cssText='position:fixed;left:-9999px';document.body.append(t);t.select();t.setSelectionRange(0,text.length);
 let ok=false;try{ok=document.execCommand('copy')}catch{}t.remove();return ok}
function exportSave(){saveMode='export';render()}
async function copySave(){toast(await copyText(encodeSave())?'Save code copied. Keep it somewhere safe!':'Could not copy: press and hold the box to copy')}
function importSave(){saveMode='import';render();setTimeout(()=>$<HTMLTextAreaElement>('saveCode')?.focus(),50)}
async function pasteSave(){const box=$<HTMLTextAreaElement>('saveCode');if(!box)return;
 try{box.value=(await navigator.clipboard.readText()).trim();toast(box.value?'Pasted. Tap “Load this save”.':'Your clipboard is empty')}
 catch{box.focus();toast('Press and hold the box, then tap Paste')}}
function loadSave(){const code=$<HTMLTextAreaElement>('saveCode')?.value.trim();if(!code)return toast('Paste a save code first');
 const s=decodeSave(code.replace(/^["“”']+|["“”']+$/g,''));if(!s)return toast('That save code doesn\'t look right');
 if(!confirm(`Load this save? (${fmt(s.trophies)} trophies, ${fmt(s.credits)} coins) It replaces the progress on this device.`))return;
 try{localStorage.setItem(STORE,JSON.stringify(s))}catch{return toast('Could not save on this device')}location.reload()}

// ───────────── Render ─────────────
const canvas=document.createElement('canvas');canvas.setAttribute('aria-label','3D game view');
let editor:WorkshopEditor|null=null;
// lead (v0.1.15): buzz when YOUR machine takes a big hit (Settings → Controls; phones that allow it)
let lastHP=-1,lastParts=-1;
function buzzOnHit(){if(!match)return;const p=match.player,hp=p.parts.reduce((a,x)=>a+(x.active?x.hp:0),0),n=p.active.length;
 if(lastHP>=0&&!match.result){if(n<lastParts)buzz(70);else if(lastHP-hp>=8)buzz(25)}lastHP=hp;lastParts=n}
function render(){
 buildSpace.current=classSpace(cls()); // v0.1.31: the rules follow the machine size on the bench
 setMusic(true,page==='arena'&&!!match&&!match.result); // lead v0.1.15: drums in battle, calm on menus and results
 if(page!=='garage')editor?.reset();
 const trayScroll=document.querySelector('.partgrid')?.scrollTop||0;   // keep the parts list where you scrolled it
 const body=page==='home'?home():page==='garage'?garage():page==='shop'?shop():arena();
 // ── ai: progression sheet (chest / loot / missions / daily / road) on top of home ──
 if(save.pendingChest&&page==='home'&&!sheet)sheet={kind:'loot'};
 const prog=page==='home'?sheetHTML(sheet,{save,icon:ICON,commanders:COMMANDERS,buildParts:blueprint().map(c=>c.id),now:Date.now()}):'';
 // ── end ai ──
 app.innerHTML=body+prog+(settings&&page!=='garage'?settingsModal():'')+`<div class="rotate-cover"><div>${ICON.rotate}<b class="lil">Turn your phone sideways</b><span>Crafty Rumble plays in landscape</span></div></div>`;
 const tray=document.querySelector('.partgrid');if(tray)tray.scrollTop=trayScroll;
 const mount=$('canvasMount');if(mount){if(webGLError)mount.innerHTML=`<div class="notice">${text(webGLError)}</div>`;else mount.append(canvas)}
 if(view){if(page==='arena'&&match)view.setMode('arena');else{view.setMode(page==='home'?'home':'workshop');view.setBlueprint(blueprint())}} // ── env: Home = backyard diorama ──
 if(match&&page==='arena')hud();
 if(intro)intro.key='';   // the intro layer was just redrawn empty: refill it next frame
 frameInsets();coach();
}
// ── v0.1.23 Undo / Redo: every Workshop change (place, move, remove, replace, size, reset, core only) is one step ──
function setCells(cells:Cell[],record=true){if(record){undoStack.push(copyCells(blueprint()));if(undoStack.length>UNDO_MAX)undoStack.shift();redoStack=[]}
 keepMachine(cls(),cells);if(!sandbox)persist();view?.setBlueprint(cells);editor?.reset()}
function undo(){sizeFinish(true);const prev=undoStack.pop();if(!prev)return toast('Nothing to undo');redoStack.push(copyCells(blueprint()));sizeAt=null;setCells(prev,false);render();toast('Undo')}
function redo(){sizeFinish(true);const next=redoStack.pop();if(!next)return toast('Nothing to redo');undoStack.push(copyCells(blueprint()));sizeAt=null;setCells(next,false);render();toast('Redo')}
// ── v0.1.25 cameras: phone prefs → the view; Workshop "Sit in cockpit" preview ──
function applyCamPrefs(){if(!view)return;const pr=getPrefs();view.camView=pr.camView;view.fpvStable=pr.fpvStable;view.shakeAmount=shakeScale(pr.shake)}
let sitting=false;
function setSitting(on:boolean){const cockpit=blueprint().find(c=>isCockpit(c.id));if(on&&!cockpit){toast('Add the cockpit first');return}
 sitting=on;if(view){view.sitting=on;view.sitCell=cockpit??null;view.sitLook.yaw=0;view.sitLook.pitch=0}editor?.reset();if(on)toast('Drag to look around · tap 👁 to stand up');render()}
function setEdit(mode:EditorMode){if(sitting){sitting=false;if(view)view.sitting=false} // picking a tool stands you up (v0.1.25)
 sizeFinish(true);editMode=mode;sizeAt=null;editor?.reset();render()}

// ───────────── Actions ─────────────
function buy(id:PartId){const p=BY_ID[id];if(!p||!available(id)||save.credits<p.price)return;save.credits-=p.price;save.inventory[id]=owned(id)+1;persist();toast(p.name+' purchased');render()}
function upgrade(id:PartId){const p=BY_ID[id],lv=save.levels[id]||1,cost=Math.max(20,p.price)*lv;if(owned(id)&&available(id)&&lv<10&&save.credits>=cost){save.credits-=cost;save.levels[id]=lv+1;addMission(save,'upgrade',1,new Date());persist();render();toast(p.name+' upgraded to LV '+(lv+1))}}
function start(test=false,practiceRun=false){editor?.reset();if(!readyPhysics||!view)return toast('Physics or graphics are not available');const err=ready(blueprint())||classIssue(blueprint());if(err)return toast(err); // lead v0.1.12: + size class
 held.clear();testDrive=test;lastRewards=null;setAISalt(Date.now()%100000);koShown=false;dmgSeen=new WeakSet();dmgBucket={};// ── ai: pick a named rival from the roster by TROPHIES (sandbox: any rival; test drive: the classic starter) ──
 // Practice: an easy rival at LV 1 for a small, sure coin payout (no trophies at stake).
 rival=null;practice=practiceRun&&!sandbox&&!test;
 // v0.1.30: which ground? (a test drive is on the flat lawn unless you asked for hills only)
 const mode=getPrefs().arena;battleGround=test&&mode==='mix'?FLAT:pickArena(mode,save.battles??0,battleGround,Math.random());
 if(test)match=new Match(blueprint(),save.levels,1,undefined,undefined,battleGround);
 else{const seed=save.battles+Date.now()%997,me={cells:blueprint(),levels:save.levels};
  // real battles: matchmaking by POWER (±15%) inside your trophy band; sandbox: any rival; practice: an easy one
  // v0.1.31: Medium machines have their own rivals
  const roster=cls()==='medium'?MEDIUM_RIVALS:RIVALS;
  rival=sandbox?setupRival(roster[Math.floor(Math.random()*roster.length)],save.trophies,me):practice?setupRival(practiceRival(save.trophies,seed,roster),save.trophies,me,true):matchRival(save.trophies,seed,save.recentRivals,save.lossStreak,me,roster);
  // lead (v0.1.12): Micro machines only meet rivals that are Micro too (try other draws, then the starter-sized Sugar Rush)
  if(cls()==='micro'&&validateClass(rival.cells,'micro')){
   for(let k=1;k<=12&&validateClass(rival.cells,'micro');k++)rival=matchRival(save.trophies,seed+k*31,save.recentRivals,save.lossStreak,me);
   if(validateClass(rival.cells,'micro'))rival=setupRival(RIVAL_BY_ID['sugar-rush'],save.trophies,me)}
  rival.playerPower=machinePower(me.cells,me.levels);
  match=new Match(blueprint(),save.levels,1,rival.cells,rival.levels,battleGround);setStyle(match.enemy,rival.style)}
 // ── end ai ──
 match.auto=driving()==='auto';rewarded=false;dozersShown=false;view.setMatch(match);intro={start:performance.now(),test,key:''};page='arena';render()}
function leave(to:Page='home'){intro=null;if(match){view?.setMatch(null);match=null}testDrive=false;page=to}
// ── ai: chests, missions, deals and match rewards (rules in src/progression.ts) ──
const COMMANDER_IDS=COMMANDERS.map(c=>c.id);
const seedNow=()=>(Date.now()^Math.floor(Math.random()*1e9))|0;
/** Taps on progression buttons (data-prog). */
function progAction(act:string,arg=''){const i=Number(arg);
 switch(act){
  case'close':sheet=null;break;
  case'daily':case'missions':case'road':ensureDaily(save,new Date());sheet={kind:act};break;
  case'chest':sheet={kind:'chest',i};break;
  case'open':{const o=openChest(save,i,seedNow(),COMMANDER_IDS,blueprint().map(c=>c.id));if(o.error){toast(o.error);break}sheet={kind:'loot'};break}
  case'reroll':if(!rerollChest(save,seedNow(),COMMANDER_IDS,blueprint().map(c=>c.id)))toast('Can\'t reroll');break;
  case'collect':{const l=collectChest(save);sheet=null;if(l)toast(`+${l.coins} coins${Object.keys(l.parts).length?' and new parts':''} added`);break}
  case'claim':{const m=claimMission(save,i);if(m)toast(`+${m.coins} coins +${m.gems} gems`);break}
  case'bonus':if(claimMissionBonus(save))toast('All missions done! +5 gems');break;
  case'deal':{const d=dealsFor(dayKey(new Date()),save.trophies,save.levels,blueprint().map(c=>c.id)).find(x=>x.id===arg);if(!d)break;const err=buyDeal(save,d,new Date());toast(err||`Bought: ${d.label}`);break}
 }
 persist();render()}
/** Measure the battle and hand out its rewards once (not in Sandbox or Test drive). */
function payout(){if(!match?.result||rewarded)return;rewarded=true;if(sandbox||testDrive)return;
 const e=match.enemy,damage=e.parts.reduce((a,p)=>a+Math.max(0,p.max-p.hp),0),partsBroken=e.parts.filter(p=>!p.active).length;
 const had=save.trophies;lastRewards=applyMatch(save,{result:match.result,damage,partsBroken,ko:e.core.hp<=0,rivalId:rival?.rival.id,practice},new Date());persist();
 // v0.1.31: crossed the line for a new machine size?
 for(const c of SIZE_CLASSES)if(!c.comingSoon&&c.trophies>had&&c.trophies<=save.trophies)toast(`${c.name} machines unlocked! Pick the size in the Workshop.`)}
// ── end ai ──
function pct(el:string,val:number){const node=$(el);if(node)node.style.width=Math.max(0,Math.min(100,val))+'%'}
function hud(){if(!match)return;const p=match.player,e=match.enemy,t=Math.ceil(match.time),time=$('time');if(!time)return;
 time.textContent=Math.floor(t/60)+':'+String(t%60).padStart(2,'0');
 for(const [k,r] of [['p',p],['e',e]] as const){
  const whole=100*r.remaining,core=100*r.core.hp/r.core.max; // whole machine % and core %
  $(k+'HP')!.textContent=Math.round(whole)+'%';pct(k+'Bar',whole);
  $(k+'Core')!.textContent=Math.round(core)+'%';$(k+'CoreChip')?.classList.toggle('low',core<35);
  pct(k+'Energy',100*r.energy/r.maxEnergy)}}

app.addEventListener('click',e=>{const uc=(e.target as HTMLElement).closest<HTMLElement>('[data-upcard]');if(uc){upCard=uc.dataset.upcard as PartId;render();return}
 const b=(e.target as HTMLElement).closest<HTMLButtonElement>('button');if(!b||b.disabled)return;const d=b.dataset;
 if(d.nudge){const [axis,step]=d.nudge.split(','),n=Number(step);editor?.nudge(axis==='x'?n:0,axis==='y'?n:0,axis==='z'?n:0);return}
 if(d.act==='ghostPlace'){editor?.confirm();syncGhostPanel();return}
 if(d.act==='ghostCancel'){editor?.clearPending();return}
 if(d.act==='sizeUp'){resizeBy(1);return} // v0.1.21 resize
 if(d.act==='sizeDown'){resizeBy(-1);return}
 if(d.act==='sizeReset'){resizeBy(0,1);return}
 if(d.act==='rotYawL'){rotateBy(-1,0);return} // v0.1.24 Rotate tool previews
 if(d.act==='rotYawR'){rotateBy(1,0);return}
 if(d.act==='rotTiltU'){rotateBy(0,1);return}
 if(d.act==='rotTiltD'){rotateBy(0,-1);return}
 if(d.act==='rotReset'){rotateBy(0,0,true);return}
 if(d.act==='sizeSet'){sizeClose(true);return} // v0.1.23: ✓ Set keeps the size and closes
 if(d.act==='sizeCancel'){sizeClose(false);return} // ✕ puts the old size back
 if(d.act==='undo'){undo();return}
 if(d.act==='redo'){redo();return}
 if(d.page){upCard=null;if(page==='arena')leave(d.page as Page);if(page==='garage'){editor?.reset();setSitting(false)}settings=false;page=d.page as Page;render();return}
 if(d.buy)return buy(d.buy as PartId);
 if(d.upgrade)return upgrade(d.upgrade as PartId);
 if(d.select){selection=d.select as PartId;if(!available(selection))toast(`Unlocks at ${fmt(TROPHY_NEED[BY_ID[selection].unlock]??0)} trophies`);setEdit(save.build==='Fixed'||editMode==='replace'?'replace':'place');return} // v0.1.30: Replace stays on while you pick the new part
 if(d.category){category=d.category as typeof category;render();return}
 if(d.side){sideTab=d.side as typeof sideTab;render();return}
 if(d.shop){shopTab=d.shop as typeof shopTab;render();return}
 if(d.shopcat){shopCat=d.shopcat as typeof shopCat;render();document.querySelector('.shop-grid')?.scrollTo(0,0);return} // lead v0.1.14
 if(d.commander){save.commander=d.commander as CommanderId;persist();render();toast(commander().name+' is your commander');return}
 if(d.prog)return progAction(d.prog,d.arg);   // ── ai: chests / missions / daily / road ──
 if(d.size)return pickSize(d.size as SizeClassId); // lead v0.1.12
 if(d.slot)return switchSlot(+d.slot); // lead v0.1.16
 if(d.delslot)return deleteSlot(+d.delslot);
 if(d.stab){settingsTab=d.stab as typeof settingsTab;saveMode=null;render();return} // lead v0.1.15
 if(d.pref){const v=d.val!;if(d.pref==='buttons')setPref('buttons',v as 'small'|'medium'|'large');else if(d.pref==='lefty')setPref('lefty',v==='on');else if(d.pref==='vibrate'){setPref('vibrate',v==='on');if(v==='on')buzz(40)}else if(d.pref==='camView')setPref('camView',v as CamView);else if(d.pref==='fpvStable')setPref('fpvStable',v==='on');applyCamPrefs();render();return}
 if(d.edit){setEdit(d.edit as EditorMode);return}
 if(d.build){save.build=d.build as Save['build'];undoStack=[];redoStack=[];if(sandbox)openSandbox();editMode=save.build==='Fixed'?'replace':'place';editor?.reset();persist();render();return}
 if(d.mode){save.mode.landscape=d.mode as 'auto'|'manual';if(match){match.auto=driving()==='auto';match.input={drive:0,tool:false,boost:false}}held.clear();persist();render();return}
 switch(d.act){
  case'sizeClass':sizePicker=!sizePicker;render();break; // lead v0.1.12
  case'settings':settings=!settings;saveMode=null;if(match){match.paused=settings;match.input={drive:0,tool:false,boost:false}}render();break;
  case'howto':settings=false;if(match)match.paused=false;save.guide=0;persist();if(page==='arena')leave('home');page='home';render();break;
  case'exportSave':exportSave();break;
  case'importSave':importSave();break;
  case'saveBack':saveMode=null;settingsTab='saves';render();break;
  case'checkUpdate':checkUpdate();break; // lead v0.1.15
  case'resetAccount':resetAccount();break; // lead v0.1.16
  case'copySave':copySave();break;case'pasteSave':pasteSave();break;case'loadSave':loadSave();break; // lead v0.1.12
  case'reload':location.reload();break;
  case'closeUp':upCard=null;render();break;
  case'soon':toast((d.soon||'This')+' coming soon');break;
  case'commander':page='garage';sideTab='commander';render();break;
  case'camera':{setPref('camView',nextView(getPrefs().camView));applyCamPrefs();render();toast('Camera: '+VIEW_LABEL[getPrefs().camView]);break} // v0.1.25
  case'sit':setSitting(!sitting);break;
  case'rotate':if(view)view.yaw+=Math.PI/4;editor?.hideGhost();break;
  case'homeView':if(view){view.yaw=.75;view.pitch=.46;view.zoom=1}editor?.hideGhost();break;
  case'resetBlueprint':setCells(copyCells(STARTER));render();break;
  case'clear':{const cp=blueprint().find(c=>isCockpit(c.id));setCells([{id:cp?.id??'core',x:0,y:0,z:0,...(cp?.s!==undefined?{s:cp.s}:{}),...(cp?.r!==undefined?{r:cp.r}:{})}]);render();break} // v0.1.24: keep whichever cockpit you have
  case'start':start();break;
  case'test':start(true);break;
  case'practice':leave('home');start(false,true);break;   // ── ai: practice battle (home + results) ──
  case'continue':leave('home');if(save.pendingChest)sheet={kind:'loot'};render();break;
  case'quit':leave('home');render();break;
  case'pause':if(match&&!match.result){match.paused=!match.paused;match.input={drive:0,tool:false,boost:false};held.clear();render()}break;
 }});
// lead (v0.1.15): volume sliders apply while you drag (and play a sample tick for effects)
app.addEventListener('input',e=>{const a=e.target as HTMLInputElement,k=a.dataset.setting;
 if(k==='shake'){setPref('shake',+a.value);applyCamPrefs();const em=$('shakeVal');if(em)em.textContent=a.value;return} // v0.1.25
 if(k!=='sfx'&&k!=='music')return;
 const v=+a.value;setPref(k,v);const pr=getPrefs();setVolumes(pr.sfx,pr.music);const em=$(k+'Val');if(em)em.textContent=String(v)});
app.addEventListener('change',e=>{const a=e.target as HTMLSelectElement,k=a.dataset.setting;if(k==='sfx'){sfx.tap();return}
 if(k==='drive'){save.mode.landscape=a.value as 'auto'|'manual';if(match)match.auto=driving()==='auto'}
 else if(k==='quality')setGraphics({quality:a.value as QualitySetting});
 else if(k==='glass')setGraphics({glass:a.value==='on'});
 else if(k==='fps')setGraphics({fps:a.value==='on'});
 else if(k==='collision'){collisionDebug.show=a.value==='on';try{localStorage.setItem('crafty-rumble-debug-colliders',a.value)}catch{}}
 else if(k==='arena'){if(isArenaMode(a.value))setPref('arena',a.value)} // v0.1.30: used from the next battle
 else if(k==='sandbox'){sandbox=a.value==='on';if(sandbox)openSandbox();undoStack=[];redoStack=[];editor?.reset()} // a different machine: start a fresh undo history
 persist();render()});

// ───────────── Drag a part from the sidebar into the 3D build area ─────────────
// Swipe up/down = scroll the parts list. Drag sideways (or any direction with a mouse) = pick the part up.
interface PaletteDrag{id:PartId;x:number;y:number;pointer:number;touch:boolean;moved:boolean;token:HTMLDivElement|null}
let paletteDrag:PaletteDrag|null=null;
const LIFT=80; // on touch, aim this many px above the finger so it doesn't hide the drop spot
const aim=(d:PaletteDrag,e:PointerEvent)=>({x:e.clientX,y:e.clientY-(d.touch?LIFT:0)});
function makeToken(id:PartId){const p=BY_ID[id],el=document.createElement('div');el.className='drag-token';el.style.setProperty('--part-color',hex(p.color));el.innerHTML=`<i></i><b>${text(p.name)}</b>`;document.body.append(el);return el}
function endPaletteDrag(){const d=paletteDrag;paletteDrag=null;document.body.classList.remove('dragging-part');d?.token?.remove();document.querySelector('.build')?.classList.remove('drop-target');if(editor){editor.paletteDragging=false;editor.hideGhost()}}
app.addEventListener('pointerdown',e=>{const p=(e.target as HTMLElement).closest<HTMLButtonElement>('[data-select]');if(!p||page!=='garage'||e.button!==0&&e.pointerType==='mouse')return;if(!available(p.dataset.select as PartId))return;if(e.pointerType==='mouse')e.preventDefault();
 paletteDrag={id:p.dataset.select as PartId,x:e.clientX,y:e.clientY,pointer:e.pointerId,touch:e.pointerType!=='mouse',moved:false,token:null}});
window.addEventListener('pointermove',e=>{const d=paletteDrag;if(!d||e.pointerId!==d.pointer||!editor)return;
 if(!d.moved){if(Math.hypot(e.clientX-d.x,e.clientY-d.y)<=7)return;
  d.moved=true;document.body.classList.add('dragging-part');editMode=save.build==='Fixed'?'replace':'place';editor.paletteDragging=true;d.token=makeToken(d.id);document.querySelector('.build')?.classList.add('drop-target');navigator.vibrate?.(12)}
 const at=aim(d,e);d.token!.style.transform=`translate(${at.x}px,${at.y}px)`;d.token!.dataset.state=editor.palettePreview(at.x,at.y,d.id)});
window.addEventListener('pointerup',e=>{const d=paletteDrag;if(!d||e.pointerId!==d.pointer)return;if(!d.moved){paletteDrag=null;return}
 const at=aim(d,e),id=d.id;endPaletteDrag();
 if(editor?.inside(at.x,at.y)){selection=id;if(editor.paletteDrop(at.x,at.y,id)){syncGhostPanel();return}const hint=$('editorHint');if(hint)hint.textContent='Couldn\'t attach there. Try closer to an open face.'}
 else{const hint=$('editorHint');if(hint)hint.textContent='Drop the part on the build area to attach it.'}});
window.addEventListener('pointercancel',e=>{if(paletteDrag&&e.pointerId===paletteDrag.pointer)endPaletteDrag()});

// ───────────── Battle input (buttons + keyboard) ─────────────
const held=new Set<string>();
function command(){if(!match)return;match.input={drive:Number(held.has('forward'))-Number(held.has('reverse')),tool:held.has('tool'),boost:held.has('boost')}}
app.addEventListener('pointerdown',e=>{const b=(e.target as HTMLElement).closest<HTMLButtonElement>('[data-hold]');if(!b)return;e.preventDefault();
 if(b.dataset.hold==='boost'&&match&&match.player.energy/match.player.maxEnergy<BOOST_MIN){b.classList.remove('nope');void b.offsetWidth;b.classList.add('nope');toast('Boost not ready: battery too low');return}if(b.dataset.hold==='boost')sfx.boost(); // lead v0.1.15
 b.setPointerCapture(e.pointerId);held.add(b.dataset.hold!);b.classList.add('held');command()});
for(const ev of ['pointerup','pointercancel','lostpointercapture'])app.addEventListener(ev,e=>{const b=(e.target as HTMLElement).closest<HTMLButtonElement>('[data-hold]');if(b){held.delete(b.dataset.hold!);b.classList.remove('held');command()}});
const kmap:Record<string,string>={a:'reverse',arrowleft:'reverse',d:'forward',arrowright:'forward',' ':'tool',shift:'boost'};
addEventListener('keydown',e=>{if(page==='garage'&&editor?.pending&&!settings){const k=e.key,n:Record<string,[number,number,number]>={ArrowLeft:[-1,0,0],ArrowRight:[1,0,0],ArrowUp:[0,1,0],ArrowDown:[0,-1,0],q:[0,0,-1],e:[0,0,1],Q:[0,0,-1],E:[0,0,1]}; // directions on SCREEN (q away, e toward you)
  if(n[k]&&view){e.preventDefault();editor.nudge(...stepToward(...n[k]));return}if(k==='Enter'){e.preventDefault();editor.confirm();syncGhostPanel();return}if(k==='Escape'){editor.clearPending();return}}});
addEventListener('keydown',e=>{const c=kmap[e.key.toLowerCase()];if(!c||page!=='arena'||settings)return;e.preventDefault();held.add(c);command()});
addEventListener('keyup',e=>{const c=kmap[e.key.toLowerCase()];if(c){held.delete(c);command()}});
addEventListener('blur',()=>{held.clear();command()});
// Pause when the phone turns to portrait or the app goes to the background
const portrait=()=>innerHeight>innerWidth;
addEventListener('resize',()=>{if(portrait()&&match&&!match.result&&!match.paused){match.paused=true;held.clear();command();render()}});
document.addEventListener('visibilitychange',()=>{if(document.hidden&&match&&!match.result){match.paused=true;held.clear();command();render()}});
// Refresh chest timers on the home screen once a minute
setInterval(()=>{if(page==='home'&&!settings&&!paletteDrag)render()},60000);

// ───────────── Battle intro (ui v0.1.11) ─────────────
// Before control starts: "Finding opponent…" → both machines with name + POWER → 3 · 2 · 1 · RUMBLE!
// The match doesn't tick until it ends (≈3.7 s; a test drive only gets the countdown). Tap to skip.
let intro:{start:number;test:boolean;key:string}|null=null;
/** v0.1.30: the ground of the current (or last) battle, see arenas.ts. */
let battleGround:number|null=null;
const INTRO={find:.7,vs:2.1,count:.4,end:3.7};
// QA only: ?debug&introScale=8 plays the intro 8× slower so screenshots can catch each step
const INTRO_SCALE=/[?&]debug\b/.test(location.search)?Number(new URLSearchParams(location.search).get('introScale'))||1:1;
// POWER number: the ai agent's machinePower() (src/rivals.ts), the same number matchmaking uses.
function introCard(side:'you'|'rival'){const you=side==='you',m=match!;
 const name=you?'Your machine':rival?.rival.name||'Rival bot',col=you?'':rival?.rival.color||'';
 const power=you?machinePower(blueprint(),save.levels):rival?.power??machinePower(m.enemy.parts.map(p=>p.cell),{});
 const style=!you&&rival?`<small class="intro-style">${text(rival.style.label)}</small>`:'';
 return `<div class="intro-card ${side}"><div class="avatar ${you?'':'rival-av'}" ${col?`style="background:${col}"`:''}>${you?'YOU':rival?text(rival.rival.name.slice(0,3).toUpperCase()):'BOT'}</div><div><b>${text(name)}</b>${style}<span class="power">⚡ POWER <em>${fmt(power)}</em></span></div></div>`}
// lead (v0.1.11): today's weather for this battle, from the sky agent's Atmosphere
function weatherChip(){const p=view?.atmosphere?.weather.preset;return p?`<div class="intro-weather">${p.icon} ${text(p.label)}</div>`:''}
// v0.1.30: the map's name and what's special about it
const arenaChip=()=>battleGround===null?'':`<div class="intro-arena"><b>${text(arenaName(battleGround))}</b><small>${text(arenaHint(battleGround))}</small></div>`;
function updateIntro(now:number,dt:number){if(!intro||!match)return;if(match.paused){intro.start+=dt*1000;return}
 let t=(now-intro.start)/1000/INTRO_SCALE;if(intro.test)t+=INTRO.vs;   // test drive: countdown only
 const el=$('intro');if(t>=INTRO.end||!el){intro=null;el?.remove();coach();return}
 let key:string,html:string;
 if(t<INTRO.find){key='find';html=`<div class="intro-find"><i class="spinner"></i>Finding opponent…</div>`}
 else if(t<INTRO.vs){key='vs';html=`<div class="intro-find found">Opponent found!</div><div class="intro-vs">${introCard('you')}<b class="vs lil">VS</b>${introCard('rival')}</div><div class="intro-place">${arenaChip()}${weatherChip()}</div><small class="intro-skip">tap to skip</small>`}
 else{const n=Math.floor((t-INTRO.vs)/INTRO.count);key='c'+n;html=`<div class="count lil ${n>=3?'go':''}">${n>=3?'RUMBLE!':3-n}</div>`}
 if(key!==intro.key){intro.key=key;el.innerHTML=html;if(key[0]==='c')sfx.count(key==='c3')}} // lead v0.1.15: countdown beeps
app.addEventListener('click',e=>{if(intro&&(e.target as HTMLElement).closest('#intro')){intro.test=false;intro.start=performance.now()-(INTRO.vs+3*INTRO.count)*1000*INTRO_SCALE}});
// The boost button's ring shows battery energy; boosting needs some left ("Boost not ready" otherwise).
const BOOST_MIN=.15;
function boostRing(){const b=$('boostBtn');if(!b||!match)return;const e=match.player.energy/match.player.maxEnergy;
 b.style.setProperty('--e',e.toFixed(3));b.classList.toggle('empty',e<BOOST_MIN)}

// ───────────── Finish moment ─────────────
// When a fight is decided, the world keeps moving for FINISH_SHOW seconds (the broken weapon falls,
// machines roll to a stop) under a big banner, so you SEE why it ended before the results card.
const FINISH_SHOW=1.6;let koShown=false,dozersShown=false;
/** v0.1.28: "the arena is shrinking" sign, shown once when the bulldozers start rolling. */
function dozerWarning(){const scr=document.querySelector('.arena');if(!scr)return;sfx.bulldozers();const el=document.createElement('div');el.className='dozer-sign';el.setAttribute('role','status');
 el.innerHTML='<b>BULLDOZERS MOVING IN</b><small>Stay off the blades!</small>';scr.appendChild(el);el.addEventListener('animationend',()=>el.remove());setTimeout(()=>el.remove(),3400)}
function ko(){const scr=document.querySelector('.arena');if(!scr||!match)return;const r=match.result,el=document.createElement('div');
 el.className=`ko-banner lil ${r==='VICTORY'?'win':r==='DEFEAT'?'lose':'draw'}`;
 if(r)sfx.result(r); // lead v0.1.15
 el.innerHTML=`<b>${r==='VICTORY'?'K.O.!':r==='DEFEAT'?'OUCH!':'STALEMATE!'}</b><small>${text(match.reason)}</small>`;scr.appendChild(el)}

// ───────────── Blender-style axis gizmo (Workshop) ─────────────
// Top-right of the build area: X (red), Y (green), Z (blue) show which way the 3D view faces.
// Filled balls = the + ends (with letters), hollow = the − ends. Tap one to look straight along that axis.
let viewGoal:{yaw:number,pitch:number}|null=null;
const GIZMO_VIEWS:Record<string,{yaw?:number,pitch:number}>={'x':{yaw:0,pitch:.02},'-x':{yaw:Math.PI,pitch:.02},'z':{yaw:Math.PI/2,pitch:.02},'-z':{yaw:-Math.PI/2,pitch:.02},'y':{pitch:1.35},'-y':{pitch:-.3}};
// ── ui: the gizmo SVG is built once per screen, then only its coordinates are updated while you orbit
// (before, the whole SVG was rebuilt from a string every frame while the camera moved). Scratch vectors
// below are reused, so drawing it makes no garbage.
let gizmoKey='';
const GZ_AXES=[['x',0xe5493f,new Vector3(1,0,0)],['y',0x6bbf3a,new Vector3(0,1,0)],['z',0x3d7fe0,new Vector3(0,0,1)]] as const;
const gzQ=new Quaternion(),gzV=new Vector3();
interface GzItem{k:string;pos:boolean;g:SVGGElement;c:SVGCircleElement;t:SVGTextElement|null;line:SVGLineElement|null;d:number}
let gzItems:GzItem[]=[],gzSvg:SVGSVGElement|null=null;
function buildGizmo(el:HTMLElement){const NS='http://www.w3.org/2000/svg',mk=<K extends keyof SVGElementTagNameMap>(tag:K,attrs:Record<string,string|number>)=>{const n=document.createElementNS(NS,tag);for(const k in attrs)n.setAttribute(k,String(attrs[k]));return n};
 gzSvg=mk('svg',{viewBox:'0 0 76 76',width:76,height:76});gzSvg.append(mk('circle',{cx:38,cy:38,r:36,class:'gz-bg'}));
 const lines=mk('g',{}),balls=mk('g',{});gzSvg.append(lines,balls);gzItems=[];
 for(const [k,col] of GZ_AXES)for(const pos of [true,false]){const hex='#'+col.toString(16).padStart(6,'0'),g=mk('g',{class:'gz-ball','data-axis':(pos?'':'-')+k});
  const c=pos?mk('circle',{r:8.5,fill:hex}):mk('circle',{r:6.5,fill:'rgba(15,24,48,.6)',stroke:hex,'stroke-width':2});g.append(c);
  let t:SVGTextElement|null=null;if(pos){t=mk('text',{});t.textContent=k.toUpperCase();g.append(t)}
  const line=pos?mk('line',{x1:38,y1:38,stroke:hex,'stroke-width':2.5}):null;if(line)lines.append(line);
  balls.append(g);gzItems.push({k,pos,g,c,t,line,d:0})}
 el.replaceChildren(gzSvg)}
function drawGizmo(){const el=$('gizmo');if(!el||!view)return;if(!gzSvg||!el.contains(gzSvg)){buildGizmo(el);gizmoKey=''}
 const key=view.yaw.toFixed(3)+view.pitch.toFixed(3);if(key===gizmoKey)return;gizmoKey=key;aimNudges(); // the nudge arrows turn with the view too
 gzQ.copy(view.camera.quaternion).invert();const R=30,c=38;
 for(const it of gzItems){const [,,v]=GZ_AXES.find(a=>a[0]===it.k)!;gzV.copy(v).multiplyScalar(it.pos?1:-1).applyQuaternion(gzQ);
  const x=(c+gzV.x*R).toFixed(1),y=(c-gzV.y*R).toFixed(1);it.d=gzV.z;
  it.c.setAttribute('cx',x);it.c.setAttribute('cy',y);if(it.t){it.t.setAttribute('x',x);it.t.setAttribute('y',(c-gzV.y*R+3.6).toFixed(1))}
  if(it.line){it.line.setAttribute('x2',x);it.line.setAttribute('y2',y)}}
 // far ends first, so near ones draw on top (re-append only moves existing nodes)
 const parent=gzItems[0].g.parentNode!;for(const it of [...gzItems].sort((a,b)=>a.d-b.d))parent.appendChild(it.g)}
// ── end ui ──
app.addEventListener('pointerup',e=>{const g=(e.target as Element).closest?.('.gz-ball') as SVGGElement|null;if(!g||!view)return;const v=GIZMO_VIEWS[g.dataset.axis||''];if(!v)return;
 // turn the short way round to the new yaw
 let yaw=v.yaw??view.yaw;while(yaw-view.yaw>Math.PI)yaw-=Math.PI*2;while(view.yaw-yaw>Math.PI)yaw+=Math.PI*2;viewGoal={yaw,pitch:v.pitch}});
function easeView(dt:number){if(!viewGoal||!view)return;const k=1-Math.exp(-dt*12);view.yaw+=(viewGoal.yaw-view.yaw)*k;view.pitch+=(viewGoal.pitch-view.pitch)*k;
 if(Math.abs(viewGoal.yaw-view.yaw)<.002&&Math.abs(viewGoal.pitch-view.pitch)<.002){view.yaw=viewGoal.yaw;view.pitch=viewGoal.pitch;viewGoal=null}}

// ───────────── Floating damage numbers ─────────────
// Hits from Match.hits are summed per machine for a quarter second, then pop up as one number over
// where they landed: red over you, gold over the rival, small grey "clink" when weapons clash.
let dmgSeen=new WeakSet<HitMark>(),dmgBucket:Partial<Record<'player'|'enemy',{sum:number,x:number,y:number,z:number,clash:boolean,start:number}>>={};
function damageNumbers(){if(!match||!view)return;const layer=$('dmg');if(!layer)return;
 for(const h of match.hits){if(dmgSeen.has(h))continue;dmgSeen.add(h);const b=dmgBucket[h.who];
  if(b){b.sum+=h.amount;b.clash=b.clash&&h.clash;if(h.amount>=1){b.x=h.x;b.y=h.y;b.z=h.z}}
  else dmgBucket[h.who]={sum:h.amount,x:h.x,y:h.y,z:h.z,clash:h.clash,start:match.elapsed}}
 const w=layer.clientWidth,hgt=layer.clientHeight;
 for(const who of ['player','enemy'] as const){const b=dmgBucket[who];if(!b||(match.elapsed-b.start<.25&&!match.result))continue;delete dmgBucket[who];
  if(b.sum<1)continue;const v=dmgV.set(b.x,b.y+.35,b.z).project(view.active),el=document.createElement('span');
  el.className=`dmg ${who==='player'?'dmg-you':'dmg-rival'}${b.clash?' dmg-clash':''}${b.sum>=10?' dmg-big':''}`;el.textContent=b.clash?`clink -${Math.round(b.sum)}`:`-${Math.round(b.sum)}`;
  el.style.left=`${((v.x+1)/2*w+(Math.random()-.5)*18).toFixed(0)}px`;el.style.top=`${((1-v.y)/2*hgt).toFixed(0)}px`;el.addEventListener('animationend',()=>el.remove(),{once:true});layer.appendChild(el);setTimeout(()=>el.remove(),1200)}}
const dmgV=new Vector3(); // scratch vector reused for every damage number (ui)

// ───────────── Game loop ─────────────
let accum=0,last=performance.now(),lastHud=0;
/** lead (v0.1.17): the splash's "First frame" job, done once the game has drawn a frame. */
let firstFrame:(()=>void)|null=null;
function loop(now:number){const dt=Math.min(.12,(now-last)/1000);last=now;perfFrame(now);if(firstFrame&&view&&canvas.isConnected){const f=firstFrame;firstFrame=null;requestAnimationFrame(()=>f())}
 if(match&&page==='arena'&&intro){updateIntro(now,dt);accum=0}
 else if(match&&page==='arena'){accum+=dt;let steps=0;while(accum>=STEP&&steps<7){match.tick(STEP);accum-=STEP;steps++}
  if(match.terrain.closing&&!dozersShown&&!match.result){dozersShown=true;dozerWarning()} // v0.1.28
  if(match.result&&!koShown){koShown=true;ko()}
  if(match.result&&!rewarded&&match.finish>=FINISH_SHOW){payout();render()}
  buzzOnHit();damageNumbers();if(now-lastHud>120){hud();boostRing();lastHud=now}}
 // v0.1.28: the bulldozers' engines, louder as the blades close in on the fight
 setEngine(match&&page==='arena'&&!intro&&!match.paused&&!match.result&&match.terrain.closing?.25+.75*(1-(match.terrain.half-2)/12)*Math.min(1,.4+Math.abs(match.terrain.dozeSpeed)*3):0);
 if(page==='garage'){easeView(dt);if(sitting&&view)view.sitCell=blueprint().find(c=>isCockpit(c.id))??null; // v0.1.25 (follows Move / Size)
  if(view&&canvas.isConnected)view.render(now);drawGizmo()}else if(view&&canvas.isConnected)view.render(now);requestAnimationFrame(loop)}
// ── lead (v0.1.15): phone prefs on <body>, sound volumes, and audio unlocked by the first tap ──
applyBodyPrefs();{const pr=getPrefs();setVolumes(pr.sfx,pr.music)}
document.addEventListener('pointerdown',e=>{unlockAudio();const b=(e.target as HTMLElement).closest('button');if(b&&!b.dataset.hold)sfx.tap()},true);
// FPS badge: the 5-second average, plus the preset letter while Auto is choosing (e.g. "57 FPS · M")
onFps((avg,q)=>{fps=Math.round(avg);const el=$('fps');if(el)el.textContent=`${fps} FPS${getGraphics().quality==='auto'?' · '+q.level[0].toUpperCase():''}`});
async function init(){
 // ── lead (v0.1.17): loading jobs for the splash (PocketForge-style). Later: loading.track('… models', loadGLB(…)) ──
 const fontsDone=loading.job('Fonts'),sceneDone=loading.job('3D scene & backyard'),physicsDone=loading.job('Physics'),frameDone=loading.job('First frame');
 Promise.race([document.fonts?.ready??Promise.resolve(),new Promise(r=>setTimeout(r,3000))]).then(fontsDone,fontsDone);
 firstFrame=frameDone;
 try{view=new View(canvas);applyCamPrefs(); // v0.1.25
  editor=new WorkshopEditor(canvas,view.camera,view.workshop,{cells:blueprint,mode:()=>sitting?'orbit':editMode,part:()=>selection,fixed:()=>save.build==='Fixed',
   allowed:(id,quantity)=>available(id)&&(sandbox||owned(id)>=quantity),commit:(cells,msg)=>{setCells(cells);render();toast(msg)},
   hint:msg=>{const el=$('editorHint');if(el)el.textContent=msg},
   orbit:(dx,dy)=>{viewGoal=null;if(!view)return;if(sitting){const L=view.sitLook;L.yaw=Math.max(-1.6,Math.min(1.6,L.yaw-dx*.008));L.pitch=Math.max(-.8,Math.min(.8,L.pitch+dy*.006));return}view.yaw+=dx*.012;view.pitch=Math.max(-.3,Math.min(1.35,view.pitch+dy*.009))},
   pendingChanged:()=>syncGhostPanel(),
   picked:cell=>sizeOpen(cell), // v0.1.21 Size tool (v0.1.23: picking another part keeps the last one's size)
   extra:next=>classIssue(next), // lead v0.1.12: Micro's 10-part budget, build space and banned parts
   why:id=>!available(id)?`${BY_ID[id].name} is locked: reach ${fmt(TROPHY_NEED[BY_ID[id].unlock]??0)} 🏆 on the Trophy Road.`:`You have no ${BY_ID[id].name} left. Buy one in the Shop (${fmt(BY_ID[id].price)} 🪙).`,
   zoom:factor=>{if(view)view.zoom=Math.max(.45,Math.min(2.3,view.zoom*factor))},active:()=>page==='garage'&&!settings});
  view.setBlueprint(blueprint());
  // ── ui: QA hook — open the game with ?debug to read draw calls etc. from the console (window.__cr.view.renderer.info)
  if(/[?&]debug\b/.test(location.search))(window as unknown as {__cr:unknown}).__cr={view,averageFps,createPart,rotQuat,cellSeat,editor,cells:blueprint}; // v0.1.24: + part models/seats for cockpit QA
  // ── end ui ──
 }
 catch(e){webGLError='WebGL could not start on this device. Try Safari or Chrome with hardware acceleration.';console.error(e);loading.finish()}
 sceneDone();
 render();
 try{await R.init();readyPhysics=!!view;render()}catch(e){physicsFailed=true;render();toast('Physics could not load. Tap Reload to try again.');console.error(e)}
 physicsDone();
 requestAnimationFrame(loop)}
init();
if(import.meta.env.PROD&&import.meta.env.MODE!=='inline'&&location.protocol.startsWith('http')){
 // the manifest + icons are linked in index.html (iPhone reads the apple-touch-icon when you Add to Home Screen)
 // ── ui: clean updates. sw.js activates a new version at once; when it takes over this page we offer a reload,
 // so nobody keeps playing (or gets stuck on) an old build. The first install doesn't count as an update.
 if('serviceWorker'in navigator){const hadController=!!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('./sw.js').then(reg=>{
   // check for a new build whenever the app comes back to the front (home-screen apps stay open for days)
   document.addEventListener('visibilitychange',()=>{if(!document.hidden)reg.update().catch(()=>{})})}).catch(()=>{});
  navigator.serviceWorker.addEventListener('controllerchange',async()=>{if(!hadController||document.querySelector('.update-toast'))return;
   // v0.1.20 fix: the page itself always loads fresh from the network, so a new worker taking over usually carries
   // the SAME version we're already running. Only offer the reload when the worker is really a different version.
   const v=await swVersion(navigator.serviceWorker.controller);
   if(!v||v===VERSION||document.querySelector('.update-toast'))return;
   const b=document.createElement('button');b.className='update-toast';b.innerHTML='<b>New version available</b><span>Tap to reload</span>';
   b.addEventListener('click',()=>location.reload());document.body.append(b)})}
 // ── end ui ──
}
