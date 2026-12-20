// perf.ts: five-second FPS average + Auto quality decisions (agent ui). Pure logic, no browser needed.
import assert from 'node:assert/strict';
import {FpsMeter,AutoQuality,loadGraphics,PRESETS} from '../src/perf';

// ── FpsMeter: rolling 5 s average ──
{const m=new FpsMeter(5);
 for(let i=0;i<300;i++)m.push(1/60);                       // 5 s at 60 FPS
 assert(Math.abs(m.average()-60)<0.5,'60 FPS frames average to 60');assert(m.full,'window is full after 5 s');
 for(let i=0;i<150;i++)m.push(1/30);                       // 5 s at 30 FPS pushes the old frames out
 assert(Math.abs(m.average()-30)<0.5,'old frames leave the 5 s window: '+m.average());
 assert(m.span<=5.0001,'window never holds more than 5 s');
 const before=m.average();m.push(3);m.push(-1);m.push(NaN);  // tab was hidden / bad values
 assert.equal(m.average(),before,'long gaps and bad values are ignored');
 // one slow frame barely moves a 5 s average (the old 2.5 s counter jumped)
 m.reset();for(let i=0;i<300;i++)m.push(1/60);m.push(0.25);assert(m.average()>55,'one hitch does not tank the average');
 m.reset();assert.equal(m.average(),0);assert(!m.full)}
// ring buffer wraps without losing count (tiny capacity)
{const m=new FpsMeter(5,8);for(let i=0;i<100;i++)m.push(0.1);assert(Math.abs(m.average()-10)<1e-6,'ring buffer wrap')}

// ── AutoQuality ──
const feed=(m:FpsMeter,fps:number,sec:number)=>{for(let i=0;i<Math.round(fps*sec);i++)m.push(1/fps)};
{const m=new FpsMeter(5),a=new AutoQuality('high');
 feed(m,40,2);assert.equal(a.update(m,2),null,'no decision before a full 5 s window');
 feed(m,40,3.1);assert.equal(a.update(m,5.1),'medium','5 s average under 45 → step down');
 m.reset();feed(m,40,5.1);assert.equal(a.update(m,10.2),'low','still slow → low');
 m.reset();feed(m,40,5.1);assert.equal(a.update(m,15.3),null,'already at low: nothing lower');
 m.reset();feed(m,50,5.1);assert.equal(a.update(m,30),null,'50 FPS is between the thresholds: stay');
 m.reset();feed(m,60,5.1);assert.equal(a.update(m,40),'medium','comfortably above 58 → step up');
 // the raise could not hold → drop, and the next raise waits twice as long
 m.reset();feed(m,42,5.1);assert.equal(a.update(m,46),'low');
 assert(a.raiseAfter>=24,'back-off after a failed raise: '+a.raiseAfter);
 m.reset();feed(m,60,5.1);assert.equal(a.update(m,46+12),null,'raise waits for the longer cool-down');
 assert.equal(a.update(m,46+25),'medium','then it tries again')}
{const m=new FpsMeter(5),a=new AutoQuality('high');feed(m,60,6);assert.equal(a.update(m,6),null,'already high at 60 FPS: stay')}

// ── settings storage ──
{const mem=(v:string|null)=>({getItem:()=>v});
 assert.deepEqual(loadGraphics(undefined,mem(null)),{quality:'auto',glass:true,fps:true,autoLevel:'high'},'defaults');
 assert.equal(loadGraphics('low',mem(null)).quality,'low','first run adopts the old save.quality');
 assert.equal(loadGraphics('low',mem('{"quality":"medium"}')).quality,'medium','stored choice wins');
 assert.deepEqual(loadGraphics(undefined,mem('{"quality":"ultra","glass":"x","fps":false,"autoLevel":"low"}')),{quality:'auto',glass:true,fps:false,autoLevel:'low'},'bad values fall back');
 assert.deepEqual(loadGraphics(undefined,mem('not json')).quality,'auto','broken JSON is ignored')}
// presets get cheaper going down
assert(PRESETS.low.pixelRatio<PRESETS.medium.pixelRatio&&PRESETS.medium.pixelRatio<PRESETS.high.pixelRatio);
assert(!PRESETS.low.shadows&&PRESETS.high.shadows);assert(PRESETS.low.particles<PRESETS.high.particles&&PRESETS.low.grass<PRESETS.high.grass);
console.log('PASS: perf — 5 s FPS average, auto quality down/up with back-off, graphics settings storage');
