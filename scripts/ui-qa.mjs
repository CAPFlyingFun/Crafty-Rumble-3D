// UI QA click-through (agent ui). Run after `npm run build`:
//   node scripts/ui-qa.mjs [outDir] [WxH ...]
// Uses ONE browser page for every size and screenshot (only resizes the viewport between passes).
import {chromium as pw} from 'playwright';
import chromium from '@sparticuz/chromium';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {mkdirSync} from 'node:fs';
const out=process.argv[2]||'/home/claude/shots/ui';mkdirSync(out,{recursive:true});
const sizes=(process.argv.slice(3).length?process.argv.slice(3):['932x430','667x375']).map(s=>s.split('x').map(Number));
const browser=await pw.launch({executablePath:await chromium.executablePath(),args:[...chromium.args,'--enable-webgl','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'],headless:true});
const page=await browser.newPage({viewport:{width:sizes[0][0],height:sizes[0][1]},deviceScaleFactor:2,hasTouch:false});
const errors=[];page.on('pageerror',e=>{errors.push(e.message);console.log('PAGE ERROR',e.message)});
page.on('console',m=>{if(m.type()==='error')console.log('CONSOLE',m.text().slice(0,200))});
await page.goto(pathToFileURL(resolve('dist/index.html')).href+'?debug&introScale=25');
// Seed a save with every chest state + enough coins, then reload ONCE so the home screen shows them.
// (the game only writes its save after the first change, so tap a commander once to create it)
await page.locator('[data-act=commander]').click();await page.locator('[data-commander=rusty]').click();await page.locator('[data-page=home]').first().click();
await page.evaluate(()=>{const k='crafty-rumble-v0.1';const s=JSON.parse(localStorage.getItem(k)||'null');if(!s)return;
 const now=Date.now();s.credits=2400;s.gems=37;s.trophies=140;s.chests=[{kind:'wood',readyAt:now-1000},{kind:'wood',readyAt:now+7*60000},{kind:'wood',readyAt:null}];
 // a LONG free build (9 blocks wide + a tower) to check nothing covers the machine in the Workshop
 s.inventory.sugar=30;s.blueprints.Free=[{id:'core',x:0,y:0,z:0},...[-4,-3,-2,-1,1,2,3,4].map(x=>({id:'sugar',x,y:0,z:0})),...[1,2,3].map(y=>({id:'sugar',x:4,y,z:0}))];localStorage.setItem(k,JSON.stringify(s))});
await page.reload();
const calls=async(tag)=>console.log(`[${tag}] draw calls:`,await page.evaluate(()=>window.__cr?.view.renderer.info.render.calls),'triangles:',await page.evaluate(()=>window.__cr?.view.renderer.info.render.triangles));
const shot=async(name)=>{await page.waitForTimeout(250);await page.screenshot({path:`${out}/${name}.png`,timeout:120000});console.log('shot',name)};
// Report anything that overflows the viewport or is a too-small tap target (<44 px on the short side... we report <40).
const audit=async(tag)=>{const r=await page.evaluate(()=>{const W=innerWidth,H=innerHeight,bad=[],small=[];
 for(const el of document.querySelectorAll('button,select,.pill,.card,.sidebar,.build,.plate,.reward,.shop-card,.modal')){const b=el.getBoundingClientRect();if(!b.width||!b.height)continue;
  const cs=getComputedStyle(el);if(cs.visibility==='hidden'||el.closest('.rotate-cover'))continue;
  if(b.right>W+1||b.bottom>H+1||b.left<-1||b.top<-1)bad.push(`${el.className||el.tagName} ${b.left|0},${b.top|0} ${b.width|0}x${b.height|0}`);
  if((el.tagName==='BUTTON'||el.tagName==='SELECT')&&Math.min(b.width,b.height)<40&&!el.closest('.partgrid'))small.push(`${(el.dataset.act||el.dataset.edit||el.dataset.nudge||el.dataset.category||el.dataset.side||el.className||el.textContent).toString().slice(0,24)} ${b.width|0}x${b.height|0}`)}
 // text clipped inside its box
 const clipped=[];for(const el of document.querySelectorAll('.part-name,.part-stats em,.reward,.slot b,.setting,.statbar span,.road-top')){if(el.scrollWidth>el.clientWidth+1)clipped.push(el.className+':'+el.textContent.slice(0,20))}
 return {bad,small,clipped}});
 console.log(`[${tag}] offscreen:${r.bad.length} small:${r.small.length} clipped:${r.clipped.length}`);for(const k of ['bad','small','clipped'])if(r[k].length)console.log('  '+k+': '+r[k].slice(0,14).join(' | '))};
for(const [W,H] of sizes){const t=`${W}x${H}`;await page.setViewportSize({width:W,height:H});
 await page.locator('[data-act=start]:not([disabled])').waitFor({timeout:30000});
 await shot(`${t}-1-home`);await calls(t+' home');
 const tip=async()=>{const n=page.locator('[data-guide=next]');if(await n.count()){await n.click();return true}return false};
 await tip(); // first-time guide: Home tip → nextawait audit(t+' home');
 await page.locator('[data-act=settings]').first().click();await shot(`${t}-2-settings`);await audit(t+' settings');
 await page.locator('.modal [data-act=settings]').last().click();
 await page.locator('[data-page=garage]').click();await page.waitForTimeout(400);await shot(`${t}-3-workshop`);await audit(t+' workshop');
 await tip();await tip(); // Workshop tips 2 and 3 (tip 4 waits for the arena)
 // Switch to Free blocks and try a direct 3D placement: tap a part then tap near the machine's centre
 await page.locator('[data-build=Free]').click();await page.locator('[data-category=Frame]').click();
 await page.waitForTimeout(1200);await shot(`${t}-3b-long-build`);
 await page.locator('[data-select=sugar]').click();
 const c=await page.locator('.build canvas').boundingBox();
 await page.mouse.click(c.x+c.width*.5,c.y+c.height*.42);await page.waitForTimeout(300);
 await shot(`${t}-4-ghost`);await audit(t+' ghost');
 if(await page.locator('[data-act=ghostPlace]:not([disabled])').count())await page.locator('[data-act=ghostPlace]').click();
 else if(await page.locator('[data-act=ghostCancel]').count())await page.locator('[data-act=ghostCancel]').click();
 await page.locator('[data-edit=remove]').click();await page.mouse.click(c.x+c.width*.5,c.y+c.height*.42);await page.waitForTimeout(300);await shot(`${t}-5-remove`);
 if(await page.locator('[data-act=ghostCancel]').count())await page.locator('[data-act=ghostCancel]').click();
 await page.locator('[data-category=Tool]').click();await shot(`${t}-6-tools`);await audit(t+' tools');
 if(await page.locator('[data-upcard]').count()){await page.locator('[data-upcard]').first().click();await shot(`${t}-6c-upgrade-card`);await audit(t+' upgrade card');await page.locator('[data-act=closeUp]').click()}
 await page.locator('[data-side=commander]').click();await shot(`${t}-6b-commander`);await page.locator('[data-side=parts]').click();
 await page.locator('[data-act=resetBlueprint]').click();await page.locator('[data-build=Fixed]').click();
 await page.locator('[data-act=test]').click();await page.waitForTimeout(1500);await shot(`${t}-7-testdrive`);await calls(t+' arena');
 if(await page.locator('[data-guide=next]').count()){await page.locator('[data-guide=next]').click()}await audit(t+' arena manual');
 await page.locator('#intro').waitFor({state:'detached',timeout:60000}).catch(()=>{});
 if(await page.locator('.hud-right [data-mode=auto]').count())await page.locator('.hud-right [data-mode=auto]').click();await page.waitForTimeout(1500);await shot(`${t}-8-auto`);
 await page.locator('[data-act=pause]').first().click();await shot(`${t}-8b-pause`);await audit(t+' pause');
 if(process.env.QA_FAST){await page.locator('.pause-card [data-act=quit]').click();
  await page.locator('[data-act=start]').click();const t0=Date.now();await page.waitForTimeout(250);await shot(`${t}-10a-intro-find`);
  await page.waitForTimeout(Math.max(0,26000-(Date.now()-t0)));await shot(`${t}-10b-intro-vs`);
  if(await page.locator('#intro').count()){await page.locator('#intro').click({force:true});await page.waitForTimeout(200);await shot(`${t}-10c-intro-skip`)}
  await page.locator('[data-act=pause]').first().click();await page.locator('.pause-card [data-act=quit]').click()}else{await page.locator('.pause-card [data-act=pause]').click();
 await page.locator('.results').waitFor({timeout:900000});await shot(`${t}-9-results-test`);
 await page.locator('[data-act=continue]').click();
 await page.locator('[data-act=start]').click();await page.waitForTimeout(400);if(await page.locator('#intro').count())await page.locator('#intro').click({force:true});
 // software rendering runs the match in slow motion, so allow a long wait
 const ko=page.locator('.ko-banner');await ko.waitFor({timeout:900000});await page.waitForTimeout(400);await shot(`${t}-10-ko`);
 await page.locator('.results').waitFor({timeout:120000});await shot(`${t}-11-results`);await audit(t+' results');
 await page.locator('[data-act=continue]').click();}
 // back to manual driving so the next pass starts the same way
 await page.locator('[data-page=shop]').click();await shot(`${t}-12-shop`);await audit(t+' shop');
 await page.locator('[data-shop=upgrades]').click();await shot(`${t}-13-upgrades`);
 await page.locator('[data-page=home]').click();
 await page.evaluate(()=>{const k='crafty-rumble-v0.1';const s=JSON.parse(localStorage.getItem(k));s.mode.landscape='manual';localStorage.setItem(k,JSON.stringify(s))});
}
// Settings → Export save code → Import it back (the page reloads with the same save)
await page.locator('[data-act=settings]').first().click();await page.locator('[data-act=exportSave]').click();await page.waitForTimeout(300);
await shot('settings-export');const code=await page.locator('#saveCode').inputValue();console.log('save code length',code.length);
page.on('dialog',d=>d.type()==='prompt'?d.accept(code):d.accept());
const trophiesBefore=await page.evaluate(()=>JSON.parse(localStorage.getItem('crafty-rumble-v0.1')).trophies);
await page.locator('[data-act=importSave]').click();await page.waitForLoadState('load');await page.locator('[data-act=start]:not([disabled])').waitFor({timeout:60000});
const trophiesAfter=await page.evaluate(()=>JSON.parse(localStorage.getItem('crafty-rumble-v0.1')).trophies);
console.log('import round-trip',trophiesBefore===trophiesAfter?'OK':'MISMATCH',trophiesBefore,trophiesAfter);
console.log(errors.length?'ERRORS: '+errors.join(' ; '):'no page errors');
await browser.close();
