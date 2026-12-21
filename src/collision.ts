/*
 * Per-part collision shapes, built from each part's own 3D model.
 *
 * Before v0.1.4 every part used the same invisible cube (or a ball for wheels),
 * so a thin toothpick ram or a round battery still collided like a full block.
 * Machines bumped into empty air and rode up onto each other ("floating").
 *
 * Now:
 *  - Wheels (WHEELS in parts.ts) get a smooth CYLINDER (a disc whose axle points sideways) sized to
 *    the tire's real radius and width, so they touch where the rubber is.
 *  - Every other part gets a CONVEX HULL of its model's vertices: think of
 *    shrink-wrapping the model in plastic. Spikes, cones and round cans get
 *    their real outline instead of a cube.
 *
 * The same points also draw the optional debug outlines (Settings → Collision shapes).
 */
import * as R from '@dimforge/rapier3d-compat';
import * as T from 'three';
import {ConvexGeometry} from 'three/addons/geometries/ConvexGeometry.js';
import {CELL,isCockpit,type PartId} from './catalog';
import {createPart,lookKey,rotQuat,WHEELS} from './parts';
import {stubLength,WEAR_STEPS} from './fx/wearFx';
import type {Failure} from './materials';

/**
 * v0.1.24 (Joshua: "as the weapons/objects fade, the collision should also adjust"): how worn a part is,
 * so its hitbox shrinks the SAME way the model does in fx/wearFx.ts — toothpicks shorten from the tip,
 * crumbling blocks shrink, dented faces push in. step 0 = new (no change).
 */
export interface WearShape{fails:Failure;step:number;tool:boolean}
/** Apply the wear to points in the part's own space (forward = +x, before turning/facing/sizing). */
function worn(points:Float32Array,w:WearShape|undefined,partMinX:number):Float32Array{
 if(!w||!w.step)return points;
 const h=Math.min(1,w.step/WEAR_STEPS),p=new Float32Array(points);
 if(w.fails==='splinter'&&w.tool){ // what sticks out past the mount shortens toward the mount (same as the model)
  let mn=1e9,mx=-1e9;for(let i=0;i<p.length;i+=3){mn=Math.min(mn,p[i]);mx=Math.max(mx,p[i])}
  if(mx>0.3*CELL){const k=stubLength(w.step);for(let i=0;i<p.length;i+=3)p[i]=mn+(p[i]-mn)*k}
 }else if(w.fails==='crumble'){const k=1-0.3*h;for(let i=0;i<p.length;i++)p[i]*=k}
 else if(w.fails==='dent'||w.fails==='hole'){const k=1-0.16*h;for(let i=0;i<p.length;i+=3)p[i]=partMinX+(p[i]-partMinX)*k}
 return p}
/**
 * v0.1.24 (Joshua: "place the collision points just inside it so it looks like it actually collides on
 * touching"): every part's hitbox sits a hair INSIDE its model, so two parts visibly touch (even press in a
 * little) before they collide. Each point moves this far toward its piece's centre (at most a quarter of the
 * way, so thin toothpicks keep their shape). Physics units; a block is CELL = 0.56 wide. Wheels are not inset
 * (a smaller wheel would sink into the ground).
 */
export const HIT_INSET=0.014;
function inset(points:Float32Array):Float32Array{
 const n=points.length/3;if(!n)return points;let cx=0,cy=0,cz=0;
 for(let i=0;i<points.length;i+=3){cx+=points[i];cy+=points[i+1];cz+=points[i+2]}cx/=n;cy/=n;cz/=n;
 const p=new Float32Array(points.length);
 for(let i=0;i<points.length;i+=3){const dx=points[i]-cx,dy=points[i+1]-cy,dz=points[i+2]-cz,d=Math.hypot(dx,dy,dz);
  const k=d>0?Math.max(0.75,1-HIT_INSET/d):1;p[i]=cx+dx*k;p[i+1]=cy+dy*k;p[i+2]=cz+dz*k}
 return p}
const minX=(pts:Float32Array[])=>{let m=1e9;for(const p of pts)for(let i=0;i<p.length;i+=3)m=Math.min(m,p[i]);return m};

/** Shared switch for the debug outlines (read every frame, so it works mid-battle). */
export const collisionDebug={show:false};

const hullCache=new Map<string,Float32Array>();   // keyed by look (lookKey): a 3-pick ram ≠ a 10-pick ram
/**
 * All the vertices of a part's model, in the part's own space (already scaled by CELL),
 * de-duplicated. Built once per part type and cached.
 */
function hullPoints(id:PartId,level?:number):Float32Array{
 const key=lookKey(id,level),cached=hullCache.get(key);if(cached)return cached;
 const model=createPart(id,level);model.updateMatrixWorld(true);
 const seen=new Set<string>(),pts:number[]=[],v=new T.Vector3();
 model.traverse(o=>{
  if(!(o instanceof T.Mesh))return;
  const pos=o.geometry.getAttribute('position');
  for(let i=0;i<pos.count;i++){
   v.fromBufferAttribute(pos,i).applyMatrix4(o.matrixWorld);
   const k=`${v.x.toFixed(3)},${v.y.toFixed(3)},${v.z.toFixed(3)}`;   // skip repeated corners
   if(seen.has(k))continue;seen.add(k);pts.push(v.x,v.y,v.z);
  }
 });
 const out=new Float32Array(pts);hullCache.set(key,out);return out;
}
/** Rival machines face the other way (the model is turned 180° around Y), so mirror x and z. */
function faced(points:Float32Array,face:number){if(face>0)return points;const p=new Float32Array(points);for(let i=0;i<p.length;i+=3){p[i]=-p[i];p[i+2]=-p[i+2]}return p}

/** v0.1.21 resize: grow/shrink a part's points around its own centre (s = 1 → the same points). */
function sized(points:Float32Array,s:number){if(s===1)return points;const p=new Float32Array(points.length);for(let i=0;i<p.length;i++)p[i]=points[i]*s;return p}

/**
 * v0.1.24 rotation: turn a part's points by its Rotate-tool quarter turns (cell.r), around its own centre,
 * BEFORE the rival mirror. r = 0 → the same points. (Wheels keep their round cylinder: the editor only
 * allows wheel turns that keep the axle sideways, so the cylinder needs no change.)
 */
function turned(points:Float32Array,r:number){if(!r)return points;const q=rotQuat({r}),v=new T.Vector3(),p=new Float32Array(points.length);
 for(let i=0;i<p.length;i+=3){v.set(points[i],points[i+1],points[i+2]).applyQuaternion(q);p[i]=v.x;p[i+1]=v.y;p[i+2]=v.z}return p}

// Rapier cylinders stand upright (axis = Y). Wheels need the axis along Z (sideways), so tip them 90° around X.
const SIDEWAYS={x:Math.SQRT1_2,y:0,z:0,w:Math.SQRT1_2};

/**
 * The collider for one part, placed at `offset` (the part's spot on the machine, in physics units).
 * Falls back to a cube only if a hull can't be built (shouldn't happen with the current models).
 */
export function partCollider(id:PartId,face:number,offset:{x:number;y:number;z:number},level?:number,s=1,r=0,w?:WearShape):R.ColliderDesc{
 const wheel=WHEELS[id];
 // v0.1.21: a resized wheel is a bigger/smaller disc (radius AND width × s), so it really rolls taller
 if(wheel)return R.ColliderDesc.cylinder(wheel.halfWidth*CELL*s,wheel.radius*CELL*s).setRotation(SIDEWAYS).setTranslation(offset.x,offset.y,offset.z);
 const base=hullPoints(id,level),hull=R.ColliderDesc.convexHull(sized(inset(faced(turned(worn(base,w,minX([base])),r),face)),s));
 return (hull??R.ColliderDesc.cuboid(CELL*.43*s,CELL*.43*s,CELL*.43*s)).setTranslation(offset.x,offset.y,offset.z);
}


// ───────────── lead (v0.1.12): weapons collide piece by piece ─────────────
// Joshua: "each pick and things with its own collision points... it averaged out, which isn't realistic".
// One hull around a toothpick ram fills the gaps between the picks with an invisible wedge that slid
// under the other machine. Weapons (Tool parts) now get ONE HULL PER SEPARATE PIECE of their model:
// every toothpick, fork prong, stapler jaw… is its own shape. Other parts keep the single hull.
const pieceCache=new Map<string,Float32Array[]>(),MAX_PIECES=32;
/** The separate pieces of a part's model (geometry that isn't joined by any triangle), biggest first. */
export function piecePoints(id:PartId,level?:number):Float32Array[]{
 const key=lookKey(id,level),cached=pieceCache.get(key);if(cached)return cached;
 const model=createPart(id,level);model.updateMatrixWorld(true);
 const pieces:number[][]=[],v=new T.Vector3();
 model.traverse(o=>{
  if(!(o instanceof T.Mesh))return;
  const pos=o.geometry.getAttribute('position'),idx=o.geometry.getIndex(),n=pos.count;
  // union-find over the vertices: two vertices are in one piece when a triangle joins them,
  // or when they sit at the same spot (split normals/UVs make duplicate corners)
  const parent=new Int32Array(n);for(let i=0;i<n;i++)parent[i]=i;
  const find=(a:number):number=>{while(parent[a]!==a){parent[a]=parent[parent[a]];a=parent[a]}return a};
  const join=(a:number,b:number)=>{a=find(a);b=find(b);if(a!==b)parent[a]=b};
  const tri=idx?idx.count:n;for(let t=0;t+2<tri;t+=3){const a=idx?idx.getX(t):t,b=idx?idx.getX(t+1):t+1,c=idx?idx.getX(t+2):t+2;join(a,b);join(b,c)}
  const at=new Map<string,number>(),world:number[]=[];
  for(let i=0;i<n;i++){v.fromBufferAttribute(pos,i).applyMatrix4(o.matrixWorld);world.push(v.x,v.y,v.z);
   const k=`${v.x.toFixed(3)},${v.y.toFixed(3)},${v.z.toFixed(3)}`,j=at.get(k);if(j===undefined)at.set(k,i);else join(i,j)}
  const groups=new Map<number,number[]>();
  for(let i=0;i<n;i++){const r=find(i);let g=groups.get(r);if(!g)groups.set(r,g=[]);g.push(world[i*3],world[i*3+1],world[i*3+2])}
  for(const g of groups.values())if(g.length>=12)pieces.push(g);   // 4+ points make a solid
 });
 pieces.sort((a,b)=>b.length-a.length);
 // more than MAX_PIECES would be decoration (bolts, stripes): keep the biggest
 const out=pieces.slice(0,MAX_PIECES).map(g=>new Float32Array(g));pieceCache.set(key,out);return out;
}
/** Weapons split into their pieces; everything else is one shape. */
// Only weapons made of SEPARATE prongs need it (gaps between the picks); a drill cone, saw disc or stapler
// is already one solid outline, and splitting their small ridges/teeth only slows the physics.
const PRONGED=new Set<PartId>(['ram','fork']);
const split=(id:PartId,level?:number)=>PRONGED.has(id)&&piecePoints(id,level).length>1;
/**
 * All the colliders for one part (v0.1.12): wheels and most parts get one, weapons one per piece.
 * The first one is the part's main collider.
 */
export function partColliders(id:PartId,face:number,offset:{x:number;y:number;z:number},level?:number,s=1,r=0,w?:WearShape):R.ColliderDesc[]{
 if(WHEELS[id]||!split(id,level))return [partCollider(id,face,offset,level,s,r,w)];
 const out:R.ColliderDesc[]=[];
 const all=piecePoints(id,level),mx=minX(all);
 for(const pts of all){const h=R.ColliderDesc.convexHull(sized(inset(faced(turned(worn(pts,w,mx),r),face)),s));if(h)out.push(h.setTranslation(offset.x,offset.y,offset.z))}
 return out.length?out:[partCollider(id,face,offset,level,s,r,w)];
}

/** A piece much longer than it is wide (a toothpick, a fork prong). */
function thin(p:Float32Array){const lo=[1e9,1e9,1e9],hi=[-1e9,-1e9,-1e9];
 for(let i=0;i<p.length;i+=3)for(let k=0;k<3;k++){lo[k]=Math.min(lo[k],p[i+k]);hi[k]=Math.max(hi[k],p[i+k])}
 const d=[0,1,2].map(k=>hi[k]-lo[k]).sort((a,b)=>a-b);return d[2]>d[1]*3}
/** See-through outline of the same shape, for the debug view. Positioned like the collider. */
export function partOutline(id:PartId,face:number,offset:{x:number;y:number;z:number},level?:number,s=1,r=0,w?:WearShape):T.LineSegments{
 const out=outlineAt1(id,face,offset,level,r,w);out.scale.setScalar(s);return out}   // v0.1.21: resized parts outline at their size
function outlineAt1(id:PartId,face:number,offset:{x:number;y:number;z:number},level?:number,r=0,w?:WearShape):T.LineSegments{
 const wheel=WHEELS[id];let geo:T.BufferGeometry;
 if(wheel){geo=new T.CylinderGeometry(wheel.radius*CELL,wheel.radius*CELL,wheel.halfWidth*2*CELL,20,1);geo.rotateX(Math.PI/2)}
 else{const hull=(p:Float32Array)=>{const vs:T.Vector3[]=[];for(let i=0;i<p.length;i+=3)vs.push(new T.Vector3(p[i],p[i+1],p[i+2]));return new ConvexGeometry(vs)};
  if(split(id,level)){ // lead v0.1.12: one outline per weapon piece, merged into one line object
   // v0.1.21 fix: a toothpick is a long, thin, round hull. Neighbouring faces along it meet at tiny angles
   // (< 20°), so the old 20° edge filter dropped every line along the pick and kept only the ring at its
   // back end, hidden inside the mount — the picks showed NO outline. Thin pieces now use a 1° filter.
   const all=piecePoints(id,level),mx=minX(all),parts=all.map(p=>new T.EdgesGeometry(hull(inset(faced(turned(worn(p,w,mx),r),face))),thin(p)?1:20)),pos:number[]=[];
   for(const e of parts){const a=e.getAttribute('position');for(let i=0;i<a.count;i++)pos.push(a.getX(i),a.getY(i),a.getZ(i));e.dispose()}
   const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(pos,3));
   const lines=new T.LineSegments(g,new T.LineBasicMaterial({color:0x7fe06a,depthTest:false,transparent:true,opacity:.9}));
   lines.position.set(offset.x,offset.y,offset.z);lines.renderOrder=50;lines.visible=collisionDebug.show;return lines}
  {const b=hullPoints(id,level);geo=hull(inset(faced(turned(worn(b,w,minX([b])),r),face)))}}
 const lines=new T.LineSegments(new T.EdgesGeometry(geo,20),new T.LineBasicMaterial({color:isCockpit(id)?0xffd866:0x7fe06a,depthTest:false,transparent:true,opacity:.9}));
 geo.dispose();lines.position.set(offset.x,offset.y,offset.z);lines.renderOrder=50;lines.visible=collisionDebug.show;return lines;
}
