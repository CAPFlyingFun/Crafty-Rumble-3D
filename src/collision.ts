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
import {CELL,type PartId} from './catalog';
import {createPart,WHEELS} from './parts';

/** Shared switch for the debug outlines (read every frame, so it works mid-battle). */
export const collisionDebug={show:false};

const hullCache=new Map<PartId,Float32Array>();
/**
 * All the vertices of a part's model, in the part's own space (already scaled by CELL),
 * de-duplicated. Built once per part type and cached.
 */
function hullPoints(id:PartId):Float32Array{
 const cached=hullCache.get(id);if(cached)return cached;
 const model=createPart(id);model.updateMatrixWorld(true);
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
 const out=new Float32Array(pts);hullCache.set(id,out);return out;
}
/** Rival machines face the other way (the model is turned 180° around Y), so mirror x and z. */
function faced(points:Float32Array,face:number){if(face>0)return points;const p=new Float32Array(points);for(let i=0;i<p.length;i+=3){p[i]=-p[i];p[i+2]=-p[i+2]}return p}

// Rapier cylinders stand upright (axis = Y). Wheels need the axis along Z (sideways), so tip them 90° around X.
const SIDEWAYS={x:Math.SQRT1_2,y:0,z:0,w:Math.SQRT1_2};

/**
 * The collider for one part, placed at `offset` (the part's spot on the machine, in physics units).
 * Falls back to a cube only if a hull can't be built (shouldn't happen with the current models).
 */
export function partCollider(id:PartId,face:number,offset:{x:number;y:number;z:number}):R.ColliderDesc{
 const wheel=WHEELS[id];
 if(wheel)return R.ColliderDesc.cylinder(wheel.halfWidth*CELL,wheel.radius*CELL).setRotation(SIDEWAYS).setTranslation(offset.x,offset.y,offset.z);
 const hull=R.ColliderDesc.convexHull(faced(hullPoints(id),face));
 return (hull??R.ColliderDesc.cuboid(CELL*.43,CELL*.43,CELL*.43)).setTranslation(offset.x,offset.y,offset.z);
}


// ───────────── lead (v0.1.12): weapons collide piece by piece ─────────────
// Joshua: "each pick and things with its own collision points... it averaged out, which isn't realistic".
// One hull around a toothpick ram fills the gaps between the picks with an invisible wedge that slid
// under the other machine. Weapons (Tool parts) now get ONE HULL PER SEPARATE PIECE of their model:
// every toothpick, fork prong, stapler jaw… is its own shape. Other parts keep the single hull.
const pieceCache=new Map<PartId,Float32Array[]>(),MAX_PIECES=32;
/** The separate pieces of a part's model (geometry that isn't joined by any triangle), biggest first. */
function piecePoints(id:PartId):Float32Array[]{
 const cached=pieceCache.get(id);if(cached)return cached;
 const model=createPart(id);model.updateMatrixWorld(true);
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
 const out=pieces.slice(0,MAX_PIECES).map(g=>new Float32Array(g));pieceCache.set(id,out);return out;
}
/** Weapons split into their pieces; everything else is one shape. */
// Only weapons made of SEPARATE prongs need it (gaps between the picks); a drill cone, saw disc or stapler
// is already one solid outline, and splitting their small ridges/teeth only slows the physics.
const PRONGED=new Set<PartId>(['ram','fork']);
const split=(id:PartId)=>PRONGED.has(id)&&piecePoints(id).length>1;
/**
 * All the colliders for one part (v0.1.12): wheels and most parts get one, weapons one per piece.
 * The first one is the part's main collider.
 */
export function partColliders(id:PartId,face:number,offset:{x:number;y:number;z:number}):R.ColliderDesc[]{
 if(WHEELS[id]||!split(id))return [partCollider(id,face,offset)];
 const out:R.ColliderDesc[]=[];
 for(const pts of piecePoints(id)){const h=R.ColliderDesc.convexHull(faced(pts,face));if(h)out.push(h.setTranslation(offset.x,offset.y,offset.z))}
 return out.length?out:[partCollider(id,face,offset)];
}

/** See-through outline of the same shape, for the debug view. Positioned like the collider. */
export function partOutline(id:PartId,face:number,offset:{x:number;y:number;z:number}):T.LineSegments{
 const wheel=WHEELS[id];let geo:T.BufferGeometry;
 if(wheel){geo=new T.CylinderGeometry(wheel.radius*CELL,wheel.radius*CELL,wheel.halfWidth*2*CELL,20,1);geo.rotateX(Math.PI/2)}
 else{const hull=(p:Float32Array)=>{const vs:T.Vector3[]=[];for(let i=0;i<p.length;i+=3)vs.push(new T.Vector3(p[i],p[i+1],p[i+2]));return new ConvexGeometry(vs)};
  if(split(id)){ // lead v0.1.12: one outline per weapon piece, merged into one line object
   const parts=piecePoints(id).map(p=>new T.EdgesGeometry(hull(faced(p,face)),20)),pos:number[]=[];
   for(const e of parts){const a=e.getAttribute('position');for(let i=0;i<a.count;i++)pos.push(a.getX(i),a.getY(i),a.getZ(i));e.dispose()}
   const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(pos,3));
   const lines=new T.LineSegments(g,new T.LineBasicMaterial({color:0x7fe06a,depthTest:false,transparent:true,opacity:.9}));
   lines.position.set(offset.x,offset.y,offset.z);lines.renderOrder=50;lines.visible=collisionDebug.show;return lines}
  geo=hull(faced(hullPoints(id),face))}
 const lines=new T.LineSegments(new T.EdgesGeometry(geo,20),new T.LineBasicMaterial({color:id==='core'?0xffd866:0x7fe06a,depthTest:false,transparent:true,opacity:.9}));
 geo.dispose();lines.position.set(offset.x,offset.y,offset.z);lines.renderOrder=50;lines.visible=collisionDebug.show;return lines;
}
