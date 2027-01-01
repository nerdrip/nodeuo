import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import { once } from 'node:events';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { startAdminServer } from '../src/admin/admin-server.js';
import { buildHandlers } from '../src/admin/routes.js';
import { registerPuzzleStudio } from '../src/admin/puzzle-routes.js';
import { definitionTarget } from '../src/admin/definition-store.js';
import { World } from '../src/world/world.js';
import { CommandRegistry } from '../src/net/commands.js';
import { openPuzzleLibrary } from '../../scripts/src/_puzzle-library.js';
import register from '../../scripts/src/commands/system/puzzles.js';

const scriptsDir=fileURLToPath(new URL('../../scripts/src', import.meta.url));
const file=path.join(scriptsDir,'data/world/puzzle-trails.json');
const installed=JSON.parse(fs.readFileSync(file,'utf8'));
const custom=()=>({...installed[0],id:'silver-clocks',name:'Silver clocks',title:'Silver lamp',
  stages:[{...installed[0].stages[0],x:1502}]});
const catalog='/api/puzzle-studio/catalog', save='/api/puzzle-studio/save';
let saveDir;
beforeEach(()=>{
  saveDir=fs.mkdtempSync(path.join(os.tmpdir(),'nodeuo-puzzle-'));
});
afterEach(()=>{
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  if (path.dirname(saveDir) === path.resolve(os.tmpdir()) && path.basename(saveDir).startsWith('nodeuo-puzzle-'))
    fs.rmSync(saveDir,{recursive:true,force:true});
});

function fixture() {
  const requestSave=vi.fn(async()=>({bytes:50}));
  const api={world:new World(),systems:{},commands:new CommandRegistry(),persistence:{saveDir,requestSave}};
  const dispose=register(api);
  const routes=[];
  registerPuzzleStudio(routes,{sharedCtx:api,scriptsDir,saveDir,persistence:api.persistence});
  const get=()=>routes.find(r=>r.path===catalog).run({});
  const post=body=>routes.find(r=>r.path===save).run({body:{revision:get().revision,...body}});
  return {api,dispose,get,post,requestSave};
}

describe('Puzzle Studio and the world lifecycle',()=>{
  it('keeps installed files and secrets out of the generic write path',()=>{
    expect(definitionTarget('world/puzzle-trails.json')).toBe('library');
    const book=openPuzzleLibrary({saveDir});
    for (const action of ['draft','publish','remove','discard'])
      expect(()=>book.change({action,revision:0,trail:installed[0],id:installed[0].id})).toThrow(/Installed/);
    expect(fs.readdirSync(saveDir)).toEqual([]);
  });

  it('retains an incomplete draft, rejects unsafe placements and never writes an invalid version',async()=>{
    const {get,post}=fixture(), trail=custom();
    const draft={...trail,intro:'',stages:[],source:'an extra field'};
    const saved=await post({action:'draft',trail:draft});
    expect(saved.drafts[0]).not.toHaveProperty('source');
    expect(get().published).toEqual([]);
    const disk=path.join(saveDir,'puzzle-trails.json'), initial=fs.readFileSync(disk,'utf8');
    for (const bad of [draft,{...trail,title:installed[0].title},{...trail,stages:[installed[0].stages[0]]},
      {...trail,id:'../unsafe'}, {...trail,stages:[{...trail.stages[0],map:6}]}]) {
      expect((await post({action:'publish',trail:bad})).error).toBeTruthy();
      expect(fs.readFileSync(disk,'utf8')).toBe(initial);
    }
    expect((await post({action:'discard',id:trail.id})).drafts).toEqual([]);
  });

  it('keeps a wiped world empty and brings published content back on the next population pass',async()=>{
    const {api,get,post,requestSave,dispose}=fixture(), trail=custom();
    api.world._createWorldDone=false;
    await post({action:'draft',trail});
    expect((await post({action:'publish',trail})).drafts).toEqual([]);
    expect(get().live).toBe(false);
    expect((await post({action:'sync'})).error).toMatch(/Create World/);
    expect(api.world.items.size).toBe(0);
    expect(requestSave).not.toHaveBeenCalled();
    dispose();
    register(api);
    const seed=api.systems.worldContentSeeds.get('puzzle-trails');
    expect(api.world.items.size).toBe(0);
    expect(seed.apply({}).added).toBe(6);
    expect(seed.apply({}).added).toBe(0);
    expect(get().placed).toEqual({'tide-forgot':3,'spare-heart':2,'silver-clocks':1});
    expect(seed.remove({}).removed).toBe(6);
    expect(seed.apply({}).added).toBe(6);
    expect(get().published).toEqual([trail]);
  });

  it('reconciles an edited stop and deletes only its owned fixture on a populated world',async()=>{
    const {api,get,post,requestSave}=fixture(), trail=custom();
    api.world._createWorldDone=true;
    const playerItem=api.world.createItem({itemId:0x0a15,x:1502,y:1629,z:10,map:1});
    expect((await post({action:'publish',trail})).after.added).toBe(6);
    const first=api.systems.puzzleTrails.library.trails().at(-1).version;
    const moved=custom();
    moved.stages[0].x++;
    const result=await post({action:'publish',trail:moved});
    expect(result.after).toMatchObject({added:1,removed:1});
    expect(api.systems.puzzleTrails.library.trails().at(-1).version).not.toBe(first);
    expect((await post({action:'remove',id:trail.id})).after.removed).toBe(1);
    expect(api.world.items.get(playerItem.serial)).toBe(playerItem);
    expect(get().published).toEqual([]);
    expect(requestSave).toHaveBeenCalledTimes(3);
  });

  it('retains a saved revision when a snapshot fails and retries the world without duplicating sites',async()=>{
    const {api,post,requestSave}=fixture();
    api.world._createWorldDone=true;
    requestSave.mockRejectedValueOnce(new Error('save unavailable'));
    const result=await post({action:'publish',trail:custom()});
    expect(result.notice).toContain('Retry Sync');
    const retry=await post({action:'sync'});
    expect(retry.revision).toBe(result.revision);
    expect(retry.after.added).toBe(0);
    expect(api.world.items.size).toBe(6);
    expect(requestSave).toHaveBeenCalledTimes(2);
  });

  it('checks both the browser revision and a competing editor on disk',async()=>{
    const {post}=fixture();
    await post({action:'draft',trail:custom()});
    expect((await post({action:'publish',revision:0,trail:custom()})).conflict).toBe(true);
    openPuzzleLibrary({saveDir}).change({action:'discard',revision:1,id:custom().id});
    expect((await post({action:'publish',trail:custom()})).conflict).toBe(true);
    expect(openPuzzleLibrary({saveDir}).snapshot().revision).toBe(2);
  });

  it('invalidates reviewed Create World plans only after publication and serializes both writers', async()=>{
    const {api}=fixture();
    api.commands.register({name:'createworld',access:'Admin',worldSetup:()=>({version:7,stages:[{id:'RuntimeLandmarks'}]}),
      run:()=>{throw new Error('A stale plan should never reach the command.');}});
    let finish;
    const persistence={requestSave:()=>new Promise(resolve=>{finish=resolve;})};
    const handlers=buildHandlers({sharedCtx:api,saveDir,scriptsDir,persistence});
    const call=(path,body)=>handlers.find(h=>h.path===path).run({body,session:{account:'tester'}});
    const review=()=>call('/api/world/setup').revision;
    const revision=review();
    await call(save,{action:'draft',revision:0,trail:custom()});
    expect(review()).toBe(revision);
    await call(save,{action:'publish',revision:1,trail:custom()});
    expect(review()).not.toBe(revision);
    const selection={stages:['RuntimeLandmarks'],version:7,revision,facets:[1],repair:false};
    expect(await call('/api/world/cmd',{command:'createworld',selection})).toMatchObject({conflict:true});
    api.world._createWorldDone=true;
    const pending=call(save,{action:'sync',revision:2});
    expect(await call('/api/world/cmd',{command:'createworld'})).toMatchObject({conflict:true});
    expect(await call(save,{action:'remove',id:custom().id,revision:2})).toMatchObject({conflict:true});
    finish({bytes:50});
    expect((await pending).after.added).toBe(6);
  });

  it('keeps the editor library out of legacy world restoration and verification',async()=>{
    const {api,post}=fixture();
    await post({action:'draft',trail:custom()});
    const handlers=buildHandlers({sharedCtx:api,saveDir,scriptsDir});
    const call=(path,body={})=>handlers.find(h=>h.path===path).run({body,session:{account:'tester'}});
    const source='puzzle-trails.json';
    expect(call('/api/backups').files.some(f=>f.name===source)).toBe(false);
    expect(call('/api/backups/verify',{name:source}).ok).toBe(false);
    expect(call('/api/backups/restore',{source,target:'world.json'}).error).toBeTruthy();
    expect(fs.existsSync(path.join(saveDir,'world.json'))).toBe(false);
  });

  it('does not silently replace a broken local layer',()=>{
    const local=path.join(saveDir,'puzzle-trails.json');
    fs.writeFileSync(local,'{bad json');
    const book=openPuzzleLibrary({saveDir});
    expect(book.trails().map(t=>t.id)).toEqual(installed.map(t=>t.id));
    expect(book.snapshot().notice).toMatch(/recovery/);
    expect(()=>book.change({revision:0,action:'publish',trail:custom()})).toThrow(/recovery/);
    expect(fs.readFileSync(local,'utf8')).toBe('{bad json');
  });
});

it('limits the editor to admins and requires a fresh same-origin session for publication',async()=>{
  vi.stubEnv('UO_LAB_CHILD','0');
  vi.stubEnv('UO_ADMIN_HTTPS_TERMINATED','0');
  const accounts=new Map([['artist',{username:'artist',accessLevel:'Admin'}],['guide',{username:'guide',accessLevel:'GM'}]]);
  const server=startAdminServer({port:0,host:'127.0.0.1',scriptsDir,saveDir,clientAppDir:path.join(saveDir,'client'),
    accounts:{accounts,authenticate:name=>({ok:true,account:accounts.get(name)})},sharedCtx:{},scriptRuntime:{loaded:[]}});
  try {
    if (!server.listening) await once(server,'listening');
    const origin='http://127.0.0.1:'+server.address().port;
    const req=(url,cookie='',body,from=origin)=>fetch(origin+url,{method:body?'POST':'GET',redirect:'manual',
      headers:{cookie,origin:from,'content-type':'application/json'},body:body&&JSON.stringify(body)});
    const login=async username=>(await req('/api/auth/login','',{username,password:'fixture'})).headers.get('set-cookie').split(';',1)[0];
    const admin=await login('artist'),gm=await login('guide');
    expect((await req('/puzzle-studio')).status).toBe(302);
    expect((await req(catalog)).status).toBe(401);
    expect((await req('/puzzle-studio',gm)).status).toBe(403);
    expect((await req(catalog,gm)).status).toBe(403);
    expect((await req('/admin-assets/puzzle-engine.js',admin)).status).toBe(200);
    expect((await (await req(catalog,admin)).json()).installed).toEqual(installed);
    const body={action:'publish',trail:custom(),revision:0};
    expect((await req(save,gm,body)).status).toBe(403);
    expect((await req(save,admin,body,'https://other.invalid')).status).toBe(403);
    expect((await req(save,admin,body)).status).toBe(200);
    expect((await req(save,admin,body)).status).toBe(409);
    vi.spyOn(Date,'now').mockReturnValue(Date.now()+360000);
    expect((await req(save,admin,{action:'remove',id:custom().id,revision:1})).status).toBe(428);
    expect(JSON.parse(fs.readFileSync(file,'utf8'))).toEqual(installed);
  } finally { server.closeAllConnections(); await new Promise(resolve=>server.close(resolve)); }
},20000);
