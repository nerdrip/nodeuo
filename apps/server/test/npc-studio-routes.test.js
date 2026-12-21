import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startAdminServer } from '../src/admin/admin-server.js';
import { NpcRegistry } from '../src/world/npcs.js';
import { validateMobileConfig } from '../../scripts/src/data.js';
import { readDefinitionLayers, readDefinitionRows } from '../../scripts/src/_definition-layers.js';

const banker = {definitionId:'banker',title:'the banker',ai:'wander',behavior:'banker',bodyId:400,
  vendorKind:'banker',outfit:'noble',stats:{str:[45,75],hp:60,hpMax:80},internal:{keep:true}};
const orc = {definitionId:'orc',name:'Orc',bodyId:17,hp:50,dmgMin:3,dmgMax:8,ai:'melee',loot:'coins'};
const shirt = {definitionId:'shirt',name:'Shirt',artId:5399,hue:32,equipLayer:5,script:null};
const library = {kind:'librarian',name:'Gisa',body:401,role:'npc',servuoClass:'Librarian'};
const catalog = '/api/npc-studio/catalog';
const definition = '/api/npc-studio/definition';
const restore = '/api/npc-studio/restore';
const file = '/api/data-tree/file?path=config%2Fnpcs.json';
const ref = r => ({kind:r.kind,sourceId:r.data.definitionId,version:r.version});

let root,dir,load,server,origin,cookie;
const json = (rel,value) => {
  const full = path.join(dir,rel);
  if (value===undefined) return JSON.parse(fs.readFileSync(full,'utf8'));
  fs.mkdirSync(path.dirname(full),{recursive:true});
  fs.writeFileSync(full,JSON.stringify(value));
};
async function request(path,body,method=body?'PUT':'GET',session=cookie,from=origin) {
  return fetch(origin+path,{method,headers:{cookie:session,origin:from,'content-type':'application/json'},
    body:body && JSON.stringify(body),redirect:'manual'});
}
async function api(url,body,status=200,method) {
  const res = await request(url,body,method);
  const result = await res.json();
  expect(res.status,result.error).toBe(status);
  return result;
}
async function login(username) {
  const res = await request('/api/auth/login',{username,password:'secret'},'POST','');
  return res.headers.get('set-cookie').split(';',1)[0];
}
const find = async id => (await api(catalog)).records.find(r=>r.data.definitionId===id);

beforeEach(async()=>{
  vi.stubEnv('UO_LAB_CHILD','0');
  vi.stubEnv('UO_ADMIN_HTTPS_TERMINATED','0');
  root = fs.mkdtempSync(path.join(tmpdir(),'nodeuo-npc-studio-'));
  const scriptsDir = path.join(root,'scripts');
  dir = path.join(scriptsDir,'data/config');
  json('npcs.json',[banker]);
  json('monsters.json',[orc]);
  json('items.json',[shirt]);
  json('loot-tables.json',[{name:'coins'}]);
  json('mobile-types.json',[library,{...library,kind:'banker'}]);
  json('item-types.json',{});
  load = vi.fn(async()=>{});
  const accounts = new Map([['artist',{username:'artist',accessLevel:'Admin'}],['observer',{username:'observer',accessLevel:'GM'}]]);
  const npcs = new NpcRegistry();
  npcs.register({kind:'walker',body:401,name:'Walker'});
  server = startAdminServer({port:0,host:'127.0.0.1',scriptsDir,clientAppDir:path.join(root,'client'),saveDir:path.join(root,'save'),
    accounts:{accounts,authenticate:(name,password)=>accounts.has(name) && password==='secret' ?
      {ok:true,account:accounts.get(name)}:{ok:false}},sharedCtx:{npcs},scriptRuntime:{load,loaded:[]}});
  if (!server.listening) await new Promise(resolve=>server.once('listening',resolve));
  origin = 'http://127.0.0.1:'+server.address().port;
  cookie = await login('artist');
});
afterEach(async()=>{
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  server.closeAllConnections();
  await new Promise(resolve=>server.close(resolve));
  fs.rmSync(root,{recursive:true,force:true});
});

describe('NPC Studio and local content layers',()=>{
  it('authenticates pages and APIs and requires fresh, same-origin admin writes',async()=>{
    const gm = await login('observer');
    for (const url of ['/npc-studio',catalog,'/api/npc-studio/preview?mode=classic',
      '/api/npc-studio/animations?body=59','/api/npc-studio/clip?body=59',definition,restore]) {
      const body = [definition,restore].includes(url) ? {} : undefined;
      expect((await request(url,body,undefined,'')).status).toBe(url==='/npc-studio'?302:401);
      expect((await request(url,body,undefined,gm)).status).toBe(403);
    }
    expect((await request('/npc-studio?kind=npcs&id=banker')).status).toBe(200);
    expect((await request(definition,{},'PUT',cookie,'https://other.invalid')).status).toBe(403);
    vi.spyOn(Date,'now').mockReturnValue(Date.now()+360000);
    await api(definition,{},428);
    await api(restore,{},428);
    expect(load).not.toHaveBeenCalled();
  });

  it('preserves installed sources and restores an NPC without undoing new spawns or mob changes',async()=>{
    const {records,originals,items} = await api(catalog);
    expect(originals).toBe(false);
    expect(items[0]).toMatchObject({definitionId:'shirt',equipLayer:5});
    expect(records).toHaveLength(4);
    const start = records.find(r=>r.data.definitionId==='banker');
    expect(start).toMatchObject({kind:'npcs',data:banker,origin:'default'});
    const edited = await api(definition,{...ref(start),changes:{title:'the treasurer',outfit:[{template:'shirt',hue:100}]}});
    expect(edited.record).toMatchObject({origin:'override',defaultData:banker,data:{title:'the treasurer',internal:banker.internal}});
    expect(edited.record).toEqual(await find('banker'));
    await api(restore,ref(start),409);
    const copy = await api(definition,{...ref(edited.record),copy:true,changes:{definitionId:'village-banker',name:'Evi'}});
    expect(copy.record.origin).toBe('custom');
    await api(restore,ref(copy.record),400);
    await api(definition,{kind:'monsters',changes:{definitionId:'storm-orc',bodyId:17,name:'Storm orc',hp:70,gold:[10,20]}});
    const mob = await api(definition,{...ref(await find('orc')),changes:{hp:91,resists:{phys:5},skills:{41:850},loot:[{itemId:3821,min:1,max:4,chance:0.6}]}});
    expect(mob.record.origin).toBe('override');
    expect((await api(restore,ref(edited.record))).record).toEqual(start);
    expect(json('npcs.json')).toEqual([banker]);
    expect(json('monsters.json')).toEqual([orc]);
    expect(json('../local/overrides/npcs.json')).toEqual([]);
    expect(json('../local/custom/npcs.json')).toEqual([copy.record.data]);
    expect(readDefinitionRows(dir,'npcs')).toEqual([banker,copy.record.data]);
    expect(readDefinitionRows(dir,'monsters')).toEqual([mob.record.data,expect.objectContaining({definitionId:'storm-orc'})]);
    expect(load).toHaveBeenCalledTimes(5);
    expect(load).toHaveBeenCalledWith({reason:'admin-data-tree:config/npcs.json',emitEvent:true});
  });

  it('leaves automatic personal names to the spawn factory',async()=>{
    const result = await api(definition,{kind:'npcs',changes:{definitionId:'apprentice',bodyId:401,name:'   '}});
    expect(result.record.data).not.toHaveProperty('name');
    expect(readDefinitionRows(dir,'npcs').at(-1)).not.toHaveProperty('name');
  });

  it('keeps script and library defaults available after override, and detaches aliases on duplicate',async()=>{
    for (const id of ['librarian','walker']) {
      const source = await find(id);
      expect(source.source).toBe(id==='walker'?'runtime':'library');
      const edit = await api(definition,{...ref(source),changes:{title:'Test'}});
      expect((await find(id)).defaultData).toEqual(source.data);
      const copy = await api(definition,{...ref(edit.record),copy:true,changes:{definitionId:'my-'+id}});
      expect(copy.record.data).not.toHaveProperty('servuoClass');
      expect((await api(restore,ref(edit.record))).record).toEqual(source);
      expect(await find('my-'+id)).toEqual(copy.record);
    }
    expect(json('mobile-types.json')[0]).toEqual(library);
  });

  it('allows the NPC fitting screen only inside this admin origin',async()=>{
    const page='/dressing-room?target=npc';
    expect((await request(page,undefined,'GET',await login('observer'))).status).toBe(403);
    const res=await request(page);
    expect(res.status).toBe(200);
    expect(res.headers.get('x-frame-options')).toBe('SAMEORIGIN');
    expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'self'");
    for (const url of ['/dressing-room','/dressing-room?target=player','/npc-studio?target=npc']) {
      expect((await request(url)).headers.get('x-frame-options')).toBe('DENY');
    }
  });

  it('stores named, weighted outfits per definition and restores the shipped clothes',async()=>{
    json('items.json',[{...shirt,classicAnimationId:11,originalsAnimationItemId:22}]);
    expect((await api(catalog)).items[0]).toMatchObject({classicAnimationId:11,originalsAnimationItemId:22});
    const base=await find('banker');
    const outfit={variants:[
      {name:'Day',weight:3,items:[{template:'shirt',hue:15},{itemId:0x1718,layer:6,hue:38}]},
      {name:'Night',weight:1,items:[{template:'shirt',hue:0}]},
    ]};
    const edited=await api(definition,{...ref(base),changes:{outfit}});
    expect(edited.record).toMatchObject({origin:'override',data:{outfit},defaultData:banker});
    expect(await find('banker')).toEqual(edited.record);
    const copy=await api(definition,{...ref(edited.record),copy:true,changes:{definitionId:'other-banker'}});
    expect(copy.record.data.outfit).toEqual(outfit);
    await api(definition,{...ref(copy.record),changes:{bodyId:17}},400);
    const mage=await api(definition,{kind:'monsters',changes:{definitionId:'field-mage',bodyId:605,name:'Mage',outfit}});
    expect(mage.record.data.outfit).toEqual(outfit);
    expect((await api(restore,ref(edited.record))).record).toEqual(base);
    expect((await find('other-banker')).data.outfit).toEqual(outfit);
    expect(json('npcs.json')).toEqual([banker]);
  });

  it('rejects invalid variant lists without writing a partial override',async()=>{
    const base=await find('banker');
    const one={name:'Morning',weight:3,items:[{template:'shirt'}]};
    for (const variants of [[],[null],[one,{...one,name:' morning '}],
      Array.from({length:17},(_,i)=>({...one,name:String(i)})),
      ...[{name:' '},{name:'x'.repeat(49)},{weight:1.5},{weight:0},{weight:101},{weight:'1'},
        {items:[]},{items:'mage'},{items:[{template:'unknown'}]},{items:[{template:'shirt',layer:20}]},
        {items:[{template:'shirt'},{itemId:7,layer:5}]},{items:[{itemId:20,layer:2,hue:65536}]},
        {more:1}].map(changes=>[{...one,...changes}])]) {
      await api(definition,{...ref(base),changes:{outfit:{variants}}},400);
    }
    await api(definition,{...ref(await find('orc')),changes:{outfit:{variants:[one]}}},400);
    expect(load).not.toHaveBeenCalled();
    expect(await find('banker')).toEqual(base);
  });

  it('also checks the variant format on direct config imports before templates are registered',()=>{
    const check=items=>validateMobileConfig([{...banker,outfit:{variants:[{name:'Day',weight:2,items}]}}]);
    expect(check([{template:'shirt'},{itemId:0x1718,layer:6}]).count).toBe(1);
    expect(()=>check([{template:'shirt',itemId:0x1718}])).toThrow(/banker/);
    expect(()=>check([{itemId:5,layer:6},{itemId:6,layer:6}])).toThrow(/slot/);
    expect(()=>check([])).toThrow(/Day/);
  });

  it('rejects invalid patches, duplicate identities and overlapping gear',async()=>{
    const source = ref(await find('banker'));
    for (const changes of [{definitionId:'rename'},{bodyId:0},{ai:'arbitrary'},{stats:{str:[100,10]}},{skills:{0:200}},
      {outfit:'missing'},{outfit:[{template:'shirt'},{itemId:42,layer:5}]},{outfit:[{itemId:42,layer:21}]},
      {loot:'missing'},{loot:[{itemId:1,min:2,max:3,chance:2}]},{script:'untrusted'}]) {
      await api(definition,{...source,changes},400);
    }
    await api(definition,{...source,copy:true,changes:{definitionId:'BANKER'}},400);
    await api(definition,{...source,copy:true,changes:{definitionId:'ORC'}},400);
    await api(definition,{...source,kind:'../',changes:{}},400);
    await api(definition,{...ref(await find('orc')),changes:{dmgMin:10}},400);
    await api('/api/npc-studio/preview?mode=classic&equipment=bad',undefined,400);
    expect(load).not.toHaveBeenCalled();
  });

  it('rolls a rejected reload back on disk and does not lose the previous override',async()=>{
    const first = await api(definition,{...ref(await find('banker')),changes:{title:'the banker II'}});
    load.mockRejectedValueOnce(new Error('reload refused'));
    const result = await api(restore,ref(first.record),400);
    expect(result).toMatchObject({rolledBack:true});
    expect(await find('banker')).toEqual(first.record);
    expect(load).toHaveBeenLastCalledWith({reason:'definition-rollback',emitEvent:true});
  });

  it('splits legacy writes, protects defaults and rejects a stale whole-catalogue draft',async()=>{
    const before = await api(file);
    const data = [{...banker,title:'the teller'},{...banker,definitionId:'banker-new'}];
    const saved = await api(file,{expectedRevision:before.revision,data});
    expect(saved.origins).toEqual({banker:'override','banker-new':'custom'});
    await api(file,{expectedRevision:before.revision,data},409);
    expect((await find('banker')).origin).toBe('override');
    expect((await find('banker-new')).origin).toBe('custom');
    const legacy = await api('/api/data/file?rel=config%2Fnpcs.json');
    const edit = JSON.parse(legacy.content);
    edit[0].title='supervisor';
    await api('/api/data/file',{rel:'config/npcs.json',content:JSON.stringify(edit),expectedRevision:legacy.revision},200,'POST');
    expect((await find('banker')).data.title).toBe('supervisor');
    const other = await api(file);
    await api(file,{expectedRevision:other.revision,data:[]},400);
    await api('/api/data-tree/file?path=local/overrides/npcs.json',{data:[]},400);
    await api('/api/data-tree/file?path=config/item-types.json',{data:{}},400);
    await api('/api/data/file?rel=config/npcs.json',undefined,400,'DELETE');
    await api('/api/scripts/file?path=data/config/npcs.json',undefined,400,'DELETE');
    await api(file,{expectedRevision:other.revision,data:[...other.data,{...banker,definitionId:'walker'}]},400);
    expect(json('npcs.json')).toEqual([banker]);
  });

  it('restores factory layers and a working profile without overwriting an upgraded default',async()=>{
    const save = await api(definition,{...ref(await find('banker')),changes:{title:'the teller'}});
    const working = save.profile.profile.id;
    const updated = {...banker,hue:124};
    json('npcs.json',[updated]);
    await api(restore,ref(save.record),409);
    await api('/api/studio/profiles/factory-defaults/restore',{},200,'POST');
    expect(json('npcs.json')).toEqual([updated]);
    expect((await find('banker')).data).toEqual(updated);
    await api('/api/studio/profiles/'+working+'/restore',{},200,'POST');
    expect((await find('banker')).data.title).toBe('the teller');
    expect((await find('banker')).defaultData).toEqual(updated);
  });

  it('rolls back a profile switch when its scripts reject activation',async()=>{
    const save = await api(definition,{...ref(await find('banker')),changes:{title:'the teller'}});
    load.mockRejectedValueOnce(new Error('reload refused'));
    const result = await api('/api/studio/profiles/factory-defaults/restore',{},400,'POST');
    expect(result.rolledBack).toBe(true);
    expect(await find('banker')).toEqual(save.record);
    expect((await api('/api/studio/profiles')).activeProfileId).toBe(save.profile.profile.id);
  });

  it('detects colliding local IDs before loading a partial registry',()=>{
    json('../local/custom/npcs.json',[{...banker,definitionId:'BANKER'}]);
    expect(()=>readDefinitionLayers(dir,'npcs')).toThrow(/duplicates/);
    expect(()=>readDefinitionRows(dir,'../config')).toThrow(/Unknown/);
  });
});
