// A fresh loopback server and a disposable SQLite directory. Never attach
// the browser to the running game, even when testing command confirmations.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { startAdminServer } from '../../apps/server/src/admin/admin-server.js';
import { closeAssetWorkers } from '../../apps/server/src/admin/asset-routes.js';
import { World } from '../../apps/server/src/world/world.js';
import * as items from '../../apps/server/src/world/items.js';
import { requestSave, loadWorldSync } from '../../apps/server/src/world/persistence.js';
import { CommandRegistry } from '../../apps/server/src/net/commands.js';
import createWorld from '../../apps/scripts/src/commands/admin/createworld.js';

const root=resolve(import.meta.dirname,'../..');
const {chromium}=createRequire(join(root,'apps/client/package.json'))('playwright');
const out=resolve(root,process.argv[2]??'artifacts/audit/world-setup');
await mkdir(out,{recursive:true});
const tmp=await mkdtemp(join(out,'fixture-'));
const account={username:'world-audit',accessLevel:'Admin',characters:[]}, password=randomUUID();
let browser,server;
try {
  const commands=new CommandRegistry(),world=new World();
  world._createWorldDone=false;
  const sharedCtx={world,commands,items,persistence:{requestSave,saveDir:tmp}};
  createWorld(sharedCtx);
  server=startAdminServer({port:0,host:'127.0.0.1',scriptsDir:tmp,saveDir:tmp,
    accounts:{accounts:new Map([[account.username,account]]),authenticate:(u,p)=>u===account.username&&p===password?{ok:true,account}:{ok:false}},
    sharedCtx,scriptRuntime:{loaded:[]}});
  if(!server.listening) await new Promise(resolve=>server.once('listening',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||(process.platform==='win32'?'msedge':undefined),headless:true});
  const context=await browser.newContext({viewport:{width:1440,height:940}});
  const login=await context.request.post(base+'/api/auth/login',{data:{username:account.username,password}});
  assert.equal(login.status(),200);
  const page=await context.newPage();
  const errors=[],commandsSent=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',req=>{if(req.url().endsWith('/api/world/cmd'))commandsSent.push(req.postDataJSON());});
  page.setDefaultTimeout(11000);
  const shot=async name=>{
    if(name!=='review') await page.evaluate(()=>window.scrollTo(0,0));
    await page.screenshot({path:join(out,name+'.png'),fullPage:name!=='review'});
  };
  const $=sel=>page.locator('.ws '+sel);
  const press=async name=>page.getByRole('button',{name,exact:true}).click();
  await page.goto(base);
  await page.locator('#tabs details:has([data-tab="world"]) summary').click();
  await page.locator('[data-tab="world"]').click();
  await $('[data-review]').waitFor();
  assert.equal(await $('input[name="facet"]:checked').count(),6);
  assert.equal(await $('input[name="stage"]:checked').count(),11);
  assert.equal(await $('.ws-sources a').count(),5);
  assert.match(await $('.ws-sources a').first().getAttribute('href'),/domain=world&file=world%2Fdecorations.json/);
  assert.match(await $('label:has(input[value="RegionalNPCs"]) .ws-count').textContent(),/^[0-9,]+$/);
  await shot('world');
  // Simulate another administrator's command without applying any world changes.
  await page.route('**/api/world/setup', async route=>{
    const response=await route.fetch();
    await route.fulfill({response,json:{...await response.json(),running:true}});
  }, {times:1});
  await $('[data-refresh]').click();
  await $('[data-result] .ws-hint').waitFor();
  assert(await $('[data-review]').isDisabled());
  // This fixture deliberately omits the dynamic registration scripts.
  await $('[data-plan]').getByText(/Missing world content/).waitFor();
  assert(await $('[data-review]').isDisabled());
  await $('.ws-content summary').click();
  assert.equal(await $('.ws-content a').first().getAttribute('href'), '/puzzle-studio');
  await press('Quests & secrets');
  assert.deepEqual(await $('input[name="stage"]:checked').evaluateAll(nodes=>nodes.map(n=>n.value)),
    ['Doors','QuestNPCs','RuntimeLandmarks']);
  await $('[data-review]:enabled').waitFor();
  assert.equal(commandsSent.length,0);
  await $('[data-facets="none"]').click();
  assert(await $('[data-review]').isDisabled());
  await $('input[name="facet"][value="4"]').check();
  await press('Travel');
  assert.equal(await $('input[name="stage"]:checked').count(),3);
  await $('.ws-destructive summary').click();
  const opened = page.waitForEvent('popup');
  await $('.ws-destructive a').click();
  const storage = await opened;
  await storage.waitForSelector('#ops-panel-storage[data-updated]', {timeout: 11000});
  assert.equal(new URL(storage.url()).hash,'#operations/storage');
  await storage.reload();
  await storage.waitForSelector('#ops-panel-storage[data-updated]', {timeout: 11000});
  await storage.close();
  assert.equal(await $('input[name="facet"]:checked').count(),1);
  assert.equal(await $('input[name="stage"]:checked').count(),3);
  assert.equal(commandsSent.length,0);
  await $('.ws-destructive summary').click();
  await press('Save selection');
  const refreshed=page.waitForResponse(r=>r.url().endsWith('/api/world/setup'));
  await $('[data-refresh]').click();
  await refreshed;
  assert.equal(await $('input[name="facet"]:checked').count(),1);
  assert.equal(await $('input[name="stage"]:checked').count(),3);
  await page.reload();
  await press('Load selection');
  assert.equal(await $('input[name="facet"]:checked').count(),1);
  assert.equal(await $('input[name="stage"]:checked').count(),3);
  await press('Review plan');
  await shot('review');
  await press('Cancel');
  assert.equal(commandsSent.length,0);
  assert.equal(world.items.size,0);

  const run=async()=>{
    await press('Review plan');
    const response=page.waitForResponse(r=>r.url().endsWith('/api/world/cmd'));
    await press('Populate selection');
    const result=await (await response).json();
    assert.equal(result.ok,true,JSON.stringify(result));
    assert(result.persistence.saved);
    assert.deepEqual(result.report.stages.map(s=>s.id),['Teleporters','Moongates','Shrines']);
    await $('[data-result] .ws-ok').waitFor();
    assert.equal(world._createWorldDone,false);
    assert.ok(world.items.size>0);
    for(const it of world.items.values())assert.equal(it.map,4);
    return result.report.added;
  };
  const n=await run();
  assert.equal(n,world.items.size);
  await shot('result');
  const persisted=new World();
  assert.equal(loadWorldSync(persisted,tmp),true);
  assert.equal(persisted.items.size,n);
  assert.equal(persisted._createWorldDone,false);
  assert.equal(await run(),0);
  assert.equal(world.items.size,n);

  await $('.ws-destructive summary').click();
  page.once('dialog',dialog=>dialog.dismiss());
  await press('Recreate world');
  page.once('dialog',dialog=>dialog.dismiss());
  await press('Wipe world');
  assert.equal(commandsSent.length,2);
  assert.deepEqual(commandsSent[0].selection.facets,[4]);
  await page.setViewportSize({width:390,height:844});
  await shot('phone');
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'phone overflow');
  assert.deepEqual(errors,[]);
  console.log('World setup · 6 facets, 11 stages, Tokuno travel',n,'saved, repeated +0, no extra commands, no phone overflow.');
} finally {
  await browser?.close();
  if(server) await new Promise(resolve=>server.close(resolve));
  await closeAssetWorkers();
  await rm(tmp,{recursive:true,force:true});
}
