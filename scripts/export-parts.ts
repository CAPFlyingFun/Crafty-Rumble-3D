import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js';
import {createPart} from '../src/parts';
import {PARTS,CELL} from '../src/catalog';
import {mkdir,writeFile} from 'node:fs/promises';
class Reader {
 result:ArrayBuffer|string|null=null;onloadend:((e?:unknown)=>void)|null=null;
 async readAsArrayBuffer(blob:Blob){this.result=await blob.arrayBuffer();this.onloadend?.()}
 async readAsDataURL(blob:Blob){this.result='data:'+blob.type+';base64,'+Buffer.from(await blob.arrayBuffer()).toString('base64');this.onloadend?.()}
}
(globalThis as any).FileReader=Reader;
const folder='public/assets/parts';await mkdir(folder,{recursive:true});
for(const p of PARTS){const mesh=createPart(p.id);mesh.scale.setScalar(1);const output=await new GLTFExporter().parseAsync(mesh,{binary:true,onlyVisible:true});if(!(output instanceof ArrayBuffer))throw Error('GLB expected');await writeFile(folder+'/'+p.id+'.glb',new Uint8Array(output))}
await writeFile('public/assets/catalog.json',JSON.stringify({schemaVersion:1,nominalMicroCellCm:1,simulationCellUnits:CELL,modelCellUnits:1,parts:PARTS.map(p=>({...p,model:'parts/'+p.id+'.glb',mount:'center-cell',rotationSteps:90}))},null,2));
console.log('Exported',PARTS.length,'original GLB parts and catalog.');
