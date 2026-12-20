/*
 * Crafty Rumble 3D — procedural part models (v0.1.5 rebuild).
 *
 * Every part is built in "cell units": its grid cell runs from -0.5 to +0.5 on each axis.
 * The whole model is then scaled by CELL to physics size.
 *
 * Rules every part follows so machines look bolted together, not floating:
 *  - Blocks fill their cell (0.96 wide), so neighbours touch face to face.
 *  - Open parts (stick frame, battery cradle, axle) still reach every face with a frame,
 *    end plate or rod.
 *  - Wheels are centred exactly on their axle (the model's origin), so they spin in place.
 *    A short axle stub runs through the cell so a wheel visibly connects to its neighbour.
 *  - Tools face +x (forward). Their mount plate sits on the -x face and the business end
 *    sticks out past the cell, where the damage rays start.
 *
 * Besides the model, each part can declare:
 *  - WHEELS[id]: wheel radius and half width, used for its round collision cylinder.
 *  - TOOLS[id]:  damage rays (start point, length), used to find what the tool really hits.
 * Collision shapes for everything else are built from these same models (see collision.ts),
 * so the look, the physics and the damage all come from one place.
 */
import * as T from 'three';
import {BY_ID,CELL,type PartId} from './catalog';
// ── parts: household models, shared model toolkit (merging, animations) ──
import {HOUSEHOLD_BUILD,HOUSEHOLD_WHEELS} from './household';
import {partTemplate,clearPartKit,spinner,ledMat} from './partkit';
// ── end parts ──

// ───────────── part extras: wheels and tools ─────────────
/** Wheel size in cell units. The axle is the model's origin and points along z (sideways). */
export const WHEELS:Partial<Record<PartId,{radius:number;halfWidth:number}>>={
 cap:{radius:.6,halfWidth:.16},
 tire:{radius:.64,halfWidth:.22},
 // ── parts: household wheels (button, spool, small/large tire, jar lid) ──
 ...HOUSEHOLD_WHEELS
 // ── end parts ──
};
/**
 * Tool damage rays in cell units, for a machine facing +x.
 * Each ray starts at `from` and runs forward `length`. Only what a ray actually touches takes damage.
 */
export const TOOLS:Partial<Record<PartId,{rays:{from:[number,number,number];length:number}[]}>>={
 // ram: one ray per toothpick, ending right at its sharp tip (x .73) — no hits from thin air
 ram:{rays:[{from:[-.05,0,0],length:.8},{from:[-.05,.2,0],length:.8},{from:[-.05,-.2,0],length:.8},{from:[-.05,0,.28],length:.8},{from:[-.05,0,-.28],length:.8}]},
 // drill: the centre ray reaches the tip; the side rays stop where the cone is still that wide
 drill:{rays:[{from:[-.1,0,0],length:1.04},{from:[-.1,.22,0],length:.45},{from:[-.1,-.22,0],length:.45}]},
 saw:{rays:[{from:[.2,0,0],length:.62},{from:[.2,.32,0],length:.5},{from:[.2,-.32,0],length:.5}]}
};

// ───────────── shared materials and shapes ─────────────
const mats=new Map<string,T.MeshStandardMaterial>();
function m(color:number,roughness=.75,metalness=0){const k=`${color},${roughness},${metalness}`;let x=mats.get(k);if(!x){x=new T.MeshStandardMaterial({color,roughness,metalness});mats.set(k,x)}return x}
const boxGeo=new T.BoxGeometry(1,1,1),cylGeo=new T.CylinderGeometry(1,1,1,20),coneGeo=new T.ConeGeometry(1,1,16);
/** Box centred at (x,y,z) with size (w,h,d). */
function box(g:T.Object3D,x:number,y:number,z:number,w:number,h:number,d:number,color:number,metal=0,rough=.75){const mesh=new T.Mesh(boxGeo,m(color,rough,metal));mesh.position.set(x,y,z);mesh.scale.set(w,h,d);g.add(mesh);return mesh}
/** Cylinder (or cone) centred at (x,y,z), radius r, length len, lying along `axis`. A cone points toward +axis. */
function cyl(g:T.Object3D,x:number,y:number,z:number,r:number,len:number,color:number,axis:'x'|'y'|'z'='y',metal=0,cone=false){const mesh=new T.Mesh(cone?coneGeo:cylGeo,m(color,.55,metal));mesh.position.set(x,y,z);mesh.scale.set(r,len,r);if(axis==='z')mesh.rotation.x=Math.PI/2;if(axis==='x')mesh.rotation.z=-Math.PI/2;g.add(mesh);return mesh}
/**
 * The Craft Clash–style block: a dark frame that fills the cell, with a raised coloured
 * panel on each of its six faces. `faces` can skip panels (e.g. where something else is drawn).
 */
function framedBlock(g:T.Object3D,panel:number,frame:number,metal=.2,skip:string[]=[]){
 box(g,0,0,0,.96,.96,.96,frame,metal,.6);
 const p=.78,t=.02,o=.48+t/2;
 const faces:[string,number,number,number,number,number,number][]=[['px',o,0,0,t,p,p],['nx',-o,0,0,t,p,p],['py',0,o,0,p,t,p],['ny',0,-o,0,p,t,p],['pz',0,0,o,p,p,t],['nz',0,0,-o,p,p,t]];
 for(const [k,x,y,z,w,h,d] of faces)if(!skip.includes(k))box(g,x,y,z,w,h,d,panel,metal*.5,.7);
}
/** Four corner bolts on the +z and -z faces, for metal blocks. */
function bolts(g:T.Object3D,color=0x2b3436){for(const z of [-.5,.5])for(const x of [-.36,.36])for(const y of [-.36,.36])cyl(g,x,y,z,.05,.03,color,'z',.8)}
/** Mount plate on the -x face: what a tool bolts onto. Touches the neighbour behind it. */
function mountPlate(g:T.Object3D,color=0x4b5759){box(g,-.44,0,0,.1,.9,.9,color,.5,.5);bolts2(g)}
function bolts2(g:T.Object3D){for(const y of [-.34,.34])for(const z of [-.34,.34])cyl(g,-.38,y,z,.05,.04,0x2b3436,'x',.8)}
/** Axle stub through the whole cell along z, so a wheel meets the block beside it. */
function axleStub(g:T.Object3D){cyl(g,0,0,0,.08,1,0x8d989b,'z',.8)}
// tiny repeatable "random" for surface details
const rnd=(n:number)=>{const x=Math.sin(n*127.1+311.7)*43758.5453;return x-Math.floor(x)};

// ───────────── the parts ─────────────
const BUILD:Record<PartId,(g:T.Group,c:number)=>void>={
 ...HOUSEHOLD_BUILD, // ── parts: household models (household.ts) ──
 core:(g)=>{ // the heart: dark armoured box with a glowing screen
  framedBlock(g,0x6f8478,0x2f3b3d,.5);bolts(g);
  box(g,0,.49,0,.5,.03,.36,0x173b2c);box(g,0,.505,0,.42,.01,.28,0x7ff0b0); // top screen
  box(g,.49,.1,0,.03,.3,.5,0x173b2c);box(g,.505,.1,0,.01,.22,.42,0x7ff0b0); // front screen
 },
 sugar:(g,c)=>{ // sugar cube: plain white with sparkling grains on every face
  box(g,0,0,0,.96,.96,.96,c,0,.9);
  for(let i=0;i<60;i++){const f=i%6,a=rnd(i)-.5,b=rnd(i+99)-.5,s=.03+rnd(i+7)*.04,o=.485,col=i%3?0xffffff:0xe7dcc0;
   if(f===0)box(g,o,a*.86,b*.86,.01,s,s,col);else if(f===1)box(g,-o,a*.86,b*.86,.01,s,s,col);else if(f===2)box(g,a*.86,o,b*.86,s,.01,s,col);
   else if(f===3)box(g,a*.86,-o,b*.86,s,.01,s,col);else if(f===4)box(g,a*.86,b*.86,o,s,s,.01,col);else box(g,a*.86,b*.86,-o,s,s,.01,col)}
 },
 wood:(g,c)=>{ // wood block: grain lines on the sides and top
  box(g,0,0,0,.96,.96,.96,c,0,.85);
  for(let i=0;i<6;i++){const y=-.36+i*.145;box(g,0,y,.485,.9,.014,.01,0x7a4a22);box(g,0,y,-.485,.9,.014,.01,0x7a4a22)}
  for(let i=0;i<6;i++)box(g,0,.485,-.36+i*.145,.9,.01,.014,0x7a4a22);
  cyl(g,.2,.1,.486,.07,.01,0x6b3f1c,'z');
 },
 cardboard:(g,c)=>{ // cardboard box: corrugation lines and a packing-tape strip
  box(g,0,0,0,.96,.96,.96,c,0,.95);
  for(let i=0;i<9;i++){const x=-.4+i*.1;box(g,x,0,.485,.018,.9,.01,0x9c7d52);box(g,x,0,-.485,.018,.9,.01,0x9c7d52)}
  box(g,0,.487,0,.96,.01,.2,0xe3cf9e);box(g,.487,.2,0,.01,.56,.2,0xe3cf9e);box(g,-.487,.2,0,.01,.56,.2,0xe3cf9e);
 },
 stick:(g,c)=>{ // craft-stick frame: sticks along all 12 edges plus a cross brace on each side
  const s=.12,e=.42,L=.96;
  for(const a of [-e,e])for(const b of [-e,e]){box(g,0,a,b,L,s,s,c);box(g,a,0,b,s,L,s,c);box(g,a,b,0,s,s,L,c)}
  for(const z of [-e,e]){const d1=box(g,0,0,z,1.12,.1,.05,0xe6bd84);d1.rotation.z=Math.PI/4;const d2=box(g,0,0,z,1.12,.1,.05,0xe6bd84);d2.rotation.z=-Math.PI/4}
 },
 cap:(g,c)=>{ // bottle-cap wheel: a flat metal cap with a fine crimped (fluted) skirt, printed top facing out
  axleStub(g);const w=WHEELS.cap!.halfWidth*2;
  cyl(g,0,0,0,.555,w,c,'z',.55);                                     // the cap's metal skirt
  for(let i=0;i<36;i++){const a=i*Math.PI/18;cyl(g,Math.cos(a)*.553,Math.sin(a)*.553,0,.026,w*.96,c,'z',.55)} // fine crimp ridges in the same metal, not gear teeth
  for(const z of [-1,1]){const f=z*(w/2+.006);
   cyl(g,0,0,f,.5,.012,0xe8e2d4,'z',.75);                             // shiny flat top
   cyl(g,0,0,f+z*.004,.4,.008,c,'z',.4);                               // printed colour disc
   cyl(g,0,0,f+z*.008,.26,.006,0xf6efe0,'z',.3);                       // light logo circle
   for(let k=0;k<5;k++){const a=k*Math.PI*2/5+Math.PI/2,st=box(g,Math.cos(a)*.13,Math.sin(a)*.13,f+z*.011,.06,.16,.004,c,.3);st.rotation.z=a+Math.PI/2} // tiny star print
   cyl(g,0,0,f+z*.013,.06,.006,0x8d989b,'z',.8)}                       // axle cap
 },
 tire:(g,c)=>{ // rubber tire with tread and a metal hub, centred on its axle
  axleStub(g);
  cyl(g,0,0,0,.58,WHEELS.tire!.halfWidth*2,c,'z');
  for(let i=0;i<18;i++){const a=i*Math.PI/9,t=box(g,Math.cos(a)*.6,Math.sin(a)*.6,0,.09,.12,.44,0x1d2221);t.rotation.z=a}
  for(const z of [-.225,.225])cyl(g,0,0,z,.3,.02,0xa3aba5,'z',.7);
  for(const z of [-.235,.235])cyl(g,0,0,z,.1,.02,0x5b6462,'z',.8);
 },
 track:(g,c)=>{ // mini tank track: a belt loop around three rollers
  box(g,0,0,0,.7,.6,.42,0x2b312e);
  for(const x of [-.35,.35])cyl(g,x,0,0,.3,.42,0x2b312e,'z');
  for(const x of [-.32,0,.32])for(const z of [-.22,.22])cyl(g,x,0,z,.2,.03,c,'z',.6);
  for(let i=0;i<8;i++){const x=-.42+i*.12;box(g,x,.31,0,.06,.04,.46,0x6a756c);box(g,x,-.31,0,.06,.04,.46,0x6a756c)}
  axleStub(g);
 },
 battery:(g,c)=>{ // toy battery held between two full-size end plates
  for(const x of [-.44,.44])box(g,x,0,0,.08,.96,.96,0x3a4744,.4,.6);
  box(g,0,-.42,0,.8,.1,.5,0x3a4744,.4,.6);
  cyl(g,-.02,.04,0,.33,.72,c,'x',.2);cyl(g,.22,.04,0,.335,.12,0xe1c68b,'x',.2);cyl(g,.39,.04,0,.14,.08,0xccc9b5,'x',.7);
  {const led=new T.Mesh(cylGeo,ledMat(0x6cff9a));led.scale.set(.05,.04,.05);led.rotation.z=-Math.PI/2;led.position.set(-.46,.36,.3);g.add(led)} // ── parts: charge LED (pulses) ──
 },
 motor:(g,c)=>{ // toy motor in a vented metal housing, shaft out of the side
  framedBlock(g,c,0x4d5859,.6,['pz']);bolts(g);
  box(g,0,0,.49,.78,.78,.02,0x3b4546,.6);
  for(let i=0;i<5;i++)box(g,-.24+i*.12,.15,.5,.05,.34,.02,0x1e2526);
  cyl(g,0,-.22,.5,.09,.06,0xc9d2d4,'z',.9);
  // ── parts: a little pinion gear on the shaft that turns (partkit.ts animates it) ──
  const pin=spinner(g,'motor-gear','z',1.5);pin.position.set(0,-.22,.53);
  cyl(pin,0,0,0,.13,.03,0xd5a54a,'z',.85);for(let i=0;i<8;i++){const a=i*Math.PI/4,t=box(pin,Math.cos(a)*.15,Math.sin(a)*.15,0,.05,.05,.03,0xd5a54a,.85);t.rotation.z=a}
  // ── end parts ──
 },
 can:(g,c)=>{ // soda-can armour: crushed can plates riveted to a block
  framedBlock(g,c,0x7b8b93,.7);
  for(const z of [-.5,.5]){for(let i=0;i<4;i++)box(g,-.3+i*.2,0,z,.03,.74,.015,0xdbe3e6,.8);box(g,0,.3,z,.6,.12,.02,0x4f86a6,.3)}
  bolts(g,0x5b6a70);
 },
 ram:(g)=>{ // toothpick ram: wooden mount with sharp toothpicks sticking forward
  mountPlate(g);box(g,-.22,0,0,.34,.62,.72,0xba8652,0,.85);
  for(const [y,z] of [[.2,0],[-.2,0],[0,.28],[0,-.28],[0,0]] as const){cyl(g,.18,y,z,.05,.5,0xe9d3a6,'x');cyl(g,.58,y,z,.05,.3,0xe9d3a6,'x',0,true)}
 },
 drill:(g,c)=>{ // twist drill: a motor box and a spinning spiral bit
  mountPlate(g);box(g,-.27,0,0,.34,.64,.7,0x576a6b,.4,.6);
  const rotor=new T.Group();rotor.name='rotor';g.add(rotor);
  cyl(rotor,.4,0,0,.36,1,c,'x',.6,true);
  for(let i=0;i<20;i++){const x=-.05+i*.045,a=i*.7,r=.34*(1-(i/22));const q=box(rotor,x,Math.cos(a)*r,Math.sin(a)*r,.08,.07,.09,0xf3ca87,.55);q.rotation.x=a}
 },
 saw:(g,c)=>{ // rotary blade on an arm
  mountPlate(g);box(g,-.2,0,0,.4,.22,.3,0x6b7d7e,.4,.6);
  const rotor=new T.Group();rotor.name='rotor';rotor.position.x=.2;g.add(rotor);
  cyl(rotor,0,0,0,.5,.08,c,'z',.75);cyl(rotor,0,0,0,.12,.12,0x4b5759,'z',.6);
  for(let i=0;i<18;i++){const a=i*Math.PI/9,t=box(rotor,Math.cos(a)*.52,Math.sin(a)*.52,0,.12,.09,.07,0xe4e7df,.75);t.rotation.z=a+Math.PI/4}
 },
 gear:(g,c)=>{ // brass gear set into a block
  framedBlock(g,0x8a6a3a,0x5a4a32,.5,['pz','nz']);
  for(const z of [-.49,.49]){cyl(g,0,0,z,.32,.04,c,'z',.7);for(let i=0;i<12;i++){const a=i*Math.PI/6,t=box(g,Math.cos(a)*.36,Math.sin(a)*.36,z,.12,.1,.04,c,.7);t.rotation.z=a}cyl(g,0,0,z,.08,.06,0x3a3328,'z',.8)}
 },
 axle:(g,c)=>{ // mini axle: a cross plate that reaches the x/y faces, rod through the z faces
  box(g,0,0,0,.96,.96,.1,0x586365,.6,.5);
  cyl(g,0,0,0,.1,1,c,'z',.8);for(const z of [-.42,.42])cyl(g,0,0,z,.22,.08,0x586365,'z',.7);
  for(const [x,y] of [[-.36,-.36],[.36,-.36],[-.36,.36],[.36,.36]])cyl(g,x,y,.06,.04,.04,0x2b3436,'z',.8);
 }
};

/** Builds a part's model at physics size (scaled by CELL), with shadows on. */
// ── parts: each part type is built once, merged per material (far fewer draw calls) and then cloned (partkit.ts) ──
export function createPart(id:PartId):T.Group{
 return partTemplate(id,()=>{const g=new T.Group();g.name=id;BUILD[id](g,BY_ID[id].color);g.scale.setScalar(CELL);return g});
}
export function clearPartCaches(){clearPartKit();boxGeo.dispose();cylGeo.dispose();coneGeo.dispose();for(const x of mats.values())x.dispose();mats.clear()}
// ── end parts ──
