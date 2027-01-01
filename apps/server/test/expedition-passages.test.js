import { existsSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import * as protocol from '@uo/protocol';
import { World } from '../src/world/world.js';
import { createWorldQueryApi } from '../src/world/query-api.js';
import { resolveItemType } from '../src/world/item-types.js';
import { RegionRegistry } from '../src/regions.js';
import { createScriptGameApi } from '../src/script-game-api.js';
import { CommandRegistry } from '../src/net/commands.js';
import { AIScheduler } from '../src/world/ai.js';
import { findPath } from '../src/world/pathfind.js';
import * as mlQuests from '../src/systems/quests/mlquests.js';
import regions from '../../scripts/src/regions/default.js';
import register from '../../scripts/src/quests/expedition-passages.js';
import registerCatalog from '../../scripts/src/quests/bulk-extracted.js';
import registerRescues from '../../scripts/src/quests/xml-encounters.js';
import { enclosure } from '../../scripts/src/items/scripts/world/kurak.js';
import { applyXmlSpawners } from '../../scripts/src/commands/admin/xmlload.js';
import { applyTeleporters } from '../../scripts/src/commands/admin/telgen.js';
import teleporter from '../../scripts/src/items/scripts/world/teleporter.js';

const real = [1,3,5].every(n => existsSync(new URL('../../client/public/assets/map'+n+'.bin',import.meta.url)));
const hub = {map:1,x:1493,y:1628,z:10};
const cleanup = [];
afterEach(() => {
  while (cleanup.length) cleanup.pop()();
  mlQuests.clearAll();
  vi.restoreAllMocks();
});

function fixture() {
  const handlers = new Map(), world = new World();
  const api = {
    game:createScriptGameApi({ world,protocol,query:createWorldQueryApi(world) }), protocol, ai:new AIScheduler(world,{}), world,
    commands:new CommandRegistry(), events:world.events, mlQuests, systems:{}, regions:new RegionRegistry(),
    spawner:{groups:new Map()},log:vi.fn(), quest:{show:vi.fn()},itemTypes:{resolve:resolveItemType},
    itemScripts:{ register:s=>handlers.set(s.name,s), unregister:name=>handlers.delete(name) },
    gumps:{send(state,{texts},reply){state.labels=texts.slice(2);state.reply=reply;}},
  };
  cleanup.push(regions(api),register(api));
  const seed = api.systems.worldContentSeeds.get('expedition-passages');
  const player = world.createMobile({...hub,name:'Scout',body:400,hp:100});
  player.isPlayer = true;
  const state = {mobile:player,send:vi.fn(),sendSystemMessage:vi.fn(),account:{accessLevel:'Player'}};
  player.client=state;
  world.markMobileOnline(player);
  const marker = key => api.game.findItem(i=>i.definitionId==='expedition-compass-'+key);
  const open = key => handlers.get('expedition-compass').onUse(world,marker(key),player);
  const choose = prefix => {
    const n = state.labels.findIndex(s=>s.startsWith(prefix));
    expect(n,JSON.stringify(state.labels)).toBeGreaterThanOrEqual(0);
    state.reply({buttonId:n+100});
  };
  return {api,player,state,seed,open,choose};
}

it('blocks remote or stale passage requests, combat, held items, escorts and restricted regions', () => {
  const {api,player,state,seed,open,choose} = fixture();
  expect(seed.preview().counts).toEqual([0,2,0,1,0,1]);
  expect(seed.apply({facets:[1,5]})).toEqual({added:3,failed:0});
  open('britain');
  // No Luna marker and no two-way Underworld pads in this partial plan.
  expect(state.labels).toHaveLength(1);
  player.x+=3;
  choose('Valley');
  player.x-=3;
  expect(player).toMatchObject(hub);
  open('britain');
  player._inCombatUntil=Date.now()+30_000;
  choose('Valley');
  expect(state.sendSystemMessage.mock.lastCall[0]).toContain('combat');
  delete player._inCombatUntil;
  open('britain');
  state.heldItem={};
  choose('Valley');
  expect(state.sendSystemMessage.mock.lastCall[0]).toContain('hand');
  delete state.heldItem;
  open('britain');
  player.mlQuests=[{story:{guestSerial:5}}];
  choose('Valley');
  expect(state.sendSystemMessage.mock.lastCall[0]).toContain('escort');
  player.mlQuests=[];
  open('britain');
  api.regions.register({name:'Seal',map:5,allowGate:false,rects:[{x1:716,x2:718,y1:1860,y2:1862}]});
  choose('Valley');
  expect(state.sendSystemMessage.mock.lastCall[0]).toContain('blocked');
  api.regions.remove('Seal',5);
  open('britain');
  expect(seed.remove({facets:[5]}).removed).toBe(1);
  expect(seed.apply().added).toBe(2);
  choose('Valley');
  expect(player).toMatchObject(hub);
  expect(seed.apply().added).toBe(0);
  expect(seed.remove().removed).toBe(4);
});

it.skipIf(!real)('reaches Luna and the two-way Underworld entrance using real telgen pads and returns to Britain', () => {
  const {api,player,state,seed,open,choose} = fixture();
  expect(seed.apply().added).toBe(4);
  expect(applyTeleporters(api,{facets:[1,5]}).failed).toBe(0);
  const pad = {map:1,x:4194,y:3260,z:5};
  expect([...api.game.itemsNear(pad,0)].some(i=>i.script==='teleporter')).toBe(false);
  open('britain');
  choose('Luna');
  expect(player).toMatchObject({map:3,x:1013,y:527,z:-69});
  expect(state.send).toHaveBeenCalledWith(protocol.extMapChange(3));
  open('luna');
  choose('Britain');
  expect(player).toMatchObject(hub);
  open('britain');
  choose('Fire');
  expect(player).toMatchObject({map:1,x:4194,y:3262,z:5});
  const walk = direction => {
    player.direction=direction;
    expect(api.ai.stepMobile(player,direction)).toBe(true);
    const pad = api.game.findItem(i=>i.script==='teleporter' && i.map===player.map &&
      i.x===player.x && i.y===player.y && i.z===player.z);
    if (pad) teleporter(api).onWalkOn(api.world,pad,player);
  };
  let now = Date.now();
  vi.spyOn(Date,'now').mockImplementation(()=>now);
  walk(0);
  walk(0);
  expect(player).toMatchObject({map:5,x:1127,y:1215,z:5});
  walk(0);
  now+=2000;
  walk(4);
  expect(player).toMatchObject({map:1,x:4194,y:3261,z:5});
  open('fire');
  choose('Britain');
  expect(player).toMatchObject(hub);
  // A cached serial must not keep a missing or repurposed return pad open.
  const reverse = api.game.findItem(i=>i.script==='teleporter' && i.map===5 && i.x===1127 && i.y===1215);
  api.game.item.destroy(reverse);
  open('britain');
  expect(state.labels.some(label=>label.startsWith('Fire'))).toBe(false);
  expect(applyTeleporters(api,{facets:[5]}).added).toBe(1);
  open('britain');
  expect(state.labels.some(label=>label.startsWith('Fire'))).toBe(true);
});

it.skipIf(!real)('takes the compass to Eodon, walks to a live Chronicles enclosure and accepts the Kurak rescue', () => {
  const {api,player,state,seed,open,choose} = fixture();
  cleanup.push(registerCatalog(api),registerRescues(api));
  vi.spyOn(Math,'random').mockReturnValue(0);
  expect(applyXmlSpawners(api,{facets:[5],fileFilter:'cubencl'}).items).toBe(8);
  seed.apply();
  open('britain');
  choose('Valley');
  expect(player).toMatchObject({map:5,x:717,y:1861,z:40});
  open('eodon');
  choose('Britain');
  expect(player).toMatchObject(hub);
  open('britain');
  choose('Valley');
  const id='pride-of-the-ambush';
  api.commands.dispatch('chronicles '+id,{state,world:api.world,sender:player});
  choose('Free a tiger cub');
  const [,x,y] = api.quest.show.mock.lastCall;
  const door = api.game.findItem(i=>i.script==='enclosure-door' && i.map===5 && i.x===x && i.y===y);
  expect(door).toBeTruthy();
  const steps = findPath({facet:5,sx:player.x,sy:player.y,sz:player.z,gx:x,gy:y+1,maxNodes:50_000,goalRadius:0});
  expect(steps).toBeTruthy();
  for (const dir of steps) {
    player.direction=dir;
    expect(api.ai.stepMobile(player,dir)).toBe(true);
  }
  enclosure(api).onUse(api.world,door,player);
  choose('Accept');
  expect(player.mlQuests[0]).toMatchObject({id,completed:false,progress:{'rescue:tiger-cub':0}});
},20_000);
