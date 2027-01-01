import { existsSync, readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import * as protocol from '@uo/protocol';
import { World } from '../src/world/world.js';
import { MonsterRegistry } from '../src/world/monsters.js';
import { AIScheduler } from '../src/world/ai.js';
import { Spawner } from '../src/spawner.js';
import { createScriptGameApi } from '../src/script-game-api.js';
import { CommandRegistry } from '../src/net/commands.js';
import { landProvider } from '../src/world/land-provider.js';
import { findStandingZ, resolveStep } from '../src/world/movement.js';
import { snapshotWorld, restoreWorld } from '../src/world/persistence.js';
import { createItem } from '../src/world/items.js';
import { resolveItemType } from '../src/world/item-types.js';
import * as corpse from '../src/corpse.js';
import * as classic from '../src/systems/quests/quests.js';
import * as mlQuests from '../src/systems/quests/mlquests.js';
import aggressive from '../../scripts/src/npcs/ai/aggressive.js';
import archer from '../../scripts/src/npcs/ai/archer-ai.js';
import mage from '../../scripts/src/npcs/ai/mage-ai.js';
import necro from '../../scripts/src/npcs/ai/necro-ai.js';
import registerClassic from '../../scripts/src/quests.js';
import registerML from '../../scripts/src/quests/_bulk-quests.js';
import registerExtracted from '../../scripts/src/quests/bulk-extracted.js';
import journal from '../../scripts/src/commands/quest/questbook.js';
import registerSources from '../../scripts/src/quests/import-sources.js';
import { FIND_SITES, HUNT_SITES } from '../../scripts/src/quests/_import-atlas.js';
import { TASKS } from '../../scripts/src/quests/_import-fieldwork.js';
import { MOONGATE_LOCATIONS } from '../../scripts/src/spawns/moongates.js';

const assets = name => new URL('../../client/public/assets/' + name, import.meta.url);
const data = path => JSON.parse(readFileSync(new URL('../../scripts/src/data/'+path+'.json',import.meta.url), 'utf8'));
const templates = new Map(data('config/items').map(t => [t.definitionId,{...t,itemId:t.artId}]));
const real = existsSync(assets('map1.bin'));
const cleanup = [];
afterEach(() => {
  while (cleanup.length) cleanup.pop()();
  mlQuests.clearAll();
  vi.restoreAllMocks();
});

function setup(world = new World()) {
  const handlers = new Map();
  const api = {
    world, game:createScriptGameApi({ world, protocol }), corpse, protocol, templates,
    itemTypes:{ resolve:resolveItemType }, log() {}, events:world.events,
    lifecycle:{event:(bus, name, fn) => fn ? bus.on(name, fn) : world.events.on(bus, name)},
    systems:{quests:classic, mlQuests}, mlQuests, ctx:{}, ai:new AIScheduler(world, {}),
    combat:{ animate:vi.fn(), damage:vi.fn() }, commands:new CommandRegistry(), monsters:new MonsterRegistry(),
    itemScripts:{register:h => handlers.set(h.name,h),unregister:key => handlers.delete(key)},
    gumps:{send(state,spec,reply) { state.gump = {spec,reply}; }},
    use:(player,item) => handlers.get('import-source').onUse(world,item,player),
  };
  api.spawner = new Spawner(world, (...args) => api.ctx.spawnFactory(...args));
  for (const row of data('config/monsters')) api.monsters.register(row);
  // Fill missing creature types via the compatibility catalog, respecting
  // native entries and aliases just like the normal NPC loading order.
  for (const row of data('config/mobile-types')) {
    if (row.role === 'monster' && !api.monsters.get(row.kind) && !api.monsters.get(row.servuoClass)) {
      api.monsters.register(row);
    }
  }
  cleanup.push(() => api.spawner.dispose(), aggressive(api), archer(api), mage(api), necro(api),
    registerClassic(api), registerML(api), registerExtracted(api), journal(api), registerSources(api));
  return api;
}

function playerAt(api,{map,x,y,z}) {
  const player = api.world.createMobile({ map,x,y,z,body:400,name:'Pilgrim',hp:100 });
  player.isPlayer = true;
  player.client = {mobile:player, send() {}, sendSystemMessage:vi.fn(), account:{accessLevel:'Player'}};
  api.world.markMobileOnline(player);
  createItem(api.world,{itemId:0x0e75,parent:player.serial,layer:21,gumpId:0x3c});
  return player;
}

function move(api,player,{map,x,y,z}) {
  Object.assign(player,{map,x,y,z});
  api.world.sectors.moveMobile(player);
}

function answer({spec,reply},correct = true) {
  const task = Object.values(TASKS).flat().find(([prompt]) => prompt === spec.texts[0]);
  const index = spec.texts.slice(2).indexOf(task[1]);
  expect(index).toBeGreaterThanOrEqual(0);
  reply({ buttonId:100 + (correct ? index : (index+1)%3) });
}

const seed = api => api.systems.worldContentSeeds.get('import-sources');
const hunts = api => api.systems.worldContentSeeds.get('import-hunts');
const props = api => new Map([...api.world.items.values()].map(item => [item.definitionId,item]));
const generic = kind => classic.allQuests().filter(q => q.extracted && q.objectives[0]?.kind === kind);
function claim(api,player,id,ml) {
  api.commands.dispatch((ml ? 'mlquest turn ' : 'questturn ')+id,{sender:player,state:player.client,world:api.world});
  const result = ml ? player.mlQuests[0].turnedIn : !player.activeQuests.length;
  expect(result, id+' '+player.client.sendSystemMessage.mock.lastCall?.[0]).toBe(true);
}

it('seeds only selected facets once, cleans up owned content and survives hot reload', () => {
  const api = setup();
  expect(api.spawner.groups.size).toBe(0);
  expect(api.world.items.size).toBe(0);
  for (const [component,count] of [[seed,88],[hunts,49]]) {
    expect(component(api).preview().counts).toEqual([0,count,0,0,0,0]);
    expect(component(api).apply({facets:[0,5]}).added).toBe(0);
    expect(component(api).apply({facets:[1]})).toEqual({added:count,failed:0});
    expect(component(api).apply().added).toBe(0);
  }
  api.world._createWorldDone = true;
  cleanup.pop()();
  cleanup.push(registerSources(api));
  expect(hunts(api).apply().added).toBe(0);
  expect(seed(api).apply().added).toBe(0);
  const local = createItem(api.world,{itemId:0x0e79,x:1367,y:1996,z:0,map:1});
  for (const [component,count] of [[seed,88],[hunts,49]]) {
    expect(component(api).remove({facets:[0]}).removed).toBe(0);
    expect(component(api).remove().removed).toBe(count);
    expect(component(api).remove().removed).toBe(0);
  }
  expect([...api.world.items.keys()]).toEqual([local.serial]);
});

it('does not open new hunting grounds on a pre-v8 server before Create World repair', () => {
  const prior = new World();
  prior._createWorldDone = true;
  prior._createWorldVersion = 7;
  const api = setup(prior);
  expect(api.spawner.groups.size).toBe(0);
  expect(seed(api).apply().added).toBe(88);
  expect(hunts(api).apply().added).toBe(49);
});

it('completes all 60 imported orders by interacting with world objects through both journals', () => {
  const api = setup();
  let time = Date.now();
  vi.spyOn(Date,'now').mockImplementation(() => time);
  seed(api).apply();
  const items = props(api);
  const covered = new Set();
  const quests = generic('gather');
  expect(quests).toHaveLength(60);
  for (const { id,objectives } of quests) {
    const points = api.systems.importSources.locations(id);
    expect(points,id).toHaveLength(objectives.length);
    for (const ml of [false,true]) {
      const player = playerAt(api,points[0]);
      const before = api.world.items.size;
      expect(ml ? mlQuests.offer(player,id).ok : classic.acceptQuest(player,id)).toBe(true);
      const entry = ml ? player.mlQuests[0] : player.activeQuests[0];
      for (const [index,goal] of objectives.entries()) {
        const point = points[index];
        expect(point).toMatchObject({ type:'item',target:goal.definitionId,count:goal.count });
        const item = items.get('import-source-'+goal.definitionId);
        covered.add(goal.definitionId);
        expect(item).toMatchObject({script:'import-source',movable:false,x:point.x,y:point.y,z:point.z,map:point.map});
        move(api,player,point);
        const key = ml ? 'collect:'+goal.target : index;
        for (let n=0;n<10 && (entry.progress[key] ?? 0)<goal.count;n++) {
          player.client.gump = null;
          time += 2100;
          api.use(player,item);
          expect(player.client.gump,id+' / '+goal.definitionId).toBeTruthy();
          answer(player.client.gump);
          if (!n && goal.count>1) expect(entry.progress[key]).toBeLessThan(goal.count);
        }
        expect(entry.progress[key],id).toBe(goal.count);
        expect(entry.importFinds[point.target],id).toBe(goal.count);
      }
      expect(api.world.items.size).toBe(before);
      claim(api,player,id,ml);
      api.world.destroyMobile(player.serial);
    }
  }
  expect(covered.size).toBe(FIND_SITES.length);
},30_000);

it('sells the ordinary broadsword only once per confirmation, with the player and gold at the board', () => {
  const api = setup();
  const {world} = api;
  expect(api.systems.worldContentSeeds.get('quest-ledger').apply().added).toBe(1);
  const player = playerAt(api,{map:1,x:1495,y:1628,z:10});
  const state = player.client;
  const pack = [...world.items.values()].find(i=>i.parent===player.serial);
  const order = () => {
    api.commands.dispatch('huntgear',{sender:player,state,world});
    const reply = state.gump.reply;
    return () => reply({buttonId:100});
  };
  const weapons = () => [...world.items.values()].filter(i=>i.definitionId==='expedition-broadsword');
  const gold = createItem(world,{itemId:0x0eed,amount:90,parent:pack.serial});
  order()();
  expect(weapons()).toHaveLength(0);
  expect(gold.amount).toBe(90);
  const extra = createItem(world,{itemId:0x0eed,amount:120,parent:pack.serial});
  const stale = order();
  player.x+=3;
  stale();
  expect(weapons()).toHaveLength(0);
  player.x-=3;
  const accept = order();
  accept();
  accept();
  expect(weapons()).toHaveLength(1);
  expect(weapons()[0]).toMatchObject({parent:pack.serial,equipLayer:1,weapon:{skill:41,minDamage:14,maxDamage:16}});
  expect(world.items.has(gold.serial)).toBe(false);
  expect(extra.amount).toBe(115);
  order();
  const confirm=state.gump.reply;
  confirm({buttonId:101});
  confirm({buttonId:101});
  expect(extra.amount).toBe(35);
  const tonic=[...world.items.values()].filter(i=>i.definitionId==='potion-greater-heal');
  expect(tonic).toHaveLength(1);
  expect(tonic[0]).toMatchObject({parent:pack.serial,amount:1,script:'potion-heal'});
});

it('keeps ordinary targets and unrelated kill objectives distinct from their expedition echoes', () => {
  const api = setup();
  const rat = api.monsters.get('rat');
  hunts(api).apply();
  const echo = api.monsters.get('expedition-rat');
  expect(echo).toMatchObject({aggroRange:0,bodyId:rat.bodyId,loot:[],tameable:false});
  expect(api.monsters.get('rat')).toBe(rat);
  const ordinary = {id:'ordinary-rat',objectives:[{kind:'kill',target:'rat',count:3}]};
  classic.registerQuest(ordinary);
  cleanup.push(()=>classic.unregisterQuest(ordinary.id,ordinary));
  const player = {};
  classic.acceptQuest(player,'discipline');
  classic.acceptQuest(player,ordinary.id);
  classic.notifyEvent(player,{kind:'kill',target:echo.definitionId});
  expect(player.activeQuests.map(q=>q.progress[0] ?? 0)).toEqual([1,0]);
  classic.notifyEvent(player,{kind:'kill',target:'rat'});
  expect(player.activeQuests.map(q=>q.progress[0] ?? 0)).toEqual([2,1]);
  hunts(api).remove();
  expect(api.monsters.get('expedition-rat')).toBeUndefined();
  expect(api.monsters.get('rat')).toBe(rat);
});

it('kills every required encounter through the stock factory and both real quest hooks', () => {
  const api = setup();
  const atlas = existsSync(assets('mobiles-atlas.json'))
    ? JSON.parse(readFileSync(assets('mobiles-atlas.json'),'utf8')) : null;
  if (!real) vi.spyOn(landProvider,'staticsAt').mockReturnValue([]);
  expect(hunts(api).apply()).toEqual({added:49,failed:0});
  let now = Date.now()+60_000;
  api.spawner.tick(now);
  expect(api.spawner.runtimeSnapshot().trackedMobiles).toBe(0);
  const quests = generic('kill');
  const covered = new Set();
  expect(quests).toHaveLength(40);
  for (const {id,objectives} of quests) {
    const points = api.systems.importSources.locations(id);
    expect(points,id).toHaveLength(objectives.length);
    for (const ml of [false,true]) {
      const player = playerAt(api,points[0]);
      expect(ml ? mlQuests.offer(player,id).ok : classic.acceptQuest(player,id)).toBe(true);
      const entry = ml ? player.mlQuests[0] : player.activeQuests[0];
      for (const [index,goal] of objectives.entries()) {
        const point = points[index];
        const { kind,z } = point;
        covered.add(kind);
        if (!real) vi.spyOn(landProvider,'landAt').mockReturnValue({tileId:3,z});
        const group = api.spawner.groups.get('import-hunt:'+kind);
        const template = api.monsters.get(kind);
        const body = template.bodyId;
        if (atlas) expect(atlas.bodies[body] ?? atlas.bodies[atlas.aliases?.[body]?.trueBody],kind).toBeDefined();
        move(api,player,point);
        const key = ml ? 'slay:'+goal.target : index;
        api.spawner.activateNear(player,64,now);
        for (let n=0;n<goal.count;n++) {
          for (let attempt=0;attempt<6 && !group.spawnedSerials.size;attempt++) {
            now = Math.max(now,group.nextSpawnAt);
            api.spawner.tick(now);
          }
          const [serial] = group.spawnedSerials;
          const mob = api.world.mobiles.get(serial);
          expect(mob,kind).toMatchObject({kind:'expedition-'+kind,body,map:point.map,spawnerId:group.id,gold:0,lootTable:[],tameable:false});
          expect(api.ai.bindings.has(serial),kind).toBe(true);
          expect(resolveStep(point.map,mob.x,mob.y,mob.z,mob.x,mob.y),kind).toBe(mob.z);
          corpse.killMobile(api.world,mob,player);
          expect(entry.progress[key],kind).toBe(n+1);
        }
      }
      claim(api,player,id,ml);
      api.world.destroyMobile(player.serial);
    }
  }
  expect(covered.size).toBe(HUNT_SITES.length);
},30_000);

it('binds a sample to one accepted order, caps mixed inventory and consumes only the real remainder', () => {
  const api = setup();
  const id = 'sub-contracting';
  const point = api.systems.importSources.locations(id)[0];
  seed(api).apply();
  const item = props(api).get('import-source-' + point.target);
  const player = playerAt(api,point);
  const other = playerAt(api,point);
  const pack = [...api.world.items.values()].find(i => i.parent === player.serial);
  api.use(player,item);
  expect(player.client.gump).toBeUndefined();
  expect(classic.acceptQuest(player,id)).toBe(true);
  expect(mlQuests.offer(player,id).ok).toBe(true);
  expect(mlQuests.offer(other,id).ok).toBe(true);
  api.use(player,item);
  const choose = player.client.gump;
  expect(choose.spec.texts[2]).toContain('Classic');
  expect(choose.spec.texts[3]).toContain('ML');
  choose.reply({buttonId:101});
  const challenge = player.client.gump;
  const stack = createItem(api.world,{parent:pack.serial,definitionId:point.target,amount:2,itemId:0x0efe});
  answer(challenge);
  expect(player.activeQuests[0].importFinds).toBeUndefined();
  expect(other.mlQuests[0].importFinds).toBeUndefined();
  const progress = player.mlQuests[0];
  expect(progress.importFinds).toEqual({SamplesOfCorruptedWater:1});
  expect(progress.completed).toBe(true);
  claim(api,player,id,true);
  expect(api.world.items.has(stack.serial)).toBe(false);
  expect(player.activeQuests[0].importFinds).toBeUndefined();
});

it('rejects invalid techniques, instant retries and stale or remote gump responses', () => {
  const api = setup();
  let time = Date.now();
  vi.spyOn(Date,'now').mockImplementation(() => time);
  const id = 'missing';
  const point = api.systems.importSources.locations(id)[0];
  seed(api).apply();
  const item = props(api).get('import-source-'+point.target);
  const player = playerAt(api,point);
  const {client} = player;
  const inspect = () => {
    client.gump = null;
    api.use(player,item);
    return client.gump;
  };
  classic.acceptQuest(player,id);
  const first = player.activeQuests[0];
  answer(inspect(),false);
  expect(inspect()).toBeNull();
  time += 2100;
  const stale = inspect();
  const remote = inspect();
  answer(stale);
  player.x += 3;
  answer(remote);
  expect(inspect()).toBeNull();
  player.x = point.x;
  player.map = 0;
  expect(inspect()).toBeNull();
  player.map = point.map;
  player.ghost = true;
  expect(inspect()).toBeNull();
  player.ghost = false;
  const abandon = inspect();
  classic.abandonQuest(player,id);
  classic.acceptQuest(player,id);
  answer(abandon);
  expect(first.importFinds).toBeUndefined();
  const entry = player.activeQuests[0];
  expect(entry.importFinds).toBeUndefined();
  const success = inspect();
  answer(success);
  time += 2100;
  answer(success);
  const wiped = inspect();
  seed(api).remove();
  answer(wiped);
  expect(entry.importFinds).toEqual({ArielHavenWritofMembership:1});
});

it('round trips partial finds, props and an active hunt through the server save format', () => {
  const api = setup();
  const point = api.systems.importSources.locations('missing')[0];
  const hunt = api.systems.importSources.locations('the-great-hunt')[0];
  if (!real) {
    vi.spyOn(landProvider,'landAt').mockReturnValue({tileId:3,z:hunt.z});
    vi.spyOn(landProvider,'staticsAt').mockReturnValue([]);
  }
  seed(api).apply();
  hunts(api).apply();
  api.world._createWorldDone = true;
  const item = props(api).get('import-source-'+point.target);
  const people = [false,true].map(ml => {
    const player = playerAt(api,point);
    if (ml) mlQuests.offer(player,'missing');
    else classic.acceptQuest(player,'missing');
    api.use(player,item);
    answer(player.client.gump);
    return player.serial;
  });
  const tracker = playerAt(api,hunt);
  const group = 'import-hunt:t-rex';
  api.spawner.activateNear(tracker,64,Date.now());
  api.spawner.tick(Date.now()+60_000);
  const [serial] = api.spawner.groups.get(group).spawnedSerials;
  expect(serial).toBeTruthy();
  const save = JSON.parse(JSON.stringify(snapshotWorld(api.world)));
  while (cleanup.length) cleanup.pop()();
  const other = new World();
  restoreWorld(other,save);
  const reloaded = setup(other);
  expect(other.mobiles.get(people[0]).activeQuests[0].importFinds).toEqual({ArielHavenWritofMembership:1});
  expect(other.mobiles.get(people[1]).mlQuests[0].importFinds).toEqual({ArielHavenWritofMembership:1});
  expect(props(reloaded).get(item.definitionId).serial).toBe(item.serial);
  expect(seed(reloaded).apply().added).toBe(0);
  expect([...reloaded.spawner.groups.get(group).spawnedSerials]).toEqual([serial]);
  expect(reloaded.ai.bindings.has(serial)).toBe(true);
  hunts(reloaded).remove();
  expect(other.mobiles.has(serial)).toBe(false);
  expect(other.mobiles.has(tracker.serial)).toBe(true);
});

it.skipIf(!real)('walks out and back from seven public gates, avoiding all decoration cells', () => {
  // Probe actual tile elevations and require a reverse step on the same
  // floor. A valid standing Z alone does not establish a playable route.
  const key = (x,y) => x*10000+y;
  const occupied = new Set(data('world/decorations').filter(r=>r.map===1).map(r=>key(r.x,r.y)));
  const routes = [...FIND_SITES,...HUNT_SITES];
  expect(new Set(routes.map(p=>key(p.x,p.y))).size).toBe(137);
  const gates = new Set(routes.map(p=>p.gate));
  expect(gates.size).toBe(7);
  for (const name of gates) {
    const gate = MOONGATE_LOCATIONS.find(p => p.name===name && p.map===1);
    const queue = [gate], visited = new Map([[key(gate.x,gate.y),gate.z]]);
    for (let i=0;i<queue.length;i++) {
      const {x,y,z} = queue[i];
      for (const [a,b] of [[x-1,y],[x+1,y],[x,y-1],[x,y+1]]) {
        const cell = key(a,b);
        if (occupied.has(cell) || visited.has(cell) || Math.max(Math.abs(a-gate.x),Math.abs(b-gate.y))>90) continue;
        const to = resolveStep(1,x,y,z,a,b);
        if (to == null || resolveStep(1,a,b,to,x,y)!==z) continue;
        visited.set(cell,to);
        queue.push({x:a,y:b,z:to});
      }
    }
    for (const site of routes.filter(p=>p.gate===name)) {
      const {x,y,z,target} = site;
      expect(visited.get(key(x,y)),target).toBe(z);
      expect(findStandingZ(1,x,y,z),target).toBe(z);
      expect(landProvider.staticsAt(1,x,y),target).toHaveLength(0);
    }
  }
},30_000);
