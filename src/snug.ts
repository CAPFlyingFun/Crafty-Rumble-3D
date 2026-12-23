/**
 * Real sizes and snug fitting (v0.1.27).
 *
 * Joshua: "I don't believe a sugar cube is the same size as a wooden block." It isn't: a sugar cube is about
 * 1.6 cm, a toy wood block about 3 cm. One grid cell = that 3 cm wood block, and PART_SIZE (catalog.ts) says
 * how much of the cell the other loose objects really fill.
 *
 * A part smaller than its cell would float in the middle of it, so this file does two things for a machine:
 *  1. SNUG: the part slides over until it touches its neighbour (when it has one on just one side).
 *  2. PEGS: wherever two neighbours still don't touch, a short toothpick peg joins them, like a real
 *     kitchen-table build. (Looks only: the joint's strength still comes from the two parts' materials.)
 * Parts shrunk with the Size tool get the same treatment.
 */
import * as T from 'three';
import {CELL,cellScale,isCockpit,wheel,type Cell} from './catalog';
import {createPart,lookKey,rotQuat,WHEELS} from './parts';

type V3=[number,number,number];
/** The space a part really fills around its own centre, in cell units. */
interface Extent{lo:V3;hi:V3}
/** Gaps smaller than this (cells) are just the seam between two blocks: leave them alone. */
const SEAM=.06;
const PEG_R=.055,PEG_SINK=.1;   // peg thickness, and how far it goes into each part (cells)

const boxes=new Map<string,T.Box3>();
function modelBox(id:Cell['id']):T.Box3{
 const key=lookKey(id);let b=boxes.get(key);
 if(!b){b=new T.Box3().setFromObject(createPart(id));b.min.divideScalar(CELL);b.max.divideScalar(CELL);boxes.set(key,b)}
 return b}
/** `face` −1 = the rival's machine: its models are turned to face the other way, but its cells are only mirrored in x. */
function extentOf(c:Cell,face:number):Extent{
 const b=modelBox(c.id).clone(),s=cellScale(c);
 b.applyMatrix4(new T.Matrix4().compose(new T.Vector3(),rotQuat(c),new T.Vector3(s,s,s)));
 const e:Extent={lo:[b.min.x,b.min.y,b.min.z],hi:[b.max.x,b.max.y,b.max.z]};
 if(face<0)[e.lo[2],e.hi[2]]=[-e.hi[2],-e.lo[2]];
 return e}

export interface Peg{axis:0|1|2;at:V3;length:number}
export interface Fit{
 /** How far this part slides from the middle of its cell (cell units, before the rival mirror). */
 offset:V3;
 /** Toothpick pegs this part carries (cell units on the machine, before the rival mirror). */
 pegs:Peg[]}

/** Fit a whole machine: one entry per cell, in the same order. */
export function fitMachine(cells:Cell[],face=1):Fit[]{
 const at=new Map(cells.map((c,i)=>[`${c.x},${c.y},${c.z}`,i])),ext=cells.map(c=>extentOf(c,face)),
  pos=(c:Cell):V3=>[c.x,c.y,c.z],
  next=(c:Cell,axis:number,d:number)=>{const p=pos(c);p[axis]+=d;return at.get(p.join(','))};
 const out:Fit[]=cells.map((c,i)=>{const offset:V3=[0,0,0];
  // wheels stay on their axle line, and a cockpit stays centred so the driver's view doesn't move
  if(!wheel(c.id)&&!isCockpit(c.id))for(let a=0;a<3;a++){
   const down=next(c,a,-1)!==undefined,up=next(c,a,1)!==undefined;
   if(down===up)continue;                       // both sides (or neither): stay in the middle
   const slack=down?.5+ext[i].lo[a]:.5-ext[i].hi[a];
   if(slack>SEAM)offset[a]=down?-slack:slack}
  return{offset,pegs:[]}});
 const volume=(i:number)=>ext[i].hi.reduce((v,h,a)=>v*(h-ext[i].lo[a]),1);
 cells.forEach((c,i)=>{for(let a=0 as 0|1|2;a<3;a++){
  const j=next(c,a,1);if(j===undefined)continue;
  const p=pos(c),q=pos(cells[j]),face1=p[a]+out[i].offset[a]+ext[i].hi[a],face2=q[a]+out[j].offset[a]+ext[j].lo[a];
  if(face2-face1<=SEAM)continue;
  // a wheel spins, so the block it hangs on carries the peg; otherwise the smaller part does
  const wi=wheel(c.id),wj=wheel(cells[j].id),owner=wi!==wj?(wi?j:i):volume(i)<=volume(j)?i:j,
   small=volume(i)<=volume(j)?i:j,sp=pos(cells[small]),mid:V3=[0,0,0];
  for(let k=0;k<3;k++)mid[k]=sp[k]+out[small].offset[k]+(ext[small].lo[k]+ext[small].hi[k])/2;
  mid[a]=(face1+face2)/2;
  out[owner].pegs.push({axis:a,at:mid,length:face2-face1+PEG_SINK*2})}});
 return out}

/** v0.1.30: the box a part really fills (cell units on the machine): its real size, turned, resized and snug. */
export function fitBox(c:Cell,fit:Fit,face=1):{center:V3;size:V3}{
 const e=extentOf(c,face),p:V3=[c.x,c.y,c.z];
 return{center:p.map((v,a)=>v+fit.offset[a]+(e.lo[a]+e.hi[a])/2) as V3,size:e.hi.map((h,a)=>h-e.lo[a]) as V3}}

/**
 * v0.1.30: a part that hangs lower than the wheels drags on the ground and the machine can't roll (easy to do with
 * the Size tool: a 2× block reaches half a block further down). Returns that part, or null when it all clears.
 */
/** Up to this deep (cells) the wheels and the rounded hitboxes still carry the machine: it drives fine. */
const DRAG_SLACK=.1;
export function draggingPart(cells:Cell[]):Cell|null{
 const fits=fitMachine(cells);let ground=Infinity;
 const bottom=cells.map((c,i)=>{const w=WHEELS[c.id];if(w)return c.y-w.radius*cellScale(c);const b=fitBox(c,fits[i]);return b.center[1]-b.size[1]/2});
 cells.forEach((c,i)=>{if(wheel(c.id))ground=Math.min(ground,bottom[i])});
 if(!Number.isFinite(ground))return null;
 let worst:Cell|null=null,low=ground-DRAG_SLACK;
 cells.forEach((c,i)=>{if(!wheel(c.id)&&bottom[i]<low){low=bottom[i];worst=c}});
 return worst}

let pegGeo:T.CylinderGeometry|undefined,pegMat:T.MeshStandardMaterial|undefined;
/**
 * Hang a part's pegs on its model (so they break off with it). Call after the model has its final position,
 * rotation and size on the machine.
 */
export function addPegs(mesh:T.Object3D,fit:Fit,face=1){
 if(!fit.pegs.length)return;
 pegGeo??=new T.CylinderGeometry(1,1,1,8);pegMat??=new T.MeshStandardMaterial({color:0xe2c290,roughness:.8});
 mesh.updateMatrix();const inv=mesh.matrix.clone().invert(),q=new T.Quaternion();
 for(const p of fit.pegs){
  if(p.axis===0)q.setFromAxisAngle(new T.Vector3(0,0,1),Math.PI/2);else if(p.axis===2)q.setFromAxisAngle(new T.Vector3(1,0,0),Math.PI/2);else q.identity();
  const peg=new T.Mesh(pegGeo,pegMat);
  peg.applyMatrix4(new T.Matrix4().compose(new T.Vector3(p.at[0]*face,p.at[1],p.at[2]).multiplyScalar(CELL),q,new T.Vector3(PEG_R*CELL,p.length*CELL,PEG_R*CELL)).premultiply(inv));
  peg.castShadow=peg.receiveShadow=true;peg.userData.peg=true;mesh.add(peg)}
}
