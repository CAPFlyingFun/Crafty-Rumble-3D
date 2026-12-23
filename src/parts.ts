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
import {BY_ID,CELL,partSize,ramPicks,cellRot,cellScale,type Cell,type CockpitId,type PartId} from './catalog';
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
 saw:{rays:[{from:[.2,0,0],length:.62},{from:[.2,.32,0],length:.5},{from:[.2,-.32,0],length:.5}]},
 // ── weapons: v0.1.11 household weapons (how each attacks lives in src/weapons/defs.ts) ──
 // pencil: a long, thin lance — rays run all the way to the graphite point at x 1.62
 pencil:{rays:[{from:[-.1,0,0],length:1.72},{from:[-.1,.1,0],length:1.5},{from:[-.1,-.1,0],length:1.5}]},
 // fork: one ray per prong (each prong lands its own hit)
 fork:{rays:[{from:[-.05,.3,0],length:.95},{from:[-.05,.1,0],length:.95},{from:[-.05,-.1,0],length:.95},{from:[-.05,-.3,0],length:.95}]},
 // whisk: the wire balloon, centre and edges
 whisk:{rays:[{from:[-.05,0,0],length:1.1},{from:[-.05,.22,0],length:.95},{from:[-.05,-.22,0],length:.95}]},
 // stapler: the jaw's front edge
 // lead v0.1.11: the jaw chomps DOWN and FORWARD, so it reaches past the rival's front wheels (was .88)
 stapler:{rays:[{from:[-.05,0,0],length:1.25},{from:[-.05,.24,0],length:1.2},{from:[-.05,-.26,0],length:1.2}]},
 // tape roller: the roll's front and the cutter teeth
 tape:{rays:[{from:[-.05,0,0],length:.92},{from:[-.05,.25,0],length:.78},{from:[-.05,-.25,0],length:.78}]},
 // flipper: low rays along the paddle (it scoops under the rival)
 flipper:{rays:[{from:[-.05,-.32,0],length:1},{from:[-.05,-.12,0],length:.9},{from:[-.05,.1,0],length:.78}]},
 // shooter / beam: ONE ray; its start is the muzzle where bands / the beam come out
 bander:{rays:[{from:[.74,0,0],length:.2}]},
 magnifier:{rays:[{from:[.62,0,0],length:.2}]}
 // ── end weapons ──
};

// ───────────── shared materials and shapes ─────────────
const mats=new Map<string,T.MeshStandardMaterial>();
function m(color:number,roughness=.75,metalness=0){const k=`${color},${roughness},${metalness}`;let x=mats.get(k);if(!x){x=new T.MeshStandardMaterial({color,roughness,metalness});mats.set(k,x)}return x}
const boxGeo=new T.BoxGeometry(1,1,1),cylGeo=new T.CylinderGeometry(1,1,1,20),coneGeo=new T.ConeGeometry(1,1,16);
// ── weapons: a few extra shared shapes for the household weapons ──
/** Ring (torus) of radius 1 with a thin tube; scaled per use. Six-sided cylinder for the pencil's hexagonal body. */
const torusGeo=new T.TorusGeometry(1,.09,6,24),hexGeo=new T.CylinderGeometry(1,1,1,6);
/** Magnifier lens: a see-through light-blue glass (one shared material). */
const glassMat=new T.MeshStandardMaterial({color:0xbfe8ff,roughness:.05,metalness:.1,transparent:true,opacity:.45,emissive:0x2a5a78,emissiveIntensity:.25});
/** Ring centred at (x,y,z) with radius r. `axis` is the direction the hole looks along. */
function ring(g:T.Object3D,x:number,y:number,z:number,r:number,color:number,axis:'x'|'y'|'z'='z',metal=.6){const mesh=new T.Mesh(torusGeo,m(color,.45,metal));mesh.position.set(x,y,z);mesh.scale.setScalar(r);if(axis==='x')mesh.rotation.y=Math.PI/2;if(axis==='y')mesh.rotation.x=Math.PI/2;g.add(mesh);return mesh}
// ── end weapons ──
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

// ───────────── v0.1.24 COCKPITS ─────────────
/*
 * Every cockpit is a HOLLOW shell you could sit in: thin walls (each wall is a thin box, so it has an
 * inside face too), real window openings and see-through glass (drawn from both sides). That way the
 * first-person camera, sitting at the cockpit's SEAT, sees exactly what the shape lets it see:
 *   Starter cockpit = a front window cut in the box   · Matchbox cab = one small slot
 *   Bottle-cap bubble = a clear dome all round        · Wedge windshield = an angled windshield
 *   Thimble pod = a narrow slit in solid steel        · Toy-plane canopy = a long clear canopy (best forward view)
 * Each model also carries an empty object named "seat" where a Commander can sit later (characters
 * never take damage). Collision shapes are built from these same models (collision.ts).
 */
/** Clear cockpit glass / bottle plastic, visible from inside AND outside. */
const cockpitGlass=new T.MeshStandardMaterial({color:0xcfeeff,roughness:.05,metalness:.05,transparent:true,opacity:.28,side:T.DoubleSide,depthWrite:false,emissive:0x16384a,emissiveIntensity:.15});
/** A metal/plastic material drawn from both sides (curved shells the camera can be inside of). */
function m2(color:number,roughness=.6,metalness=0){const k=`2s:${color},${roughness},${metalness}`;let x=mats.get(k);if(!x){x=new T.MeshStandardMaterial({color,roughness,metalness,side:T.DoubleSide});mats.set(k,x)}return x}
const sphereGeo=new T.SphereGeometry(1,24,12,0,Math.PI*2,0,Math.PI/2); // top half of a ball (domes)
/** The empty "seat" marker: where the driver's eyes are (first-person camera) and a Commander will sit. */
function seatMark(g:T.Object3D,id:PartId){const o=new T.Object3D();o.name='seat';o.position.set(...SEATS[id]!.at);g.add(o)}
/**
 * Where the driver sits in each cockpit, in cell units in the part's own space (machine forward = +x,
 * up = +y, the cell runs -0.5..0.5), plus a suggested camera field of view in degrees.
 * The CAMERAS code reads it through seatOf() / cellSeat(), or the model's "seat" object.
 */
export const SEATS:Partial<Record<PartId,{at:[number,number,number];fov:number}>>={
 core:{at:[.2,.1,0],fov:78},        // v0.1.25: close behind the front window (was deep in the box: the window looked tiny)
 matchbox:{at:[-.12,.14,0],fov:60}, // low in the tray, peeking out of the slot
 bubble:{at:[0,-.08,0],fov:100},    // in the middle of the dome: you see everything
 wedge:{at:[-.18,.1,0],fov:75},     // behind the sloped windshield, like a truck driver
 thimble:{at:[0,.13,0],fov:55},     // eyes right at the slit
 canopy:{at:[-.08,.06,0],fov:85},   // under the long canopy, looking down the nose
};
/** A cockpit's seat spec (undefined for parts that aren't cockpits). */
export const seatOf=(id:PartId)=>SEATS[id];
/** Thin wall pieces for a box-shaped cabin with a window cut in its front (+x) face. */
function cabin(g:T.Object3D,wall:number,t:number,win:{y0:number;y1:number;z:number},metal=0){
 const h=.48;
 box(g,0,-h+t/2,0,.96,t,.96,wall,metal);                     // floor
 box(g,0,h-t/2,0,.96,t,.96,wall,metal);                      // roof
 box(g,-h+t/2,0,0,t,.96,.96,wall,metal);                     // back wall
 for(const z of [-1,1])box(g,0,0,z*(h-t/2),.96,.96,t,wall,metal); // side walls
 const x=h-t/2;                                               // front wall, built around the window
 box(g,x,(-h+win.y0)/2,0,t,win.y0+h,.96,wall,metal);          // below the window
 box(g,x,(h+win.y1)/2,0,t,h-win.y1,.96,wall,metal);           // above it
 for(const z of [-1,1])box(g,x,(win.y0+win.y1)/2,z*(win.z+(h-win.z)/2),t,win.y1-win.y0,h-win.z,wall,metal); // posts
 const pane=new T.Mesh(boxGeo,cockpitGlass);pane.position.set(x,(win.y0+win.y1)/2,0);pane.scale.set(.012,win.y1-win.y0,win.z*2);g.add(pane);
}
const COCKPIT_BUILD:Record<'core'|CockpitId,(g:T.Group,c:number)=>void>={
 core:(g)=>{ // Starter cockpit: the old armoured box, now hollow with a front window
  cabin(g,0x2f3b3d,.07,{y0:-.04,y1:.3,z:.3},.5);
  for(const z of [-1,1])box(g,0,0,z*.487,.78,.78,.02,0x6f8478,.25,.7);  // green side panels
  box(g,0,.487,0,.78,.02,.78,0x6f8478,.25,.7);
  box(g,0,.5,0,.5,.03,.36,0x173b2c);box(g,0,.515,0,.42,.01,.28,0x7ff0b0); // glowing top screen
  bolts(g);seatMark(g,'core');
 },
 matchbox:(g,c)=>{ // Matchbox cab: a red cardboard sleeve over a tray; one small slot to see out of
  cabin(g,0x9c7d52,.04,{y0:.08,y1:.24,z:.22});
  for(const z of [-1,1]){box(g,0,0,z*.485,.9,.9,.01,c,0,.95);            // red printed sleeve
   box(g,0,.12,z*.49,.5,.32,.006,0xf3e2b0,0,.9);box(g,0,.12,z*.493,.38,.2,.004,0x2a4f9a,0,.9); // label
   box(g,0,-.33,z*.49,.86,.12,.006,0x5a3b22,0,1)}                         // striker strip
  box(g,0,.485,0,.9,.01,.9,c,0,.95);seatMark(g,'matchbox');
 },
 bubble:(g,c)=>{ // Bottle-cap bubble: a crimped metal cap ring with a clear bottle dome on top
  const capRing=new T.Mesh(cylGeo,m2(0xc0c6ca,.35,.75));capRing.position.y=-.33;capRing.scale.set(.48,.3,.48);g.add(capRing);
  for(let i=0;i<28;i++){const a=i*Math.PI/14;cyl(g,Math.cos(a)*.48,-.33,Math.sin(a)*.48,.025,.3,0xc0c6ca,'y',.75)} // crimp ridges
  cyl(g,0,-.47,0,.47,.03,0x3b4546,'y',.4);                                 // floor
  const dome=new T.Mesh(sphereGeo,cockpitGlass);dome.position.y=-.18;dome.scale.set(.47,.62,.47);g.add(dome);
  ring(g,0,-.18,0,.47,c,'y',.3);                                           // blue seam band
  box(g,-.12,-.3,0,.16,.22,.3,0x2e3436,.2,.8);                             // little seat
  seatMark(g,'bubble');
 },
 wedge:(g,c)=>{ // Wedge windshield: a tin truck cab with a sloped windshield; sit it on top of a block
  const t=.05,h=.48,body=0x2c3e50;
  box(g,0,-h+t/2,0,.96,t,.96,body,.5);                                     // floor
  box(g,-h+t/2,0,0,t,.96,.96,c,.55);                                       // back wall
  box(g,-.22,h-t/2,0,.54,t,.96,c,.55);                                     // short roof
  box(g,h-t/2,-.27,0,t,.42,.96,c,.55);                                     // front hood face
  box(g,.3,-.06,0,.36,t,.96,c,.55);                                        // hood top
  // side walls: a wedge outline with a side window, cut from flat tin
  const side=new T.Shape([new T.Vector2(-h,-h),new T.Vector2(h,-h),new T.Vector2(h,-.06),new T.Vector2(.12,-.06),new T.Vector2(.05,h),new T.Vector2(-h,h)]);
  side.holes.push(new T.Path([new T.Vector2(-.36,.0),new T.Vector2(-.02,.0),new T.Vector2(-.02,.34),new T.Vector2(-.36,.34)]));
  const sideGeo=new T.ExtrudeGeometry(side,{depth:t,bevelEnabled:false});
  for(const z of [-1,1]){const w=new T.Mesh(sideGeo,m(c,.45,.55));w.position.z=z>0?h-t:-h;g.add(w)}
  // the sloped windshield: from the roof edge (x .05, y .48) down to the hood (x .12, y -.06) … leaning forward
  const a0=new T.Vector2(.0,h),a1=new T.Vector2(.42,-.06),len=a0.distanceTo(a1),ang=Math.atan2(a1.y-a0.y,a1.x-a0.x);
  const glass=new T.Mesh(boxGeo,cockpitGlass);glass.position.set((a0.x+a1.x)/2,(a0.y+a1.y)/2,0);glass.scale.set(len,.015,.84);glass.rotation.z=ang;g.add(glass);
  for(const z of [-1,1]){const p=box(g,(a0.x+a1.x)/2,(a0.y+a1.y)/2,z*.44,len,.05,.08,body,.5);p.rotation.z=ang} // A-pillars
  for(const z of [-1,1])box(g,.47,-.2,z*.3,.02,.08,.14,0xffe9a8,.3,.3);   // headlights
  seatMark(g,'wedge');
 },
 thimble:(g,c)=>{ // Thimble pod: a solid steel thimble with a narrow slit to peek through
  const N=20,R=.44;
  for(let i=0;i<N;i++){const a=i*Math.PI*2/N,x=Math.cos(a)*R,z=Math.sin(a)*R,w=Math.PI*2*R/N*1.08,front=Math.abs(Math.atan2(z,x))<Math.PI*.24;
   const stave=(y0:number,y1:number)=>{const b=box(g,x,(y0+y1)/2,z,.06,y1-y0,w,c,.85,.35);b.rotation.y=-a;return b};
   if(front){stave(-.48,.08);stave(.18,.4)}else stave(-.48,.4);           // the slit: a gap in the front staves
   for(const y of [-.3,-.1,.28])if(!front||y<0)cyl(g,Math.cos(a)*(R+.03),y,Math.sin(a)*(R+.03),.035,.01,0x8d969c,'x',.8)} // dimples
  const dome=new T.Mesh(sphereGeo,m2(c,.35,.85));dome.position.y=.4;dome.scale.set(R+.03,.1,R+.03);g.add(dome);
  cyl(g,0,.4,0,R+.02,.02,c,'y',.85);cyl(g,0,-.47,0,R,.03,0x5a6268,'y',.6); // roof and floor discs
  ring(g,0,-.46,0,R+.02,0x9aa4a8,'y',.8);                                  // rolled rim
  seatMark(g,'thimble');
 },
 canopy:(g,c)=>{ // Toy-plane canopy: a yellow plastic fuselage with a long clear canopy and a little prop
  const body=new T.Mesh(cylGeo,m2(c,.45,.1));body.rotation.z=-Math.PI/2;body.scale.set(.42,.96,.42);body.position.y=-.2;g.add(body); // fuselage tube
  box(g,0,-.44,0,.96,.08,.8,c,.1,.5);                                      // flat belly (sits on blocks)
  box(g,0,-.04,0,.9,.03,.7,0x34383c,.2,.7);                                // cockpit floor / dash
  const dome=new T.Mesh(sphereGeo,cockpitGlass);dome.position.set(.02,-.02,0);dome.scale.set(.46,.42,.36);g.add(dome); // long clear canopy
  for(const x of [-.22,.12])ring(g,x,-.02,0,.36,0x34383c,'x',.3).scale.set(.36,.36,.36*1.2); // canopy hoops
  box(g,-.44,.16,0,.1,.32,.04,c,.1,.5);                                    // tail fin
  cyl(g,.49,-.2,0,.12,.06,0x34383c,'x',.4);                                // nose cap
  const prop=spinner(g,'prop','x',3);prop.position.set(.53,-.2,0);
  for(const k of [0,1])box(prop,0,0,0,.02,k?.5:.06,k?.06:.5,0x4a3a2a,0,.6);
  seatMark(g,'canopy');
 },
};
// ───────────── v0.1.24 ROTATION (Rotate tool) ─────────────
/**
 * A part's rotation as a quaternion: tilt (around Z, nose up/down) first, then yaw (around Y).
 * `face` = -1 for the rival (the whole part is turned 180° around Y on top).
 */
export function rotQuat(cell:Pick<Cell,'r'>,face=1){
 const {yaw,tilt}=cellRot(cell);
 const q=new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),yaw*Math.PI/2)
  .multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0,0,1),tilt*Math.PI/2));
 return face<0?new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),Math.PI).multiply(q):q;
}
/**
 * The driver's seat of a cockpit cell, on the machine (chassis space, physics units): where the eyes
 * are, which way they look (+x of the cockpit, after its rotation) and which way is up.
 * Follows the cell's spot, size and rotation. undefined for parts that aren't cockpits.
 */
export function cellSeat(cell:Cell,face=1){
 const s=SEATS[cell.id];if(!s)return undefined;
 const q=rotQuat(cell,face),k=cellScale(cell);
 const pos=new T.Vector3(...s.at).multiplyScalar(k).applyQuaternion(q).add(new T.Vector3(cell.x*face,cell.y,cell.z)).multiplyScalar(CELL);
 return {pos,forward:new T.Vector3(1,0,0).applyQuaternion(q),up:new T.Vector3(0,1,0).applyQuaternion(q),fov:s.fov};
}

// ───────────── the parts ─────────────
const BUILD:Record<PartId,(g:T.Group,c:number)=>void>={
 ...HOUSEHOLD_BUILD, // ── parts: household models (household.ts) ──
 ...COCKPIT_BUILD, // v0.1.24: the six cockpits (built below, before BUILD)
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
 track:(g,c)=>{ // mini tank track: a belt loop around three road wheels and two small top rollers
  // v0.1.30: it reaches 0.62 down, like the other wheels. (It used to stop at 0.33, above the bottom of a block, so
  // the machine slid along on its cockpit while the tracks spun in the air.)
  const rubber=0x2b312e;
  box(g,0,-.36,0,.8,.46,.42,rubber);box(g,0,-.02,0,.5,.66,.42,rubber);
  for(const x of [-.36,.36])cyl(g,x,-.36,0,.23,.42,rubber,'z');
  for(const x of [-.2,.2])cyl(g,x,.12,0,.2,.42,rubber,'z');
  for(const k of [-1,1]){const side=box(g,k*.33,-.12,0,.3,.5,.42,rubber);side.rotation.z=k*.34} // the belt slopes up to the top rollers
  for(const x of [-.36,0,.36])for(const z of [-.22,.22])cyl(g,x,-.36,z,.17,.03,c,'z',.6);
  for(const x of [-.2,.2])for(const z of [-.22,.22])cyl(g,x,.12,z,.12,.03,c,'z',.6);
  for(let i=0;i<7;i++)box(g,-.36+i*.12,-.6,0,.06,.04,.46,0x6a756c); // cleats on the ground
  for(let i=0;i<4;i++)box(g,-.18+i*.12,.33,0,.06,.04,.46,0x6a756c); // and over the top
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
 ram:(g)=>{ // toothpick ram: wooden mount with sharp toothpicks sticking forward (one per upgrade level)
  mountPlate(g);box(g,-.22,0,0,.34,.62,.72,0xba8652,0,.85);
  // each toothpick = a shaft + a sharp cone tip; the slots fill from the middle outward
  for(const [y,z] of PICK_SLOTS.slice(0,buildPicks)){cyl(g,.18,y,z,.05,.5,0xe9d3a6,'x');cyl(g,.58,y,z,.05,.3,0xe9d3a6,'x',0,true)}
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
 // ── weapons: v0.1.11 household weapons ──
 pencil:(g,c)=>{ // pencil lance: yellow hexagonal pencil with a sharpened wood tip and graphite point
  mountPlate(g);box(g,-.24,0,0,.3,.42,.42,0x8a6a3a,0,.85);                // wooden clamp block
  const body=new T.Mesh(hexGeo,m(c,.6));body.position.set(.48,0,0);body.scale.set(.13,1.3,.13);body.rotation.z=-Math.PI/2;g.add(body);
  for(const x of [-.1,.06])cyl(g,x,0,0,.145,.06,0xb9c2c4,'x',.8);        // metal clamp bands
  cyl(g,1.26,0,0,.13,.28,0xe8c99a,'x',0,true);                            // sharpened wood
  cyl(g,1.5,0,0,.05,.22,0x2f3336,'x',.4,true);                            // graphite point
  box(g,.5,.131,0,1.1,.012,.03,0x2a2a2a);                                  // printed stripe
 },
 fork:(g,c)=>{ // fork prongs: a big steel fork head, four prongs stacked so the camera sees them all
  mountPlate(g);box(g,-.24,0,0,.3,.5,.5,0x5b6668,.5,.6);                  // clamp
  box(g,.02,0,0,.3,.78,.14,c,.85,.3);                                      // fork neck / palm
  for(const y of [-.3,-.1,.1,.3]){cyl(g,.42,y,0,.045,.55,c,'x',.85);cyl(g,.79,y,0,.045,.18,c,'x',.85,true)} // prongs + points
 },
 whisk:(g,c)=>{ // egg-beater whisk: crank housing + a spinning balloon of steel loops
  mountPlate(g);box(g,-.26,0,0,.32,.56,.6,0xc0563f,.2,.6);                 // red crank housing
  cyl(g,-.02,0,0,.07,.24,0x8d989b,'x',.8);
  const rotor=new T.Group();rotor.name='rotor';rotor.position.x=.5;g.add(rotor);
  for(let i=0;i<4;i++){const loop=ring(rotor,0,0,0,.36,c,'y',.85);loop.rotation.set(0,0,0);loop.rotation.x=i*Math.PI/4;loop.scale.set(.42,.32,.32)} // wire loops round the spin axis
  cyl(rotor,0,0,0,.035,.84,0x9aa4a8,'x',.8);                              // spine
 },
 stapler:(g,c)=>{ // stapler smasher: a desk stapler whose top jaw chomps down (the 'arm' swings on each hit)
  mountPlate(g);box(g,.3,-.36,0,1.36,.14,.52,0x2a2f33,.4,.5);             // black base plate, as long as the jaw
  box(g,.9,-.27,0,.2,.04,.3,0x9aa4a8,.85,.3);                              // steel anvil under the jaw
  cyl(g,-.3,-.08,0,.1,.56,0x8d989b,'z',.8);                               // hinge pin
  const arm=new T.Group();arm.name='arm';arm.position.set(-.3,-.08,0);g.add(arm); // pivot = the hinge
  box(arm,.48,.24,0,1.02,.26,.5,c,.3,.45);                                 // blue top
  box(arm,.48,.39,0,.9,.06,.4,0x5d8fd6,.3,.4);                             // shiny top strip
  box(arm,.95,.08,0,.12,.2,.5,0xb9c2c4,.85,.3);                            // steel jaw lip
 },
 tape:(g,c)=>{ // tape roller: a dispenser holding a fat roll of sticky tape, with a toothed cutter
  mountPlate(g);box(g,-.1,-.3,0,.7,.22,.5,0x4a4f72,.2,.6);                 // dispenser shell
  const rotor=new T.Group();rotor.name='rotor';rotor.position.set(.28,.06,0);g.add(rotor);
  cyl(rotor,0,0,0,.4,.36,c,'z',.05);                                       // the tape roll
  cyl(rotor,0,0,0,.2,.38,0xa3895d,'z');                                    // cardboard core
  cyl(rotor,0,0,0,.12,.4,0x4a4f72,'z',.3);                                 // hub
  box(g,.62,-.18,0,.12,.14,.5,0x9aa4a8,.85,.3);                            // cutter
  for(let i=0;i<6;i++)box(g,.7,-.12,-.2+i*.08,.06,.06,.03,0xdfe5e8,.9,.3);
 },
 flipper:(g,c)=>{ // spring flipper: a spatula paddle on a coil spring; the 'arm' snaps up on each hit
  mountPlate(g);box(g,-.1,-.38,0,.72,.14,.6,0x50585a,.5,.5);              // base
  for(let i=0;i<4;i++)ring(g,.08,-.27+i*.07,0,.13,0xd0d6d8,'y',.9);        // coil spring
  const arm=new T.Group();arm.name='arm';arm.position.set(-.32,-.3,0);g.add(arm); // pivot at the back
  box(arm,.66,0,0,1.15,.05,.6,c,.35,.45);                                  // green spatula blade
  box(arm,1.22,-.02,0,.08,.04,.6,0xdce8d0,.4,.4);                          // thin front lip
  for(const z of [-.15,0,.15])box(arm,.75,.03,z,.4,.012,.05,0x3e6b2c);     // slots
 },
 bander:(g,c)=>{ // rubber-band shooter: a clothespin-style stock with a Y fork and a stretched band
  mountPlate(g);box(g,.1,-.05,0,.9,.16,.2,0xc79b62,0,.8);                 // wooden stock
  box(g,-.06,-.22,0,.16,.3,.18,0xa57c4a,0,.8);                             // grip / trigger
  for(const y of [-.22,.22])box(g,.62,y,0,.12,.32,.12,0xc79b62,0,.8);      // Y fork arms
  box(g,.7,.24,0,.06,.04,.12,c);box(g,.7,-.24,0,.06,.04,.12,c);            // band loops on the tips
  box(g,.4,0,0,.62,.035,.04,c);                                            // stretched band
  ring(g,.74,0,0,.1,c,'x',0);                                               // loaded band at the muzzle
 },
 magnifier:(g,c)=>{ // magnifier heat beam: a handle and a big glass lens facing forward
  mountPlate(g);box(g,-.24,0,0,.3,.36,.36,0x2d3436,.3,.6);
  cyl(g,.06,0,0,.09,.4,0x2d3436,'x',.3);                                   // handle
  // the lens head is turned 45° toward the camera so you can see it's a magnifying glass, not a stick
  const head=new T.Group();head.position.set(.5,0,0);head.rotation.y=-Math.PI/4;g.add(head);
  ring(head,0,0,0,.4,0x2d3436,'x',.4);                                     // black rim
  const lens=new T.Mesh(cylGeo,glassMat);lens.scale.set(.37,.05,.37);lens.rotation.z=-Math.PI/2;head.add(lens);
  cyl(head,0,0,0,.06,.08,c,'x',.2);                                        // bright focus glint
 },
 // ── end weapons ──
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
// ── v0.1.21: parts that look different per upgrade level (the toothpick ram grows a pick per level) ──
/**
 * Where each toothpick sits on the ram's mount face (y up, z sideways), in fill order: 1 pick in the
 * middle, then a plus, then the corners, then two more. 10 slots = the max (MAX_PICKS in catalog.ts).
 */
export const PICK_SLOTS:readonly (readonly [number,number])[]=[
 [0,0],[.2,0],[-.2,0],[0,.28],[0,-.28],[.2,.28],[-.2,-.28],[.2,-.28],[-.2,.28],[0,.14]];
/** Picks for the ram model being built right now (set by createPart just before BUILD.ram runs). */
let buildPicks=5;
/**
 * The upgrade level the Workshop/Home views draw a part at (main.ts points this at the save).
 * Battles pass each machine's own levels to createPart instead.
 */
export const partLevels={get:(_id:PartId)=>1};
/** The look variant of a part at a level: only the ram changes (its pick count); others have one look. */
export const lookOf=(id:PartId,level?:number)=>id==='ram'?ramPicks(level??partLevels.get(id)):0;
/** Template cache key for a part's look ("ram:3" = a ram with 3 picks). */
export const lookKey=(id:PartId,level?:number)=>id==='ram'?`ram:${lookOf(id,level)}`:id;
/** Build a part's 3D model. `level` changes the look of parts that grow with upgrades (the ram). */
export function createPart(id:PartId,level?:number):T.Group{
 return partTemplate(lookKey(id,level),()=>{buildPicks=lookOf(id,level)||5;const g=new T.Group();g.name=id;BUILD[id](g,BY_ID[id].color);g.scale.set(...partSize(id)).multiplyScalar(CELL);return g}); // v0.1.27: + the object's real size
}
export function clearPartCaches(){clearPartKit();boxGeo.dispose();torusGeo.dispose();hexGeo.dispose();cylGeo.dispose();coneGeo.dispose();for(const x of mats.values())x.dispose();mats.clear()}
// ── end parts ──
