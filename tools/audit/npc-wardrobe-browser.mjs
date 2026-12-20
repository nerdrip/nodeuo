// Real admin pages and art, temporary definitions, no connection to a live shard.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { startAdminServer } from '../../apps/server/src/admin/admin-server.js';
import { closeAssetWorkers } from '../../apps/server/src/admin/asset-routes.js';
import { MonsterRegistry } from '../../apps/server/src/world/monsters.js';
import { NpcRegistry } from '../../apps/server/src/world/npcs.js';
import registerData from '../../apps/scripts/src/data.js';
import { readDefinitionLayers } from '../../apps/scripts/src/_definition-layers.js';
import { registerMobileTypes } from '../../apps/scripts/src/_mobile-types.js';

const root=resolve(import.meta.dirname,'../..');
const {chromium}=createRequire(join(root,'apps/client/package.json'))('playwright');
const scratch=join(root,'artifacts/audit');
const out=resolve(root,process.argv[2]??'artifacts/audit/npc-wardrobe');
await mkdir(out,{recursive:true});
await mkdir(scratch,{recursive:true});
const tmp=await mkdtemp(join(scratch,'nodeuo-wardrobe-'));
const scriptsDir=join(tmp,'apps/scripts/src'), cfg=join(scriptsDir,'data/config');
const installed=join(root,'apps/scripts/src/data/config');
const account={username:'test-operator',accessLevel:'Admin'}, password=randomUUID();
const api={log(){}}, errors=[], writes=[], previews=[];
const desktop={width:1440,height:950}, phone={width:390,height:850};
let browser,server,page,reloaded=0;
const shot=name=>page.screenshot({path:join(out,name+'.png')});
const draft=async()=>JSON.parse(await page.locator('#summary pre').textContent());
const action=name=>page.locator('#form [data-action="'+name+'"]').click();
const npcOutfit=()=>readDefinitionLayers(cfg,'npcs').overrides;
const item=(pieces,name)=>pieces.find(p=>p.template===name);
const noOverflow=async element=>assert.ok(await element.evaluate(el=>el.scrollWidth<=el.clientWidth+1),
  'Content overflows the available width');

try {
  await mkdir(cfg,{recursive:true});
  const files=['npcs','monsters','mobile-types','items','item-types','skills','loot-tables'];
  for (const name of files) await copyFile(join(installed,name+'.json'),join(cfg,name+'.json'));
  const imported=JSON.parse(await readFile(join(cfg,'mobile-types.json'),'utf8'));
  function load() {
    api.npcs=new NpcRegistry();
    api.monsters=new MonsterRegistry();
    registerData(api,cfg);
    registerMobileTypes(api,imported);
  }
  load();
  server=startAdminServer({port:0,host:'127.0.0.1',scriptsDir,clientAppDir:join(root,'apps/client'),saveDir:join(tmp,'save'),
    accounts:{accounts:new Map([[account.username,account]]),authenticate:(u,p)=>u===account.username&&p===password?{ok:true,account}:{ok:false}},
    sharedCtx:api,scriptRuntime:{loaded:[],load:async()=>{load();reloaded++;}}});
  if (!server.listening) await new Promise(ok=>server.once('listening',ok));
  const base='http://127.0.0.1:'+server.address().port;
  const channel=process.env.BROWSER_CHANNEL||(process.platform==='win32'?'msedge':undefined);
  browser=await chromium.launch({channel,headless:true});
  const context=await browser.newContext({viewport:desktop,reducedMotion:'reduce'});
  const login=await context.request.post(base+'/api/auth/login',{data:{username:account.username,password}});
  assert.equal(login.status(),200);
  const catalogue=async()=>{
    const response=await context.request.get(base+'/api/npc-studio/catalog');
    assert.ok(response.ok());
    const {records}=await response.json();
    return Object.fromEntries(records.filter(r=>r.kind==='npcs').map(r=>[r.data.definitionId,r]));
  };
  const initial=await catalogue();
  page=await context.newPage();
  page.setDefaultTimeout(25000);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',req=>{
    if (req.method()==='PUT') writes.push(new URL(req.url()).pathname);
  });
  page.on('response',res=>{
    const {pathname,searchParams}=new URL(res.url());
    if (res.status()>=400) errors.push(pathname+' '+res.status());
    if (pathname==='/api/dressing-room/preview') previews.push({
      mode:searchParams.get('mode'),view:searchParams.get('view'),body:searchParams.get('body'),
      frames:Number(res.headers()['x-frame-count']),missing:res.headers()['x-missing-layers'],
    });
  });
  const selected=id=>page.waitForFunction(id=>document.querySelector('[data-field=definitionId]')?.value===id,id);
  const tab=()=>page.click('#tabs [data-tab=outfit]');
  const portrait=()=>page.locator('#illustration img').waitFor();
  const room=page.frameLocator('#fittingRoom');
  const rendered=async()=>{
    for (const id of ['paperdoll','map']) {
      const canvas=room.locator('.surface[aria-busy=false] #'+id);
      await canvas.waitFor();
      assert.ok(await canvas.evaluate(c=>c.width>1&&c.height>1));
    }
  };
  async function fitting(body) {
    await action('fitting');
    await page.waitForSelector('#fittingDialog[open]');
    await room.locator('#useOutfit:enabled').waitFor();
    await rendered();
    assert.equal(await room.locator('#body').inputValue(),String(body));
    assert.equal(await room.locator('#standaloneActions').isVisible(),false);
  }
  async function finish(button) {
    await room.locator('#'+button).click();
    await page.locator('#fittingDialog[open]').waitFor({state:'hidden'});
    await portrait();
  }
  const hueButton=layer=>room.locator('#equipped [data-hue="'+layer+'"]');
  const hue=layer=>hueButton(layer).locator('span:last-child').textContent();
  async function dye(layer,value) {
    await hueButton(layer).click();
    await room.locator('#hueId').fill(String(value));
    await room.locator('#applyHue').click();
    await rendered();
    assert.equal(await hue(layer),String(value));
  }
  for (const id of ['mage','farmer','banker']) {
    await page.goto(base+'/npc-studio?kind=npcs&id='+id);
    await selected(id);
    await tab();
    await portrait();
    assert.equal((await draft()).outfit,initial[id].data.outfit);
    await page.locator('#form [data-action=variants]').waitFor();
    await page.locator('#form [data-action=fitting]').waitFor();
  }
  const original=await draft();
  const body=original.bodyId;
  const originals=await page.isVisible('#modes');
  if (originals) await page.click('#modes [data-mode=classic]');
  await fitting(body);
  assert.equal(previews.at(-1).mode,'classic');
  await shot('classic');
  const startHue=await hue(20);
  await room.locator('#clear').click();
  assert.equal(await room.locator('#equipped .piece').count(),0);
  await room.locator('#sets').selectOption('npc');
  await rendered();
  assert.equal(await hue(20),startHue);
  await dye(20,38);
  await finish('cancelOutfit');
  assert.deepEqual(await draft(),original,'Cancelling the fitting room changed the NPC');
  assert.ok(await page.isDisabled('#save'));
  if (originals) await page.click('#modes [data-mode=originals]');

  await action('variants');
  await page.fill('#variantName','Trading hall');
  await page.fill('#variantWeight','3');
  await action('duplicateVariant');
  assert.equal(await page.inputValue('#variantSelect'),'1');
  await page.fill('#variantName','Night shift');
  await page.fill('#variantWeight','1');
  await fitting(body);
  assert.equal(previews.at(-1).mode,originals?'originals':'classic');
  assert.equal(await hue(20),startHue);
  await dye(20,1157);
  await dye(17,1107);
  await dye(3,1109);
  // Exercise an item template and a raw graphic on different layers.
  await room.locator('#source').selectOption('definition');
  await room.locator('#search').fill('broadsword');
  await room.locator('#results [title^="broadsword ·"]').click();
  await room.locator('#source').selectOption('equipment');
  await room.locator('#search').fill('0x1718');
  await room.locator('#results [data-index]').first().click();
  // Body switches are for inspection. Only the outfit returns to the draft.
  await room.locator('#body').selectOption('401');
  await rendered();
  await shot('fitting');
  await finish('useOutfit');
  const changed=await draft();
  assert.equal(changed.bodyId,original.bodyId);
  assert.equal(changed.hue,original.hue);
  const {variants}=changed.outfit;
  assert.deepEqual(variants.map(v=>[v.name,v.weight]),[['Trading hall',3],['Night shift',1]]);
  const [first,second]=variants.map(v=>v.items);
  assert.equal(item(first,'cloak').hue,Number(startHue));
  assert.ok(item(first,'feathered-hat'));
  assert.ok(!item(first,'broadsword'));
  assert.ok(item(second,'broadsword'));
  assert.equal(item(second,'cloak').hue,1157);
  assert.equal(item(second,'doublet').hue,1107);
  assert.equal(item(second,'shoes').hue,1109);
  assert.ok(!item(second,'feathered-hat'));
  assert.ok(second.some(p=>p.itemId===0x1718&&p.layer===6));
  assert.equal(await page.textContent('#chance'),'25%');
  await page.selectOption('#variantSelect','0');
  assert.equal(await page.textContent('#chance'),'75%');
  await action('drawVariant');
  assert.match(await page.textContent('#toast'),/Drawn.*(Trading hall.*75%|Night shift.*25%)/);
  assert.deepEqual(await draft(),changed,'Testing a draw should only change the viewed variant');
  await page.selectOption('#variantSelect','1');
  await portrait();
  assert.deepEqual(npcOutfit(),[]);
  assert.deepEqual(writes,[]);
  assert.equal(reloaded,0);
  await shot('draft');

  await page.click('#save');
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='Saved');
  const saved=await catalogue();
  assert.equal(saved.banker.origin,'override');
  assert.deepEqual(saved.banker.defaultData,initial.banker.data);
  assert.deepEqual(saved.banker.data.outfit,changed.outfit);
  assert.deepEqual(saved.mage,initial.mage);
  assert.deepEqual(saved.farmer,initial.farmer);
  assert.deepEqual(api.npcs.get('banker').outfit,changed.outfit);
  assert.deepEqual(npcOutfit().map(r=>r.definitionId),['banker']);

  await page.reload();
  await selected('banker');
  await tab();
  await page.selectOption('#variantSelect','1');
  await portrait();
  assert.equal(await page.inputValue('#variantName'),'Night shift');
  assert.ok(await page.isDisabled('#save'),'Selecting a variant dirtied a saved definition');
  await shot('variants');
  await page.setViewportSize(phone);
  await noOverflow(page.locator('html'));
  await page.locator('#variantSelect').evaluate(el=>el.scrollIntoView({block:'center'}));
  await shot('phone');
  await fitting(body);
  assert.equal(await hue(20),'1157');
  await noOverflow(page.locator('#fittingDialog'));
  await noOverflow(room.locator('html'));
  await shot('phone-fitting');
  await finish('cancelOutfit');
  await page.setViewportSize(desktop);

  // An empty variant may exist during editing, but it cannot reach disk.
  await action('newVariant');
  assert.equal(await page.inputValue('#variantSelect'),'2');
  assert.deepEqual((await draft()).outfit.variants[2].items,[]);
  await page.click('#save');
  assert.match(await page.textContent('#toast'),/empty variant/i);
  assert.equal(reloaded,1);
  assert.deepEqual(writes,['/api/npc-studio/definition']);
  assert.deepEqual(npcOutfit()[0].outfit,changed.outfit);
  await action('deleteVariant');
  await page.click('#confirm');
  await page.waitForFunction(()=>document.querySelector('#variantSelect')?.options.length===2);
  assert.ok(await page.isDisabled('#save'));
  assert.deepEqual((await draft()).outfit,changed.outfit);
  // Reset only the clothing. Unrelated draft fields and the on-disk
  // definition must remain intact until the operator explicitly saves.
  await page.click('#tabs [data-tab=profile]');
  await page.fill('[data-field=title]','the senior banker');
  await tab();
  await action('resetOutfit');
  await page.click('#confirm');
  await page.locator('#variantSelect').waitFor({state:'detached'});
  assert.equal((await draft()).outfit,original.outfit);
  assert.equal((await draft()).title,'the senior banker');
  assert.deepEqual(npcOutfit()[0].outfit,changed.outfit);
  await page.click('#compare');
  assert.match(await page.locator('.differences').textContent(),/Night shift/);
  await page.click('#restore');
  await page.click('#confirm');
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='Restored');
  const restored=await catalogue();
  for (const id of ['banker','mage','farmer']) assert.deepEqual(restored[id],initial[id]);
  assert.deepEqual(npcOutfit(),[]);
  assert.deepEqual(writes,['/api/npc-studio/definition','/api/npc-studio/restore']);
  assert.equal(reloaded,2);
  assert.equal(api.npcs.get('banker').outfit,original.outfit);
  for (const name of files) assert.deepEqual(await readFile(join(cfg,name+'.json')),await readFile(join(installed,name+'.json')));
  assert.deepEqual(errors,[]);
  assert.ok(previews.length>=6&&previews.every(r=>r.frames>0&&!r.missing));
  await writeFile(join(out,'report.json'),JSON.stringify({variants,writes,reloaded,previews,errors},null,2));
  console.log('NPC wardrobe OK. Variants:',variants.length,'previews:',previews.length,'writes:',writes.length);
} catch (error) {
  await page?.screenshot({path:join(out,'failure.png')}).catch(()=>{});
  console.error(errors,previews.slice(-2),await page?.locator('#toast').textContent({timeout:1500}).catch(()=>''));
  throw error;
} finally {
  await browser?.close();
  if (server) await new Promise(ok=>server.close(ok));
  await closeAssetWorkers();
  await rm(tmp,{recursive:true,force:true});
}
