import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { buildHandlers } from '../src/admin/routes.js';
import { ContentProfileStore } from '../src/admin/content-profile-store.js';
import { contentPaths, mergeContent, readContentJSON, splitContent } from '../../scripts/src/_content-layers.js';

const temp = [];
const art = 'world/decorations.json';
const seat = {type:'Static',itemId:3100,x:23,y:20,z:0,map:0};
const base = [seat,{...seat,x:24},{...seat,x:25}];
const changed = [{...seat,hue:19},base[2],{...seat,x:26}];

afterEach(() => {
  vi.restoreAllMocks();
  for (const root of temp.splice(0)) fs.rmSync(root,{recursive:true,force:true});
});

function fixture(load) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'uo-layer-test-'));
  temp.push(root);
  const scriptsDir = path.join(root,'scripts'), saveDir = path.join(root,'save');
  const file = rel=>path.join(scriptsDir,'data',rel);
  const put = (rel,data)=>{
    fs.mkdirSync(path.dirname(file(rel)),{recursive:true});
    fs.writeFileSync(file(rel),JSON.stringify(data));
  };
  put(art,base);
  put('config/recipes.json',{alchemy:[{result:'potion',skill:1}]});
  put('config/skills.json',[{id:0,name:'Alchemy'}]);
  put('config/spells.json',{'1':{name:'Clumsy',mana:4}});
  const handlers = buildHandlers({scriptsDir,saveDir,scriptRuntime:load?{load}:null,
    clientAppDir:path.join(root,'client'),sharedCtx:{world:{items:new Map(),mobiles:new Map()}}});
  const api = (method,url,body,params={})=>{
    const {pathname,searchParams:query} = new URL(url,'http://localhost');
    return handlers.find(r=>r.path===pathname && r.method===method).run({query,body,params,session:{account:'admin'}});
  };
  const get = (rel=art)=>api('GET','/api/data-tree/file?path='+rel);
  const save = (data,options={},rel=art)=>api('PUT','/api/data-tree/file?path='+rel,
    {data,expectedRevision:get(rel).revision,...options});
  const restore = id=>api('POST','/api/studio/profiles/:id/restore',{}, {id});
  const layers = layer=>JSON.parse(fs.readFileSync(file(contentPaths(art)[layer]),'utf8'));
  return {api,get,save,restore,file,layers,put,saveDir};
}

it('isolates removals, edits and additions and restores one hidden placement through the raw editor',async()=>{
  const {save,get,api,file,layers}=fixture();
  const first=get();
  expect(first.layers).toEqual({type:'array',overrides:{},custom:[],removed:[]});
  const saved=await save(changed,{rowKeys:[0,2,null]});
  expect(saved).toMatchObject({ok:true,layers:{overrides:{0:seat},custom:[2],removed:[{key:1,value:base[1]}]}});
  expect(saved.profile.profile.revision).toBe(2);
  expect(layers('overrides')).toHaveLength(2);
  expect(layers('custom')).toHaveLength(1);
  expect(api('GET','/api/studio/changes').files).toEqual([{path:art,custom:1,overrides:1,removed:1}]);
  expect(get().data).toEqual(changed);
  expect(get(art+'&base=1').data).toEqual(base);
  expect(await save(base,{expectedRevision:first.revision})).toMatchObject({conflict:true});
  const url='/api/data/file?rel='+art;
  const raw=await api('GET',url);
  expect(JSON.parse(raw.content)).toEqual(changed);
  const content=JSON.stringify([changed[0],base[1],...changed.slice(1)]);
  expect(await api('POST','/api/data/file',{rel:art,content,rowKeys:[0,-2,1,2],expectedRevision:raw.revision}))
    .toMatchObject({ok:true,layers:{removed:[],custom:[3]}});
  expect(readContentJSON(file(art))).toEqual(JSON.parse(content));
  expect(await save(base)).toMatchObject({ok:true,layers:first.layers});
  expect(layers('custom')).toEqual([]);
  expect(layers('overrides')).toEqual([]);
  expect(fs.readFileSync(file(art),'utf8')).toBe(JSON.stringify(base));
});

it('keeps new raw placements distinct from removals in a separate run of the same list',async()=>{
  const {api,get}=fixture();
  const result=await api('POST','/api/data/file',{
    rel:art,content:JSON.stringify(changed),expectedRevision:get().revision,
  });
  expect(result).toMatchObject({ok:true,layers:{overrides:{0:seat},custom:[2],removed:[{key:1,value:base[1]}]}});
  expect(get().data).toEqual(changed);
});

it('blocks direct deletion, direct layer writes, invalid positions and stale legacy saves',async()=>{
  const {api,get,save,file}=fixture();
  expect((await api('DELETE','/api/data/file?rel='+art)).error).toMatch(/read-only/);
  expect((await api('POST','/api/data/file',{rel:'config/sfx.js',content:'export default 1;'})).error).toBeTruthy();
  expect((await api('PUT','/api/data-tree/file?path=local/overrides/'+art,{data:[]})).error).toBeTruthy();
  expect((await api('POST','/api/data/file',{rel:art,content:'[]'})).conflict).toBe(true);
  expect((await save([{...seat,x:'broken'}])).phase).toBe('validate');
  expect((await save(changed,{rowKeys:[0,0,null]})).error).toBeTruthy();
  expect((await save(changed,{rowKeys:[0,-2,null]})).error).toBeTruthy();
  expect(get().data).toEqual(base);
  expect(fs.existsSync(file('local'))).toBe(false);
  expect(api('POST','/api/studio/validate',{domain:'world',file:art,data:base})).toMatchObject({ok:true});
});

it('stores individual recipes, object keys and new groups separately, including after switching profiles',async()=>{
  const {get,save,restore,put,file}=fixture();
  const recipes = 'config/recipes.json', spell='config/spells.json';
  const next={alchemy:[{result:'potion',skill:20},{result:'cure',skill:25}],test:[{result:'special'}]};
  const result=await save(next,{},recipes);
  expect(result.layers).toMatchObject({type:'object',custom:['test'],groups:{alchemy:{
    overrides:{0:{result:'potion',skill:1}},custom:[1],
  }}});
  const current=result.profile.profile.id;
  const spells={'1':{mana:7},'8':{mana:22}};
  const second=await save(spells,{},spell);
  expect(second.layers).toMatchObject({overrides:{1:{name:'Clumsy',mana:4}},custom:['8']});
  expect(readContentJSON(file(recipes))).toEqual(next);
  put(spell,{'1':{mana:5},'2':{mana:9}});
  expect((await restore('factory-defaults')).ok).toBe(true);
  expect(get(spell).data).toEqual({'1':{mana:5},'2':{mana:9}});
  expect(get(recipes).data.alchemy[0].skill).toBe(1);
  expect((await restore(current)).ok).toBe(true);
  expect(get(spell).data).toEqual({...spells,'2':{mana:9}});
  expect(get(recipes).data).toEqual(next);
});

it('follows identities across source updates without editing an unrelated record',async()=>{
  const {save,get,put,file,restore}=fixture();
  const first=await save(changed,{rowKeys:[0,2,null]});
  const skill='config/skills.json';
  await save([{id:0,name:'Potion making'}],{},skill);
  put(skill,[{id:9,name:'Peacemaking'},{id:0,name:'Alchemy II'}]);
  expect(get(skill).data[1].name).toBe('Potion making');
  put(art,[{...seat,x:17},...base]);
  expect(readContentJSON(file(art))).toEqual([{...seat,x:17},...changed]);
  expect((await restore('factory-defaults')).ok).toBe(true);
  put(art,[{...seat,x:12},...base.slice(1)]);
  const failed=await restore(first.profile.profile.id);
  expect(failed.error).toMatch(/original record/);
  expect(get(art).data[0].x).toBe(12);
  expect(get(skill).data[1].name).toBe('Alchemy II');
});

it('protects the active world when a new distribution removes an override target and permits explicit repair',async()=>{
  const {get,save,put,file,api}=fixture();
  await save(changed,{rowKeys:[0,2,null]});
  const latest=[{...seat,x:78},...base.slice(1)];
  put(art,latest);
  const warn=vi.spyOn(console,'warn').mockImplementation(()=>{});
  expect(readContentJSON(file(art))).toEqual(latest);
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('Using installed'));
  const opened=get();
  expect(opened.data).toEqual(latest);
  expect(opened.layerError).toContain('original record');
  expect((await save(latest)).conflict).toBe(true);
  expect((await save(changed,{resetConflicts:true})).conflict).toBe(true);
  expect((await save(latest,{resetConflicts:true})).ok).toBe(true);
  expect(get().layerError).toBeUndefined();
  expect(api('GET','/api/studio/changes').files).toEqual([]);
  expect(readContentJSON(file(art))).toEqual(latest);
});

it('flags malformed regional NPCs, integer errors and duplicate IDs, allowing repeated book graphics',async()=>{
  const {api,save}=fixture();
  const validate=(file,data)=>api('POST','/api/studio/validate',{domain:'world',file,data});
  const imported='config/item-types.json';
  expect(validate(imported,{A:{definitionId:'A',artId:0}})).toMatchObject({ok:true,readOnly:true,warnings:[expect.stringContaining('inventory')]});
  expect(validate(imported,{A:{definitionId:'A',artId:100000}}).ok).toBe(false);
  const farmer={id:'Marta',name:'Marta',region:'britain'};
  expect(validate('world/regional-npcs.json',[farmer]).ok).toBe(true);
  expect(validate('world/regional-npcs.json',[farmer,farmer]).ok).toBe(false);
  expect(validate('world/regional-npcs.json',[{...farmer,region:'typo'}]).ok).toBe(false);
  expect(validate('world/books-extended.json',[{id:4081,tagId:'a'},{id:4081,tagId:'b'}]).ok).toBe(true);
  expect((await save([{...seat,map:7}])).phase).toBe('validate');
  expect((await save([{id:0},{id:0}],{},'config/skills.json')).error).toMatch(/unique/);
});

it('rolls back both layers on failed activation and serializes simultaneous profile mutations',async()=>{
  let reject;
  const load=vi.fn().mockImplementationOnce(()=>new Promise((_,no)=>{reject=no;})).mockResolvedValue(undefined);
  const {api,save,get,file}=fixture(load);
  const pending=save(changed,{rowKeys:[0,2,null],reload:true});
  expect((await api('POST','/api/studio/profiles',{label:'race'})).conflict).toBe(true);
  expect((await save(base)).conflict).toBe(true);
  reject(new Error('reject temporary data'));
  expect(await pending).toMatchObject({rolledBack:true});
  expect(get().data).toEqual(base);
  expect(load).toHaveBeenCalledTimes(2);
  for (const name of ['overrides','custom']) expect(fs.existsSync(file(contentPaths(art)[name]))).toBe(false);
  expect((await api('GET','/api/studio/profiles')).profiles.every(p=>!p.changedFiles)).toBe(true);
});

it('recovers the first file if installing a later layer fails',async()=>{
  const {save,restore,get,api}=fixture();
  const first=await save(changed,{rowKeys:[0,2,null]});
  const rename=fs.renameSync;
  const mock=vi.spyOn(fs,'renameSync').mockImplementation((from,to)=>{
    if (from.includes('.profile-') && to.includes(path.join('local','custom'))) throw new Error('test disk failure');
    return rename(from,to);
  });
  const result=await restore('factory-defaults');
  mock.mockRestore();
  expect(result).toMatchObject({rolledBack:true,error:expect.stringContaining('test disk failure')});
  expect(get().data).toEqual(changed);
  expect((await api('GET','/api/studio/profiles')).activeProfileId).toBe(first.profile.profile.id);
});

it('recovers copied local changes into a working profile on a new installation',async()=>{
  const {api,get,put,restore}=fixture();
  put(contentPaths(art).custom,[{key:0,value:changed[2]}]);
  const state=api('GET','/api/studio/profiles');
  expect(state.activeProfileId).not.toBe('factory-defaults');
  expect((await restore('factory-defaults')).ok).toBe(true);
  expect(get().data).toEqual(base);
  expect((await restore(state.activeProfileId)).ok).toBe(true);
  expect(get().data).toEqual([...base,changed[2]]);
});

it('migrates a whole-file historical profile against its original pack without downgrading the current installation',async()=>{
  const {saveDir,file,api,put,get,restore}=fixture();
  const profile = new ContentProfileStore({rootDir:path.join(saveDir,'content-studio-profiles'),sources:[{key:art,file:file(art)}]});
  const id=profile.create('Old map').profile.id;
  put(art,[{...seat,hue:5},...base.slice(1),{...seat,x:123}]);
  profile.checkpoint();
  const latest=[...base,{...seat,x:222}];
  put(art,latest);
  const state=api('GET','/api/studio/profiles');
  expect(state.activeProfileId).not.toBe(id);
  expect(get().data).toEqual(latest);
  expect((await restore(id)).ok).toBe(true);
  expect(get().data).toEqual([{...seat,hue:5},...latest.slice(1),{...seat,x:123}]);
  expect(JSON.parse(fs.readFileSync(file(art),'utf8'))).toEqual(latest);
});

it('round trips duplicate statics, reordering, primitive object properties and arbitrary JSON keys',()=>{
  const obj=JSON.parse('{"__proto__":{"id":1},"constructor":false,"values":[1,1,2,3]}');
  const rows=[seat,seat,base[1],base[2]];
  for(const [initial,next] of [
    [rows,[rows[3],rows[2],seat,seat]],[rows,[seat,base[2]]],[rows,[seat,{...seat,x:22},...rows]],
    [obj,JSON.parse('{"__proto__":{"id":2},"constructor":true,"values":[2,1,3,1],"other":null}')],
  ]) {
    const {overrides,custom}=splitContent(initial,next);
    expect(mergeContent(initial,overrides,custom).data).toEqual(next);
  }
});
