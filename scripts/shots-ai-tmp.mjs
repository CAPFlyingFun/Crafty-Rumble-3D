import {chromium as pw} from 'playwright'; import chromium from '@sparticuz/chromium';
const W=+process.env.W||844,H=+process.env.H||390,tag=W+'x'+H,dir='/home/claude/shots/ai/';
const browser=await pw.launch({executablePath:await chromium.executablePath(),args:[...chromium.args,'--enable-webgl','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'],headless:true});
const page=await browser.newPage({viewport:{width:W,height:H},deviceScaleFactor:2});
page.on('pageerror',e=>console.log('PAGEERROR',e.message));
await page.goto('file:///home/claude/wt-ai/dist/index.html');
await page.locator('[data-act=start]:not([disabled])').waitFor({timeout:60000});
// seed a mid-game save once (one reload), then reuse this page for every shot
await page.evaluate(()=>{const k='crafty-rumble-v0.1';const ST=[{id:'core',x:0,y:0,z:0},{id:'stick',x:-1,y:0,z:0},{id:'wood',x:1,y:0,z:0},{id:'battery',x:0,y:1,z:0},{id:'motor',x:-1,y:1,z:0},{id:'drill',x:2,y:0,z:0},{id:'cap',x:-1,y:0,z:-1},{id:'cap',x:-1,y:0,z:1},{id:'cap',x:1,y:0,z:-1},{id:'cap',x:1,y:0,z:1}];const s=JSON.parse(localStorage.getItem(k))||{credits:0,xp:300,wins:6,losses:3,inventory:{core:1,stick:4,wood:5,battery:2,motor:2,drill:1,ram:2,cap:6,sugar:8,cardboard:4,can:2},levels:{drill:2},blueprints:{Fixed:ST,Free:ST},build:'Fixed',mode:{portrait:'auto',landscape:'auto'},quality:'auto'};Object.assign(s,{trophies:185,gems:14,credits:640,streak:2,bestStreak:4,
 chests:[{kind:'wood',battles:0},{kind:'silver',battles:1},{kind:'gold',battles:2}],shards:{rusty:12,zippy:3},roadClaimed:[30,60,100,150]});
 s.mode.landscape='auto';localStorage.setItem(k,JSON.stringify(s))});
await page.reload();await page.locator('[data-act=start]:not([disabled])').waitFor({timeout:60000});await page.waitForTimeout(800);
await page.screenshot({path:dir+tag+'-home.png'});
for(const [sel,name] of [['[data-prog=missions]','missions'],['[data-prog=daily]','daily'],['[data-prog=road]','road'],['[data-prog=chest][data-arg="2"]','chest-gold']]){
 await page.locator(sel).first().click();await page.waitForTimeout(400);await page.screenshot({path:dir+tag+'-'+name+'.png'});await page.locator('[data-prog=close]').click();await page.waitForTimeout(200)}
await page.locator('[data-prog=chest][data-arg="0"]').click();await page.waitForTimeout(300);await page.screenshot({path:dir+tag+'-chest-wood.png'});
await page.locator('[data-prog=open]').click();await page.waitForTimeout(900);await page.screenshot({path:dir+tag+'-loot.png'});
await page.locator('[data-prog=collect]').click();await page.waitForTimeout(300);
if(process.env.NOBATTLE){await browser.close();process.exit(0)}
await page.locator('[data-act=start]').click();await page.waitForTimeout(2500);await page.screenshot({path:dir+tag+'-battle.png'});
await page.locator('.results').waitFor({timeout:400000});await page.waitForTimeout(600);await page.screenshot({path:dir+tag+'-results.png'});
console.log('done');await browser.close();
