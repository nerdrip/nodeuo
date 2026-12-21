// A real local admin instance with isolated disposable content. Never save to a shard.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { copyFile, link, mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { startAdminServer } from '../../apps/server/src/admin/admin-server.js';
import { closeAssetWorkers } from '../../apps/server/src/admin/asset-routes.js';
import { MonsterRegistry } from '../../apps/server/src/world/monsters.js';
import { mobileBooks, mobileDefinition } from '../../apps/server/src/admin/npc-studio-routes.js';
import { createDefinitionStore } from '../../apps/server/src/admin/definition-store.js';
import registerData from '../../apps/scripts/src/data.js';
import { registerMobileTypes } from '../../apps/scripts/src/_mobile-types.js';
import registerMobiles from '../../apps/scripts/src/npcs/servuo-p1-mobiles.js';
import registerQuests from '../../apps/scripts/src/quests/_quest-content.js';
import { DUEL_OPPONENT } from '../../apps/scripts/src/quests/haochi.js';
import { NpcRegistry } from '../../apps/server/src/world/npcs.js';
import registerSeaNPCs from '../../apps/scripts/src/items/definitions/boats-extra.js';

const root=resolve(import.meta.dirname,'../..');
const {chromium}=createRequire(join(root,'apps/client/package.json'))('playwright');
const out=resolve(root,process.argv[2]??'artifacts/audit/npc-studio');
const scratch=join(root,'artifacts/audit');
await mkdir(scratch,{recursive:true});
const tmp=await mkdtemp(join(scratch,'nodeuo-npcs-'));
const scriptsDir=join(tmp,'apps/scripts/src'), cfg=join(scriptsDir,'data/config');
const account={username:'test-operator',accessLevel:'Admin'}, password=randomUUID();
let browser,server,page,reloaded=0;
async function serve(context,clientAppDir) {
  if(server) await new Promise(r=>server.close(r));
  const api={log(){}};
  const imported=JSON.parse(await readFile(join(cfg,'mobile-types.json'),'utf8'));
  function load() {
    // Rebuild the isolated registries after each publication, including
    // later scripts that refine or add to the generated mobile library.
    api.npcs=new NpcRegistry();
    api.monsters=new MonsterRegistry();
    registerData(api,cfg);
    registerSeaNPCs(api);
    registerMobileTypes(api,imported);
    registerMobiles(api);
    registerQuests(api);
    if (!api.monsters.get(DUEL_OPPONENT.definitionId)) api.monsters.register(DUEL_OPPONENT);
  }
  load();
  const books=mobileBooks(createDefinitionStore({root:join(scriptsDir,'data')}),api);
  for(const [kind,book] of Object.entries(books)){
    assert.equal(book.current.size,api[kind].kinds().length);
    for(const entry of book.current.values()){
      const native=api[kind].get(entry.definitionId);
      for(const [k,v] of Object.entries(entry)) assert.deepEqual(native[k],v,entry.definitionId+' '+k);
      const test=mobileDefinition({name:'Test'},entry,false,book,new Map(),[]);
      assert.equal(test.definitionId,entry.definitionId);
    }
    console.log(kind,book.current.size,'matched live definitions');
  }

  server=startAdminServer({port:0,host:'127.0.0.1',scriptsDir,clientAppDir,saveDir:join(tmp,'save'),
    accounts:{accounts:new Map([[account.username,account]]),authenticate:(u,p)=>u===account.username&&p===password?{ok:true,account}:{ok:false}},
    sharedCtx:api,scriptRuntime:{loaded:[],load:async()=>{load();reloaded++;}}});
  if(!server.listening) await new Promise(resolve=>server.once('listening',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  const login=await context.request.post(base+'/api/auth/login',{data:{username:account.username,password}});
  assert.equal(login.status(),200);
  return base;
}
try {
  await mkdir(cfg,{recursive:true});
  await mkdir(out,{recursive:true});
  const files=['npcs','monsters','mobile-types','items','item-types','skills','loot-tables'];
  for(const name of files) await copyFile(join(root,'apps/scripts/src/data/config',name+'.json'),join(cfg,name+'.json'));
  browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||(process.platform==='win32'?'msedge':undefined),headless:true});
  const context=await browser.newContext({viewport:{width:1440,height:910}});
  const base=await serve(context,join(root,'apps/client'));
  const catalog=async()=>await (await context.request.get(base+'/api/npc-studio/catalog')).json();
  const initial=await catalog();
  const entry=(id,records=initial.records)=>records.find(r=>r.data.definitionId===id);
  const banker=entry('banker'), dragon=entry('dragon');
  assert.equal(banker.kind,'npcs'); assert.equal(dragon.kind,'monsters');
  assert.ok(initial.records.length>=891);
  assert.ok(initial.records.every(r=>r.origin==='default'));
  console.log(initial.records.length,'definitions loaded, Originals',initial.originals);
  page=await context.newPage();
  const errors=[];
  page.on('pageerror',e=>{errors.push(e.message);console.log(e.message);});
  page.setDefaultTimeout(11000);
  const shot=name=>page.screenshot({path:join(out,name+'.png'),fullPage:true});
  const field=key=>page.locator('[data-field="'+key+'"]');
  const press=name=>page.getByRole('button',{name,exact:true}).first().click();
  const selected=async id=>page.waitForFunction(id=>document.querySelector('[data-field="definitionId"]')?.value===id,id);
  const loaded=async()=>page.locator('#illustration img').waitFor();
  const saved=async()=>page.waitForFunction(()=>document.querySelector('#status').textContent==='Saved');
  const restore=async()=>{
    await page.locator('#restore').click();
    await page.locator('#confirm').click();
    await page.waitForFunction(()=>document.querySelector('#status').textContent==='Restored');
  };
  // Only an installed animation bank can enable a graphics source.
  await page.emulateMedia({reducedMotion:'reduce'});
  const options=await (await context.request.get(base+'/api/npc-studio/animations?body=59')).json();
  const preferred=options.originals?'originals':'classic';
  const clipParameters=async()=>new URL(await page.locator('#illustration img').getAttribute('src'),base).searchParams;
  await page.goto(base+'/npc-studio?body=0x003b&action=0&direction=7&mode='+preferred);
  await loaded();
  assert.equal(await page.locator('#bodyNumber').inputValue(),'59');
  assert.equal(await page.locator('#save').isVisible(),false);
  assert.equal((await clipParameters()).get('mode'),preferred);
  assert.equal((await clipParameters()).get('direction'),'1');
  assert.equal(await page.locator('.clip.mirror').count(),1);
  assert.equal(await page.locator('#play').getAttribute('aria-label'),'Play');
  await page.locator('#play').click();
  await page.waitForFunction(()=>Number(document.querySelector('#phase').value)>1);
  await page.locator('#play').click();
  const transform=()=>page.locator('.clip img').evaluate(img=>img.style.transform);
  const paused=await transform();
  await page.waitForTimeout(260);
  assert.equal(await transform(),paused);
  await page.locator('#phase').fill('0');
  assert.notEqual(await transform(),paused);
  await page.locator('#action').selectOption('4'); await loaded();
  assert.equal((await clipParameters()).get('action'),'4');
  await shot('animation');
  await page.locator('#search').fill('65535');
  await page.locator('#search').press('Enter');
  await page.locator('#illustration').getByText(/No animation is installed/).waitFor();
  assert.equal(await page.locator('#motion').isVisible(),false);
  await page.locator('#search').fill('dragon');
  await page.locator('#results [data-body="59"]').click(); await loaded();
  await page.locator('#form [data-definition="dragon"]').click();
  await selected('dragon'); await loaded();
  assert.equal(await page.locator('#save').isDisabled(),true);
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.goto(base+'/npc-studio?kind=npcs&id=blacksmith');
  await selected('blacksmith'); await press('Outfit'); await loaded();
  assert.ok((await page.locator('#form').textContent()).includes('full-apron'));
  await shot('blacksmith');
  await page.goto(base+'/npc-studio?kind=npcs&id=banker');
  await selected('banker'); await loaded(); await shot('npc');
  if(initial.originals) {
    await press('Classic'); await loaded(); await shot('classic');
    await press('Originals'); await loaded();
  }
  await field('title').fill('the keeper of keys');
  await press('Mobs');
  await page.locator('#decision [value="cancel"]').click();
  assert.equal(await field('title').inputValue(),'the keeper of keys');
  await press('Stats');
  await field('stats.str.1').fill('130');
  await press('Skills');
  await page.locator('#skill').selectOption('2');
  await press('＋ Add skill');
  await field('skills.2').fill('82.1');
  await press('Outfit');
  await field('outfit').selectOption('mage');
  await press('Customise this outfit');
  await field('outfit.2.hue').fill('1234');
  await press('＋ Add item');
  await page.locator('#find').fill('broadsword');
  await page.locator('#assets [data-id="broadsword"]').click();
  await loaded(); await shot('outfit');
  await press('Save override'); await saved();
  await press('Override');
  assert.equal(await page.locator('#results .item').count(),1);
  const edited=entry('banker',(await catalog()).records);
  assert.equal(edited.origin,'override');
  assert.deepEqual(edited.defaultData,banker.data);
  assert.equal(edited.data.outfit[2].hue,1234);
  assert.equal(edited.data.outfit.at(-1).template,'broadsword');
  assert.equal(edited.data.skills[2],821);
  assert.equal(edited.data.stats.str[1],130);
  await page.reload(); await selected('banker');
  await field('name').fill('Ronan');
  await press('Duplicate');
  await page.locator('#confirm').click();
  await page.waitForFunction(()=>document.querySelector('[data-field="definitionId"]').value==='banker-copy');
  assert.equal(await field('name').inputValue(),'Ronan copy');
  await field('definitionId').fill('qa-cashier');
  await field('name').fill('Ronan');
  await field('vendorKind').selectOption('banker');
  // Expire the first request only. Reauthentication and the retry use
  // the real server, and the draft must survive the prompt.
  await page.route('**/api/npc-studio/definition',r=>r.fulfill({status:428}),{times:1});
  await press('Save NPC');
  await page.locator('#auth input').fill(password);
  await page.locator('#auth .primary').click();
  await saved();
  await press('Custom');
  assert.equal(await page.locator('#results .item').count(),1);
  await press('Override');
  await page.locator('#results .item').click();
  await press('Compare & restore'); await shot('comparison');
  assert.match(await page.locator('.differences').textContent(),/keeper of keys/);
  await restore(); assert.equal(await field('title').inputValue(),banker.data.title);
  // Script NPCs can declare ranges directly, outside the nested stats object.
  await page.goto(base+'/npc-studio?kind=npcs&id=Harbormaster');
  await selected('Harbormaster');
  await press('Stats');
  assert.equal(await field('str.0').inputValue(),'60');
  await field('str.1').fill('140');
  await press('Save override'); await saved();
  assert.deepEqual(entry('Harbormaster',(await catalog()).records).data.str,[60,140]);
  await press('Compare & restore'); await restore();
  await page.goto(base+'/npc-studio?kind=monsters&id=dragon');
  await selected('dragon'); await loaded(); await shot('mob');
  assert.equal(await page.locator('#people').inputValue(),'');
  if(options.originals) {
    assert.equal((await clipParameters()).get('mode'),'originals');
    await press('Classic'); await loaded(); await shot('classic-mob');
    assert.equal((await clipParameters()).get('mode'),'classic');
    await press('Originals'); await loaded();
  }
  const idle=await page.locator('#illustration img').getAttribute('src');
  await field('hue').fill('87'); await loaded();
  const tinted=await page.locator('#illustration img').getAttribute('src');
  assert.notDeepEqual(await (await context.request.get(base+idle)).body(),await (await context.request.get(base+tinted)).body());
  await field('aggroRange').fill('17');
  await press('Animations');
  await page.locator('#decision [value="cancel"]').click();
  assert.equal(await field('aggroRange').inputValue(),'17');
  await press('Stats');
  await field('hp').fill('575');
  await field('resists.fire').fill('89');
  await press('Loot');
  await field('gold.0').fill('430');
  await press('＋ Add drop');
  await page.locator('#confirm').click();
  await page.locator('#find').fill('0xeed');
  await page.locator('#assets [data-id="3821"]').click();
  await field('loot.0.chance').fill('72');
  await field('loot.0.max').fill('40');
  await shot('loot');
  await press('Save override'); await saved();
  const mob=entry('dragon',(await catalog()).records);
  assert.equal(mob.origin,'override');
  assert.equal(mob.data.hp,575);
  assert.equal(mob.data.aggroRange,17);
  assert.equal(mob.data.resists.fire,89);
  assert.equal(mob.data.gold[0],430);
  assert.deepEqual(mob.data.loot,[{itemId:3821,min:1,max:40,chance:0.72}]);
  await press('Compare & restore'); await restore();
  await page.locator('#new').click();
  await field('definitionId').fill('qa-drake');
  await field('name').fill('Cinder drake');
  await press('Save mob'); await saved();
  await press('NPCs');
  await page.locator('#new').click();
  await field('definitionId').fill('qa-smith');
  await field('name').fill('Morgan');
  await page.locator('#people').selectOption('667');
  await loaded();
  await page.setViewportSize({width:390,height:850});
  await shot('phone');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await press('Save NPC'); await saved();

  const final=(await catalog()).records;
  assert.equal(final.filter(r=>r.origin==='override').length,0);
  assert.equal(final.filter(r=>r.origin==='custom').length,3);
  assert.deepEqual(entry('dragon',final),dragon);
  assert.deepEqual(entry('banker',final),banker);
  assert.deepEqual(entry('Harbormaster',final),entry('Harbormaster'));
  assert.equal(entry('qa-smith',final).data.bodyId,667);
  assert.equal(entry('qa-drake',final).kind,'monsters');
  assert.equal(entry('qa-cashier',final).data.name,'Ronan');

  // Replay the equipped character with real Classic files, without installing
  // or removing anything from the operator's client.
  const client=join(tmp,'apps/client'), assets=join(client,'public/assets'), input=join(root,'apps/client/public/assets');
  await mkdir(assets,{recursive:true});
  for(const file of await readdir(input)) {
    if(/^((gump|static|mobiles)-atlas.*|hues|tiledata)\.(json|png)$/.test(file)) await link(join(input,file),join(assets,file));
  }
  const classic=await serve(context,client), requests=[];
  page.on('request',req=>requests.push(req.url()));
  await page.setViewportSize({width:1280,height:820});
  await page.goto(classic+'/npc-studio?kind=npcs&id=qa-cashier');
  await selected('qa-cashier'); await loaded();
  await shot('classic-only');
  assert.equal(await page.locator('#modes button').count(),0);
  await press('Mobs'); await selected('dragon'); await loaded();
  assert.equal((await clipParameters()).get('mode'),'classic');
  assert.equal(await page.locator('#modes button').count(),0);
  await page.setViewportSize({width:390,height:850});
  await press('Animations'); await page.locator('#bodyNumber').waitFor(); await loaded();
  await shot('animation-phone');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  assert.doesNotMatch(await page.locator('main').textContent(),/originals/i);
  assert.doesNotMatch(requests.join('\n'),/originals/i);
  for(const name of files) assert.deepEqual(await readFile(join(root,'apps/scripts/src/data/config',name+'.json')),await readFile(join(cfg,name+'.json')));
  assert.equal(reloaded,9);
  assert.deepEqual(errors,[]);
  console.log('Three overrides restored including scripted NPC, three custom definitions, Classic-only, loot, equipment, skills, stats, reauth, dirty edits, animation sources, playback, mirroring, scrubbing, deep links, missing artwork and phone view passed.');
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
