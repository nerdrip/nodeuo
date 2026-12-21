// End-to-end authoring on isolated copies. Never write into a shard's data directory.
import { mkdtemp, mkdir, copyFile, link, readFile, readdir, rm } from 'node:fs/promises';
import { join,resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { startAdminServer } from '../../apps/server/src/admin/admin-server.js';
import { closeAssetWorkers } from '../../apps/server/src/admin/asset-routes.js';
import * as templates from '../../apps/server/src/world/templates.js';
import registerQuestContent from '../../apps/scripts/src/quests/_quest-content.js';
import registerMobiles from '../../apps/scripts/src/npcs/servuo-p1-mobiles.js';
import * as itemsRegistry from '../../apps/server/src/content/items/index.js';
import { studioDefinition } from '../../apps/server/src/admin/item-studio-routes.js';

const root=resolve(import.meta.dirname,'../..');
const { chromium }=createRequire(join(root,'apps/client/package.json'))('playwright');
const out=resolve(root,process.argv[2]??'artifacts/audit/item-studio');
await mkdir(out,{recursive:true});
const scratch=join(root,'artifacts/audit');
await mkdir(scratch,{recursive:true});
const tmp=await mkdtemp(join(scratch,'nodeuo-studio-test-'));
const scriptsDir=join(tmp,'apps/scripts/src'), cfg=join(scriptsDir,'data/config');
const account={username:'test-operator',accessLevel:'Admin'}, password=randomUUID();
let browser,server,page,reloaded=0;
async function serve(clientAppDir,context) {
  if(server) await new Promise(r=>server.close(r));
  server=startAdminServer({port:0,host:'127.0.0.1',scriptsDir,clientAppDir,saveDir:join(tmp,'save'),
    accounts:{accounts:new Map([[account.username,account]]),authenticate:(u,p)=>u===account.username&&p===password?{ok:true,account}:{ok:false}},
    sharedCtx:{world:{mobiles:new Map(),items:new Map()}},scriptRuntime:{loaded:[],load:async()=>{reloaded++;}}});
  if(!server.listening) await new Promise(resolve=>server.once('listening',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  const login=await context.request.post(base+'/api/auth/login',{data:{username:account.username,password}});
  assert.equal(login.status(),200);
  return base;
}
try {
  await mkdir(cfg,{recursive:true});
  const defs=new URL('../../apps/scripts/src/items/definitions/',import.meta.url);
  for (const file of await readdir(defs)) {
    if (!file.endsWith('.js')) continue;
    const module=await import(new URL(file,defs));
    await module.default({catalog:{items:itemsRegistry},log(){}});
  }
  const api={templates,log(){}};
  registerMobiles(api);
  registerQuestContent(api);
  for (const file of ['items.json','item-types.json','skills.json']) await copyFile(join(root,'apps/scripts/src/data/config',file),join(cfg,file));
  const defaults=await readFile(join(cfg,'items.json'),'utf8');
  browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||(process.platform==='win32'?'msedge':undefined),headless:true});
  const context=await browser.newContext({viewport:{width:1440,height:910}});
  const base=await serve(join(root,'apps/client'),context);
  const catalog=async origin=>(await context.request.get(origin+'/api/item-studio/catalog')).json();
  const {records,wardrobe,originals,equipment}=await catalog(base);
  const goldRing=equipment.find(row=>row.artId===0x108a);
  assert.ok(goldRing?.maleGumpId);
  assert.equal(goldRing.animation,0,'A ring without an animation should remain available in the paperdoll picker only');
  assert.equal(originals,wardrobe.length>0);
  assert.ok(records.every(r=>r.origin==='default'));
  const live=records.filter(r=>r.source==='runtime');
  assert.ok(live.length>0);
  for(const entry of records) {
    const base=entry.data;
    const test=studioDefinition(base.artId?{}:{artId:1},base,false,[]);
    assert.equal(test.definitionId,base.definitionId);
    if(entry.source==='runtime') assert.ok(!('layer' in test) && !('itemId' in test));
  }
  const indirect=records.filter(r=>!r.data.artId);
  const missing=indirect.filter(({data})=>!['internal','parameter','components','multi'].includes(data.servuoArt?.kind));
  assert.deepEqual(missing.map(r=>r.data.definitionId),[]);
  console.log({definitions:records.length,scripts:live.length,outfits:wardrobe.length,indirectArt:indirect.length,missingArt:missing.length});
  page=await context.newPage();
  const errors=[];
  page.on('pageerror',e=>{errors.push(e.message);console.log(e.message);});
  page.setDefaultTimeout(16000);
  const saved=async()=>page.waitForFunction(()=>document.querySelector('#status').textContent==='Saved');
  const shot=name=>page.screenshot({path:join(out,name+'.png'),fullPage:true});
  const field=key=>page.locator('[data-field="'+key+'"]');
  const press=name=>page.getByRole('button',{name,exact:true}).first().click();
  await page.goto(base+'/item-studio?id=robe');
  const preview=()=>page.locator('#display canvas').nth(originals?5:2).waitFor();
  await preview();
  await shot('studio');
  assert.equal(await page.locator('#count').textContent(),records.length.toLocaleString('en-US')+' items');
  if(originals) {
    await page.locator('#scope').selectOption('wardrobe');
    assert.equal(await page.locator('#count').textContent(),wardrobe.length.toLocaleString('en-US')+' templates');
  }
  // Backpack art goes in the dedicated inventory slot and native paperdoll.
  const backpack=records.find(r=>r.data.definitionId==='Backpack' && r.data.equipLayer===21)
    ?? records.find(r=>r.data.equipLayer===21 && r.data.paperdollGumpId);
  assert.ok(backpack);
  await page.locator('#scope').selectOption('all');
  await page.locator('#search').fill(backpack.data.definitionId);
  await page.locator('#results [title="'+backpack.data.definitionId+'"]').click();
  await page.locator('#classicpaperdoll canvas').waitFor();
  if (originals) await page.locator('#originalsinventory canvas').waitFor();
  assert.equal(await page.locator('#classicmap,#originalsmap,#originalspaperdoll').count(),0);
  assert.ok(await page.locator('#controls').isHidden());
  async function selectGear(id) {
    await page.locator('#search').fill(id);
    await page.locator('#results [title="'+id+'"]').click();
  }
  await selectGear('CompassionsEye');
  await page.locator('#classicmap small',{hasText:'No separate world animation'}).waitFor();
  await page.locator('#classicpaperdoll canvas').waitFor();
  await selectGear('LifeSyphon');
  await press('Show on gargoyle');
  await page.locator('#classicmap canvas').waitFor();
  assert.equal(await page.locator('#body').inputValue(),'666');
  await page.locator('#motion').selectOption('0');
  await preview();
  await shot('gargoyle-weapon');
  await page.locator('#motion').selectOption('4');
  await page.locator('#body').selectOption('400');
  await selectGear('BloodwormCostume');
  await page.locator('#previewNote',{hasText:'World form'}).waitFor();
  await preview();
  await shot('costume');
  await page.locator('#scope').selectOption('marker');
  await page.locator('#search').fill('PaintedCavesTele');
  await page.locator('#search').press('Enter');
  await page.locator('#display h3',{hasText:'Hidden trigger'}).waitFor();
  assert.equal(await page.locator('#results .icon img, #title .icon img, #display canvas').count(),0);
  assert.ok(await field('equipLayer').isDisabled());
  await press('Appearance');
  assert.ok(await page.locator('[data-action="match"]').isDisabled());
  await press('Duplicate');
  assert.equal(await field('artId').inputValue(),'');
  assert.ok(await page.locator('#save').isDisabled());
  await press('Discard');await page.locator('#confirm').click();
  await page.locator('#search').clear();
  await page.locator('#scope').selectOption('missing');
  assert.equal(await page.locator('#count').textContent(),'0 items');
  for(const [kind,id] of [['parameter','GenericHouseDoor'],['internal','Fists'],['components','Hatch'],
    ['multi','SmallBoat'],['variant','Pitcher']]) {
    await page.locator('#scope').selectOption(kind);
    await page.locator('#search').fill(id==='Pitcher'?'Pitcher Milk 0x9f0':id);
    await page.locator('#results [title="'+id+'"]').click();
    await page.waitForFunction(id=>document.querySelector('#display')?.textContent && document.querySelector('#previewNote') &&
      document.querySelector('#title').textContent.includes(id)
      && (id==='SmallBoat'?document.querySelector('#hull canvas'):id==='Pitcher'?document.querySelector('#variant [value="Milk"]')
        :id==='Fists'?document.querySelector('#display').textContent.includes('Unarmed combat')
        :document.querySelector('#classicinventory canvas') || id==='GenericHouseDoor' && document.querySelector('#display').textContent.includes('door art')),id);
    if(kind==='multi'){
      assert.match(await page.locator('#display a').getAttribute('href'),/multi&id=0$/);
      await page.locator('#variant').selectOption('South');
      await page.locator('#display a[href$="id=2"]').waitFor();
      await page.locator('#hull canvas').waitFor();
      await shot('ship');
    }
    if(id==='Pitcher'){
      assert.equal(await page.locator('#variant').inputValue(),'Milk');
      const water=page.waitForRequest(r=>r.url().includes('item-studio/preview?') && new URL(r.url()).searchParams.get('artId')==='8093');
      await page.locator('#variant').selectOption('Water');
      await water;
      const loaded=page.waitForResponse(r=>r.url().includes('item-studio/preview?') && new URL(r.url()).searchParams.get('artId')==='2544' && r.ok());
      await page.locator('#variant').selectOption('Milk');
      await loaded;
      await page.locator('#display canvas').nth(originals?1:0).waitFor();
      assert.equal(await field('artId').inputValue(),String(0x0FF6));
      await shot('variants');
    }
    assert.ok(await page.locator('#save').isDisabled());
  }
  await press('Duplicate variant');
  assert.equal(await field('artId').inputValue(),'2544');
  assert.equal(await field('definitionId').inputValue(),'Pitcher-copy');
  await press('Save item');
  await saved();
  await page.goto(base+'/item-studio?id=robe');
  await preview();
  await press('Duplicate');
  await field('definitionId').fill('qa-magical-robe');
  await field('name').fill('Robe of the evening tide');
  await press('Appearance');
  const appearances=[['classicAnimationId',469],['paperdollFemaleGumpId',60469]];
  if (originals) {
    await page.locator('[data-key="originalsAnimationItemId"]').click();
    await page.locator('#assets [data-id]').first().waitFor();
    await page.waitForFunction(()=>document.querySelectorAll('#assets img').length>0 && [...document.querySelectorAll('#assets img')].every(x=>x.complete && x.naturalWidth>0));
    await shot('patterns');
    await page.locator('#find').fill('0x1f03');
    await page.waitForFunction(()=>document.querySelectorAll('#assets [data-id]').length===1);
    await page.locator('#assets [data-id="7939"]').click();
    appearances.push(['originalsPaperdollItemId',7939]);
  }
  for (const [field,id] of appearances) {
    await page.locator('[data-key="'+field+'"]').click();
    await page.locator('#find').fill('0x'+id.toString(16));
    const option=page.locator('#assets [data-id="'+id+'"]');
    await page.waitForFunction(()=>document.querySelectorAll('#assets [data-id]').length===1);
    await option.waitFor();
    await page.waitForFunction(id=>document.querySelector('#assets [data-id="'+id+'"] img')?.naturalWidth>0,id);
    await option.click();
  }
  await page.locator('#motion').selectOption('0');
  await page.locator('#body').selectOption('606');
  await page.waitForTimeout(600);
  await preview();
  await shot('compare');
  await press('Bonuses');
  await page.locator('[data-stat="int"]').fill('9');
  await page.locator('[data-action="skill"]').click();
  await page.locator('[data-value="0"]').fill('7.5');
  await press('Effects');
  for(const [hook,text] of [['onUse','Hello'],['onEquip','Equipped'],['onUnequip','Taken off'],['onCommand','The tide rises']]){
    await page.locator('[data-event="'+hook+'"]').click();
    await page.locator('[data-action="effect"]').click();
    await page.locator('[data-text="0"]').fill(text);
  }
  await page.locator('[data-word]').fill('tide');
  await page.locator('[data-delay]').fill('2');
  await page.locator('[data-action="effect"]').click();
  await page.locator('[data-type="1"]').selectOption('mana');
  await page.locator('[data-amount="1"]').fill('10');
  await page.locator('[data-up="1"]').click();
  assert.equal(await page.locator('[data-type="0"]').inputValue(),'mana');
  await page.locator('[data-down="0"]').click();
  await shot('effects');
  await press('Save item');
  await saved();
  await page.reload();
  await field('definitionId').waitFor();
  await press('Bonuses');
  assert.equal(await page.locator('[data-stat="int"]').inputValue(),'9');
  await page.setViewportSize({width:390,height:850});
  await preview();
  await shot('phone');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.setViewportSize({width:1280,height:880});
  await page.locator('#new').click();
  await field('definitionId').fill('qa-tile');
  await field('name').fill('Tide stone');
  await field('artId').fill('0xf26');
  await press('Effects');
  for(const [event,type] of [['onWalkOn','heal'],['onWalkOff','sound']]){
    await page.locator('[data-event="'+event+'"]').click();
    await page.locator('[data-action="effect"]').click();
    await page.locator('[data-type="0"]').selectOption(type);
    await page.locator('[data-amount="0"]').fill('11');
  }
  await page.locator('#display canvas').nth(originals?1:0).waitFor();
  await shot('object');
  await press('Save item');await saved();
  await page.goto(base+'/item-studio?id=bow');
  await page.locator('[data-weapon="minDamage"]').waitFor();
  await press('Duplicate');
  await field('definitionId').fill('qa-bow');
  await page.locator('[data-weapon="minDamage"]').fill('16');
  await page.locator('[data-weapon="speed"]').fill('28');
  await page.locator('[data-weapon="range"]').fill('10');
  await preview();
  await shot('weapon');
  await press('Save item');await saved();
  await page.goto(base+'/item-studio?id=leather-cap%401db9');
  await field('ar').waitFor();
  assert.equal(await field('definitionId').inputValue(),'leather-cap@1db9');
  await field('ar').fill('18');
  await press('Save override');await saved();
  assert.equal(await page.locator('#give').textContent(),'[give leather-cap@1db9');
  const changed=(await catalog(base)).records.filter(r=>r.origin!=='default');
  const items=changed.map(r=>r.data);
  assert.equal(changed.filter(r=>r.origin==='custom').length,4);
  const pitcher=items.find(r=>r.definitionId==='Pitcher-copy');
  assert.equal(pitcher.artId,2544);
  assert.equal(pitcher.servuoArt,undefined);
  assert.equal(changed.filter(r=>r.origin==='override').length,1);
  const robe=items.find(r=>r.definitionId==='qa-magical-robe'), tile=items.find(r=>r.definitionId==='qa-tile');
  const bow=items.find(r=>r.definitionId==='qa-bow');
  const cap=items.find(r=>r.definitionId==='leather-cap@1db9');
  assert.equal(cap.ar,18);
  assert.equal(cap.equipLayer,6);
  assert.equal(cap.layer,undefined);
  assert.equal(bow.weapon.minDamage,16);
  assert.equal(bow.weapon.range,10);
  assert.equal(bow.weapon.swingMs,2143);
  assert.equal(bow.weapon.skill,32);
  assert.equal(robe.originalsAnimationItemId,originals?7939:undefined);
  assert.equal(robe.originalsPaperdollItemId,originals?7939:undefined);
  assert.equal(robe.classicAnimationId,469);
  assert.equal(robe.itemStudio.statBonuses.int,9);
  assert.equal(robe.itemStudio.skillBonuses[0].value,7.5);
  assert.equal(robe.itemStudio.cooldownMs,2000);
  assert.deepEqual(robe.itemStudio.effects.onCommand,[{type:'message',text:'The tide rises'},{type:'mana',value:10}]);
  assert.equal(Object.keys(robe.itemStudio.effects).length,4);
  assert.deepEqual(tile.itemStudio.effects.onWalkOff,[{type:'sound',value:11}]);
  assert.equal(tile.equipLayer,undefined);
  assert.equal(reloaded,5);
  await page.reload();
  await page.locator('#compare').waitFor();
  await page.locator('#search').clear();
  for(const [name,count] of [['Custom',4],['Default',records.length-1],['Override',1]]) {
    await press(name);
    assert.equal(await page.locator('#count').textContent(),count.toLocaleString('en-US')+(count===1?' item':' items'));
  }
  await preview();
  await shot('override');
  await page.locator('#compare').click();
  assert.match(await page.locator('.differences').textContent(),/18/);
  await shot('restore');
  await page.locator('#restore').click();
  await press('Cancel');
  assert.equal(reloaded,5);
  // Simulate expiration between comparison and publication. Reauthentication
  // must retry restore, and may never turn the draft into a new save.
  await page.route('**/api/item-studio/restore',route=>route.fulfill({status:428,json:{error:'fresh authentication required'}}),{times:1});
  await page.locator('#compare').click();
  await page.locator('#restore').click();
  await page.locator('#confirm').click();
  await page.locator('#auth input').fill(password);
  await page.locator('#auth button.primary').click();
  await page.locator('#title [data-origin="default"]').waitFor();
  const after=(await catalog(base)).records;
  assert.deepEqual(after.find(r=>r.data.definitionId===cap.definitionId),records.find(r=>r.data.definitionId===cap.definitionId));
  assert.equal(after.filter(r=>r.origin==='custom').length,4);
  assert.deepEqual(after.find(r=>r.data.definitionId==='Pitcher'),records.find(r=>r.data.definitionId==='Pitcher'));

  // Restart the admin with the same shard and a Classic-only client. Use
  // read-only atlas inputs on this volume without copying hundreds of MB.
  const client=join(tmp,'apps/client'), assets=join(client,'public/assets'), input=join(root,'apps/client/public/assets');
  await mkdir(assets,{recursive:true});
  for (const file of await readdir(input)) {
    if (/^((gump|static|mobiles)-atlas.*|hues|tiledata)\.(json|png)$/.test(file)) await link(join(input,file),join(assets,file));
  }
  const classic=await serve(client,context);
  const installed=await catalog(classic);
  assert.equal(installed.originals,false);
  assert.deepEqual(installed.wardrobe,[]);
  const requests=[];
  page.on('request',req=>{
    if(req.url().includes('/api/item-studio/')) requests.push(req.url()+' '+(req.postData()??''));
  });
  await page.goto(classic+'/item-studio?id=qa-magical-robe');
  await page.locator('#display canvas').nth(2).waitFor();
  assert.equal(await page.locator('#display canvas').count(),3);
  await press('Appearance');
  assert.equal(await page.locator('#modes button, [data-pick="wardrobe"], option[value="wardrobe"]').count(),0);
  assert.doesNotMatch(await page.locator('main').textContent(),/originals/i);
  await shot('classic-only');
  await page.locator('[data-action="automatic"]').click();
  await press('Save item');
  await saved();
  const edited=(await catalog(classic)).records.find(r=>r.data.definitionId===robe.definitionId).data;
  assert.equal(edited.classicAnimationId,undefined);
  assert.equal(edited.originalsAnimationItemId,robe.originalsAnimationItemId);
  assert.equal(edited.originalsPaperdollItemId,robe.originalsPaperdollItemId);
  assert.doesNotMatch(requests.join('\n'),/originals/i);
  assert.equal(await readFile(join(cfg,'items.json'),'utf8'),defaults);
  assert.equal(reloaded,7);
  assert.deepEqual(errors,[]);
  console.log('Four custom items including a variant, override and restore, six triggers, bonuses, preview and Classic-only edit passed. Shipped data unchanged.');
} catch(e) {
  if(page) {
    await page.screenshot({path:join(out,'failure.png')});
    console.log(await page.locator('#toast').textContent({timeout:1500}).catch(()=>''));
  }
  throw e;
} finally {
  await browser?.close();
  if(server) await new Promise(r=>server.close(r));
  await closeAssetWorkers();
  await rm(tmp,{recursive:true,force:true});
}
