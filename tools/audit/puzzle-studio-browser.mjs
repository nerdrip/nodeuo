// Run from the repository root with node tools/audit/puzzle-studio-browser.mjs.
// Uses an isolated library and loopback admin server. No production world or account.
import { strict as assert } from 'node:assert';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from '../../apps/client/node_modules/playwright/index.mjs';
import { startAdminServer } from '../../apps/server/src/admin/admin-server.js';
import { World } from '../../apps/server/src/world/world.js';
import { CommandRegistry } from '../../apps/server/src/net/commands.js';
import register from '../../apps/scripts/src/commands/system/puzzles.js';

const out = resolve('artifacts/audit/puzzle-studio');
await mkdir(out, { recursive:true });
const saveDir = await mkdtemp(join(tmpdir(), 'nodeuo-puzzle-audit-'));
const user = { username:'puzzle-auditor', accessLevel:'Admin', characters:[] };
const token = randomUUID();
const accounts = {
  accounts:new Map([[user.username,user]]),
  authenticate:(name,password) => name === user.username && password === token
    ? {ok:true,account:user} : {ok:false,reason:'denied'},
};
const api = { world:new World(), commands:new CommandRegistry(), systems:{}, persistence:{saveDir} };
const dispose = register(api);
const server = startAdminServer({
  port:0, host:'127.0.0.1', accounts, saveDir,
  scriptsDir:resolve('apps/scripts/src'), sharedCtx:api,
});
let browser, page;
try {
  if (!server.listening) await once(server,'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'msedge'});
  page = await browser.newPage({viewport:{width:1440,height:950}, reducedMotion:'reduce'});
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('response', r => { if (r.status()>=500) errors.push(r.url() + ' · ' + r.status()); });
  const click = q => page.locator(q).click();
  const button = name => page.getByRole('button',{name,exact:true});
  const field = (id,value) => page.fill('#'+id,value);
  const shot = async name => {
    await page.mouse.move(1,1);
    const problems = await page.evaluate(() => ({
      overflow:document.documentElement.scrollWidth>innerWidth,
      empty:[...document.querySelectorAll('button')].filter(e => !e.textContent.trim() && !e.getAttribute('aria-label')).length,
      unlabeled:[...document.querySelectorAll('input,textarea,select')].filter(e => !e.labels?.length && !e.getAttribute('aria-label')).length,
      duplicateIds:[...document.querySelectorAll('[id]')].filter(e => e !== document.getElementById(e.id)).length,
    }));
    assert.deepEqual(problems,{overflow:false,empty:0,unlabeled:0,duplicateIds:0}, name);
    await page.screenshot({path:join(out,name+'.png'),fullPage:true});
  };
  const waitSave = async action => {
    const saved = page.waitForResponse(r => r.url().endsWith('/api/puzzle-studio/save'));
    await action();
    const response = await saved;
    const data = await response.json();
    assert(response.ok() && !data.error, data.error || String(response.status()));
    await page.waitForSelector('main:not([inert])');
    return data;
  };
  const confirm = selector => async () => { await click(selector); await click('#confirm'); };
  const login = await page.request.post(base+'/api/auth/login',{data:{username:user.username,password:token}});
  assert(login.ok());
  await page.goto(base+'/puzzle-studio');
  await page.waitForSelector('#board button');
  assert.equal(await page.locator('#board button').count(),9);
  assert(await page.isDisabled('#publish'));
  assert(await page.isDisabled('#name'));
  assert(await page.isDisabled('#sync'));
  await shot('lanterns');
  await button('View on map').click();
  await page.waitForFunction(()=>!document.getElementById('terrainNote').textContent.includes('Loading'));
  assert(await page.isHidden('#pick'));
  await click('#cancelSite');
  async function solve() {
    for (let i=0;i<32 && !await page.locator('#feedback.success').count();i++) {
      await button('Next move').click();
      await click('#board [data-focus]');
    }
    assert.equal(await page.locator('#feedback.success').count(),1);
  }
  await solve();
  await button('Next stage →').click();
  await shot('sliding');
  await solve();
  await button('Next stage →').click();
  await shot('sequence');
  await solve();
  await click('#duplicate');
  assert(await page.isDisabled('#publish'));
  assert.match(await page.innerText('#checks'),/unique reward/);
  await click('#close');
  await field('id','tide-forgot');
  assert(await page.isDisabled('#save'));
  await click('#reset');
  await click('#confirm');
  await click('#create');
  await field('name','A line of lamps');
  await field('id','audit-route');
  await field('title','Test mariner');
  await click('#secret');
  await click('#station');
  await field('x','99999');
  assert(await page.isDisabled('#publish'));
  await waitSave(()=>click('#save'));
  await click('#close');
  await page.reload();
  await page.waitForSelector('#board button');
  assert.equal(await page.inputValue('#x'),'99999');
  await field('x','1502');
  await click('#openPicker');
  await page.waitForFunction(()=>!document.getElementById('terrainNote').textContent.includes('Loading'));
  await page.waitForFunction(()=>document.getElementById('landmark').options.length>1);
  await shot('map');
  await page.locator('#terrain').press('ArrowRight');
  await click('#pick');
  assert.equal(await page.inputValue('#x'),'1503');
  await page.route('**/api/map/slice?*', route=>route.fulfill({json:{tiles:[]}}));
  await click('#openPicker');
  await page.getByText('Grid only.',{exact:false}).waitFor();
  assert(await page.isDisabled('#useLand'));
  await page.selectOption('#landmark',{index:1});
  await click('#cancelSite');
  assert.equal(await page.inputValue('#x'),'1503');
  await page.unroute('**/api/map/slice?*');
  await click('#add');
  await page.selectOption('#kind','order');
  await click('#confirm');
  await button('Clear').click();
  assert(await page.isDisabled('#test'));
  for (const i of [1,3,7,7]) await click('[data-cell="'+i+'"]');
  await button('Write clue').click();
  await click('#confirm');
  await field('hint','Follow the sky, the sea, then listen twice.');
  await field('name','A bell on the water');
  await shot('editor');
  await click('#test');
  for (const i of [1,0]) await click('[data-cell="'+i+'"]');
  assert.match(await page.innerText('#feedback'),/Wrong sign/);
  await solve();
  const published = await waitSave(confirm('#publish'));
  assert.equal(published.published.length,1);
  assert.deepEqual(published.published[0].stages[1].target,[1,3,7,7]);
  assert.equal(published.published[0].secret,true);
  assert.equal(published.drafts.length,0);
  await click('#close');
  assert.equal(api.world.items.size,0);
  api.world._createWorldDone=true;
  await click('#refresh');
  await page.waitForSelector('#sync:enabled');
  const synced=await waitSave(confirm('#sync'));
  assert.equal(synced.placed['audit-route'],2);
  assert.equal(api.world.items.size,7);
  await click('#close');
  await click('#story');
  await field('name','Unfinished revision');
  await waitSave(()=>click('#save'));
  await click('#close');
  const [backup]=await Promise.all([page.waitForEvent('download'),click('#export')]);
  assert.equal(backup.suggestedFilename(),'puzzle-trails.json');
  const copy=JSON.parse(await readFile(await backup.path(),'utf8'));
  assert.equal(copy.drafts.length,1);
  assert.equal(copy.published.length,1);
  assert.deepEqual(copy,JSON.parse(await readFile(join(saveDir,'puzzle-trails.json'),'utf8')));
  await click('#manage .danger');
  await waitSave(()=>click('#confirm'));
  assert.equal(await page.inputValue('#name'),'A line of lamps');
  await click('#close');
  const removed = await waitSave(confirm('#manage .danger'));
  assert.equal(removed.published.length,0);
  assert.equal(api.world.items.size,5);
  await click('#close');
  await click('#station');
  for (const width of [930,768,360]) {
    await page.setViewportSize({width,height:820});
    await shot('layout-'+width);
  }
  const saved = await page.request.post(base+'/api/puzzle-studio/save',{
    headers:{origin:base}, data:{ action:'draft',revision:removed.revision,
      trail:{id:'damaged-draft',stages:[{kind:'order',start:[4],target:[99]}]} },
  });
  assert(saved.ok());
  await page.reload();
  await page.waitForSelector('#board button');
  assert.equal(await page.locator('#board button').count(),9);
  assert(await page.isDisabled('#publish'));
  assert.match(await page.innerText('#alert'),/replaced/);
  assert.deepEqual(errors,[]);
  console.log('Puzzle Studio · three playtests, duplicate, validation, draft, map, terrain fallback, publish, sync, discard, remove, repair and responsive layouts OK.');
} catch (error) {
  await page?.screenshot({path:join(out,'failure.png'),fullPage:true}).catch(()=>{});
  throw error;
} finally {
  await browser?.close();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  dispose();
  if (saveDir.startsWith(join(tmpdir(),'nodeuo-puzzle-audit-'))) await rm(saveDir,{recursive:true,force:true,maxRetries:3});
}
