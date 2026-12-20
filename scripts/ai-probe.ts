/**
 * Headless AI probe (agent ai). Usage:
 *   node --import tsx scripts/ai-probe.ts mirror [seeds]   → every style vs itself (starter build): fairness + match length
 *   node --import tsx scripts/ai-probe.ts rivals [seeds] [playerLevel] [ram|drill]
 *        → starter (player Auto, ram or drill) vs every rival at its first trophy level
 */
import * as R from '@dimforge/rapier3d-compat';
import {Match,STEP} from '../src/simulation';
import {setAISalt,setStyle,STYLES,type StyleId} from '../src/ai';
import {STARTER,type PartId} from '../src/catalog';
import {RIVALS,setupRival,matchRival} from '../src/rivals';
const only=process.env.ONLY?.split(',');
await R.init();
const mode=process.argv[2]||'mirror',N=Number(process.argv[3]||16);
function run(make:()=>Match){const tally:Record<string,number>={VICTORY:0,DRAW:0,DEFEAT:0};const times:number[]=[];
 for(let s=1;s<=N;s++){setAISalt(s*7919);const m=make();m.auto=true;while(!m.result&&m.elapsed<130)m.tick(STEP);tally[m.result!]++;times.push(Math.round(m.elapsed));m.dispose()}
 return `W${tally.VICTORY} D${tally.DRAW} L${tally.DEFEAT}  avg ${(times.reduce((a,b)=>a+b)/N).toFixed(0)}s  min ${Math.min(...times)} max ${Math.max(...times)}`}
if(mode==='match'){ // matchmaking: what a player meets at a trophy count (argv[4]) with the starter (ram) or drill (argv[5])
 const t=Number(process.argv[4]||0),P=process.argv[5]==='drill'?STARTER.map(c=>c.id==='ram'?{...c,id:'drill' as const}:c):STARTER;const tally={VICTORY:0,DRAW:0,DEFEAT:0} as Record<string,number>;const seen:string[]=[];let recent:string[]=[];
 for(let s=1;s<=N;s++){const su=matchRival(t,s,recent,0,{cells:P,levels:{}});recent=[...recent,su.rival.id].slice(-5);seen.push(su.rival.id+'('+su.power+')');setAISalt(s*7919);const m=new Match(P,{},1,su.cells,su.levels);setStyle(m.enemy,su.style);m.auto=true;while(!m.result&&m.elapsed<130)m.tick(STEP);tally[m.result!]++;m.dispose()}
 console.log('t',t,tally,seen.join(' '))}
else if(mode==='mirror')for(const id of Object.keys(STYLES) as StyleId[])
 console.log(id.padEnd(10),run(()=>{const m=new Match(STARTER,{},1);setStyle(m.player,id);setStyle(m.enemy,id);return m}));
else for(const r of RIVALS.filter(r=>!only||only.includes(r.id))){const t=r.minTrophies,P=process.argv[5]==='drill'?STARTER.map(c=>c.id==='ram'?{...c,id:'drill' as const}:c.id==='cap'&&t>=100?{...c,id:'tire' as const}:c):STARTER,su=setupRival(r,t,{cells:P,levels:{}});
 const lv=process.argv[4]==='match'?Math.max(1,su.level):Number(process.argv[4]||1),pl:Partial<Record<PartId,number>>={};if(lv>1)for(const c of P)pl[c.id]=lv;
 console.log(r.name.padEnd(15),String(t).padStart(4),'lv'+su.level,run(()=>{const m=new Match(P,pl,1,su.cells,su.levels);setStyle(m.enemy,(process.env.STYLE as StyleId)||su.style);return m}))}
