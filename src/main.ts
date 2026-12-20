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
import { Vector3 } from 'three';
import { setAISalt } from './ai';
import type { HitMark } from './combat';
import {PARTS,BY_ID,STARTER,type PartId,type Cell,type Save,validate,ready,copyCells,rank,stats,reward,fresh,partStats} from './catalog';
import {View} from './view';
import {WorkshopEditor,type EditorMode} from './editor';
import {Match,STEP} from './simulation';
import {collisionDebug} from './collision';
import {UNLOCK_TROPHIES} from './catalog'; // ── parts ──
// ── env: experimental hills arena toggle ──
import {hillsEnabled,setHillsEnabled} from './environment/hills';
// ── end env ──
import './style.css';

const VERSION='v0.1.10';
const app=document.getElementById(import.meta.env.MODE==='inline'?'cr-inline-root-011':'app') as HTMLDivElement;
const STORE='crafty-rumble-v0.1';

// ───────────── Economy rules (easy to tweak here) ─────────────
const GEMS={VICTORY:6,DRAW:2,DEFEAT:1};              // gems per match result
const TROPHIES={VICTORY:25,DRAW:10,DEFEAT:-8};       // trophies per result (never below 0)
const TROPHY_NEED:Record<number,number>=UNLOCK_TROPHIES; // ── parts: tier → trophies (1:0 2:100 3:250 4:450 5:700, catalog.ts) ──
const CHEST_SLOTS=4;
const CHEST_MINUTES=15;                              // how long a Wooden Chest takes to unlock (placeholder)

// Commanders: placeholder characters until real artwork exists. Effects are shown but not applied in battle yet.
const COMMANDERS=[
 {id:'rusty',name:'Rusty',type:'Tank',perk:'+15% part HP',color:'#6A4CD6'},
 {id:'zippy',name:'Zippy',type:'Speedster',perk:'+15% drive speed',color:'#2F74E0'},
 {id:'sparky',name:'Sparky',type:'Mechanic',perk:'+15% tool damage',color:'#E06A1F'}
] as const;
type CommanderId=typeof COMMANDERS[number]['id'];

// Save data: the original v0.1 save plus the new currencies. Older saves are upgraded on load.
interface Chest {kind:'wood';readyAt:number|null}   // readyAt null = waiting to start unlocking
interface FullSave extends Save {gems:number;trophies:number;chests:Chest[];commander:CommanderId}
const freshSave=():FullSave=>({...fresh(),gems:0,trophies:0,chests:[],commander:'rusty'});
let save:FullSave=freshSave();
try{collisionDebug.show=localStorage.getItem('crafty-rumble-debug-colliders')==='on'}catch{}
try{const raw=localStorage.getItem(STORE);if(raw){const s=JSON.parse(raw);
 if(s?.blueprints&&s.mode&&s.inventory&&s.levels&&Number.isFinite(s.credits)&&!validate(s.blueprints.Fixed)&&!validate(s.blueprints.Free)){
  // Upgrade an older save: keep everything, add the new currencies.
  // Old saves unlocked parts by XP level, so give matching trophies so nothing gets re-locked.
  save={...s,gems:Number.isFinite(s.gems)?s.gems:0,trophies:Number.isFinite(s.trophies)?s.trophies:Math.max(0,(rank(s.xp)-1)*125),chests:Array.isArray(s.chests)?s.chests:[],commander:COMMANDERS.some(c=>c.id===s.commander)?s.commander:'rusty'};
 }}}catch{}
// v0.1.7: the starter build now has a wood block behind the ram. Saves that still have the exact
// old starter (sugar cube there) get the same swap, so nobody is stuck with the weak mount.
{const old=JSON.stringify(STARTER.map(c=>c.x===1&&c.y===0&&c.z===0?{...c,id:'sugar'}:c));
 for(const b of ['Fixed','Free'] as const)if(JSON.stringify(save.blueprints[b])===old){save.blueprints[b]=copyCells(STARTER);save.inventory.wood=Math.max(save.inventory.wood||0,5)}}
const persist=()=>{try{localStorage.setItem(STORE,JSON.stringify(save))}catch{}};

// ───────────── App state ─────────────
type Page='home'|'garage'|'arena'|'shop';
let page:Page='home',sandbox=false,testDrive=false,selection:PartId='sugar';
let editMode:EditorMode=save.build==='Fixed'?'replace':'place';
let category:'Frame'|'Drive'|'Power'|'Tool'='Frame',sideTab:'parts'|'commander'='parts',shopTab:'parts'|'upgrades'='parts';
let settings=false,fps=0,match:Match|null=null,rewarded=false,toastTimer=0,readyPhysics=false,view:View|null=null,webGLError='';
let lastRewards:{coins:number;gems:number;trophies:number;chest:boolean}|null=null;
let sandboxCells=copyCells(save.blueprints[save.build]);
const blueprint=()=>sandbox?sandboxCells:save.blueprints[save.build];
const driving=()=>save.mode.landscape;   // landscape-only game: one driving setting

// ───────────── Small helpers ─────────────
const fmt=(n:number)=>Math.round(n).toLocaleString('en-US');
const text=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const $=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T|null;
const hex=(n:number)=>'#'+n.toString(16).padStart(6,'0');
function toast(msg:string){let e=$('toast');if(!e){e=document.createElement('div');e.id='toast';e.className='toast';document.body.append(e)}e.textContent=msg;clearTimeout(toastTimer);toastTimer=window.setTimeout(()=>e?.remove(),2400)}
const available=(id:PartId)=>save.trophies>=(TROPHY_NEED[BY_ID[id].unlock]??0);
const owned=(id:PartId)=>save.inventory[id]||0;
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
 rotate:'<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5"/></svg>',
 house:'<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4" aria-hidden="true"><path d="M3 11l9-7 9 7M6 9v11h12V9"/></svg>',
 pause:'<svg viewBox="0 0 24 24" fill="#fff" aria-hidden="true"><rect x="5" y="4" width="5" height="16" rx="1"/><rect x="14" y="4" width="5" height="16" rx="1"/></svg>',
 play:'<svg viewBox="0 0 24 24" fill="#fff" aria-hidden="true"><path d="M7 4l13 8-13 8z"/></svg>',
 left:'<svg viewBox="0 0 24 24" fill="#fff" aria-hidden="true"><path d="M15 4L6 12l9 8z"/></svg>',
 right:'<svg viewBox="0 0 24 24" fill="#fff" aria-hidden="true"><path d="M9 4l9 8-9 8z"/></svg>',
 chest:'<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="9" width="18" height="12" rx="2" fill="#C8874A" stroke="#4B2C14" stroke-width="1.8"/><path d="M3 9a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4" fill="#A86B36" stroke="#4B2C14" stroke-width="1.8"/><rect x="10" y="11" width="4" height="4" rx="1" fill="#FFC83D" stroke="#4B2C14" stroke-width="1.5"/></svg>'
};
const pill=(icon:string,value:string)=>`<div class="pill">${icon}<span>${value}</span></div>`;
const currencies=()=>`${pill(ICON.coin,fmt(save.credits))}${pill(ICON.gem,fmt(save.gems))}`;

// Trophy Road: the next part unlock above your trophies
function nextMilestone(){const needs=[...new Set(PARTS.map(p=>TROPHY_NEED[p.unlock]??0))].filter(n=>n>save.trophies).sort((a,b)=>a-b);if(!needs.length)return null;const need=needs[0];return {need,part:PARTS.find(p=>(TROPHY_NEED[p.unlock]??0)===need)!}}
function trophyRoad(){const m=nextMilestone();const prev=Math.max(0,...Object.values(TROPHY_NEED).filter(n=>n<=save.trophies));const pct=m?100*(save.trophies-prev)/Math.max(1,m.need-prev):100;return {m,pct}}

// ───────────── HOME ─────────────
function chestSlot(i:number){const c=save.chests[i];if(!c)return `<div class="slot empty" aria-label="Empty chest slot"></div>`;
 const now=Date.now();
 if(c.readyAt&&c.readyAt<=now)return `<button class="slot ready" data-chest="${i}" aria-label="Wooden chest ready to open">${ICON.chest}<b>OPEN!</b></button>`;
 if(c.readyAt){const m=Math.ceil((c.readyAt-now)/60000);return `<button class="slot timer" data-chest="${i}" aria-label="Wooden chest unlocking">${ICON.chest}<b>${m>=60?Math.floor(m/60)+'h '+m%60+'m':m+'m'}</b></button>`}
 return `<button class="slot locked" data-chest="${i}" aria-label="Wooden chest, tap to unlock">${ICON.chest}<b>Unlock</b></button>`}
function home(){const c=commander(),{m,pct}=trophyRoad();return `<div class="screen home">
 <div class="scene" id="canvasMount"></div>
 <div class="topbar">
  <div class="player"><div class="avatar">YOU</div><div><b>Backyard Builder</b><span class="trophies">${ICON.trophy}${fmt(save.trophies)}</span></div></div>
  <div class="row-gap">${currencies()}<button class="icon-btn" data-act="settings" aria-label="Settings">${ICON.gear}</button></div>
 </div>
 <div class="left-col">
  <button class="tile" data-page="shop">${ICON.cart}Shop</button>
  <button class="tile" data-act="soon" data-soon="Daily prizes">${ICON.cal}Daily</button>
  <button class="tile" data-act="soon" data-soon="Missions">${ICON.list}Missions</button>
 </div>
 <div class="right-col">
  <button class="card commander-card" data-act="commander"><div class="portrait" style="background:${c.color}">${ICON.user}</div><div><small>COMMANDER</small><b>${c.type} · ${c.name}</b><em>${c.perk}</em></div></button>
  <div class="card"><small>CHEST SLOTS</small><div class="slots">${Array.from({length:CHEST_SLOTS},(_,i)=>chestSlot(i)).join('')}</div></div>
 </div>
 <div class="bottom-bar">
  <button class="btn purple road" data-act="road"><span class="road-top"><b class="lil">Trophy Road</b><span>${m?fmt(save.trophies)+' / '+fmt(m.need):'Complete'}</span></span><span class="bar"><i style="width:${pct}%"></i></span></button>
  <button class="btn orange lil" data-page="garage">${ICON.wrench}Workshop</button>
  <span class="grow"></span>
  <button class="btn yellow lil rumble" data-act="start" ${!readyPhysics||!!ready(blueprint())?'disabled':''}>${readyPhysics?'RUMBLE!':'Loading…'}</button>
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
  hp:cells.reduce((a,c)=>a+partInfo(c.id).hp*hpScale(lv(c.id)),0),
  mass:cells.reduce((a,c)=>a+partInfo(c.id).mass,0),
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
 return `<button data-select="${id}" class="part ${selection===id?'active':''} ${ok?'':'locked'}" style="--part-color:${hex(p.color)}">
 <span class="part-top"><i class="swatch"></i><span class="part-own">${corner}</span></span>
 <b class="part-name">${p.name}</b>
 <span class="part-stats"><em>HP ${fmt(p.hp*hpScale(lv))}</em><em title="Holding strength: how well it's bolted on">HOLD ${fmt(partStats(id,lv).hold)}</em><em>${label} ${value}</em></span></button>`}
function editorButtons(){const tools:[EditorMode,string][]=save.build==='Fixed'?[['replace','Replace']]:[['place','Attach'],['move','Move'],['remove','Remove'],['replace','Replace']];
 return `<div class="seg">${tools.map(([id,n])=>`<button data-edit="${id}" class="${editMode===id?'active':''}" aria-pressed="${editMode===id}">${n}</button>`).join('')}</div>`}
function editorHint(){return editMode==='move'?'Drag a block onto another face.':editMode==='remove'?'Tap a block to remove it.':editMode==='replace'?'Drag a part onto a block to swap it.':'Drag a part onto your machine.'}
// Ghost panel: after you drop or tap a part it waits as a see-through ghost. Nudge it one block at a
// time with the X / Y / Z buttons (colours match the arrows on the ghost, like Blender), then ✓ Place or ✕.
// Keyboard: ←/→ = X, ↑/↓ = Y, Q/E = Z, Enter = place, Esc = cancel.
function ghostPanel(){const p=editor?.pending;if(!p)return '';const ok=!!p.plan.next,rm=p.mode==='remove',lacking=!ok&&p.plan.message.includes('Shop');
 const row=(axis:'x'|'y'|'z',minus:string,plus:string)=>`<div class="nudge-row ${axis}"><button data-nudge="${axis},-1" aria-label="${axis.toUpperCase()} minus">${minus}</button><b>${axis.toUpperCase()}</b><button data-nudge="${axis},1" aria-label="${axis.toUpperCase()} plus">${plus}</button></div>`;
 const label=rm?'✓ Remove':p.mode==='replace'?'✓ Swap':p.mode==='move'?'✓ Move':'✓ Place';
 return `${rm?'':row('x','◀','▶')+row('y','▼','▲')+row('z','↙','↗')}
 <div class="ghost-msg ${ok?(rm?'warn':'ok'):'bad'}">${text(p.plan.message)}</div>
 ${lacking&&!sandbox?`<button class="btn yellow small shop-link" data-page="shop">Go to Shop</button>`:''}
 <div class="ghost-actions"><button class="btn dark small" data-act="ghostCancel" aria-label="Cancel">✕</button><button class="btn ${rm?'red':'green'} small" data-act="ghostPlace" ${ok?'':'disabled'}>${label}</button></div>`}
function syncGhostPanel(){const el=$('ghostPanel');if(el){el.innerHTML=ghostPanel();el.classList.toggle('on',!!editor?.pending)}}
function garage(){const s=buildTotals(blueprint()),c=commander();return `<div class="screen garage">
 <div class="topbar">
  <div class="row-gap"><button class="icon-btn" data-page="home" aria-label="Back to home">${ICON.back}</button><h1 class="lil">Workshop</h1>${sandbox?'<span class="tag">Sandbox</span>':''}</div>
  <div class="row-gap"><div class="statbar" aria-label="Machine totals"><span>HP <b>${fmt(s.hp)}</b></span><span>Mass <b>${s.mass.toFixed(1)}</b></span><span>DPS <b>${fmt(s.dps)}</b></span><span>PWR <b>${fmt(s.power)}</b></span><span>Grip <b>${s.grip?num(s.grip):'–'}</b></span></div>${currencies()}</div>
 </div>
 <aside class="sidebar">
  <div class="tabs2"><button data-side="parts" class="${sideTab==='parts'?'on':''}">Parts</button><button data-side="commander" class="${sideTab==='commander'?'on':''}">Commander</button></div>
  ${sideTab==='parts'?`
  <div class="cats">${(['Frame','Drive','Power','Tool'] as const).map(k=>`<button data-category="${k}" class="${category===k?'on':''}">${CAT_LABEL[k]}</button>`).join('')}</div>
  <div class="partgrid">${PARTS.filter(p=>p.id!=='core'&&p.category===category).map(p=>partCard(p.id)).join('')}</div>
  <div class="seg build-seg"><button data-build="Fixed" class="${save.build==='Fixed'?'active':''}">Fixed chassis</button><button data-build="Free" class="${save.build==='Free'?'active':''}">Free blocks</button></div>`
  :`<div class="cmdlist">${COMMANDERS.map(k=>`<button data-commander="${k.id}" class="cmd ${k.id===c.id?'on':''}"><span class="portrait" style="background:${k.color}">${ICON.user}</span><span><b>${k.name}</b><small>${k.type}</small><em>${k.perk}</em></span></button>`).join('')}<p class="small">Placeholder commanders. Their perks will apply in battle soon.</p></div>`}
 </aside>
 <section class="build">
  <div class="scene" id="canvasMount"></div>
  <div class="view-tools"><button class="icon-btn" data-act="rotate" aria-label="Rotate view">${ICON.rotate}</button><button class="icon-btn" data-act="homeView" aria-label="Reset camera">${ICON.house}</button></div>
  <div class="fps" id="fps">${fps||'--'} FPS</div>
  <div class="gizmo" id="gizmo" aria-label="View axes: tap X, Y or Z to look along it"></div>
  <div class="ghost-panel ${editor?.pending?'on':''}" id="ghostPanel">${ghostPanel()}</div>
  <div class="build-bar">
   <button class="btn dark small" data-act="resetBlueprint">Reset</button>${save.build==='Free'?'<button class="btn dark small" data-act="clear">Core only</button>':''}
   ${editorButtons()}
   <div class="hint" id="editorHint" aria-live="polite">${ready(blueprint())?text(ready(blueprint())!):editorHint()}</div>
   <button class="btn green lil" data-act="test" ${!readyPhysics||!!ready(blueprint())?'disabled':''}>Test drive</button>
  </div>
 </section>
 ${settings?settingsModal():''}
</div>`}

// ───────────── BATTLE ─────────────
// Battle name plate (v0.1.7): big bar = whole-machine HP (every part's HP added up), small core badge = the core's HP,
// thin blue bar = energy. Losing the core loses the match at once, so the badge turns red when the core is low.
function plate(side:'you'|'rival'){const you=side==='you',k=you?'p':'e';return `<div class="plate ${side}">
 ${you?'<div class="avatar">YOU</div>':''}<div class="plate-body"><div class="plate-top">${you?`<b>You</b><span class="core-chip" id="${k}CoreChip" title="Core HP"><i class="core-ico"></i><em id="${k}Core">100%</em></span><span id="${k}HP">100%</span>`:`<span id="${k}HP">100%</span><span class="core-chip" id="${k}CoreChip" title="Core HP"><i class="core-ico"></i><em id="${k}Core">100%</em></span><b>Rival bot</b>`}</div>
 <div class="hp"><i id="${k}Bar" style="width:100%"></i></div><div class="thin"><i id="${k}Energy" class="energy" style="width:100%"></i></div></div>
 ${you?'':'<div class="avatar rival-av">BOT</div>'}</div>`}
function arena(){const auto=driving()==='auto';return `<div class="screen arena">
 <div class="scene" id="canvasMount"></div>
 <div class="hud">${plate('you')}<div class="timer lil" id="time">2:00</div>${plate('rival')}</div>
 <div class="hud-right"><button class="chip ${auto?'on':''}" data-mode="${auto?'manual':'auto'}">AUTO ${auto?'ON':'OFF'}</button><button class="icon-btn small" data-act="pause" aria-label="${match?.paused?'Resume':'Pause'}">${match?.paused?ICON.play:ICON.pause}</button></div>
 <div class="dmg-layer" id="dmg"></div>
 <div class="fps" id="fps">${fps||'--'} FPS</div>
 ${auto?`<button class="ai-pill" data-mode="manual">AI is driving · tap to drive</button>`:`<div class="pad left"><button data-hold="reverse" aria-label="Reverse">${ICON.left}</button><button data-hold="forward" aria-label="Forward">${ICON.right}</button></div>`}
 <div class="pad right">
  <button class="ability" data-act="soon" data-soon="Commander abilities">${ICON.user}<small>${commander().type.toUpperCase()}</small></button>
  ${auto?'':'<button class="boost lil" data-hold="boost">BOOST</button><button class="tool lil" data-hold="tool">TOOL</button>'}
 </div>
 ${match?.paused&&!match.result?`<div class="pause-cover"><div class="card pause-card"><h2 class="lil">Paused</h2><button class="btn green lil" data-act="pause">Resume</button><button class="btn dark" data-act="quit">Leave battle</button></div></div>`:''}
 ${match?.result&&match.finish>=FINISH_SHOW?results():''}
</div>`}

// ───────────── RESULTS ─────────────
function results(){const r=match!.result!,title=r==='VICTORY'?'VICTORY!':r==='DEFEAT'?'DEFEAT':'DRAW',{m,pct}=trophyRoad();
 if(sandbox||testDrive)return `<div class="results"><h1 class="lil result-title ${r.toLowerCase()}">${title}</h1><div class="result-reason">${text(match!.reason)}</div><div class="card note">${testDrive?'Test drive':'Sandbox match'} · no rewards</div><div class="row-gap"><button class="btn dark" data-page="garage">Workshop</button><button class="btn green lil" data-act="continue">Continue</button></div></div>`;
 const g=lastRewards!;
 return `<div class="results"><h1 class="lil result-title ${r.toLowerCase()}">${title}</h1><div class="result-reason">${text(match!.reason)}</div>
 <div class="reward-list">
  <div class="reward">Coins<span class="chip-val coin">${ICON.coin}+${g.coins}</span></div>
  <div class="reward">Gems <small>win 6 · draw 2 · loss 1</small><span class="chip-val gem">${ICON.gem}+${g.gems}</span></div>
  <div class="reward">Trophies<span class="chip-val trophy">${ICON.trophy}${g.trophies>=0?'+':''}${g.trophies}</span></div>
  <div class="reward road-row"><div class="grow"><div class="road-top"><b>Trophy Road</b><span>${m?fmt(save.trophies)+' / '+fmt(m.need):'Complete'}</span></div><div class="bar"><i style="width:${pct}%"></i></div></div><small class="next">${m?'Next: '+m.part.name:'All unlocked'}</small></div>
  ${g.chest?`<div class="reward chest-row">${ICON.chest}<div class="grow"><b class="lil">Wooden Chest earned!</b><small>Parts and coins inside · unlocks in ${CHEST_MINUTES}m</small></div></div>`:r==='VICTORY'?`<div class="reward"><small>Chest slots are full. Open a chest to make room.</small></div>`:''}
 </div>
 <button class="btn green lil" data-act="continue">Continue</button></div>`}

// ───────────── SHOP ─────────────
function shop(){const upgrade=shopTab==='upgrades';return `<div class="screen shop">
 <div class="topbar"><div class="row-gap"><button class="icon-btn" data-page="home" aria-label="Back to home">${ICON.back}</button><h1 class="lil">Shop</h1><div class="tabs2 inline"><button data-shop="parts" class="${!upgrade?'on':''}">Parts</button><button data-shop="upgrades" class="${upgrade?'on':''}">Upgrades</button></div></div><div class="row-gap">${currencies()}</div></div>
 <div class="shop-grid">${PARTS.filter(p=>p.id!=='core'||upgrade).map(p=>{const lv=save.levels[p.id]||1,cost=Math.max(20,p.price)*lv,ok=available(p.id),
  dis=!ok||save.credits<(upgrade?cost:p.price)||(upgrade&&(!owned(p.id)||lv>=10));
  return `<article class="shop-card" style="--part-color:${hex(p.color)}"><i class="swatch big"></i><div class="grow"><b>${p.name}</b><small>${upgrade?`LV ${lv} · ${fmt(p.hp*(1+.22*(lv-1)))} HP`:`Owned ${owned(p.id)} · ${p.hp} HP`}</small><small class="desc">${p.desc}</small></div>
  <button class="btn ${dis?'dark':'yellow'} small" data-${upgrade?'upgrade':'buy'}="${p.id}" ${dis?'disabled':''}>${!ok?`${ICON.trophy}${fmt(TROPHY_NEED[p.unlock]??0)}`:upgrade?lv>=10?'MAX':!owned(p.id)?'Buy first':`${ICON.coin}${fmt(cost)}`:`${ICON.coin}${fmt(p.price)}`}</button></article>`}).join('')}</div>
</div>`}

// ───────────── SETTINGS ─────────────
function settingsModal(){return `<div class="modal-bg"><section class="modal card"><div class="row-gap spread"><h2 class="lil">Settings</h2><button class="icon-btn small" data-act="settings" aria-label="Close">✕</button></div>
 <label class="setting">Battle driving<select data-setting="drive"><option value="manual" ${driving()==='manual'?'selected':''}>Manual</option><option value="auto" ${driving()==='auto'?'selected':''}>Auto (AI drives)</option></select></label>
 <label class="setting">Graphics quality<select data-setting="quality">${(['auto','low','high'] as const).map(v=>`<option value="${v}" ${save.quality===v?'selected':''}>${v[0].toUpperCase()+v.slice(1)}</option>`).join('')}</select></label>
 <label class="setting">Show collision shapes (debug)<select data-setting="collision"><option value="off" ${!collisionDebug.show?'selected':''}>Off</option><option value="on" ${collisionDebug.show?'selected':''}>On</option></select></label>
 <label class="setting">Sandbox (all parts, no rewards)<select data-setting="sandbox"><option value="off" ${!sandbox?'selected':''}>Off</option><option value="on" ${sandbox?'selected':''}>On</option></select></label>
 <!-- ── env: experimental arena (next match) ── -->
 <label class="setting">Experimental: Hills &amp; digging arena<select data-setting="hills"><option value="off" ${!hillsEnabled()?'selected':''}>Off</option><option value="on" ${hillsEnabled()?'selected':''}>On</option></select></label>
 <p class="small">${VERSION} · progress is saved on this device · no real-money purchases</p>
 <button class="btn green lil" data-act="settings">Done</button></section></div>`}

// ───────────── Render ─────────────
const canvas=document.createElement('canvas');canvas.setAttribute('aria-label','3D game view');
let editor:WorkshopEditor|null=null;
function render(){
 if(page!=='garage')editor?.reset();
 const trayScroll=document.querySelector('.partgrid')?.scrollTop||0;   // keep the parts list where you scrolled it
 const body=page==='home'?home():page==='garage'?garage():page==='shop'?shop():arena();
 app.innerHTML=body+(settings&&page!=='garage'?settingsModal():'')+`<div class="rotate-cover"><div>${ICON.rotate}<b class="lil">Turn your phone sideways</b><span>Crafty Rumble plays in landscape</span></div></div>`;
 const tray=document.querySelector('.partgrid');if(tray)tray.scrollTop=trayScroll;
 const mount=$('canvasMount');if(mount){if(webGLError)mount.innerHTML=`<div class="notice">${text(webGLError)}</div>`;else mount.append(canvas)}
 if(view){view.quality=save.quality;if(page==='arena'&&match)view.setMode('arena');else{view.setMode(page==='home'?'home':'workshop');view.setBlueprint(blueprint())}} // ── env: Home = backyard diorama ──
 if(match&&page==='arena')hud();
}
function setCells(cells:Cell[]){if(sandbox)sandboxCells=cells;else{save.blueprints[save.build]=cells;persist()}view?.setBlueprint(cells);editor?.reset()}
function setEdit(mode:EditorMode){editMode=mode;editor?.reset();render()}

// ───────────── Actions ─────────────
function buy(id:PartId){const p=BY_ID[id];if(!p||!available(id)||save.credits<p.price)return;save.credits-=p.price;save.inventory[id]=owned(id)+1;persist();toast(p.name+' purchased');render()}
function upgrade(id:PartId){const p=BY_ID[id],lv=save.levels[id]||1,cost=Math.max(20,p.price)*lv;if(owned(id)&&available(id)&&lv<10&&save.credits>=cost){save.credits-=cost;save.levels[id]=lv+1;persist();render();toast(p.name+' upgraded to LV '+(lv+1))}}
function start(test=false){editor?.reset();if(!readyPhysics||!view)return toast('Physics or graphics are not available');const err=ready(blueprint());if(err)return toast(err);
 held.clear();testDrive=test;lastRewards=null;setAISalt(Date.now()%100000);koShown=false;dmgSeen=new WeakSet();dmgBucket={};match=new Match(blueprint(),save.levels,rank(save.xp));match.auto=driving()==='auto';rewarded=false;view.setMatch(match);page='arena';render()}
function leave(to:Page='home'){if(match){view?.setMatch(null);match=null}testDrive=false;page=to}
// Chests: tap to start unlocking (one at a time), tap again when ready to open
function chest(i:number){const c=save.chests[i];if(!c)return;const now=Date.now();
 if(c.readyAt&&c.readyAt<=now){ // open it
  const coins=30+Math.floor(Math.random()*51),pool=PARTS.filter(p=>p.id!=='core'&&available(p.id)),got:string[]=[];
  for(let n=0;n<1+Math.floor(Math.random()*2);n++){const p=pool[Math.floor(Math.random()*pool.length)];save.inventory[p.id]=owned(p.id)+1;got.push(p.name)}
  save.credits+=coins;save.chests.splice(i,1);persist();toast(`Chest opened: +${coins} coins, ${got.join(' + ')}`);render();return}
 if(c.readyAt)return toast('Still unlocking…');
 if(save.chests.some(k=>k.readyAt&&k.readyAt>now))return toast('Another chest is already unlocking');
 c.readyAt=now+CHEST_MINUTES*60000;persist();toast(`Unlocking · ready in ${CHEST_MINUTES} minutes`);render()}
// Hand out match rewards once
function payout(){if(!match?.result||rewarded)return;rewarded=true;if(sandbox||testDrive)return;
 const r=match.result,base=reward(r),tro=Math.max(-save.trophies,TROPHIES[r]),chestWon=r==='VICTORY'&&save.chests.length<CHEST_SLOTS;
 save.credits+=base.credits;save.xp+=base.xp;save.gems+=GEMS[r];save.trophies+=tro;if(chestWon)save.chests.push({kind:'wood',readyAt:null});
 if(r==='VICTORY')save.wins++;else if(r==='DEFEAT')save.losses++;
 lastRewards={coins:base.credits,gems:GEMS[r],trophies:tro,chest:chestWon};persist()}
function pct(el:string,val:number){const node=$(el);if(node)node.style.width=Math.max(0,Math.min(100,val))+'%'}
function hud(){if(!match)return;const p=match.player,e=match.enemy,t=Math.ceil(match.time),time=$('time');if(!time)return;
 time.textContent=Math.floor(t/60)+':'+String(t%60).padStart(2,'0');
 for(const [k,r] of [['p',p],['e',e]] as const){
  const whole=100*r.remaining,core=100*r.core.hp/r.core.max; // whole machine % and core %
  $(k+'HP')!.textContent=Math.round(whole)+'%';pct(k+'Bar',whole);
  $(k+'Core')!.textContent=Math.round(core)+'%';$(k+'CoreChip')?.classList.toggle('low',core<35);
  pct(k+'Energy',100*r.energy/r.maxEnergy)}}

app.addEventListener('click',e=>{const b=(e.target as HTMLElement).closest<HTMLButtonElement>('button');if(!b||b.disabled)return;const d=b.dataset;
 if(d.nudge){const [axis,step]=d.nudge.split(','),n=Number(step);editor?.nudge(axis==='x'?n:0,axis==='y'?n:0,axis==='z'?n:0);return}
 if(d.act==='ghostPlace'){editor?.confirm();syncGhostPanel();return}
 if(d.act==='ghostCancel'){editor?.clearPending();return}
 if(d.page){if(page==='arena')leave(d.page as Page);if(page==='garage')editor?.reset();settings=false;page=d.page as Page;render();return}
 if(d.buy)return buy(d.buy as PartId);
 if(d.upgrade)return upgrade(d.upgrade as PartId);
 if(d.select){selection=d.select as PartId;if(!available(selection))toast(`Unlocks at ${fmt(TROPHY_NEED[BY_ID[selection].unlock]??0)} trophies`);setEdit(save.build==='Fixed'?'replace':'place');return}
 if(d.category){category=d.category as typeof category;render();return}
 if(d.side){sideTab=d.side as typeof sideTab;render();return}
 if(d.shop){shopTab=d.shop as typeof shopTab;render();return}
 if(d.commander){save.commander=d.commander as CommanderId;persist();render();toast(commander().name+' is your commander');return}
 if(d.chest)return chest(Number(d.chest));
 if(d.edit){setEdit(d.edit as EditorMode);return}
 if(d.build){save.build=d.build as Save['build'];if(sandbox)sandboxCells=copyCells(save.blueprints[save.build]);editMode=save.build==='Fixed'?'replace':'place';editor?.reset();persist();render();return}
 if(d.mode){save.mode.landscape=d.mode as 'auto'|'manual';if(match){match.auto=driving()==='auto';match.input={drive:0,tool:false,boost:false}}held.clear();persist();render();return}
 switch(d.act){
  case'settings':settings=!settings;if(match){match.paused=settings;match.input={drive:0,tool:false,boost:false}}render();break;
  case'soon':toast((d.soon||'This')+' coming soon');break;
  case'commander':page='garage';sideTab='commander';render();break;
  case'road':{const m=nextMilestone();toast(m?`${fmt(m.need-save.trophies)} more trophies to unlock ${m.part.name}`:'Trophy Road complete! More soon');break}
  case'rotate':if(view)view.yaw+=Math.PI/4;editor?.hideGhost();break;
  case'homeView':if(view){view.yaw=.75;view.pitch=.46;view.zoom=1}editor?.hideGhost();break;
  case'resetBlueprint':setCells(copyCells(STARTER));render();break;
  case'clear':setCells([{id:'core',x:0,y:0,z:0}]);render();break;
  case'start':start();break;
  case'test':start(true);break;
  case'continue':leave('home');render();break;
  case'quit':leave('home');render();break;
  case'pause':if(match&&!match.result){match.paused=!match.paused;match.input={drive:0,tool:false,boost:false};held.clear();render()}break;
 }});
app.addEventListener('change',e=>{const a=e.target as HTMLSelectElement,k=a.dataset.setting;
 if(k==='drive'){save.mode.landscape=a.value as 'auto'|'manual';if(match)match.auto=driving()==='auto'}
 else if(k==='quality')save.quality=a.value as Save['quality'];
 else if(k==='collision'){collisionDebug.show=a.value==='on';try{localStorage.setItem('crafty-rumble-debug-colliders',a.value)}catch{}}
 else if(k==='hills')setHillsEnabled(a.value==='on'); // ── env: used from the next match ──
 else if(k==='sandbox'){sandbox=a.value==='on';if(sandbox)sandboxCells=copyCells(save.blueprints[save.build]);editor?.reset()}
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
app.addEventListener('pointerdown',e=>{const b=(e.target as HTMLElement).closest<HTMLButtonElement>('[data-hold]');if(!b)return;e.preventDefault();b.setPointerCapture(e.pointerId);held.add(b.dataset.hold!);b.classList.add('held');command()});
for(const ev of ['pointerup','pointercancel','lostpointercapture'])app.addEventListener(ev,e=>{const b=(e.target as HTMLElement).closest<HTMLButtonElement>('[data-hold]');if(b){held.delete(b.dataset.hold!);b.classList.remove('held');command()}});
const kmap:Record<string,string>={a:'reverse',arrowleft:'reverse',d:'forward',arrowright:'forward',' ':'tool',shift:'boost'};
addEventListener('keydown',e=>{if(page==='garage'&&editor?.pending&&!settings){const k=e.key,n:Record<string,[number,number,number]>={ArrowLeft:[-1,0,0],ArrowRight:[1,0,0],ArrowUp:[0,1,0],ArrowDown:[0,-1,0],q:[0,0,-1],e:[0,0,1],Q:[0,0,-1],E:[0,0,1]};
  if(n[k]){e.preventDefault();editor.nudge(...n[k]);return}if(k==='Enter'){e.preventDefault();editor.confirm();syncGhostPanel();return}if(k==='Escape'){editor.clearPending();return}}});
addEventListener('keydown',e=>{const c=kmap[e.key.toLowerCase()];if(!c||page!=='arena'||settings)return;e.preventDefault();held.add(c);command()});
addEventListener('keyup',e=>{const c=kmap[e.key.toLowerCase()];if(c){held.delete(c);command()}});
addEventListener('blur',()=>{held.clear();command()});
// Pause when the phone turns to portrait or the app goes to the background
const portrait=()=>innerHeight>innerWidth;
addEventListener('resize',()=>{if(portrait()&&match&&!match.result&&!match.paused){match.paused=true;held.clear();command();render()}});
document.addEventListener('visibilitychange',()=>{if(document.hidden&&match&&!match.result){match.paused=true;held.clear();command();render()}});
// Refresh chest timers on the home screen once a minute
setInterval(()=>{if(page==='home'&&!settings&&!paletteDrag)render()},60000);

// ───────────── Finish moment ─────────────
// When a fight is decided, the world keeps moving for FINISH_SHOW seconds (the broken weapon falls,
// machines roll to a stop) under a big banner, so you SEE why it ended before the results card.
const FINISH_SHOW=1.6;let koShown=false;
function ko(){const scr=document.querySelector('.arena');if(!scr||!match)return;const r=match.result,el=document.createElement('div');
 el.className=`ko-banner lil ${r==='VICTORY'?'win':r==='DEFEAT'?'lose':'draw'}`;
 el.innerHTML=`<b>${r==='VICTORY'?'K.O.!':r==='DEFEAT'?'OUCH!':'STALEMATE!'}</b><small>${text(match.reason)}</small>`;scr.appendChild(el)}

// ───────────── Blender-style axis gizmo (Workshop) ─────────────
// Top-right of the build area: X (red), Y (green), Z (blue) show which way the 3D view faces.
// Filled balls = the + ends (with letters), hollow = the − ends. Tap one to look straight along that axis.
let viewGoal:{yaw:number,pitch:number}|null=null;
const GIZMO_VIEWS:Record<string,{yaw?:number,pitch:number}>={'x':{yaw:0,pitch:.02},'-x':{yaw:Math.PI,pitch:.02},'z':{yaw:Math.PI/2,pitch:.02},'-z':{yaw:-Math.PI/2,pitch:.02},'y':{pitch:1.35},'-y':{pitch:-.3}};
let gizmoKey='';
function drawGizmo(){const el=$('gizmo');if(!el||!view)return;const key=view.yaw.toFixed(3)+view.pitch.toFixed(3)+el.childElementCount;if(key===gizmoKey&&el.childElementCount)return;gizmoKey=key;const cam=view.camera,q=cam.quaternion.clone().invert(),R=30,c=38;
 const axes=[['x',0xe5493f,new Vector3(1,0,0)],['y',0x6bbf3a,new Vector3(0,1,0)],['z',0x3d7fe0,new Vector3(0,0,1)]] as const;
 const items:{k:string,x:number,y:number,d:number,col:string,pos:boolean}[]=[];
 for(const [k,col,v] of axes)for(const sgn of [1,-1]){const s=v.clone().multiplyScalar(sgn).applyQuaternion(q);items.push({k:(sgn<0?'-':'')+k,x:c+s.x*R,y:c-s.y*R,d:s.z,col:'#'+col.toString(16).padStart(6,'0'),pos:sgn>0})}
 items.sort((a,b)=>a.d-b.d); // far ends first, so near ones draw on top
 el.innerHTML=`<svg viewBox="0 0 76 76" width="76" height="76"><circle cx="38" cy="38" r="36" class="gz-bg"/>${items.filter(i=>i.pos).map(i=>`<line x1="${c}" y1="${c}" x2="${i.x.toFixed(1)}" y2="${i.y.toFixed(1)}" stroke="${i.col}" stroke-width="2.5"/>`).join('')}
 ${items.map(i=>i.pos?`<g class="gz-ball" data-axis="${i.k}"><circle cx="${i.x.toFixed(1)}" cy="${i.y.toFixed(1)}" r="8.5" fill="${i.col}"/><text x="${i.x.toFixed(1)}" y="${(i.y+3.6).toFixed(1)}">${i.k.toUpperCase()}</text></g>`
  :`<g class="gz-ball" data-axis="${i.k}"><circle cx="${i.x.toFixed(1)}" cy="${i.y.toFixed(1)}" r="6.5" fill="rgba(15,24,48,.6)" stroke="${i.col}" stroke-width="2"/></g>`).join('')}</svg>`}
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
  if(b.sum<1)continue;const v=new Vector3(b.x,b.y+.35,b.z).project(view.camera),el=document.createElement('span');
  el.className=`dmg ${who==='player'?'dmg-you':'dmg-rival'}${b.clash?' dmg-clash':''}${b.sum>=10?' dmg-big':''}`;el.textContent=b.clash?`clink -${Math.round(b.sum)}`:`-${Math.round(b.sum)}`;
  el.style.left=`${((v.x+1)/2*w+(Math.random()-.5)*18).toFixed(0)}px`;el.style.top=`${((1-v.y)/2*hgt).toFixed(0)}px`;layer.appendChild(el);setTimeout(()=>el.remove(),950)}}

// ───────────── Game loop ─────────────
let accum=0,last=performance.now(),lastHud=0;
function loop(now:number){const dt=Math.min(.12,(now-last)/1000);last=now;
 if(match&&page==='arena'){accum+=dt;let steps=0;while(accum>=STEP&&steps<7){match.tick(STEP);accum-=STEP;steps++}
  if(match.result&&!koShown){koShown=true;ko()}
  if(match.result&&!rewarded&&match.finish>=FINISH_SHOW){payout();render()}
  damageNumbers();if(now-lastHud>120){hud();lastHud=now}}
 if(page==='garage'){easeView(dt);if(view&&canvas.isConnected)view.render(now);drawGizmo()}else if(view&&canvas.isConnected)view.render(now);requestAnimationFrame(loop)}
async function init(){
 try{view=new View(canvas);
  editor=new WorkshopEditor(canvas,view.camera,view.workshop,{cells:blueprint,mode:()=>editMode,part:()=>selection,fixed:()=>save.build==='Fixed',
   allowed:(id,quantity)=>available(id)&&(sandbox||owned(id)>=quantity),commit:(cells,msg)=>{setCells(cells);render();toast(msg)},
   hint:msg=>{const el=$('editorHint');if(el)el.textContent=msg},
   orbit:(dx,dy)=>{viewGoal=null;if(view){view.yaw+=dx*.012;view.pitch=Math.max(-.3,Math.min(1.35,view.pitch+dy*.009))}},
   pendingChanged:()=>syncGhostPanel(),
   why:id=>!available(id)?`${BY_ID[id].name} is locked: reach ${fmt(TROPHY_NEED[BY_ID[id].unlock]??0)} 🏆 on the Trophy Road.`:`You have no ${BY_ID[id].name} left. Buy one in the Shop (${fmt(BY_ID[id].price)} 🪙).`,
   zoom:factor=>{if(view)view.zoom=Math.max(.45,Math.min(2.3,view.zoom*factor))},active:()=>page==='garage'&&!settings});
  view.onFPS=n=>{fps=n;const el=$('fps');if(el)el.textContent=n+' FPS'};view.setBlueprint(blueprint())}
 catch(e){webGLError='WebGL could not start on this device. Try Safari or Chrome with hardware acceleration.';console.error(e)}
 render();
 try{await R.init();readyPhysics=!!view;render()}catch(e){toast('Physics could not load');console.error(e)}
 requestAnimationFrame(loop)}
init();
if(import.meta.env.PROD&&import.meta.env.MODE!=='inline'&&location.protocol.startsWith('http')){
 // the manifest + icons are linked in index.html (iPhone reads the apple-touch-icon when you Add to Home Screen)
 if('serviceWorker'in navigator)navigator.serviceWorker.register('./sw.js').catch(()=>{});
}
