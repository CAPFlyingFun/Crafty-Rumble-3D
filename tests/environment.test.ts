// env agent (v0.1.11): the backyard environment, the unchanged flat-arena physics, and the
// experimental hills & digging arena.
import assert from 'node:assert/strict';
import * as R from '@dimforge/rapier3d-compat';
import {Match,STEP} from '../src/simulation';
import {CLASSIC_STARTER as STARTER} from '../src/catalog';
import {Terrain,HALF,ARENA_HALF} from '../src/terrain';
import {SmoothHillsTerrain} from '../src/environment/smoothHills';
import {HillsTerrain,HILL_MAPS,hillShape,setHillsEnabled,hillsEnabled,NCOLS,CHUNK} from '../src/environment/hills';
import {ENVIRONMENTS,BACKYARD,currentEnvironment,setEnvironment} from '../src/environment/defs';
import {setWind,wind,setQuality,getQuality,onQuality,qualityFromDetail} from '../src/environment/wind';
await R.init();

// 1. The FLAT arena's physics is exactly what the approved battle tuning was made on.
{const w=new R.World({x:0,y:-9.81,z:0}),t=new Terrain(w);
 assert.equal(t.bodies.length,3,'floor + two end walls (bulldozer blades)');
 const floor=t.bodies[0],he=floor.halfExtents();
 assert.deepEqual([he.x,he.y,he.z],[HALF+2,1.5,2],'same floor box');assert.equal(floor.translation().y,-1.5,'floor top at y = 0');assert.equal(floor.friction(),1);
 for(const [i,side] of [[1,-1],[2,1]]){const wall=t.bodies[i];/* v0.1.28: the walls are the bulldozers' blades: face at the arena's edge, too slippery to climb */const face=wall.translation().x-side*wall.halfExtents().x;assert(Math.abs(face-side*ARENA_HALF)<1e-4);assert(wall.friction()<1e-6)}
 // scuffs are visual only and capped
 assert.equal(t.at(0),0);assert(t.carve(0));assert(t.at(0)<0);for(let i=0;i<10;i++)t.carve(0);assert(t.at(0)>=-.12-1e-9);
 t.tick(1/60);t.updateGeometry(0);t.dispose()}
assert.equal(hillsEnabled(),false,'without a named arena a match is on flat ground');
{const m=new Match(STARTER,{});assert(!(m.terrain instanceof HillsTerrain),'default match uses the flat arena');m.dispose()}

// 2. Environments are data; every one is complete.
assert.equal(currentEnvironment().id,'backyard');
for(const e of Object.values(ENVIRONMENTS)){
 assert(e.name&&e.planet&&e.soil.pebbles.length&&e.grass.colors.length,e.id+' complete');
 for(const p of e.props)assert(p.z<-2.2&&p.z>-7,e.id+' '+p.kind+' stays behind the fight and in front of the sky band')}
setEnvironment('nowhere');assert.equal(currentEnvironment(),BACKYARD,'unknown ids are ignored');
setEnvironment('garden-path');assert.equal(currentEnvironment().id,'garden-path');setEnvironment('backyard');

// 3. Wind + quality hooks for the sky agent and the renderer.
setWind(Math.PI,1);assert(Math.abs(wind().x+1)<1e-9&&wind().strength===1);setWind(0,99);assert.equal(wind().strength,3,'clamped');setWind(0,.35);
let seen:string[]=[];const off=onQuality(q=>seen.push(q));setQuality('low');setQuality('low');setQuality('high');off();
assert.deepEqual(seen,['high','low','high'],'quality listeners told now + on change only');assert.equal(getQuality(),'high');
assert.equal(qualityFromDetail(.4),'low');assert.equal(qualityFromDetail(.7),'med');assert.equal(qualityFromDetail(1),'high');

// 4. Experimental hills: fair (mirror) shape, flat start pads, local collider rebuilds when digging.
assert(HILL_MAPS.length>=3,'several handmade maps');
for(let k=0;k<HILL_MAPS.length;k++){
 for(const x of [0,1,3,6.5,9,13])assert(Math.abs(hillShape(x,k)-hillShape(-x,k))<1e-12,'symmetric');
 for(const x of [3.4,3.6,4.6,5.6,6.2])assert(Math.abs(hillShape(x,k))<1e-9,HILL_MAPS[k].name+': start pad is flat at y = 0');
 let steep=0;for(let x=-14;x<14;x+=.05)steep=Math.max(steep,Math.abs(hillShape(x+.05,k)-hillShape(x,k))/.05);
 assert(steep<Math.tan(13*Math.PI/180),HILL_MAPS[k].name+' slopes stay gentle: '+steep.toFixed(3))}
{const w=new R.World({x:0,y:-9.81,z:0}),h=new HillsTerrain(w,0);
 assert.equal(h.chunks.length,Math.ceil(NCOLS/CHUNK));assert.equal(h.bodies.length,2+h.chunks.length);
 assert(Math.abs(h.at(4.6))<1e-9,'pad');assert(h.at(0)<0,'Muddy Hollow dips in the middle');
 const X=3.1,mine=Math.floor((X+HALF)/.2/CHUNK);
 w.step();const ray=()=>w.castRay(new R.Ray({x:X,y:5,z:0},{x:0,y:-1,z:0}),10,true)!;
 const before=5-ray().timeOfImpact;assert(Math.abs(before-h.at(X))<.02,'physics matches the looks');
 const far=(_:unknown,i:number)=>Math.abs(i-mine)>1,others=h.chunks.filter(far).map(c=>c.handle);
 let dug=0;for(let i=0;i<20;i++)if(h.carve(X))dug++;assert(dug>0,'digging removes voxels');
 w.step();const after=5-ray().timeOfImpact;assert(after<before-.2,'the hole is real: rays/wheels go down into it');
 assert.deepEqual(h.chunks.filter(far).map(c=>c.handle),others,'only the dug chunk (and at most its neighbours) rebuilt');
 assert.equal(h.bodies.length,2+h.chunks.length,'bodies list kept in step');
 const top0=h.at(X);for(let i=0;i<400;i++)h.carve(X);assert(h.at(X)>=-3+4*.2-1e-9,'never digs through the bottom');assert(h.at(X)>top0-1.0,'holes stay shallow enough to drive out of');
 h.tick(1/60);h.updateGeometry(0);h.dispose()}
// a whole match on hills: machines spawn on the pads, never fall through, and the match ends
setHillsEnabled(true);
// (lead v0.1.13: the hills setting now gives the SMOOTH TCS-style ground)
for(const tier of [1,3]){const m=new Match(STARTER,{},tier);assert(m.terrain instanceof SmoothHillsTerrain,'hills setting = smooth ground');let minY=9;
 for(let i=0;i<60*121&&!m.result;i++){m.tick(STEP);if(i%30===0)for(const r of [m.player,m.enemy]){const p=r.body.translation();assert(Number.isFinite(p.x+p.y),'no NaN');minY=Math.min(minY,p.y-m.terrain.at(p.x))}}
 console.log('hills match',{map:HILL_MAPS[(m.terrain as SmoothHillsTerrain).map].name,tier,result:m.result,reason:m.reason,time:+m.elapsed.toFixed(1),dug:m.terrain.dirtHits,lowestAboveGround:+minY.toFixed(2)});
 assert(m.result,'hills match finishes');assert(minY>-0.3,'machines stay on top of the ground');m.dispose()}
setHillsEnabled(false);
// smooth ground: the drawn surface IS the physics surface, digging stays local and shallow
{const w=new R.World({x:0,y:-9.81,z:0}),h=new SmoothHillsTerrain(w,0);
 for(const x of [-8,-2,0,3,9])assert(Math.abs(h.at(x)-hillShape(x,0))<0.01,'smooth ground follows the map');
 const before=h.chunks.map(c=>c.handle),top0=h.at(-2);for(let i=0;i<300;i++)h.carve(-2);
 assert(h.at(-2)>=top0-0.8-1e-6,'holes stay shallow enough to drive out of');assert(h.at(-2)<top0-0.3,'digging makes a hole');
 const changed=h.chunks.filter((c,i)=>c.handle!==before[i]).length;assert(changed<=3,'only the dug chunks rebuilt');
 for(let x=-4;x<0;x+=0.12)assert(Math.abs(h.at(x+0.12)-h.at(x))<=Math.tan(27*Math.PI/180)*0.12+1e-4,'crater slopes stay gentle');
 h.tick(1/60);h.updateGeometry(0);h.dispose()}
console.log('PASS: flat arena physics unchanged, environment defs, wind/quality hooks, hills arena (symmetric, local chunk rebuilds, full match)');
