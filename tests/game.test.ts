import assert from 'node:assert/strict';
import * as R from '@dimforge/rapier3d-compat';
import {Match,STEP,MATCH_SECONDS} from '../src/simulation';
import {STARTER,copyCells,ready,validate,rank,reward,resultFor,connected,fresh,stats,partStats,BY_ID,type Cell} from '../src/catalog';
import {crashDamage,afterDefense,CRASH_FORCE_THRESHOLD} from '../src/combat';
await R.init();
assert.equal(MATCH_SECONDS,120);assert.equal(ready(STARTER),null);
assert.equal(validate([...STARTER,{id:'sugar',x:4,y:4,z:1}]),'Every part must connect to the core.');
assert.equal(resultFor(100,0,.5,.2),'VICTORY');assert.equal(resultFor(0,100,.5,.2),'DEFEAT');assert.equal(resultFor(5,5,.5,.5),'DRAW');assert.equal(resultFor(1,1,.4,.3),'VICTORY');
assert.equal(rank(100),2);assert.equal(reward('VICTORY').xp,100);
// v0.1.7 combat rules: stats, defense, crash threshold
assert.equal(partStats('ram').dps,8);assert.equal(partStats('drill').dps,22);assert.equal(partStats('saw').dps,27);
assert(Math.abs(partStats('ram',2).atk-4.8)<1e-9,'Upgrades raise tool ATK +20%/LV');assert(Math.abs(partStats('core',2).hp-110*3*1.22)<1e-9,'Upgrades raise HP +22%/LV');
assert.equal(BY_ID.ram.damage,8,'old per-second damage field still filled in');assert.equal(stats(STARTER).energy,100);
assert.equal(afterDefense('can',10),7);assert.equal(afterDefense('sugar',10),10);
assert.equal(crashDamage(CRASH_FORCE_THRESHOLD*0.9,STEP),0,'Gentle pushing does no damage');assert(crashDamage(CRASH_FORCE_THRESHOLD*4,STEP)>0,'Hard crashes hurt');
{const d=new Match(STARTER,{});const core=d.player.core;assert(Math.abs(d.damage(d.player,core,10)-8)<1e-9,'Core blocks 20%');assert(d.hits.length===1);d.dispose()}
const m=new Match(STARTER,{});for(let i=0;i<60*30;i++)m.tick(STEP);
console.log('simulation 30s', {player:m.player.x,enemy:m.enemy.x,damage:m.damageEvents,core:m.player.core.hp,enemyCore:m.enemy.core.hp,parts:m.player.active.length,enemyParts:m.enemy.active.length,time:m.time});
assert(m.damageEvents>0,'Auto vs auto needs contact damage');
assert(m.player.energy<m.player.maxEnergy,'Energy is consumed');
let victim=m.player.parts.find(p=>p.active&&p.cell.id!=='core');assert(victim);
m.damage(m.player,victim,9999);assert.equal(victim.active,false);assert(m.debris.length>0);assert.equal(connected(m.player.active.map(p=>p.cell)).size,m.player.active.length);
let old=m.terrain.at(0);assert(m.terrain.carve(0));assert(m.terrain.at(0)<old);
for(let i=0;i<60*121&&!m.result;i++)m.tick(STEP);assert(m.result);console.log('result',m.result,m.time,m.damageEvents);m.dispose();
// Battle AI (ai.ts): auto vs auto must keep fighting (back off + charge) — damage may not go flat after the first clash.
{const a=new Match(STARTER,{});for(let i=0;i<60*60&&!a.result;i++)a.tick(STEP);const half=a.damageEvents,hp=a.player.remaining+a.enemy.remaining;
for(let i=0;i<60*61&&!a.result;i++)a.tick(STEP);console.log('AI second half',{events:a.damageEvents-half,hpLost:+(hp-a.player.remaining-a.enemy.remaining).toFixed(3),result:a.result});
assert(a.damageEvents-half>=10,'Auto vs auto keeps dealing damage in the second half of the match');assert(hp-a.player.remaining-a.enemy.remaining>0.05,'Second-half damage is more than a scratch');a.dispose()}
let other=new Match(STARTER,{});other.auto=false;other.input={drive:-1,tool:false,boost:false};const x=other.player.x;for(let i=0;i<60*3;i++)other.tick(STEP);assert(other.player.x<x-.25,'Reverse manual drive');other.dispose();
// v0.1.7 bonds: HP is 3x, every part has holding strength, crashes shake parts loose by snapping bonds
{const bm=new Match(STARTER,{});const front=bm.player.parts.find(p=>p.cell.id==='sugar')!;const ram=bm.player.parts.find(p=>p.cell.id==='ram')!;
 assert.equal(front.max,18*3,'HP is 3x');assert(bm.bonds.get(bm.player)!.length>=8,'bonds between touching parts');
 assert.equal(bm.bondsOf(bm.player,ram).length,1,'ram is held on by one bond (to the sugar cube)');
 const hpBefore=ram.hp;bm.stress(bm.player,ram,1000);assert.equal(ram.active,false,'snapping its only bond drops the ram');assert.equal(ram.hp,hpBefore,'a part that is shaken loose keeps its HP');
 assert.equal(bm.player.core.active,true);assert(bm.attached(bm.player).size===bm.player.active.length,'everything left is still bonded to the core');bm.dispose()}
assert.equal(fresh().credits,300);console.log('PASS: connected construction, stats, progression, 120s match, energy, core outcomes, autonomous contact, detachable parts, dirt carving, manual reverse');
