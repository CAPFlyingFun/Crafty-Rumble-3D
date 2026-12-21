// v0.1.21 ANT FARM: whatever way the battle camera pulls back, the bottom of the screen is soil, never sky.
// Joshua: "when the camera pans back it doesn't keep showing ground but sky… treat the battle ground like an ant farm".
import assert from 'node:assert/strict';
import * as R from '@dimforge/rapier3d-compat';
import * as T from 'three';
import {Terrain,ARENA_HALF,SOIL_FLOOR,HALF} from '../src/terrain';
import {SmoothHillsTerrain} from '../src/environment/smoothHills';
import {HillsTerrain,HILL_MAPS} from '../src/environment/hills';
await R.init();

// 1. The lowest point the battle camera can ever show on the front of the ground (z = 2).
//    Same camera as view.ts: orthographic, at (x, y + 3, 12) looking at (x, y − 0.5, 0), half-height
//    max(2, (gap + 5.2) / (2 × aspect)), y ≥ 0.8. Worst case: machines at the two end walls, on a
//    squarish screen (aspect 1.3, like an iPad in landscape; phones are wider, so they see less).
{const gap=2*ARENA_HALF,aspect=1.3,half=Math.max(2,(gap+5.2)/(2*aspect)),y=0.8;
 const th=Math.atan2(3.5,12),up={y:Math.cos(th),z:-Math.sin(th)};
 const P={y:y+3-half*up.y,z:12-half*up.z};              // the bottom edge of the screen
 const t=(P.z-2)/Math.cos(th),lowest=P.y-Math.sin(th)*t;  // follow the view ray to the soil face
 assert(lowest>SOIL_FLOOR+10,`soil goes far below the lowest point the camera shows (${lowest.toFixed(1)})`);
 // sideways: the camera's right edge is the midpoint + (gap + 5.2)/2 = the far machine + 2.6 at most
 // (whenever the zoom isn't at its closest), so it never sees past the ground's end at HALF
 assert(ARENA_HALF+2.6<HALF,'ground is wide enough');}

// 2. Every arena's soil really reaches that deep, along the whole ground.
const deepest=(t:Terrain)=>{t.group.updateMatrixWorld(true);const b=new T.Box3().setFromObject(t.group);return b};
{const w=new R.World({x:0,y:-9.81,z:0}),t=new Terrain(w),b=deepest(t);
 assert(b.min.y<=SOIL_FLOOR+0.01,'flat arena soil reaches the floor');assert(b.min.x<=-HALF&&b.max.x>=HALF);
 assert(t.group.getObjectByName('ant-farm-glass'),'flat arena has the ant-farm glass');t.dispose()}
for(let map=0;map<HILL_MAPS.length;map++){
 const w=new R.World({x:0,y:-9.81,z:0}),t=new SmoothHillsTerrain(w,map),b=deepest(t);
 assert(b.min.y<=SOIL_FLOOR+0.01,HILL_MAPS[map].name+': smooth hills soil reaches the floor');
 assert(t.group.getObjectByName('ant-farm-glass'),'smooth hills have the ant-farm glass');t.dispose()}
{const w=new R.World({x:0,y:-9.81,z:0}),t=new HillsTerrain(w,0),b=deepest(t);
 assert(b.min.y<=SOIL_FLOOR+0.01,'block hills soil reaches the floor');t.dispose()}

// 3. It's only a look: the deep soil and the glass add no physics (same colliders as before).
{const w=new R.World({x:0,y:-9.81,z:0}),t=new Terrain(w);assert.equal(t.bodies.length,3,'flat: floor + two walls, nothing new');t.dispose()}
console.log('PASS antfarm');
