import { afterEach, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { buildHandlers } from '../src/admin/routes.js';
import { World } from '../src/world/world.js';
import { CommandRegistry } from '../src/net/commands.js';
import * as items from '../src/world/items.js';
import * as shrines from '../src/systems/shrines.js';
import * as sigils from '../src/systems/pvp/sigils.js';
import registerGates from '../../scripts/src/spawns/moongates.js';
import { placeRegionalNpcs, regionalNpcPosition } from '../../scripts/src/spawns/regional-npcs.js';
import registerShrines from '../../scripts/src/items/behaviors/shrines.js';
import { splitSnapshot, restoreWorld } from '../src/world/persistence.js';
import createWorld from '../../scripts/src/commands/admin/createworld.js';
import wipeWorld from '../../scripts/src/commands/admin/wipeworld.js';
import weald from '../../scripts/src/systems/twisted-weald.js';
import exodus from '../../scripts/src/systems/exodus-encounter.js';

const cleanup=[];
afterEach(()=>{ while (cleanup.length) cleanup.pop()(); });

function fixture(snapshot) {
  const temp=mkdtempSync(join(tmpdir(),'nodeuo-world-setup-'));
  cleanup.push(()=>rmSync(temp,{recursive:true,force:true}));
  const world = new World();
  world._createWorldDone=false;
  if (snapshot) restoreWorld(world,JSON.parse(JSON.stringify(snapshot)));
  sigils._resetForTest();
  cleanup.push(()=>sigils._resetForTest());
  const save = vi.fn(async () => ({ bytes:2000, ms:2 }));
  const api = {
    commands:new CommandRegistry(), world, items, systems:{sigils,shrines}, game:{},
    persistence:{requestSave:save,saveDir:temp},
  };
  createWorld(api);
  wipeWorld(api);
  const routes=buildHandlers({sharedCtx:api,saveDir:temp,scriptsDir:temp});
  const route=path=>routes.find(r=>r.path==='/api/world/'+path).run;
  const status=()=>route('setup')({});
  const send=body=>route('cmd')({session:{account:'tester'},body});
  const selection={facets:[4],stages:['Teleporters','Shrines','Moongates'],repair:false,version:status().catalogue.version};
  const apply=(opts={})=>send({command:'createworld',selection:{...selection,...opts}});
  return {api,world,save,status,apply,send,selection};
}

it('does not execute a stale plan after the operator has reviewed it',async()=>{
  const {world,apply,status,save}=fixture();
  const result=await apply({revision:status().revision+'-earlier'});
  expect(result).toMatchObject({conflict:true});
  expect(world.items.size).toBe(0);
  expect(save).not.toHaveBeenCalled();
});

it('limits placement, migration and restoration to selected facets and preserves the spawn gate',async()=>{
  const {world,status,apply,save,api}=fixture();
  const external=(script,map,x,y)=>Object.assign(items.createItem(world,{itemId:0x1bc3,x,y,map}),{script,isDecoration:true});
  const old=external('teleporter',1,20,20);
  const gate=external('public-moongate',0,22,22);
  const sign=external('sign',6,812,3389);
  const shrine=vi.fn();
  api.systems.shrines={placeShrine:shrine};
  const plan=status();
  expect(plan.catalogue.stages).toHaveLength(11);
  expect(plan.catalogue.stages.find(s=>s.id==='Doors').counts[1]).toBeGreaterThan(0);
  expect(save).not.toHaveBeenCalled();
  const result=await apply({stages:['Moongates','Teleporters','Shrines','Signs']});
  expect(result.ok).toBe(true);
  expect(result.report.stages.map(s=>s.id)).toEqual(['Signs','Teleporters','Moongates','Shrines']);
  expect(result.report.fullWorldRun).toBe(false);
  expect(result.persistence.saved).toBe(true);
  expect(result.report.added).toBeGreaterThan(0);
  expect(status().populated).toBe(false);
  expect(shrine).not.toHaveBeenCalled();
  expect(old.itemId).toBe(0x1bc3);
  expect(world.items.has(gate.serial)).toBe(true);
  expect(world.items.has(sign.serial)).toBe(true);
  expect([...world.items.values()].filter(it=>it.map!==4)).toHaveLength(3);
  const reboot=fixture(splitSnapshot(world).items);
  expect(reboot.world._createWorldDone).toBe(false);
  expect((await reboot.apply()).report.added).toBe(0);
});

it('counts regional characters by the same facet as the active placement command', async () => {
  const { api, world, status, apply } = fixture();
  const counts = status().catalogue.stages.find(stage => stage.id === 'RegionalNPCs').counts;
  expect(counts).toHaveLength(6);
  api.vendors = { spawnAt: (_kind, target) => world.createMobile(target) };
  for (const [map, expected] of counts.entries()) {
    const result = await apply({ stages:['RegionalNPCs'], facets:[map] });
    if (!expected) expect(result.error).toMatch(/No source rows/);
    else expect(result.report).toMatchObject({ added:expected, failed:0 });
    expect([...world.mobiles.values()].filter(m => m.map === map)).toHaveLength(expected);
  }
});

it('counts the first explicit regional location, including facet zero, before applying a region fallback', () => {
  const placed = [];
  const api = { world:new World(), vendors:{ spawnAt:(_kind, target) => { placed.push(target); return {}; } } };
  const custom = { id:'pin', name:'Local', region:'tokuno', locations:[{ x:5,y:6,map:0 },{ x:7,y:8,map:2 }] };
  const home = { id:'fallback', name:'Home', locations:[{ x:8,y:9 }] };
  const invalid = { id:'incorrect', region:'unknown' };
  expect(regionalNpcPosition(custom)).toEqual({ x:5,y:6,map:0 });
  expect(regionalNpcPosition(home).map).toBe(1);
  expect(regionalNpcPosition(invalid)).toBeNull();
  expect(regionalNpcPosition({ ...home, locations:[{ x:8,y:9,map:7 }] })).toBeNull();
  const result = placeRegionalNpcs(api, [custom, home, invalid]);
  expect(result.placed).toBe(2);
  expect(result.errors).toHaveLength(1);
  expect(placed.map(p => p.map)).toEqual([0,1]);
});

it('restores partial shrines and sigils without expanding the scope or duplicating moved items',async()=>{
  const {world,apply,api}=fixture();
  const unload=registerGates(api);
  const scope={stages:['Moongates','Shrines','Sigils'],facets:[1]};
  const result=await apply(scope);
  const count=world.items.size;
  expect(result.report.added).toBe(count);
  expect(sigils.listSigils()).toHaveLength(5);
  const moved=[...world.items.values()].find(item=>item._sigilTown==='britain');
  moved.x++;
  unload();
  expect(world.items.size).toBe(count);
  const reboot=fixture(splitSnapshot(world).items);
  cleanup.push(registerShrines(reboot.api),registerGates(reboot.api));
  expect(reboot.world._createWorldDone).toBe(false);
  expect(reboot.world.items.size).toBe(count);
  expect(sigils.listSigils()).toHaveLength(5);
  const humility=[...reboot.world.items.values()].find(item=>item.name==='Shrine of Humility');
  expect(humility.shrine?.name).toBe('Humility');
  expect((await reboot.apply(scope)).report.added).toBe(0);
  expect([...reboot.world.items.values()].every(item=>item.map===1)).toBe(true);
});

it('skips Ilshenar landmarks when only other facets were selected',async()=>{
  const {api,apply}=fixture();
  api.game.findItem=vi.fn();
  api.game.findItemNear=vi.fn();
  cleanup.push(weald(api),exodus(api));
  const result=await apply({stages:['RuntimeLandmarks']});
  expect(result.report).toMatchObject({failed:0,added:0});
  expect(api.game.findItem).not.toHaveBeenCalled();
  expect(api.game.findItemNear).not.toHaveBeenCalled();
});

it('rejects invalid scope, stale plans, denied runs and destructive commands without confirmation',async()=>{
  const {api,world,apply,save,send,selection}=fixture();
  for(const plan of [{facets:[]},{stages:[]},{stages:['Doors','Doors']},{facets:[0,0]},{facets:['4']},{facets:[4.5]},
    {facets:[6]},{stages:['Unknown']},{stages:['Shrines']},{version:0},{repair:true},{repair:'false'}]) expect((await apply(plan)).error).toBeTruthy();
  for (const command of ['wipeworld','deleteworld','recreateworld']) {
    expect((await send({command})).error).toMatch(/confirm/);
    expect((await send({command,selection,confirm:command+'-yes'})).error).toMatch(/selection/);
  }
  expect((await send({command:'createworld',facets:[4]})).error).toMatch(/selection/);
  world._createWorldDone=true;
  expect((await apply()).conflict).toBe(true);
  expect((await send({command:'createworld'})).error).toMatch(/already run/);
  expect(save).not.toHaveBeenCalled();
  expect(world.items.size).toBe(0);
  const repaired=await apply({repair:true});
  expect(repaired.ok).toBe(true);
  expect(world._createWorldDone).toBe(true);
  expect(save).toHaveBeenCalledOnce();
  api.commands.unregister('createworld');
  expect((await apply()).conflict).toBe(true);
});

it('reports stage and disk failures and blocks a second command during the save',async()=>{
  const {api,status,apply,save,send}=fixture();
  api.questContent={placeCanonicalNpcs(){throw new Error('test failure');}};
  const failed=await apply({stages:['QuestNPCs']});
  expect(failed.report.stages[0]).toMatchObject({failed:1,error:'test failure'});
  expect(failed.ok).toBe(false);
  let reject;
  save.mockImplementationOnce(()=>new Promise((_,no)=>{reject=no;}));
  const inFlight=apply();
  expect(status().running).toBe('createworld');
  expect((await apply()).conflict).toBe(true);
  reject(new Error('disk full'));
  expect(await inFlight).toMatchObject({ok:false,persistence:{saved:false,error:'disk full'}});
  expect(status().running).toBe(null);
  expect(await send({command:'wipeworld',confirm:'wipeworld-yes'})).toMatchObject({ok:true,persistence:{saved:true}});
});

it('waits for both wipe saves even when one fails synchronously',async()=>{
  const {api,status,send,save}=fixture();
  let resolve;
  api.persistence.requestAuxiliarySave=vi.fn(()=>new Promise(done=>{resolve=done;}));
  save.mockImplementationOnce(()=>{throw new Error('test disk failure');});
  const pending=send({command:'wipeworld',confirm:'wipeworld-yes'});
  expect(api.persistence.requestAuxiliarySave).toHaveBeenCalledWith('wipeworld');
  expect(status().running).toBe('wipeworld');
  resolve();
  expect(await pending).toMatchObject({ok:false,persistence:{saved:false,error:'test disk failure'}});
  expect(status().running).toBe(null);
});
