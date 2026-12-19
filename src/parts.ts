import * as T from 'three';
import {BY_ID,CELL,type PartId} from './catalog';
const mat=(color:number,roughness=.78,metalness=0)=>new T.MeshStandardMaterial({color,roughness,metalness});
const mats=new Map<string,T.MeshStandardMaterial>();function m(c:number,r=.78,metal=0){const k=[c,r,metal].join(',');if(!mats.has(k))mats.set(k,mat(c,r,metal));return mats.get(k)!}
const boxGeo=new T.BoxGeometry(1,1,1),cylGeo=new T.CylinderGeometry(1,1,1,16),coneGeo=new T.ConeGeometry(1,1,12);
function b(g:T.Group,x:number,y:number,z:number,w:number,h:number,d:number,c:number,metal=0){const mesh=new T.Mesh(boxGeo,m(c,.73,metal));mesh.position.set(x,y,z);mesh.scale.set(w,h,d);g.add(mesh);return mesh}
function cy(g:T.Group,x:number,y:number,z:number,r:number,h:number,c:number,axis:'x'|'y'|'z'='z',metal=0,cone=false){const mesh=new T.Mesh(cone?coneGeo:cylGeo,m(c,.56,metal));mesh.position.set(x,y,z);mesh.scale.set(r,h,r);if(axis==='z')mesh.rotation.x=Math.PI/2;if(axis==='x')mesh.rotation.z=-Math.PI/2;g.add(mesh);return mesh}
export function createPart(id:PartId):T.Group{const g=new T.Group();g.name=id;const k=BY_ID[id].color;
switch(id){
case 'core':b(g,0,0,0,.9,.78,.9,0x85968b,.5);b(g,0,.42,0,.74,.10,.73,0x3e5752);b(g,0,.48,0,.50,.025,.34,0xa4e1bd);for(const x of [-.34,.34])for(const z of [-.34,.34])cy(g,x,.44,z,.055,.05,0x343e40,'y',.7);break;
case 'sugar':b(g,0,0,0,.93,.93,.93,k);for(let i=0;i<34;i++){const rand=(n:number)=>((Math.sin(n*127.1+i*83.2)*43758.5453)%1+1)%1;const a=rand(1)-.5,c=rand(2)-.5;b(g,a*.87,.474,c*.87,.035+rand(3)*.04,.012,.035, i%3===0?0xe3d7ba:0xffffff)}break;
case 'wood':b(g,0,0,0,.94,.94,.94,k);for(let i=0;i<6;i++)b(g,0,.475,-.38+i*.14,.86,.011,.017,0x805025);break;
case 'cardboard':b(g,0,0,0,.94,.94,.94,k);for(let i=0;i<9;i++)b(g,-.42+i*.105,.0,.474,.019,.88,.012,0x8f724c);b(g,0,.477,0,.08,.014,.94,0xd7bc8c);break;
case 'stick':for(const z of [-.29,0,.29])b(g,0,-.12,z,.98,.22,.25,k);for(const x of [-.32,.32])b(g,x,.06,0,.18,.15,.94,0xe6bd84);break;
case 'cap':cy(g,0,-.12,0,.56,.30,k,'z',.25);cy(g,0,-.12,.17,.43,.06,0xf07558,'z',.3);cy(g,0,-.12,-.17,.43,.06,0xf07558,'z',.3);cy(g,0,-.12,.21,.15,.09,0xc8c7ac,'z',.5);for(let i=0;i<18;i++){const a=i*Math.PI/9;const t=b(g,Math.cos(a)*.553,Math.sin(a)*.553-.12,0,.08,.10,.32,0xc34735,.25);t.rotation.z=a}break;
case 'tire':cy(g,0,-.10,0,.59,.44,k,'z');cy(g,0,-.10,.24,.31,.07,0x969e97,'z',.6);cy(g,0,-.10,-.24,.31,.07,0x969e97,'z',.6);for(let i=0;i<16;i++){let a=i*Math.PI/8;let q=b(g,Math.cos(a)*.59,Math.sin(a)*.59-.10,0,.08,.13,.46,0x444b48);q.rotation.z=a}break;
case 'track':b(g,0,-.11,0,.99,.74,.5,0x333a35);for(const x of [-.3,0,.3])cy(g,x,-.12,.28,.28,.07,k,'z',.6);for(let i=0;i<6;i++)for(const y of [-.49,.25])b(g,-.42+i*.17,y,0,.09,.05,.55,0x6a756c);break;
case 'battery':cy(g,0,0,0,.36,.91,k,'x',.22);cy(g,.48,0,0,.22,.08,0xccc9b5,'x',.7);cy(g,-.48,0,0,.31,.05,0x898e87,'x',.6);cy(g,.26,0,0,.37,.12,0xe1c68b,'x',.15);break;
case 'motor':cy(g,0,0,0,.39,.67,k,'x',.62);cy(g,.39,0,0,.11,.32,0xaab7bc,'x',.8);for(let i=0;i<6;i++)b(g,-.32+i*.115,.38,0,.035,.055,.45,0x626c6c,.3);break;
case 'can':cy(g,0,0,0,.44,.92,k,'y',.65);cy(g,0,.47,0,.405,.035,0xe9e5d2,'y',.65);cy(g,0,-.47,0,.405,.035,0xe9e5d2,'y',.65);b(g,.435,0,0,.02,.28,.53,0x628fa2,.15);break;
case 'ram':b(g,-.20,0,0,.32,.36,.78,0xba8652);for(const z of [-.28,0,.28])cy(g,.20,0,z,.075,.89,k,'x',0,true);break;
case 'drill':b(g,-.27,0,0,.40,.54,.62,0x576a6b,.4);{const rotor=new T.Group();rotor.name='rotor';g.add(rotor);cy(rotor,.21,0,0,.38,.94,k,'x',.6,true);for(let i=0;i<22;i++){let x=-.16+i*.037,a=i*.65,r=.38*(1-(i/25));let q=b(rotor,x,Math.cos(a)*r,Math.sin(a)*r,.07,.08,.10,0xf3ca87,.55);q.rotation.x=a}}break;
case 'saw':b(g,-.31,0,0,.3,.4,.40,0x6b7d7e,.4);{const rotor=new T.Group();rotor.name='rotor';rotor.position.x=.13;g.add(rotor);cy(rotor,0,0,0,.49,.10,k,'z',.65);for(let i=0;i<18;i++){let a=i*Math.PI/9;let q=b(rotor,Math.cos(a)*.48,Math.sin(a)*.48,0,.12,.10,.1,0xe4e7df,.65);q.rotation.z=a}}break;
case 'gear':cy(g,0,0,0,.37,.22,k,'z',.65);for(let i=0;i<12;i++){let a=i*Math.PI/6;const q=b(g,Math.cos(a)*.40,Math.sin(a)*.4,0,.16,.13,.25,k,.65);q.rotation.z=a}break;
case 'axle':cy(g,0,0,0,.10,.98,k,'z',.7);for(const z of [-.34,.34])cy(g,0,0,z,.21,.12,0x586365,'z',.7);break;
}g.scale.setScalar(CELL);g.traverse(o=>{if(o instanceof T.Mesh){o.castShadow=true;o.receiveShadow=true}});return g}
export function clearPartCaches(){boxGeo.dispose();cylGeo.dispose();coneGeo.dispose();for(const x of mats.values())x.dispose();mats.clear()}
