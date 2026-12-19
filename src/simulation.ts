import * as R from '@dimforge/rapier3d-compat';
import * as T from 'three';
import {type Cell,type PartId,BY_ID,CELL,copyCells,connected,key,wheel,resultFor,STARTER} from './catalog';
import {createPart} from './parts';
import {Terrain,seed} from './terrain';
import {partCollider,partOutline,collisionDebug} from './collision';
export const MATCH_SECONDS=120, STEP=1/60;
export interface Input {drive:number;tool:boolean;boost:boolean}
interface Live {cell:Cell;hp:number;max:number;mesh:T.Group;collider:R.Collider;outline:T.LineSegments;active:boolean}
interface Debris {body:R.RigidBody;mesh:T.Group;time:number}
type V3={x:number;y:number;z:number};
export class Rover {
 root=new T.Group();parts:Live[]=[];body:R.RigidBody;energy=100;maxEnergy=100;facing:number;spin=0;toolActive=false;totalHP=0;lastDir=0;constructor(public world:R.World,cells:Cell[],x:number,face:number,levels:Partial<Record<PartId,number>>={}){
 this.facing=face;
 this.body=world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(x,1.05,0).enabledTranslations(true,true,false).enabledRotations(false,false,true).setLinearDamping(.8).setAngularDamping(2.2).setCcdEnabled(true));
 for(const cell of copyCells(cells)){const p=BY_ID[cell.id],max=p.hp*(1+.22*((levels[p.id]||1)-1));const mesh=createPart(cell.id);mesh.position.set(cell.x*CELL*face,cell.y*CELL,cell.z*CELL);if(face<0)mesh.rotation.y=Math.PI;if(face<0 && wheel(cell.id)){mesh.traverse(o=>{if(o instanceof T.Mesh && o.material instanceof T.MeshStandardMaterial && o.material.color.r>o.material.color.g*1.3){const material=o.material.clone();material.color.setHex(0x5598ad);o.material=material}})}this.root.add(mesh);
 // Collision shape built from this part's own model (v0.1.4): cylinders for wheels, convex hulls for everything else
 const isWheel=wheel(cell.id),at={x:cell.x*CELL*face,y:cell.y*CELL,z:cell.z*CELL};
 const col=world.createCollider(partCollider(cell.id,face,at).setDensity(p.mass*4).setFriction(isWheel?.12:.48).setRestitution(.08),this.body);
 const outline=partOutline(cell.id,face,at);this.root.add(outline);
 this.parts.push({cell,hp:max,max,mesh,collider:col,outline,active:true});this.totalHP+=max}
 this.maxEnergy=50+50*this.parts.filter(p=>p.cell.id==='battery').length;this.energy=this.maxEnergy;
 }
 get core(){return this.parts.find(p=>p.cell.id==='core')!}
 get x(){return this.body.translation().x}
 get remaining(){return this.parts.reduce((s,p)=>s+(p.active?p.hp:0),0)/this.totalHP}
 get active(){return this.parts.filter(p=>p.active)}
 position(p:Live):T.Vector3{const v=this.body.translation(),q=this.body.rotation();return new T.Vector3(p.mesh.position.x,p.mesh.position.y,p.mesh.position.z).applyQuaternion(new T.Quaternion(q.x,q.y,q.z,q.w)).add(new T.Vector3(v.x,v.y,v.z))}
 drive(input:Input,dt:number,terrain:Terrain){this.body.resetForces(true);this.body.resetTorques(true);const p=this.active,hasMotor=p.some(a=>a.cell.id==='motor'),hasBattery=p.some(a=>a.cell.id==='battery'),w=p.filter(a=>wheel(a.cell.id)).length;this.toolActive=hasBattery&&input.tool&&this.energy>0;const drive=hasMotor&&hasBattery&&this.energy>0&&w>0?input.drive:0;const pos=this.body.translation(),vel=this.body.linvel();let grounded=p.some(a=>wheel(a.cell.id)&&this.position(a).y-terrain.at(this.position(a).x)<CELL*1.15);if(grounded&&Math.abs(drive)>0){let speed=input.boost?5.1:3.1;let target=drive*speed;let vx=vel.x+(target-vel.x)*Math.min(1,dt*12);const leading=p.filter(a=>wheel(a.cell.id)).sort((a,b)=>Math.sign(drive)*(this.position(b).x-this.position(a).x))[0];const lead=this.position(leading);let bump=terrain.at(lead.x+Math.sign(drive)*CELL*.55)-terrain.at(lead.x);this.body.setLinvel({x:vx,y:bump>.08&&vel.y<.6?Math.max(vel.y,Math.min(1.5,bump*5)):vel.y,z:0},true);this.spin+=drive*dt*9;this.lastDir=Math.sign(drive)}
 // Stabilization keeps small rovers readable, but they still roll and collide.
 const q=this.body.rotation(),angle=2*Math.atan2(q.z,q.w);this.body.addTorque({x:0,y:0,z:(-Math.sin(angle)*2.8-this.body.angvel().z*.36)*this.body.mass()*(grounded?1:.2)},true);
 if(pos.x>HALF_LIMIT||pos.x<-HALF_LIMIT){this.body.setTranslation({x:Math.max(-HALF_LIMIT,Math.min(HALF_LIMIT,pos.x)),y:pos.y,z:0},true);this.body.setLinvel({x:0,y:vel.y,z:0},true)}
 this.energy=Math.max(0,this.energy-dt*(Math.abs(drive)*(input.boost?1.15:.34)+(this.toolActive?.25:0)));
 }
 sync(){const p=this.body.translation(),q=this.body.rotation();this.root.position.set(p.x,p.y,p.z);this.root.quaternion.set(q.x,q.y,q.z,q.w);for(const part of this.active){part.outline.visible=collisionDebug.show;if(wheel(part.cell.id))part.mesh.rotation.z=-this.spin;else if((part.cell.id==='drill'||part.cell.id==='saw')&&this.toolActive){const rotor=part.mesh.getObjectByName('rotor');if(rotor){if(part.cell.id==='drill')rotor.rotation.x+=.18;else rotor.rotation.z+=.12}}}}
}
const HALF_LIMIT=13.7;
export class Match {
 world=new R.World({x:0,y:-9.81,z:0});terrain:Terrain;player:Rover;enemy:Rover;scene=new T.Group();debris:Debris[]=[];time=MATCH_SECONDS;elapsed=0;result:null|'VICTORY'|'DEFEAT'|'DRAW'=null;lastHit=0;input:Input={drive:0,tool:false,boost:false};auto=true;paused=false;dirtCooldown=0;damageEvents=0;hitPoint=new T.Vector3();constructor(cells:Cell[],levels:Partial<Record<PartId,number>>,enemyTier=1){
 this.world.timestep=STEP;this.terrain=new Terrain(this.world);this.scene.add(this.terrain.group);
 let enemy=copyCells(STARTER).map(c=>c.id==='ram'&&enemyTier>1?{...c,id:'drill' as const}:c);this.player=new Rover(this.world,cells,-4.6,1,levels);this.enemy=new Rover(this.world,enemy,4.6,-1);this.scene.add(this.player.root,this.enemy.root);this.player.sync();this.enemy.sync()
 }
 detach(rover:Rover,part:Live){if(!part.active)return;const pos=rover.position(part),q=rover.body.rotation(),v=rover.body.linvel();part.active=false;part.mesh.removeFromParent();part.outline.removeFromParent();this.world.removeCollider(part.collider,true);const b=this.world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(pos.x,pos.y,pos.z).setRotation(q).setLinvel(v.x+(seed(this.damageEvents+part.cell.x*13+part.cell.z*29)-.5)*.8,v.y+1.1,(seed(this.damageEvents+part.cell.y*17+40)-.5)*.8).setAngularDamping(.25));this.world.createCollider(partCollider(part.cell.id,rover.facing,{x:0,y:0,z:0}).setDensity(.4).setRestitution(.2),b);/* debris keeps its real shape too */this.scene.add(part.mesh);this.debris.push({body:b,mesh:part.mesh,time:14})}
 damage(rover:Rover,part:Live,dmg:number){if(!part.active||!dmg)return;part.hp=Math.max(0,part.hp-dmg);this.damageEvents++;this.lastHit=.14;this.hitPoint.copy(rover.position(part));if(part.hp===0&&part.cell.id!=='core'){this.detach(rover,part);const component=connected(rover.active.map(p=>p.cell));for(const p of rover.active)if(!component.has(key(p.cell)))this.detach(rover,p)}}
 strike(attacker:Rover,target:Rover,dt:number){if(!attacker.toolActive)return;for(const tool of attacker.active){let p=BY_ID[tool.cell.id];if(!p.damage)continue;const a=attacker.position(tool);let q=attacker.body.rotation();let tip=new T.Vector3(attacker.facing*CELL*.43,0,0).applyQuaternion(new T.Quaternion(q.x,q.y,q.z,q.w)).add(a);let candidates=target.active.map(b=>({b,d:target.position(b).distanceTo(tip)})).filter(x=>x.d<CELL*.92).sort((a,b)=>a.d-b.d);if(candidates.length){this.damage(target,candidates[0].b,p.damage*dt);attacker.energy=Math.max(0,attacker.energy-(p.energy||0)*dt)}if((tool.cell.id==='drill'||tool.cell.id==='saw')&&this.dirtCooldown<=0&&tip.y<this.terrain.at(tip.x)+CELL*.47){this.terrain.carve(tip.x);this.dirtCooldown=.13;attacker.energy=Math.max(0,attacker.energy-.5)} }}
 ai(rover:Rover,other:Rover):Input{const dx=other.x-rover.x;return {drive:Math.abs(dx)>1.65?Math.sign(dx):Math.sign(dx)*.52,tool:true,boost:Math.abs(dx)>5&&rover.energy>35}}
 tick(dt=STEP){if(this.paused||this.result)return;this.elapsed+=dt;this.time=Math.max(0,this.time-dt);this.lastHit=Math.max(0,this.lastHit-dt);this.dirtCooldown-=dt;
 this.player.drive(this.auto?this.ai(this.player,this.enemy):this.input,dt,this.terrain);this.enemy.drive(this.ai(this.enemy,this.player),dt,this.terrain);this.world.step();this.strike(this.player,this.enemy,dt);this.strike(this.enemy,this.player,dt);
 // Chassis contact provides modest collision damage only during sustained pushing.
 const p=this.player,e=this.enemy;if(Math.abs(p.x-e.x)<.85&&Math.abs(p.body.linvel().x-e.body.linvel().x)>.65){this.damage(p,p.core,dt*2);this.damage(e,e.core,dt*2)}
 for(let i=this.debris.length-1;i>=0;i--){let d=this.debris[i];d.time-=dt;if(d.time<=0||d.body.translation().y<-5){d.mesh.removeFromParent();this.world.removeRigidBody(d.body);this.debris.splice(i,1)}else{const a=d.body.translation(),q=d.body.rotation();d.mesh.position.set(a.x,a.y,a.z);d.mesh.quaternion.set(q.x,q.y,q.z,q.w)}}
 p.sync();e.sync();if(p.core.hp<=0||e.core.hp<=0||this.time<=0)this.result=resultFor(p.core.hp,e.core.hp,p.remaining,e.remaining)
 }
 dispose(){this.terrain.dispose();this.scene.clear();this.world.free()}
}
