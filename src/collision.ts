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
 const raw=new Float32Array(pts),out=BLOCKY[id]?boxOf(raw):raw;hullCache.set(id,out);return out;
}
/**
 * The toothpick ram's bundle of pointy spikes made a pointy hull: when two rams met tip to tip, the
 * physics engine always let the same side slip on top and win the shove. A ram now collides as a
 * flat-faced block the size of its spike bundle (still exactly where the toothpicks are), so a
 * head-on ram fight is a fair face-to-face push.
 */
const BLOCKY:Partial<Record<PartId,true>>={ram:true};
function boxOf(points:Float32Array){const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
 for(let i=0;i<points.length;i+=3)for(let k=0;k<3;k++){lo[k]=Math.min(lo[k],points[i+k]);hi[k]=Math.max(hi[k],points[i+k])}
 const out:number[]=[];for(const x of [lo[0],hi[0]])for(const y of [lo[1],hi[1]])for(const z of [lo[2],hi[2]])out.push(x,y,z);return new Float32Array(out)}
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

/** See-through outline of the same shape, for the debug view. Positioned like the collider. */
export function partOutline(id:PartId,face:number,offset:{x:number;y:number;z:number}):T.LineSegments{
 const wheel=WHEELS[id];let geo:T.BufferGeometry;
 if(wheel){geo=new T.CylinderGeometry(wheel.radius*CELL,wheel.radius*CELL,wheel.halfWidth*2*CELL,20,1);geo.rotateX(Math.PI/2)}
 else{const p=faced(hullPoints(id),face),vs:T.Vector3[]=[];for(let i=0;i<p.length;i+=3)vs.push(new T.Vector3(p[i],p[i+1],p[i+2]));geo=new ConvexGeometry(vs)}
 const lines=new T.LineSegments(new T.EdgesGeometry(geo,20),new T.LineBasicMaterial({color:id==='core'?0xffd866:0x7fe06a,depthTest:false,transparent:true,opacity:.9}));
 geo.dispose();lines.position.set(offset.x,offset.y,offset.z);lines.renderOrder=50;lines.visible=collisionDebug.show;return lines;
}
