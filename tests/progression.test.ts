// Tests for agent ai: rival roster, fighting styles, rewards, chests, missions, save migration.
import {setLuckSeed} from '../src/weapons/luck';
import assert from 'node:assert/strict';
import * as R from '@dimforge/rapier3d-compat';
import {Match,STEP} from '../src/simulation';
import {STYLES,setStyle,setAISalt,styleOf,type StyleId} from '../src/ai';
import {CLASSIC_STARTER as STARTER,ready,validate,BY_ID,fresh,type Cell} from '../src/catalog';
import {wheelTouch} from '../src/editor';
import {RIVALS,pickRival,practiceRival,eligibleRivals,setupRival,rivalLevel,partNeed,RIVAL_BY_ID,fairnessIssue,maxBlocks,machinePower,matchRival,POWER_BAND} from '../src/rivals';
import {migrateProgress,applyMatch,rollChest,openChest,collectChest,rerollChest,openNowCost,chestOdds,DUPLICATE_CAP,PRACTICE_COINS,
 missionsFor,ensureDaily,claimMission,claimMissionBonus,dealsFor,buyDeal,commanderLevel,roadSteps,streakBonus,CHEST_INFO,CHEST_SLOTS,
 GEMS,TROPHIES,FIRST_WIN,REROLL_GEMS,OVERFLOW_COINS,type ProgressSave} from '../src/progression';
await R.init();
const CMD=['rusty','zippy','sparky'];
const newSave=()=>migrateProgress({...fresh(),gems:0,trophies:0,chests:[] as {kind:'wood'|'silver'|'gold';battles:number}[],commander:'rusty'}) as ReturnType<typeof fresh>&ProgressSave;
const day=new Date(2026,11,20,12,0,0);

// ── Rival roster: every build is valid, battle-ready, obeys the Workshop wheel rule and uses only parts
//    the player could also have at the rival's first trophy level ──
for(const r of RIVALS){if(r.cells==='mirror')continue;
 assert.equal(validate(r.cells),null,`${r.name} build is valid`);assert.equal(ready(r.cells),null,`${r.name} can drive and fight`);
 for(const c of r.cells){assert.equal(wheelTouch(r.cells,c),null,`${r.name}: wheels don't touch`);
  assert(partNeed(c.id)<=r.minTrophies,`${r.name} uses ${BY_ID[c.id].name} before it's unlocked`)}
 assert(r.cells.some(c=>(BY_ID[c.id].atk||0)>0),`${r.name} has a weapon`);
 // fair play: no more blocks / weapons / better parts than the player's trophy band allows
 assert.equal(fairnessIssue(r.cells,r.minTrophies),null,`${r.name} is fair at ${r.minTrophies} trophies`);
 assert(STYLES[r.style],`${r.name} has a known style`)}
assert(new Set(RIVALS.map(r=>r.id)).size===RIVALS.length,'rival ids are unique');
// tier selection: rivals follow trophies, early pool is gentle, consecutive picks differ
assert(eligibleRivals(0).every(r=>r.minTrophies===0),'only starter rivals at 0 trophies');
assert(eligibleRivals(1000).length>=5,'a big pool later on');
assert.equal(rivalLevel(0),1);assert.equal(rivalLevel(249),1);assert.equal(rivalLevel(250),2);assert.equal(rivalLevel(99999),6);
{let recent:string[]=[],repeats=0;const seen=new Set<string>();
 for(let i=0;i<60;i++){const r=pickRival(300,i,recent);if(recent.slice(-2).includes(r.id))repeats++;seen.add(r.id);recent=[...recent,r.id].slice(-5);assert(r.minTrophies<=300)}
 assert.equal(repeats,0,'never the same rival as one of the last two');assert(seen.size>=6,'plenty of variety at 300 trophies')}
assert.equal(pickRival(120,7,[]).id,pickRival(120,7,[]).id,'rival pick is seeded');
assert(maxBlocks(0)===11&&maxBlocks(5000)===16);assert.match(fairnessIssue([...STARTER,{id:'saw',x:2,y:1,z:0},{id:'wood',x:1,y:1,z:0}],0)!,/not unlocked|blocks|weapons/);
// loss-streak helper: after 2 losses the pick is the easiest in the band
for(let i=0;i<20;i++){const easy=pickRival(400,i,[],2);assert.equal(easy.minTrophies,Math.min(...eligibleRivals(400).map(r=>r.minTrophies)),'easiest rival after a loss streak')}
// practice: an easy rival at level 1
{const pr=practiceRival(600,3);assert(pr.minTrophies<=50);assert.equal(setupRival(pr,600,undefined,true).level,1)}
// rival level never more than 1 above the player's own average level
assert.equal(setupRival(RIVAL_BY_ID['drill-sergeant'],1000,{cells:STARTER,levels:{}}).level,2,'capped by the player level');
{const su=setupRival(RIVAL_BY_ID['drill-sergeant'],600);assert(Object.values(su.levels).every(l=>l===3),'rival part levels follow trophies');
 const cc=setupRival(RIVAL_BY_ID.copycat,200,{cells:STARTER,levels:{ram:4}});assert.deepEqual(cc.cells,STARTER,'Copycat copies your build');assert.equal(cc.levels.ram,4)}

// ── POWER matchmaking: rivals within ±15% of your power, under it on a loss streak ──
assert(machinePower(STARTER)>1000&&machinePower(STARTER,{ram:3})>machinePower(STARTER),'power grows with upgrades');
{const drill=STARTER.map(c=>c.id==='ram'?{...c,id:'drill' as const}:c);assert(machinePower(drill)>machinePower(STARTER),'a drill adds power');
 for(const t of [0,120,300,600])for(let i=0;i<12;i++){const me={cells:drill,levels:{drill:2,wood:2}},m=matchRival(t,i,[],0,me);
  assert(m.power<=m.playerPower*(1+POWER_BAND)+1e-9,`never much stronger: rival power ${m.power} vs you ${m.playerPower} at ${t}`);
  const easy=matchRival(t,i,[],3,me);assert(easy.power<=easy.playerPower,'on a loss streak the rival is not stronger than you')}}
// ── Styles: 'balanced' is the classic brain; mirror matches with every style stay fair and finish in time ──
assert.equal(STYLES.balanced.aggression,.5);assert.equal(STYLES.balanced.boost,.5);assert.equal(STYLES.balanced.feint,0);
{const m=new Match(STARTER,{});assert.equal(styleOf(m.player).id,'balanced','default style is balanced');setStyle(m.enemy,'turtle');assert.equal(styleOf(m.enemy).id,'turtle');m.dispose()}
// a quick mirror probe (v0.1.30: 24 seeds × 3 styles with seeded luck; 60 seeds came out 31–29, 29–31 and 31–29, and small samples swing a lot; the full 16-seed probe is scripts/ai-probe.ts mirror)
for(const id of ['balanced','feinter','berserker'] as StyleId[]){const t={VICTORY:0,DRAW:0,DEFEAT:0};let longest=0,shortest=999;
 for(let s=1;s<=24;s++){setAISalt(s*7919);setLuckSeed(s*104729);const m=new Match(STARTER,{});setStyle(m.player,id);setStyle(m.enemy,id);while(!m.result&&m.elapsed<130)m.tick(STEP);t[m.result!]++;longest=Math.max(longest,m.elapsed);shortest=Math.min(shortest,m.elapsed);m.dispose()}
 console.log('mirror',id,t,'s',Math.round(shortest),'-',Math.round(longest));
 assert(t.VICTORY<=18&&t.DEFEAT<=18,`${id} mirror is not one-sided`);assert(shortest>=20&&longest<=121,`${id} matches have a sane length`)}
// same seed → same result (deterministic per match seed)
// v0.1.24: seed the hit luck too — worn hitboxes (rebuilt as parts wear) now make luck matter to the replay
{const run=()=>{setAISalt(4242);setLuckSeed(4242);const m=new Match(STARTER,{});setStyle(m.enemy,'feinter');for(let i=0;i<60*20;i++)m.tick(STEP);const x=[m.player.x,m.enemy.x,m.damageEvents];m.dispose();return x};assert.deepEqual(run(),run(),'AI is deterministic per seed')}

// ── Rewards math ──
{const s=newSave();const r=applyMatch(s,{result:'VICTORY',damage:400,partsBroken:3,ko:false,rivalId:'sugar-rush'},day);
 assert.equal(r.gems,GEMS.VICTORY);assert.equal(r.trophies,TROPHIES.VICTORY);assert(r.firstWin,'first win of the day');assert.equal(r.chest,'wood');
 assert.equal(s.credits,300+120+FIRST_WIN.coins+30*0,'coins: base + first win (no streak bonus on the 1st win)');assert.equal(s.gems,6+FIRST_WIN.gems);
 assert.equal(s.streak,1);assert.deepEqual(s.recentRivals,['sugar-rush']);assert.equal(s.chests.length,1);assert.equal(s.battles,1);
 const r2=applyMatch(s,{result:'VICTORY',damage:400,partsBroken:3,ko:true},day);assert(!r2.firstWin,'first-win bonus once a day');assert.equal(r2.streakCoins,10);assert.equal(s.totals.kos,1);
 const r3=applyMatch(s,{result:'DEFEAT',damage:50,partsBroken:0,ko:false},day);assert.equal(r3.trophies,-8);assert.equal(s.streak,0,'a loss ends the streak');assert.equal(s.bestStreak,2);
 // next day: first win again
 const r4=applyMatch(s,{result:'VICTORY',damage:0,partsBroken:0,ko:false},new Date(2026,11,21,9));assert(r4.firstWin)}
{const s=newSave();s.roadClaimed=roadSteps(5000).map(r=>r.at);let got=false;for(let i=0;i<5;i++){const r=applyMatch(s,{result:'VICTORY',damage:0,partsBroken:0,ko:false},day);if(i<4)assert(!r.streakChest);else got=r.streakChest}
 assert(got,'5 wins in a row → bonus chest');}
assert.equal(streakBonus(1),0);assert.equal(streakBonus(3),20);assert.equal(streakBonus(20),50);
{const s=newSave();s.trophies=3;const r=applyMatch(s,{result:'DEFEAT',damage:0,partsBroken:0,ko:false},day);assert.equal(r.trophies,-3);assert.equal(s.trophies,0,'trophies never below 0')}
// chest cycle + full slots pay coins instead
{const s=newSave();s.roadClaimed=roadSteps(5000).map(r=>r.at);const kinds:string[]=[];for(let i=0;i<CHEST_SLOTS+1;i++){const r=applyMatch(s,{result:'VICTORY',damage:0,partsBroken:0,ko:false},day);kinds.push(r.chest||'none');if(i===CHEST_SLOTS)assert(r.overflowCoins>=OVERFLOW_COINS,"full slots pay coins")}
 assert.deepEqual(kinds,['wood','wood','silver','wood','none'])}
// Trophy Road rewards: given once when passed, chests arrive ready to open
{const s=newSave();s.trophies=50;s.roadClaimed=[30];const before=s.credits;const r=applyMatch(s,{result:'VICTORY',damage:0,partsBroken:0,ko:false},day);
 assert.deepEqual(r.road.map(x=>x.at),[60],'60-trophy step reached');assert(s.chests.some(c=>c.battles===0&&c.kind==='wood'),'road chest is ready right away');assert(s.credits>before);
 const r2=applyMatch(s,{result:'DRAW',damage:0,partsBroken:0,ko:false},day);assert.equal(r2.road.length,0,'never twice')}
assert(roadSteps(2000).length>roadSteps(1000).length,'Trophy Road keeps going after 1000');
{const later=roadSteps(3000).filter(r=>r.at>1000);assert.equal(later.length,20,'a reward every 100 trophies after 1000');assert(later.every(r=>r.chest&&r.gems))}
// practice: coins only, nothing to lose, still counts down chests
{const s=newSave();s.trophies=80;s.chests=[{kind:'silver',battles:1}];const r=applyMatch(s,{result:'DEFEAT',damage:0,partsBroken:0,ko:false,practice:true},day);
 assert.equal(r.coins,PRACTICE_COINS.DEFEAT);assert.equal(s.trophies,80);assert.equal(s.gems,0);assert.equal(s.lossStreak,0);assert.equal(s.chests[0].battles,0,'practice counts for chests')}
// loss streak counter + losses still pay
{const s=newSave();applyMatch(s,{result:'DEFEAT',damage:0,partsBroken:0,ko:false},day);const r=applyMatch(s,{result:'DEFEAT',damage:0,partsBroken:0,ko:false},day);
 assert.equal(r.lossStreak,2);assert(r.coins>0&&r.gems===1,'losses still pay coins + 1 gem');applyMatch(s,{result:'VICTORY',damage:0,partsBroken:0,ko:false},day);assert.equal(s.lossStreak,0)}

// ── Chests: odds sane, never a wall ──
{const n=400,avg={wood:0,silver:0,gold:0};let shardsWood=0;
 for(const k of ['wood','silver','gold'] as const)for(let i=0;i<n;i++){const l=rollChest(k,i+1,300,CMD);const parts=Object.values(l.parts).reduce((a,b)=>a+(b||0),0);
  assert(l.coins>=CHEST_INFO[k].coins[0]&&l.coins<=CHEST_INFO[k].coins[1]);assert(parts>=CHEST_INFO[k].parts[0]);assert(!l.parts.core,'never a core');
  for(const id of Object.keys(l.parts))assert(partNeed(id as never)<=300,'only unlocked parts');avg[k]+=l.coins/n+parts*20/n+l.gems*10/n;if(k==='wood'&&Object.keys(l.shards).length)shardsWood++}
 console.log('chest value',avg,'wood shard rate',shardsWood/n);assert(avg.wood<avg.silver&&avg.silver<avg.gold,'better chests are worth more');assert(shardsWood/n>.25&&shardsWood/n<.55);
 assert.deepEqual(rollChest('gold',5,0,CMD),rollChest('gold',5,0,CMD),'seeded loot')}
{const s=newSave();s.chests=[{kind:'gold',battles:2},{kind:'wood',battles:0}];
 assert.equal(openNowCost(s.chests[0]),4,'2 battles left = 4 gems');assert.equal(openNowCost(s.chests[1]),0,'wood opens instantly');
 applyMatch(s,{result:'DEFEAT',damage:0,partsBroken:0,ko:false},day);assert.equal(s.chests[0].battles,1,'any battle counts down');assert.equal(s.gems,1);
 assert.match(openChest(s,0,1,CMD).error!,/gems/,'not enough gems: polite error, no crash');
 s.gems=10;const o=openChest(s,0,1,CMD);assert.equal(o.paid,2);assert.equal(s.gems,8);assert(s.pendingChest);assert.equal(s.chests.length,1);
 assert.match(openChest(s,0,2,CMD).error!,/Collect/);assert(rerollChest(s,99,CMD));assert.equal(s.gems,8-REROLL_GEMS);assert(!rerollChest(s,100,CMD),'one reroll only');
 const coins=s.credits,loot=collectChest(s)!;assert.equal(s.credits,coins+loot.coins);assert.equal(s.pendingChest,null);
 const g=s.gems;openChest(s,0,3,CMD);assert.equal(s.gems,g,'ready chests are free');collectChest(s)}
// visible odds + guaranteed useful part + duplicates become coins
{const o=chestOdds('silver');assert.deepEqual(o.parts,[3,4]);assert.equal(o.shardChance,75);
 const owned:Record<string,number>={};for(const p of eligibleParts())owned[p]=1;delete owned.can;
 for(let i=1;i<30;i++){const l=rollChest('wood',i,0,CMD,owned);assert(l.parts.can,'the one part you don\'t own is guaranteed')}
 const lots:Record<string,number>={};for(const p of eligibleParts())lots[p]=DUPLICATE_CAP;const l=rollChest('gold',4,0,CMD,lots);
 assert.equal(Object.keys(l.parts).length,0,'no useless duplicates');assert(l.dupeCoins>0&&l.coins>=CHEST_INFO.gold.coins[0]+l.dupeCoins)}
function eligibleParts(){return Object.keys(BY_ID).filter(id=>id!=='core'&&partNeed(id as never)<=0)}

// ── Daily missions & deals ──
{const ms=missionsFor('2026-12-20');assert.equal(ms.length,3);assert.equal(new Set(ms.map(m=>m.kind)).size,3);assert.deepEqual(missionsFor('2026-12-20'),ms,'same missions all day');
 const s=newSave();ensureDaily(s,day);s.daily.missions=[{kind:'win',goal:2,progress:0,coins:80,gems:3,claimed:false},{kind:'damage',goal:500,progress:0,coins:70,gems:2,claimed:false},{kind:'play',goal:3,progress:0,coins:60,gems:2,claimed:false}];
 for(let i=0;i<3;i++)applyMatch(s,{result:'VICTORY',damage:200,partsBroken:1,ko:false},day);
 assert(s.daily.missions.every(m=>m.progress>=m.goal),'missions fill from battles');const c=s.credits;for(let i=0;i<3;i++)assert(claimMission(s,i));assert.equal(s.credits,c+210);
 assert.equal(claimMission(s,0),null,'claim once');const g=s.gems,chests=s.chests.length;assert(claimMissionBonus(s));assert.equal(s.gems,g+5);assert(s.chests.length===chests+1||chests>=4,'all missions → bonus chest');
 ensureDaily(s,new Date(2026,11,21,8));assert(s.daily.missions.every(m=>m.progress===0&&!m.claimed),'new day, new missions')}
{const s=newSave();const deals=dealsFor('2026-12-20',0,{},STARTER.map(c=>c.id));assert.equal(deals.length,3);
 s.gems=100;const lvl=deals.find(d=>d.levelUp)!;assert.equal(buyDeal(s,lvl,day),null);assert.equal(s.levels[lvl.levelUp!],2);assert.match(buyDeal(s,lvl,day)!,/Already/);
 const coin=deals.find(d=>d.coins)!;s.gems=0;assert.match(buyDeal(s,coin,day)!,/Needs/)}
assert.deepEqual(commanderLevel(0),{level:1,next:10});assert.equal(commanderLevel(30).level,3);assert.equal(commanderLevel(999).next,null);

// ── Save migration: old saves keep everything and get safe defaults ──
{const old:Record<string,unknown>={...fresh(),gems:12,trophies:140,chests:[{kind:'wood',readyAt:null},{kind:'weird',readyAt:'x'},{kind:'wood',readyAt:Date.now()+9e6}],commander:'zippy',wins:7,losses:2};
 const s=migrateProgress(old);assert.equal(s.gems,12);assert.equal((s as {commander:string}).commander,'zippy');assert.equal(s.battles,9);assert.equal(s.streak,0);
 assert.deepEqual(s.roadClaimed,[30,60,100],'passed road steps count as claimed (no reward flood)');assert.deepEqual(s.chests,[{kind:'wood',battles:0},{kind:'wood',battles:0},{kind:'wood',battles:0}],'old timer chests become ready (no waiting)');assert.equal(s.lossStreak,0);
 assert.deepEqual(migrateProgress(JSON.parse(JSON.stringify(s))),s,'migrating twice changes nothing');
 const pre=migrateProgress({credits:5} as Record<string,unknown>);assert.equal(pre.shards&&typeof pre.shards,'object');assert.equal(pre.pendingChest,null)}

// a rival match runs end-to-end with the rival's own levels and style
{const su=setupRival(RIVAL_BY_ID['tin-turtle'],400);setAISalt(11);const m=new Match(STARTER,{},1,su.cells as Cell[],su.levels);setStyle(m.enemy,su.style);
 assert.equal(m.levels.get(m.enemy)!.drill,2,'rival levels reach the match');assert.equal(m.enemy.parts.length,su.cells.length);
 while(!m.result&&m.elapsed<130)m.tick(STEP);assert(m.result);m.dispose()}
console.log('PASS: rivals, styles, mirror fairness, rewards, chests, missions, deals, migration');
