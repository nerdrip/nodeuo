import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from '../../apps/client/node_modules/playwright/index.mjs';
import { startAdminServer } from '../../apps/server/src/admin/admin-server.js';
import { World } from '../../apps/server/src/world/world.js';
import { LandProvider } from '../../apps/server/src/world/land-provider.js';

const output=resolve(process.argv[2]||'artifacts/audit/map-workbench');
mkdirSync(output,{recursive:true});
const saveDir=mkdtempSync(join(tmpdir(),'nodeuo-map-editor-'));
const account={ username:'admin', accessLevel:'Admin', banned:false, characters:[] };
const accounts={
  accounts:new Map([['admin',account]]),
  authenticate:(user,password)=>user==='admin' && password==='audit-secret' ? {ok:true,account} : {ok:false,reason:'invalid'},
};
const landProvider=new LandProvider();
const server=startAdminServer({port:0,host:'127.0.0.1', accounts, saveDir,
  scriptsDir:resolve(import.meta.dirname,'../../apps/scripts/src'),
  sharedCtx:{world:new World(),landProvider,spawner:{groups:new Map()},monsters:{kinds:()=>[]},npcs:{kinds:()=>[]}},
});
if (!server.listening) await new Promise(ok=>server.once('listening',ok));
const base='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||'msedge',headless:true});
const page=await browser.newPage({viewport:{width:1440,height:900}});
page.setDefaultTimeout(15000);
const errors=[];
page.on('pageerror',error=>errors.push(String(error)));
page.on('response',res=>{if(res.status()>=500) errors.push(res.url()+' '+res.status());});
const shot=name=>page.screenshot({path:join(output,name+'.png')});
const loaded=()=>page.waitForFunction(()=>!document.getElementById('loading')&&window.ed?.tiles?.length&&document.querySelector('.pal'));
try {
  await page.goto(base+'/login');
  await page.fill('#u','admin');
  await page.fill('#p','audit-secret');
  await Promise.all([page.waitForURL(base+'/'),page.click('#btn')]);
  await page.goto(base+'/editor?facet=1&x=1495&y=1625');
  await loaded();
  const pane=name=>page.click('#map-tabs [data-tab="'+name+'"]');
  const pending=()=>page.evaluate(()=>window.ed.pendingLand.length);
  const review='#editor-dialog[open]';
  const world=()=>page.evaluate(()=>JSON.stringify(window.ed.tiles));
  const idle=()=>page.evaluate(()=>new Promise(resolve=>window.requestAnimationFrame(()=>window.requestAnimationFrame(()=>resolve()))));
  await idle();
  await shot('desktop');
  await page.click('[data-tool=placeStatic]');
  await page.fill('#brush-id','0x0cc8');
  await page.press('#brush-id','Enter');
  await page.locator('#brush-id').blur();
  await page.check('[name=kind][value=land]');
  await page.selectOption('#brush-mode','delta');
  await page.fill('#brush-z','5');
  await page.locator('#brush-z').blur();
  assert.deepEqual(await page.evaluate(()=>{
    const ed=window.ed;
    return [ed.tool,ed.brushId,ed.brushIds.static,ed.placementZAtWorld(ed.cx,ed.cy)-ed.tileAt(ed.cx,ed.cy)[1]];
  }),['paintLand',3,0x0cc8,5]);
  await page.selectOption('#brush-size','4');
  await page.keyboard.down('Control');
  await page.mouse.click(459,410);
  await page.keyboard.up('Control');
  assert.equal(await pending(),0);
  // A wide brush must not raise the same cell twice in one gesture.
  const baseline=await page.evaluate(()=>{
    const ed=window.ed;
    return Object.fromEntries(ed.tiles.map((t,i)=>[[ed.sliceX0+i%ed.sliceW,ed.sliceY0+Math.floor(i/ed.sliceW)].join('|'),t[1]]));
  });
  await page.mouse.move(440,410);
  await page.mouse.down();
  await page.mouse.move(520,434,{steps:10});
  await page.mouse.up();
  const stroke=await page.evaluate(()=>window.ed.pendingLand);
  assert.ok(stroke.length>16);
  for (const cell of stroke) assert.equal(cell.z,baseline[cell.x+'|'+cell.y]+5);
  await page.click('#undo-btn');
  assert.equal(await pending(),0);
  await pane('area');
  const rect=await page.locator('#cv').boundingBox();
  await page.mouse.move(rect.width*.39,rect.height*.44);
  await page.mouse.down();
  await page.mouse.move(rect.width*.57,rect.height*.49,{steps:5});
  await page.mouse.up();
  const bounds=await page.evaluate(()=>window.ed.rectBounds());
  assert.equal(+await page.inputValue('#area-w'),bounds.x1-bounds.x0+1);
  assert.equal(+await page.inputValue('#area-h'),bounds.y1-bounds.y0+1);
  await page.click('#area-preview');
  assert.equal(await pending(),0);
  await page.keyboard.press('Escape');
  assert.equal(await page.isVisible('#cancel-terrain'),false);
  await page.goto(base+'/editor?facet=1&x=2100&y=2200');
  await loaded();
  await pane('area');
  const before=await world();
  await page.fill('#area-w','20');
  await page.fill('#area-h','18');
  await page.click('#area-centre');
  await page.selectOption('#area-shape','island');
  await page.fill('#area-rise','12');
  await page.fill('#area-base','-5');
  await page.fill('#area-shore','2');
  await page.click('#area-preview');
  await page.waitForFunction(()=>window.ed.landPreview?.size>100);
  await idle();
  await shot('terrain');
  const island=()=>page.evaluate(()=>JSON.stringify([...window.ed.landPreview]));
  const first=await island();
  await page.fill('#area-seed','123');
  assert.notEqual(await island(),first);
  await page.fill('#area-seed','42');
  assert.equal(await island(),first);
  await page.fill('#area-w','65');
  assert.equal(await page.isDisabled('#area-apply'),true);
  assert.equal(await page.evaluate(()=>window.ed.landPreview),null);
  await page.fill('#area-w','20');
  assert.equal(await island(),first);
  assert.equal(await world(),before);
  assert.equal(await pending(),0);
  assert.equal(landProvider.editCount(),0);
  for(const name of ['surface','offset','level','slope','hill','island']){
    await page.selectOption('#area-shape',name);
    assert.ok(await page.evaluate(()=>window.ed.landPreview?.size>0),name);
    assert.equal(await world(),before);
  }
  await page.click('#area-apply');
  const changes=await pending();
  assert.equal(changes,JSON.parse(first).length);
  assert.equal(landProvider.editCount(),0);
  await page.click('#undo-btn');
  await page.waitForFunction(s=>JSON.stringify(window.ed.tiles)===s,before);
  assert.equal(await pending(),0);
  await page.click('#redo-btn');
  assert.equal(await pending(),changes);
  await page.selectOption('#facet','0');
  assert.equal(await page.inputValue('#facet'),'1');
  await page.reload();
  await loaded();
  assert.equal(await pending(),changes);
  const malformed=await page.evaluate(()=>{
    const patch={version:1,land:[],statics:[]};
    return [[{x:1,y:1,z:0.1,tileId:3}],Array(16385).fill({x:1,y:1,z:0,tileId:3})].map(land=>{
      try { window.ed.importPatch({...patch,land}); return false; } catch { return true; }
    });
  });
  assert.deepEqual(malformed,[true,true]);
  await page.keyboard.press('Control+s');
  await page.waitForSelector(review);
  assert.match(await page.textContent('#editor-dialog-body'),/Trammel/);
  await shot('review');
  await page.click('[data-dialog-cancel]');
  assert.equal(landProvider.editCount(),0);
  // A rejected batch must stay editable and keep its browser backup.
  await page.route('**/api/map/edit',route=>route.fulfill({status:400,json:{error:'Test rejection'}}),{times:1});
  await page.click('#map-save');
  await page.click('[data-dialog-confirm]');
  await page.waitForFunction(()=>document.querySelector('#editor-toast.error')?.textContent.includes('save stopped'));
  assert.equal(await pending(),changes);
  assert.equal(landProvider.editCount(),0);
  assert.equal(await page.evaluate(()=>document.getElementById('root').inert),false);
  await page.click('#map-save');
  await page.click('[data-dialog-confirm]');
  await page.waitForFunction(()=>!window.ed.saving&&!window.ed.pendingLand.length);
  const restored=new LandProvider();
  assert.equal(restored.loadEditsSync(join(saveDir,'map-edits.json')).loaded,changes);
  for (const [k,[tileId,z]] of JSON.parse(first)) {
    const [x,y]=k.split('|').map(Number);
    assert.deepEqual(restored.landAt(1,x,y),{tileId,z});
  }
  assert.equal(restored.editCount(),changes);
  assert.equal(await page.evaluate(()=>window.localStorage.getItem('uo-editor-draft')),null);
  await page.reload();
  await loaded();
  assert.equal(await pending(),0);
  await pane('build');
  await page.click('button[onclick="ed.startAddSpawner()"]');
  await page.waitForFunction(()=>window.ed.tool==='select');
  await page.keyboard.press('Escape');
  await pane('view');
  assert.equal(await page.locator('[data-opacity]').count(),7);
  for (const width of [768,375]) {
    await page.setViewportSize({width,height:820});
    for (const tab of ['view','build','paint','area']) {
      await pane(tab);
      await idle();
      assert.equal(await page.evaluate(()=>document.getElementById('map-panes').scrollWidth-document.getElementById('map-panes').clientWidth),0,tab);
    }
    await shot('narrow-'+width);
    await page.click('#side-toggle');
    assert.equal(await page.isVisible('#side'),false);
    await page.click('#side-toggle');
  }
  await page.click('#side-toggle');
  await page.click('#pan-map');
  const beforePan=await page.evaluate(()=>window.ed.cx);
  const cdp=await page.context().newCDPSession(page);
  for (const [type,x] of [['touchStart',160],['touchMove',281],['touchEnd',0]]) {
    await cdp.send('Input.dispatchTouchEvent',{type,touchPoints:x?[{x,y:280}]:[]});
  }
  await cdp.detach();
  assert.notEqual(await page.evaluate(()=>window.ed.cx),beforePan);
  assert.equal(await pending(),0);
  console.log({changes});
  assert.deepEqual(errors,[]);
} catch (error) {
  console.error(errors);
  await shot('failure');
  throw error;
} finally {
  await browser.close();
  await new Promise(ok=>server.close(ok));
  rmSync(saveDir,{recursive:true,force:true});
}
console.log('Map workbench passed on an isolated shard.');
