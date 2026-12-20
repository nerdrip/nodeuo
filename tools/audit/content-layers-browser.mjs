// Exercise both editors with the actual installation-sized placement list.
// Only files copied into a fresh, isolated shard can be published here.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { startAdminServer } from '../../apps/server/src/admin/admin-server.js';
import { closeAssetWorkers } from '../../apps/server/src/admin/asset-routes.js';
import { readContentJSON } from '../../apps/scripts/src/_content-layers.js';

const root=resolve(import.meta.dirname,'../..');
const {chromium}=createRequire(join(root,'apps/client/package.json'))('playwright');
const out=resolve(root,process.argv[2]??'artifacts/audit/content-layers');
await mkdir(out,{recursive:true});
const tmp=await mkdtemp(join(tmpdir(),'nodeuo-layer-browser-'));
const scriptsDir=join(tmp,'scripts'),data=join(scriptsDir,'data');
const installed=join(root,'apps/scripts/src/data');
const account={username:'test-operator',accessLevel:'Admin'}, password=randomUUID();
const errors=[], desktop={width:1440,height:950}, phone={width:390,height:850};
const decorations='world/decorations.json', recipes='config/recipes.json';
const files=(await readdir(installed,{recursive:true}))
  .map(name=>name.replaceAll('\\','/'))
  .filter(name=>/^(?:config|world)\/.*\.json$/.test(name));
const read=path=>readContentJSON(join(data,path));
let browser,server,page,reloaded=0;
const shot=name=>page.screenshot({path:join(out,name+'.png')});
const confirm=async(phrase='')=>{
  if(phrase)await page.fill('[data-confirm-input]',phrase);
  await page.click('[data-confirm]');
};
async function publish(){
  await page.click('#save');
  await confirm('PUBLISH');
  await page.waitForFunction(()=>!document.querySelector('.studio-shell').inert&&document.querySelector('#dirty').textContent==='');
}
const quick=key=>page.locator('[data-quick-path="'+key+'"]');
const input=async(key,value)=>{
  await quick(key).fill(String(value));
  await quick(key).blur();
};
const status=async type=>page.locator('#current-layer[data-origin="'+type+'"]').waitFor();
const restore=async()=>{
  await page.click('#compare-layer');
  await page.click('[data-restore-entry]');
  await status('default');
};
const fits=async selector=>assert.ok(await page.locator(selector).evaluate(node=>node.scrollWidth<=node.clientWidth+1),selector+' overflows');

try{
  await mkdir(join(data,'config'),{recursive:true});
  await mkdir(join(data,'world'),{recursive:true});
  for(const path of files){
    await mkdir(dirname(join(data,path)),{recursive:true});
    await copyFile(join(installed,path),join(data,path));
  }
  const originals=read(decorations),crafting=read(recipes);
  server=startAdminServer({port:0,host:'127.0.0.1',scriptsDir,clientAppDir:join(root,'apps/client'),saveDir:join(tmp,'save'),
    accounts:{accounts:new Map([[account.username,account]]),authenticate:(u,p)=>u===account.username&&p===password?{ok:true,account}:{ok:false}},
    sharedCtx:{},scriptRuntime:{loaded:[],load:async()=>{reloaded++}}});
  if(!server.listening)await new Promise(ok=>server.once('listening',ok));
  const base='http://127.0.0.1:'+server.address().port;
  const channel=process.env.BROWSER_CHANNEL||(process.platform==='win32'?'msedge':undefined);
  browser=await chromium.launch({channel,headless:true});
  const context=await browser.newContext({viewport:desktop,reducedMotion:'reduce'});
  const login=await context.request.post(base+'/api/auth/login',{data:{username:account.username,password}});
  assert.equal(login.status(),200);
  page=await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('response',res=>{if(res.status()>=500)errors.push(res.status()+' '+res.url())});
  const studioPage=(domain,file)=>base+'/studio?domain='+domain+'&file='+encodeURIComponent(file);
  await page.goto(studioPage('world',decorations));
  await status('default');
  assert.ok(await page.locator('[data-record]').count()<100);
  await input('hue',904);
  await status('override');
  await page.click('#undo');
  await status('default');
  await page.click('#redo');
  await status('override');
  await page.click('#clone-record');
  await status('custom');
  await input('name','Test placement');
  await publish();
  assert.equal(read(decorations).length,originals.length+1);
  assert.equal(read(decorations)[0].hue,904);
  assert.equal(read(decorations).at(-1).name,'Test placement');
  await page.reload();
  await status('custom');
  await page.click('#profiles');
  const changes=page.locator('.profile-changes');
  await changes.locator('a').waitFor();
  assert.match(await changes.locator('a').getAttribute('href'),/world%2Fdecorations.json/);
  assert.match(await changes.textContent(),/Override 1Custom 1/);
  await shot('profiles');
  await page.click('.modal [data-close]');
  await page.selectOption('#layer-filter','override');
  assert.equal(await page.locator('[data-record]').count(),1);
  await page.click('[data-record]');
  await status('override');
  await shot('placements');
  await page.click('#compare-layer');
  await page.locator('[data-restore-entry]').waitFor();
  await shot('compare');
  await page.setViewportSize(phone);
  await fits('html');await fits('.content-review');
  await shot('compare-phone');
  await page.setViewportSize(desktop);
  await page.click('[data-restore-entry]');
  await status('default');
  assert.equal(read(decorations)[0].hue,904,'restore must only change the draft');
  await publish();
  assert.deepEqual(read(decorations)[0],originals[0]);
  assert.equal(read(decorations).at(-1).name,'Test placement');

  await page.goto(base+'/data-editor?path='+encodeURIComponent(decorations));
  await page.locator('.page-jump').first().waitFor();
  assert.ok(await page.locator('#tree .row').count()<110);
  await page.fill('#search','Test placement');
  await page.locator('#tree [data-origin=custom]').waitFor();
  await page.waitForFunction(()=>document.querySelectorAll('#tree .row').length===2);
  await page.fill('#search','');
  await page.locator('.page-jump').first().waitFor();
  await shot('tree');
  const first=page.locator('#tree .children .row').first();
  await first.hover();
  page.once('dialog',dialog=>dialog.accept());
  await first.locator('.delete').click();
  await page.click('#btn-save');
  await page.waitForFunction(()=>!document.querySelector('.main').inert&&document.querySelector('#btn-save').disabled);
  assert.deepEqual(read(decorations)[0],originals[1]);
  await page.reload();
  await page.click('#review-file');
  await page.click('.content-entries button:has([data-origin=removed])');
  await page.click('[data-restore-entry]');
  await page.click('#btn-save');
  await page.waitForFunction(()=>!document.querySelector('.main').inert&&document.querySelector('#btn-save').disabled);
  assert.deepEqual(read(decorations)[0],originals[0]);
  assert.equal(read(decorations).at(-1).name,'Test placement');
  await page.click('#review-file');
  page.once('dialog',dialog=>dialog.accept());
  await page.click('[data-restore-file]');
  await page.click('#btn-save');
  await page.waitForFunction(()=>!document.querySelector('.main').inert&&document.querySelector('#btn-save').disabled);
  assert.deepEqual(read(decorations),originals);
  // A second tab holding an older revision must keep its draft and
  // report the conflict, even if somebody else just published that file.
  const second=await context.newPage();
  second.setDefaultTimeout(15000);
  second.on('pageerror',e=>errors.push(e.message));
  await second.goto(studioPage('crafting',recipes));
  await second.locator('#current-layer').waitFor();
  await second.click('.advanced-fields summary');
  await second.fill('#field-minSkill','9');
  await second.locator('#field-minSkill').blur();
  await page.goto(studioPage('crafting',recipes));
  await status('default');
  await page.click('.advanced-fields summary');
  await page.fill('#field-minSkill','15');
  await page.locator('#field-minSkill').blur();
  await status('override');
  await publish();
  assert.equal(read(recipes).alchemy[0].minSkill,15);
  await second.click('#save');
  await second.fill('[data-confirm-input]','PUBLISH');
  await second.click('[data-confirm]');
  await second.getByRole('heading',{name:'Edit conflict'}).waitFor();
  assert.equal(await second.locator('#field-minSkill').inputValue(),'9');
  assert.equal(read(recipes).alchemy[0].minSkill,15);
  await second.close();
  await page.reload();
  await status('override');
  await page.selectOption('#layer-filter','override');
  assert.equal(await page.locator('[data-record]').count(),1);
  await page.click('#review-file');
  assert.match(await page.locator('.content-entries').textContent(),/alchemy\/0/);
  await page.click('.content-review header button');
  await restore();
  await publish();
  assert.deepEqual(read(recipes),crafting);
  // A stale local row after a code-side update must not turn a normal
  // save into an accidental reset. Recovery requires separate confirmation.
  const damaged=join(data,'local/overrides',decorations);
  const stale='[{"key":9999999,"removed":true}]';
  await writeFile(damaged,stale);
  await page.goto(studioPage('world',decorations));
  await page.waitForSelector('[data-reset-conflicts]');
  assert.ok(await page.locator('#save').isDisabled());
  assert.ok(await quick('hue').isDisabled());
  await page.click('[data-reset-conflicts]');
  await page.click('[data-cancel]');
  assert.equal(await readFile(damaged,'utf8'),stale);
  await page.click('[data-reset-conflicts]');
  await confirm('RESET');
  await status('default');
  assert.deepEqual(read(decorations),originals);
  await writeFile(damaged,stale);
  await page.goto(base+'/data-editor?path='+encodeURIComponent(decorations));
  await page.waitForSelector('[data-reset-conflicts]');
  assert.ok(await page.locator('#btn-save').isDisabled());
  assert.equal(await page.locator('#tree .actions').count(),0);
  page.once('dialog',dialog=>dialog.accept('RESET'));
  await page.click('[data-reset-conflicts]');
  await page.locator('[data-reset-conflicts]').waitFor({state:'detached'});
  assert.deepEqual(read(decorations),originals);
  const {domains}=await (await context.request.get(base+'/api/studio/catalog')).json();
  let checked=0;
  for(const domain of domains)for(const path of domain.files){
    if(path.startsWith('@client/'))continue;
    const validation = await context.request.post(base+'/api/studio/validate',{
      data:{domain:domain.id,file:path,data:read(path)},headers:{Origin:base},
    });
    const check = await validation.json();
    assert.equal(check.ok,true,path+' failed validation: '+(check.errors?.[0]??check.error));
    await page.goto(studioPage(domain.id,path));
    await page.waitForFunction(()=>document.querySelector('#status').textContent.includes(' records'));
    assert.equal(await page.locator('#dirty').innerText(),'','Unexpected edit on open for '+path);
    assert.ok(await page.locator('#save').isDisabled());
    await fits('html');
    if(path==='config/item-types.json')assert.ok(await page.locator('#new-record').isDisabled());
    checked++;
  }
  console.log('Opened and validated',checked,'Content Studio catalogues.');
  assert.deepEqual(errors,[]);
  for(const path of files)assert.deepEqual(await readFile(join(installed,path)),await readFile(join(data,path)));
  console.log('Content layers OK. Published & restored.',originals.length,'decorations,',reloaded,'reloads.');
}catch(error){
  await shot('failure').catch(()=>{});
  console.error(errors,(await page?.locator('body').innerText())?.slice(-650));
  throw error;
}finally{
  await browser?.close();
  if(server)await new Promise(ok=>server.close(ok));
  await closeAssetWorkers();
  await rm(tmp,{recursive:true,force:true});
}
