// Spellbook UI and negotiated messages. The test only uses a local browser
// and a disposable owner. No accounts or shard files are changed.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { SpellComposerService } from '../../server/src/systems/spells/composer.js';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import sirv from 'sirv';
/* global magic */
const root=fileURLToPath(new URL('../',import.meta.url));
const dir=resolve(root,'../../artifacts/dec14-arcane');
await mkdir(dir,{recursive:true});
assert.ok(existsSync(resolve(root,'public/custom/ui/arcane-academy.webp')));
const serve=sirv(resolve(root,'public'),{dev:true});
const source=`
import { Application } from 'pixi.js';
import { UIManager } from '/src/ui/ui-manager.js';
import { SpellComposerGump } from '/src/ui/gumps/spell-composer-gump.js';
import { bus } from '/src/core/event-bus.js';
import { net } from '/src/net/net-client.js';
import { assets } from '/src/assets/asset-manager.js';
import { NodeUOSpellComposerMessage } from '@uo/nodeuo-protocol';
const app=new Application();
await app.init({width:innerWidth,height:innerHeight,background:0x101a22,antialias:false,resolution:1,autoStart:false});
document.body.appendChild(app.canvas);
const manager=new UIManager(app.stage);
const book={version:1,trials:true,passages:true,signals:true,mechanisms:true,doors:[{serial:503,name:'Secret door',art:1657,x:1422,y:1684}],houses:[{id:7,name:'Moonspire Academy',x:1420,y:1682}],houseId:7,hour:21,revision:0,
  decorations:[{serial:100,art:4644,name:'Marble statue',x:1423,y:1684},{serial:101,art:4644,name:'Ivory statue',x:1425,y:1684}],
  friends:[{serial:24,name:'Aurora'}],rules:[]};
const calls=[];
net.sendNodeUOMessage=m=>{
  calls.push(structuredClone(m));
  const {operation,data,requestId}=m.payload;
  if(data.codexAction==='analyse'){
    globalThis.analyse(data).then(payload=>bus.emit('nodeuo:spell-composer',{kind:NodeUOSpellComposerMessage.Result,requestId,payload}));
    return true;
  }
  if(operation==='ward-bind'){ book.revision++; book.rules=structuredClone(data.rules); }
  const codex=data.codexAction==='binding'?{binding:{seal:data.seal,cover:data.cover}}:
    data.codexAction==='edition'?{published:true,draft:{...magic.g.drafts.find(d=>d.spellId===data.spellId),spellId:10004,studyAllowed:data.allow}}:
    {draft:{id:'custom:variation',name:data.name,creatorName:'Evelyn',spellId:10005,target:'self',mana:12,
      castTimeMs:450,cooldownMs:1000,origin:{spellId:10002,name:'Twilight',creatorName:'Merlin',generation:1}}};
  setTimeout(()=>bus.emit('nodeuo:spell-composer',{kind:NodeUOSpellComposerMessage.Result,requestId,
    payload:operation==='save'?{ok:true,operation:'codex-save',...codex}:operation==='scribe'?{ok:true,scribed:true}:operation==='codex-cast'?{ok:true,operation,targeting:true}
      :{operation,ok:true,wardBook:structuredClone(book)}}),1);
  return true;
};
function open(active){
  Object.defineProperty(assets,'graphicsVersion',{configurable:true,value:active?'originals':'classic'});
  const g=new SpellComposerGump({requestId:55,payload:{wardBook:structuredClone(book),
    sourceSerial:23,permissions:{edit:true,scribe:true,publish:true},progression:{rank:'Master',level:4,xp:590,next:{xp:900},inscription:86},
    codex:{binding:{cover:'moonstone',seal:'star'},spells:[{spellId:10001,name:'Moonlit invocation',schoolName:'Order of the Lantern',creatorName:'Evelyn',mana:20,target:'mobile',range:8,
      castTimeMs:750,cooldownMs:2200,requiredRank:2,minScribeSkill:25,canScribe:true,effects:['visual','heal','sound']},
      {spellId:10002,name:'Twilight',creatorName:'Merlin',target:'self',mana:12,castTimeMs:450,cooldownMs:1000,requiredRank:3,studyAllowed:true,canScribe:false,effects:['mana']}]},
    drafts:[{id:'custom:beam',spellId:10003,name:'Crystal beam',target:'mobile',mana:17,castTimeMs:400,cooldownMs:1200,range:8,published:true}],
    catalog:{analysis:true,visualDesign:{forms:{aura:[[0,0]],cross:[[-1,0],[1,0],[0,-1],[0,1]],
        diamond:[[-1,-1],[1,-1],[-1,1],[1,1]],halo:[[-2,0],[-1,-1],[0,-2],[1,-1],[2,0],[1,1],[0,2],[-1,1]]}},
      nodeTypes:[{id:'health-gate',outputs:['flow','no'],unlocked:true},{id:'visual',unlocked:true},{id:'sound',unlocked:true},{id:'delay',unlocked:true}]}}});
  manager.addGump(g);
  globalThis.magic={g,calls,app,open};
}
open(true);
`;
const server=await createServer({root,configFile:false,publicDir:false,logLevel:'error',cacheDir:resolve(root,'node_modules/.vite-arcane'),
  server:{host:'127.0.0.1',port:5493,hmr:false,watch:null},optimizeDeps:{include:['pixi.js','pixi.js/ktx2'],noDiscovery:true},
  plugins:[{name:'arcane-smoke',configureServer(vite){
    vite.middlewares.use((req,res,next)=>{
      if(req.url==='/book'){
        res.setHeader('content-type','text/html');
        res.end('<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#121d2b}</style><script type="module" src="/arcane-test.js"></script>');
      }else if(req.url.startsWith('/custom/')||req.url.startsWith('/assets/'))serve(req,res,()=>{res.writeHead(404);res.end();});
      else next();
    });
  },resolveId(id){if(id==='/arcane-test.js')return id;},load(id){if(id==='/arcane-test.js')return source;}}]});
let browser;
const temporary=await mkdtemp(resolve(tmpdir(),'nodeuo-arcane-analysis-'));
const composer=new SpellComposerService(temporary);
try{
  await server.listen();
  browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||undefined});
  const page=await browser.newPage({viewport:{width:1250,height:850}});
  await page.exposeFunction('analyse',data=>composer.acceptDraft({account:{accessLevel:'Admin'}},55,data));
  const errors=[];
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.stack);});
  page.setDefaultTimeout(10000);
  await page.goto(server.resolvedUrls.local[0]+'book');
  const dialog=page.locator('dialog.arcane-book');
  await dialog.waitFor();
  const action=key=>page.locator('[data-action="'+key+'"]');
  const field=key=>page.locator('[data-field="'+key+'"]');
  const outcome=()=>page.locator('[data-outcome]').innerText();
  const shot=async name=>{
    await page.evaluate(async()=>{await Promise.all([...document.images].map(img=>img.decode().catch(()=>{})));});
    await dialog.screenshot({path:resolve(dir,name+'.png')});
  };
  await shot('grimoire');
  await page.selectOption('[data-schools]',{label:'Order of the Lantern'});
  assert.equal(await dialog.locator('.ab-list [data-id]').count(),1);
  await page.selectOption('[data-schools]','');
  assert.equal(await dialog.locator('[data-template]').count(),4);
  await action('binding').click();
  await dialog.locator('button[data-cover=amethyst]').click();
  await dialog.locator('button[data-seal=eye]').click();
  await shot('binding');
  await action('impress').click();
  await action('binding').waitFor();
  assert.deepEqual(await page.evaluate(()=>magic.calls.shift().payload.data),{codexAction:'binding',cover:'amethyst',seal:'eye'});
  assert.equal(await dialog.getAttribute('data-cover'),'amethyst');
  await dialog.locator('[data-id="10002"]').click();
  assert.equal(await action('scribe').count(),0);
  assert.ok(await action('cast').isEnabled());
  await dialog.locator('[data-variation]').fill('Moonrise');
  await shot('study');
  await action('study').click();
  await dialog.locator('[data-id="10005"]').waitFor();
  assert.deepEqual(await page.evaluate(()=>magic.calls.shift().payload.data),{codexAction:'study',spellId:10002,name:'Moonrise'});
  assert.ok((await dialog.locator('.ab-credit').innerText()).includes('Twilight · #10002 by Merlin'));
  await dialog.locator('[data-id="10003"]').click();
  assert.equal(await action('cast').count(),0);
  await action('scribe').click();
  await page.waitForFunction(()=>document.querySelector('[role=status]')?.innerText.includes('Scroll in'));
  assert.deepEqual(await page.evaluate(()=>magic.calls.shift().payload.data),{spellId:10003,sourceSerial:23});
  page.once('dialog',d=>d.accept());
  await action('edition').click();
  await dialog.locator('[data-id="10004"]').waitFor();
  assert.deepEqual(await page.evaluate(()=>magic.calls.shift().payload.data),{codexAction:'edition',spellId:10003,allow:true});
  assert.equal(await action('edition').innerText(),'Issue private edition');
  await action('wards').click();
  await page.locator('[data-hour-slot="15"]').click();
  assert.equal(await page.locator('[data-sim=hour]').inputValue(),'15');
  await page.locator('[data-hour-slot="21"]').click();
  assert.ok(await action('bind').isDisabled());
  await page.locator('[data-pick=targets]').first().check();
  await page.locator('[data-pick=targets]').last().check();
  await page.locator('.ab-picks summary').click();
  await field('radius').fill('8');
  assert.equal(await outcome(),'Stone gargoyle');
  await page.locator('[data-sim=distance]').fill('14');
  assert.equal(await outcome(),'Statue at rest');
  await page.locator('[data-sim=distance]').fill('3');
  await field('signal').selectOption('melody');
  await field('signal-text').fill('bad1');
  assert.ok(await action('bind').isDisabled());
  await field('signal-text').fill('CEG');
  assert.equal(await outcome(),'Waiting · Play a melody');
  await page.locator('[data-sim=signal]').check();
  assert.equal(await outcome(),'Stone gargoyle');
  await shot('melody');
  await action('new').click();
  await page.click('[data-effect=change]');
  await page.locator('[data-pick=targets]').first().check();
  await page.locator('[data-sim=hour]').fill('12');
  assert.equal(await outcome(),'Outside hours');
  await page.locator('[data-sim=hour]').fill('22');
  assert.equal(await outcome(),'Lantern');
  await field('when').selectOption('hours');
  await field('start').selectOption('19');
  await action('new').click();
  await page.click('[data-effect=veil]');
  assert.equal(await outcome(),'Ancient ruins');
  await page.selectOption('[data-sim=visitor]','member');
  assert.equal(await outcome(),'Original appearance');
  await page.selectOption('[data-sim=visitor]','visitor');
  await action('bind').click();
  await page.waitForFunction(()=>document.querySelector('[role=status]')?.innerText.includes('Bound to the house'));
  await shot('veil');
  const payload=await page.evaluate(()=>magic.calls[0].payload);
  assert.equal(payload.requestId,55);
  assert.equal(payload.data.houseId,7);
  assert.deepEqual(payload.data.rules.map(r=>r.effect),['awaken','change','veil']);
  assert.deepEqual(payload.data.rules[0].targets,[100,101]);
  assert.equal(payload.data.rules[0].radius,8);
  assert.deepEqual(payload.data.rules[0].trigger,{type:'melody',seconds:30,anchor:100,value:'CEG'});
  assert.equal(payload.data.rules[1].start,19);
  assert.equal(payload.data.rules[2].audience,'outsiders');
  await page.click('[data-index="0"]');
  await shot('academy');
  await action('down').click();
  await field('enabled').uncheck();
  await action('bind').click();
  await page.waitForFunction(()=>!document.querySelector('[data-action=refresh]').disabled);
  assert.deepEqual(await page.evaluate(()=>magic.calls[1].payload.data.rules.map(r=>[r.effect,r.enabled])),[['change',true],['awaken',false],['veil',true]]);
  for(let i=0;i<3;i++) await action('delete').click();
  await action('academy').click();
  await field('voices').selectOption('2');
  await page.locator('[data-trial="0"]').fill('An echo');
  assert.ok(await action('bind').isDisabled());
  await page.locator('[data-trial="0"]').fill('A secret');
  await shot('guardian');
  await action('plan').click();
  const plan=page.locator('dialog.ward-plan');
  await plan.locator('aside button').nth(1).click();
  await plan.getByRole('button',{name:'Unlink object'}).click();
  assert.ok(await plan.getByRole('button',{name:'Apply to draft'}).isDisabled());
  await plan.getByRole('button',{name:/Inspect Ivory/}).click();
  await plan.getByRole('button',{name:'Link object',exact:true}).click();
  await plan.screenshot({path:resolve(dir,'house-plan.png')});
  await plan.getByRole('button',{name:'Apply to draft'}).click();
  await action('plan').click();
  await plan.getByRole('button',{name:'No seal'}).click();
  await plan.getByRole('button',{name:'Discard'}).click();
  await page.click('[data-index="1"]');
  assert.equal(await outcome(),'Waiting for seal');
  await page.locator('[data-sim=seal]').check();
  assert.equal(await outcome(),'Lantern');
  await action('up').click();
  assert.ok(await action('bind').isDisabled());
  await action('down').click();
  await action('bind').click();
  await page.waitForFunction(()=>!document.querySelector('[data-action=refresh]').disabled);
  assert.deepEqual(await page.evaluate(()=>magic.calls[2].payload.data.rules.map(r=>[r.trial?.voices??0,r.after??0])),[[2,0],[0,1]]);
  await page.click('[data-index="1"]');
  await page.click('[data-effect=awaken]');
  await field('passage').selectOption('100');
  await action('plan').click();
  await plan.getByRole('button',{name:'Clear passage'}).click();
  await plan.getByRole('button',{name:/Inspect Marble/}).click();
  await plan.getByRole('button',{name:'Set arrival'}).click();
  await plan.screenshot({path:resolve(dir,'house-passage.png')});
  await plan.getByRole('button',{name:'Apply to draft'}).click();
  assert.equal(await field('after').inputValue(),'1');
  assert.equal(await field('trial').count(),0);
  await field('passage').scrollIntoViewIfNeeded();
  await shot('passage');
  await action('bind').click();
  await page.waitForFunction(()=>!document.querySelector('[data-action=refresh]').disabled);
  assert.equal(await page.evaluate(()=>magic.calls.at(-1).payload.data.rules[1].passage),100);
  assert.deepEqual(await page.evaluate(()=>magic.calls[2].payload.data.rules[1].targets),[101]);
  await page.click('[data-index="1"]');
  await page.click('[data-effect=change]');
  await field('form').selectOption('memory');
  await page.locator('[data-pick=exhibits][value="100"]').check();
  assert.equal(await field('camera').inputValue(),'100');
  await field('radiusTiles').selectOption('3');
  await field('recapture').check();
  await shot('memory');
  await field('form').selectOption('shelf');
  assert.equal(await field('signal').inputValue(),'phrase');
  await page.locator('[data-pick=targets][value="503"]').check();
  await field('signal').selectOption('circle');
  await field('people').selectOption('3');
  await shot('shelf');
  await action('bind').click();
  await page.waitForFunction(()=>!document.querySelector('[data-action=refresh]').disabled);
  assert.deepEqual(await page.evaluate(()=>magic.calls.at(-1).payload.data.rules[1].targets),[503]);
  await action('spells').click();
  await dialog.locator('[data-template="2"]').click();
  assert.equal(await page.evaluate(()=>magic.g._graph.nodes[1].type),'health-gate');
  await page.evaluate(()=>magic.app.render());
  assert.ok(await page.evaluate(()=>magic.g._graph.edges.some(e=>e.fromPort==='no')));
  await page.screenshot({path:resolve(dir,'graph.png')});
  await page.evaluate(()=>magic.g.children.find(b=>b._captionText==='Trace & cost').onClick());
  const analysis=page.locator('dialog.ab-analysis');
  await analysis.waitFor();
  await analysis.locator('[data-test]').click();
  await analysis.locator('input').fill('Order of the Lantern');
  assert.equal(await analysis.locator('.ab-step.ab-lit').count(),3);
  await analysis.screenshot({path:resolve(dir,'analysis.png')});
  await analysis.locator('[data-match]').click();
  assert.equal(await page.evaluate(()=>magic.g._draft().schoolName),'Order of the Lantern');
  assert.equal(composer.drafts.size,0);
  assert.equal(await page.evaluate(()=>{
    const g=magic.g, edge=g._graph.edges.find(e=>e.from===g._graph.nodes[1].id);
    g._selectedId=edge.from;
    g._beginConnect('no');
    g._toggleConnection(edge.from,edge.to);
    return g._draft().graph.edges.find(e=>e.from===edge.from && e.to===edge.to).fromPort;
  }),'no');
  await page.evaluate(()=>{
    const g=magic.g;
    g._addNode('visual');
    g._designButton.onClick();
    for (const name of ['Halo','Ember','Glow','1.2 s']) {
      g._rehearsal.children.find(b=>b._captionText===name).onClick();
    }
    g.tick();
    magic.app.render();
  });
  await page.screenshot({path:resolve(dir,'rehearsal.png')});
  assert.equal(await page.evaluate(()=>{
    const r=magic.g._rehearsal;
    r.children.find(b=>b._captionText==='3D').onClick();
    r.start=performance.now()-460;
    r.nextFrame=0;
    r.tick();
    magic.app.render();
    return r.spatial&&r.preview.width>50&&!r.points.some(p=>p.visible);
  }),true);
  await page.screenshot({path:resolve(dir,'rehearsal-3d.png')});
  assert.deepEqual(await page.evaluate(()=>{
    const g=magic.g;
    g._rehearsal.children.find(b=>b._captionText==='Use this effect').onClick();
    g._applyInspector();
    const {form,hue,blend,duration}=g._draft().graph.nodes.at(-1).config;
    return [form,hue,blend,duration,g._canvas.visible];
  }),['halo',37,'glow',24,true]);
  await page.evaluate(()=>{magic.g.close();magic.open(false);});
  await dialog.waitFor();
  await page.setViewportSize({width:1100,height:710});
  await page.waitForFunction(()=>document.querySelector('.ab-front img')?.naturalWidth>0);
  await shot('classic');
  await action('wards').click();
  await page.setViewportSize({width:390,height:745});
  const overflow=await dialog.evaluate(el=>[el,...el.querySelectorAll('.ab-work,.ab-main,footer')].map(n=>n.scrollWidth-n.clientWidth));
  await shot('compact');
  if (overflow.some(v=>v>2)) console.log(await dialog.evaluate(el=>[...el.querySelectorAll('.ab-work *')].filter(n=>n.getBoundingClientRect().right>innerWidth-5).map(n=>n.className||n.tagName).slice(0,20)));
  assert.ok(overflow.every(v=>v<=2),JSON.stringify(overflow));
  await action('spells').click();
  await shot('compact-grimoire');
  assert.ok(await dialog.evaluate(el=>[el,...el.querySelectorAll('.ab-work,.ab-main,footer')].every(n=>n.scrollWidth-n.clientWidth<=2)));
  await action('cast').click();
  await dialog.waitFor({state:'hidden'});
  assert.equal(await page.evaluate(()=>magic.calls.at(-1).payload.operation),'codex-cast');

  assert.equal(await dialog.count(),0);
  await page.setViewportSize({width:1150,height:840});
  await page.evaluate(async()=>{
    const {BookGump}=await import('/src/ui/gumps/book-gump.js');
    const {net}=await import('/src/net/net-client.js');
    magic.sent=[];
    net.send=packet=>{magic.sent.push(packet[0]);return true;};
    magic.letter=new BookGump({title:'From the mountain',author:'Evelyn',serial:938,pageCount:2,
      writable:true,pages:[['North of the lake,','the stone guardian keeps','watch until dawn.'],['The echo is the key.']]});
    magic.letter._openReader();
  });
  const reader=page.locator('dialog.book-reader');
  await reader.waitFor();
  await reader.locator('select').selectOption('Academy');
  await reader.locator('[data-action=insert]').click();
  await reader.locator('[data-title]').fill('Sealed at dawn');
  await reader.locator('[data-note]').fill('Return at sunset.');
  await reader.locator('[data-action=note]').click();
  await reader.locator('[data-action=save]').click();
  assert.deepEqual(await page.evaluate(()=>magic.sent),[0xd4,0x66]);
  await reader.screenshot({path:resolve(dir,'letter.png')});
  await page.setViewportSize({width:390,height:745});
  await reader.locator('[data-action=next]').click();
  assert.equal(await reader.locator('[data-note]').inputValue(),'');
  assert.ok(await reader.evaluate(el=>[el,el.querySelector('.br-content')].every(n=>n.scrollWidth-n.clientWidth<=2)));
  await reader.locator('[data-action=back]').click();
  await page.evaluate(()=>magic.letter.dispose());
  assert.equal(await page.locator('[data-book-page]').count(),0);
  assert.deepEqual(errors,[]);
  console.log('[smoke:arcane-book] ok: rules, clock, roles, targets, rebind, classic art, mobile, graph, cleanup');
}finally{await browser?.close();await server.close();composer.dispose();await rm(temporary,{recursive:true,force:true});}
