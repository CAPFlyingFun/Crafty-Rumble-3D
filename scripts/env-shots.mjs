// env agent: screenshots of Home, the flat arena and (if enabled) the experimental hills arena.
// Usage: node scripts/env-shots.mjs [tag]   (build first: npm run build)
import {chromium as pw} from 'playwright'; import chromium from '@sparticuz/chromium';
const tag=process.argv[2]||'shot', out='/home/claude/shots/env/';
const browser=await pw.launch({executablePath:await chromium.executablePath(),args:[...chromium.args,'--enable-webgl','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'],headless:true});
const page=await browser.newPage({viewport:{width:844,height:390},deviceScaleFactor:2});
page.on('pageerror',e=>console.log('PAGEERROR',e.message));page.on('console',m=>{if(m.type()==='error')console.log('CONSOLE',m.text().slice(0,300))});
await page.goto('file://'+process.cwd()+'/dist/index.html');
await page.locator('[data-act=start]').first().waitFor({timeout:30000});
await page.waitForTimeout(1500);
await page.screenshot({timeout:120000,path:out+tag+'-home.png'});
await page.locator('[data-act=start]').first().click();
await page.waitForTimeout(2500);
await page.screenshot({timeout:120000,path:out+tag+'-arena.png'});
await page.waitForTimeout(6000);
await page.screenshot({timeout:120000,path:out+tag+'-arena2.png'});
if(process.argv.includes('--hills-only')){await page.evaluate(()=>localStorage.setItem('cr-exp-hills','1'));await page.reload();await page.locator('[data-act=start]').first().waitFor({timeout:30000});await page.locator('[data-act=start]').first().click({noWaitAfter:true});await page.waitForTimeout(4000);await page.screenshot({timeout:120000,path:out+tag+'-hills.png'});await page.waitForTimeout(12000);await page.screenshot({timeout:120000,path:out+tag+'-hills2.png'});await page.evaluate(()=>localStorage.removeItem('cr-exp-hills'))}
if(process.argv.includes('--hills')){
  // leave the match, switch the experimental arena on in Settings, start again
  await page.evaluate(()=>localStorage.setItem('cr-exp-hills','1'));
  await page.locator('[data-act=pause]').first().click({noWaitAfter:true,timeout:60000});
  await page.waitForTimeout(1500);
  await page.locator('[data-act=quit]').first().click({noWaitAfter:true,timeout:60000});
  await page.waitForTimeout(500);
  await page.locator('[data-act=start]').first().click();
  await page.waitForTimeout(2500);
  await page.screenshot({timeout:120000,path:out+tag+'-hills.png'});
  await page.waitForTimeout(9000);
  await page.screenshot({timeout:120000,path:out+tag+'-hills2.png'});
  await page.evaluate(()=>localStorage.removeItem('cr-exp-hills'));
}
await browser.close();
