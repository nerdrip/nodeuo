// A disposable shard running the production HTTP routes, module loader and command registry.
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from '../../apps/client/node_modules/playwright/index.mjs';
import { startAdminServer } from '../../apps/server/src/admin/admin-server.js';
import { World } from '../../apps/server/src/world/world.js';
import { ScriptRuntime } from '../../apps/server/src/scripts.js';
import { CommandRegistry } from '../../apps/server/src/net/commands.js';
import { readFlow } from '../../apps/server/src/admin/script-studio/flow.js';

const saveDir=mkdtempSync(join(tmpdir(),'nodeuo-studio-test-'));
const scriptsDir=join(saveDir,'src');
const out=resolve(process.argv[2]??'artifacts/dec14-base');
mkdirSync(out,{recursive:true});
mkdirSync(join(scriptsDir,'commands'),{recursive:true});
writeFileSync(join(saveDir,'package.json'),'{"type":"module"}');
const helper=join(scriptsDir,'text.js');
writeFileSync(helper,'export const greeting = "Welcome";\r\nexport const town = "Britain";\r\n');
writeFileSync(join(scriptsDir,'commands','welcome.js'),`import { greeting, town } from '../text.js';

export default function welcome(api) {
  const title = "The herald";
  const repeat = 1;
  api.lifecycle.command({
    name: "welcome",
    access: "GM",
    help: "Test a greeting",
    run({sender}) {
      for (let i=0; i<repeat; i++) {
        sender.client.sendSystemMessage(title + ': ' + greeting + ' to ' + town);
      }
    },
  });
}
`);
const account={username:'admin',accessLevel:'Admin',characters:[]};
const accounts={accounts:new Map([['admin',account]]),authenticate:(u,p)=>u==='admin'&&p==='audit-secret'?{ok:true,account}:{ok:false}};
const world=new World(), commands=new CommandRegistry();
const api={world,commands,dayNight:{hourOfDay:()=>9},log:()=>{}};
const scriptRuntime=new ScriptRuntime(scriptsDir,api);
await scriptRuntime.load();
const server=startAdminServer({host:'127.0.0.1',port:0,saveDir,scriptsDir,accounts,scriptRuntime,sharedCtx:api});
if(!server.listening)await new Promise(resolve=>server.once('listening',resolve));
const base='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||(process.platform==='win32'?'msedge':undefined)});
const page=await browser.newPage({viewport:{width:1480,height:940}});
page.setDefaultTimeout(15000);
const errors=[];
page.on('pageerror',error=>{console.error(error);errors.push(error.message);});
page.on('dialog',dialog=>dialog.accept());
page.on('response',response=>{if(response.status()>=400)console.log(response.status(),response.url());});
const click=s=>page.locator(s).first().click();
const snap=name=>page.screenshot({path:join(out,name+'.png')});
const file='authored/flows/dusk-greeting.js';
async function publish(){
  await click('#publish');await page.waitForSelector('#confirm-publish:visible');
  await snap('diff');
  await click('#confirm-publish');
  await page.waitForFunction(()=>document.querySelector('#save-state').innerText==='Saved on disk');
}
function invoke(name){
  const messages=[];
  commands.commands.get(name).run({sender:{name:'Mira',client:{sendSystemMessage:t=>messages.push(t)}}});
  return messages[0];
}
try{
  const login=await page.request.post(base+'/api/auth/login',{data:{username:'admin',password:'audit-secret'},headers:{Origin:base}});
  assert.equal(login.status(),200);
  await page.goto(base+'/script-studio');
  await page.waitForSelector('[data-type=ai]');await snap('home');
  await click('#flow-new');await click('#flow-form button');
  await page.waitForSelector('#sim-output h3');
  assert.match(await page.innerText('#sim-output'),/after dusk, Mira/);
  await page.fill('input[name=hour]','9');
  assert.match(await page.innerText('#sim-output'),/Good morning, Mira/);
  await page.fill('[data-branch=no] input','Welcome to Britain, {name}.');
  await snap('flow');
  await publish();
  assert.ok(readFlow(readFileSync(join(scriptsDir,file),'utf8')));
  assert.equal(invoke('dusk-greeting'),'Welcome to Britain, Mira.');
  await click('#archive');
  await page.waitForSelector('#work',{state:'hidden'});
  assert.equal(existsSync(join(scriptsDir,file)),false);
  assert.equal(commands.commands.has('dusk-greeting'),false);
  await click('#restore');await click('[data-restore]');
  await page.waitForSelector('#work:visible');
  assert.equal(invoke('dusk-greeting'),'Welcome to Britain, Mira.');
  await click('[data-file="commands/welcome.js"]');
  await page.waitForFunction(()=>document.querySelector('#path').textContent==='commands/welcome.js');
  await snap('editor');
  await click('#reference');await page.fill('#reference-query','api.lifecycle.command');
  await page.waitForSelector('#ref-card .detail');await snap('reference');
  await click('#dismiss');await click('[data-mode=graph]');
  await page.waitForSelector('.network');await snap('graph');
  await click('.network [data-open="text.js"]');
  await page.waitForFunction(()=>document.querySelector('#path').textContent==='text.js');
  await click('[data-mode=visual]');
  await page.fill('[data-literal="0"]','Hello there');await page.fill('[data-literal="1"]','Minoc');
  await page.keyboard.press('Tab');await snap('parameters');
  await publish();
  assert.equal(invoke('welcome'),'The herald: Hello there to Minoc');
  assert.ok(readFileSync(helper,'utf8').includes('\r\n'));
  await click('#history');await click('[data-version]');
  await page.waitForSelector('#diff:visible');await publish();
  assert.equal(invoke('welcome'),'The herald: Welcome to Britain');
  // An external writer updates the helper between inspection and publish.
  await click('[data-mode=visual]');
  await page.fill('[data-literal="1"]','Yew');await page.keyboard.press('Tab');
  const theirs=readFileSync(helper,'utf8').replace('Britain','Trinsic');
  writeFileSync(helper,theirs);
  await click('#publish');await click('#confirm-publish');
  await page.waitForFunction(()=>document.querySelector('#confirm-publish').textContent==='Use latest as base');
  assert.equal(readFileSync(helper,'utf8'),theirs);
  await click('#confirm-publish');
  assert.equal(readFileSync(helper,'utf8'),theirs);
  await publish();
  assert.equal(invoke('welcome'),'The herald: Welcome to Yew');
  await click('#find-body');await page.fill('#search','The herald');
  await click('.hit');await page.locator('#code .cm-content').focus();
  await page.keyboard.press('Control+End');await page.keyboard.insertText('\napi.lifecycle.com');
  await page.keyboard.press('Control+Space');
  await page.waitForSelector('.cm-tooltip-autocomplete');
  assert.match(await page.innerText('.cm-tooltip-autocomplete'),/api.lifecycle.command/);
  await page.keyboard.press('Escape');
  await page.keyboard.insertText(' = ;');await click('#validate');
  await page.waitForSelector('#diagnostics .error');
  await page.setViewportSize({width:390,height:844});await click('[data-home]');await snap('mobile');
  assert.equal(await page.evaluate(()=>document.body.scrollWidth),390);
  await page.reload();
  await page.waitForSelector('[data-type=ai]');
  await click('#drafts');await click('[data-draft]');
  await page.waitForSelector('#diagnostics .error');
  assert.match(await page.inputValue('#source'),/api\.lifecycle\.com = ;/);
  assert.deepEqual(errors,[]);
  console.log('Script Studio browser checks OK');
} catch(error){
  console.log(await page.locator('body').innerText().then(s=>s.slice(-660)));
  await snap('failure');throw error;
} finally {
  await browser.close();
  server.closeAllConnections();
  await new Promise(resolve=>server.close(resolve));
  rmSync(saveDir,{recursive:true,force:true});
}
