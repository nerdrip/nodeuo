import { existsSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { World } from '../src/world/world.js';
import { snapshotWorld, restoreWorld, serializeItem } from '../src/world/persistence.js';
import { createScriptGameApi } from '../src/script-game-api.js';
import { CommandRegistry } from '../src/net/commands.js';
import { MonsterRegistry } from '../src/world/monsters.js';
import { AIScheduler } from '../src/world/ai.js';
import { resolveStep } from '../src/world/movement.js';
import * as items from '../src/world/items.js';
import content from '../../scripts/src/quests/_quest-content.js';
import haochi from '../../scripts/src/quests/haochi.js';
import chains from '../../scripts/src/quests/chain-loader.js';
import bindings from '../../scripts/src/npcs/vendors/chain-quest-givers.js';
import discoveries from '../../scripts/src/quests/field-discoveries.js';
import { readLocations } from '../../scripts/src/quests/_quest-places.js';
import stones from '../../scripts/src/quests/visit-stones.js';
import { actorId } from '../../scripts/src/quests/_quest-places.js';
import { previewRegisteredWorldContent } from '../../scripts/src/_world-content.js';
import * as doomLeverPuzzle from '../src/systems/bosses/doom-lever-puzzle.js';
import levers from '../../scripts/src/spawns/doom-lever-puzzle.js';
import teleporter from '../../scripts/src/items/scripts/world/teleporter.js';
import abyss from '../../scripts/src/systems/sa-dungeons.js';
import gates, {deleteMoongates} from '../../scripts/src/spawns/moongates.js';
import createWorld from '../../scripts/src/commands/admin/createworld.js';

const cleanup = [];
afterEach(() => {
  while (cleanup.length) cleanup.pop()();
  vi.restoreAllMocks();
});

function setup(snapshot) {
  const world = new World();
  world._createWorldDone = false;
  if (snapshot) restoreWorld(world, JSON.parse(JSON.stringify(snapshot)));
  const scripts = new Map();
  const api = {
    world, items, game: createScriptGameApi({ world }), events: world.events,
    commands: new CommandRegistry(), ctx: {}, systems: {}, log: vi.fn(),
    itemScripts: { register: spec => scripts.set(spec.name,spec), unregister: key => scripts.delete(key) },
    ai: new AIScheduler(world, {}), monsters: new MonsterRegistry(),
  };
  cleanup.push(chains(api), content(api), stones(api), discoveries(api), bindings(api), haochi(api));
  return {
    api, world, scripts, npcs: api.questContent, seed: api.systems.worldContentSeeds.get('quest-visits'),
    discoveries:api.systems.worldContentSeeds.get('quest-discoveries'), search:scripts.get('quest-discovery').onUse,
    use: scripts.get('quest-waystone').onUse,
    actors: () => [...world.mobiles.values()].filter(actorId),
    markers: () => [...world.items.values()].filter(i => i._worldContentSeed === 'quest-visits'),
  };
}

function traveller(world) {
  const p = world.createMobile({ name: 'Tracker', hp: 100, body: 400 });
  p.isPlayer = true;
  p.client = { mobile: p, sendSystemMessage: vi.fn(), send: vi.fn() };
  world.markMobileOnline(p);
  return p;
}

const position = ({ x,y,z,map }) => ({ x,y,z,map });

describe('CreateWorld quest actors and journeys', () => {
  it('previews without mutation, supports one facet and removes only managed objects there', () => {
    const { api,world,npcs,seed,markers,actors } = setup();
    const counts = previewRegisteredWorldContent(api).find(s => s.id === 'quest-visits').counts;
    expect(counts.reduce((sum,n) => sum+n)).toBe(28);
    expect(npcs.locations()).toHaveLength(107);
    expect(world.mobiles.size + world.items.size).toBe(0);
    const trammel = { facets:[1] };
    const number = npcs.locations().filter(row=>row.map===1).length;
    expect(npcs.placeCanonicalNpcs(trammel)).toMatchObject({ added:number, failed:0 });
    expect(seed.apply(trammel)).toMatchObject({ added:counts[1], failed:0 });
    expect([...actors(), ...markers()].every(o=>o.map===1)).toBe(true);
    expect(world._createWorldDone).toBe(false);
    expect(npcs.placeCanonicalNpcs().added).toBe(107-number);
    expect(seed.apply().added).toBe(28-counts[1]);
    const manual = world.createMobile({ name:'Extra', ...position(actors()[0]) });
    const copy = items.createItem(world, { ...position(markers()[0]), itemId:0xed4, script:'quest-waystone', movable:false });
    expect(npcs.removeCanonicalNpcs(trammel)).toEqual({ removed:number, failed:0 });
    expect(seed.remove(trammel)).toEqual({ removed:counts[1], failed:0 });
    expect(world.mobiles.get(manual.serial)).toBe(manual);
    expect(world.items.get(copy.serial)).toBe(copy);
    expect([...actors(),...markers()].every(o=>o.map!==1)).toBe(true);
    expect(npcs.placeCanonicalNpcs(trammel).added).toBe(number);
    expect(seed.apply(trammel).added).toBe(counts[1]);
  });

  it('keeps moved serials across restore and requires an explicit upgrade on older shards', () => {
    const base = setup();
    base.world._createWorldVersion=6;
    base.world._createWorldDone=true;
    const old = setup(snapshotWorld(base.world));
    expect(old.actors()).toHaveLength(20);
    expect(old.npcs.placeCanonicalNpcs().added).toBe(87);
    expect(old.seed.apply().added).toBe(28);
    old.world._createWorldVersion=7;
    const actor = old.actors().find(m=>actorId(m)==='mint-master');
    const custom = { map:1,x:1510,y:1626,z:10 };
    old.api.game.mobile.move(actor, custom);
    const restored = setup(snapshotWorld(old.world));
    expect(restored.world.mobiles.get(actor.serial)).toMatchObject(custom);
    expect(restored.actors()).toHaveLength(107);
    expect(restored.markers()).toHaveLength(28);
    expect(restored.npcs.placeCanonicalNpcs().added).toBe(0);
    expect(restored.seed.apply()).toEqual({ added:0, failed:0 });
    expect(restored.markers().map(i=>i.serial)).toEqual(old.markers().map(i=>i.serial));
  });

  it('connects every giver and talk objective to a physical actor and an actual double click', () => {
    const {api,world,npcs} = setup();
    expect(npcs.placeCanonicalNpcs().failed).toBe(0);
    if (!existsSync(new URL('../../client/public/assets/map4.bin',import.meta.url))) {
      api.game={...api.game,movement:{...api.game.movement,findStandingZ:(map,x,y,z)=>z}};
    }
    expect(api.systems.worldContentSeeds.get('haochis-trials').apply().added).toBe(3);
    const people = new Map([...world.mobiles.values()].map(m=>[actorId(m)??m.kind,m]));
    people.set('solen-matriarch-red',people.get('red-solen-queen-npc'));
    const player = traveller(world);
    const click = tag => {
      const target = people.get(tag);
      expect(target,tag).toBeDefined();
      api.game.mobile.move(player,position(target));
      player.client.sendSystemMessage.mockClear();
      world.events.emit('mobile:doubleclick',{ player,target });
    };
    const all = api.systems.questChains.list();
    expect(all.length).toBeGreaterThanOrEqual(85);
    for (const chain of all) {
      player._chainQuests = { [chain.id]:{ stage:0,counters:{} } };
      click(chain.giver);
      expect(player.client.sendSystemMessage,chain.id).toHaveBeenCalledWith(expect.stringContaining('status '+chain.id));
      for (const [stage,part] of chain.stages.entries()) {
        for (const obj of part.objectives) {
          if (obj.npc) expect(people.has(obj.npc),obj.npc).toBe(true);
          if (obj.kind !== 'talk') continue;
          const progress = { stage,counters:{} };
          player._chainQuests = { [chain.id]:progress };
          click(obj.npc);
          expect(progress.counters['talk:'+obj.npc],chain.id).toBe(1);
        }
      }
    }
  });

  it('requires a valid marker, range and layer for each physical visit', () => {
    const {api,world,seed,markers,use} = setup();
    const sight=vi.spyOn(api.ai,'canSee').mockReturnValue(true);
    expect(seed.apply().added).toBe(28);
    const visited = new Set(), player = traveller(world);
    for (const chain of api.systems.questChains.list()) {
      for (const [stage,part] of chain.stages.entries()) {
        for (const obj of part.objectives) {
          if (obj.kind !== 'visit') continue;
          const it = markers().find(i=>i.definitionId==='quest-waystone-'+obj.region);
          expect(it,obj.region).toBeDefined();
          const progress = { stage,counters:{} };
          player._chainQuests = { [chain.id]:progress };
          api.game.mobile.move(player,{...position(it),x:it.x+4});
          use(world,it,player);
          api.game.mobile.move(player,{...position(it),x:it.x+1});
          player.nodeUOWorldLayer='lab';
          use(world,it,player);
          player.nodeUOWorldLayer='base';
          use(world,{...it},player);
          sight.mockReturnValueOnce(false);
          use(world,it,player);
          player.client._closed=true;
          use(world,it,player);
          player.client._closed=false;
          player.dead=true;
          use(world,it,player);
          player.dead=false;
          expect(progress.counters).toEqual({});
          use(world,it,player);
          expect(progress.counters['visit:'+obj.region],obj.region).toBe(1);
          visited.add(obj.region);
        }
      }
    }
    expect(visited.size).toBe(28);
  });

  it('puts journey stones on walkable terrain with a reversible approach when maps are installed', () => {
    const { api } = setup();
    const sites=[...api.systems.questWaypoints.values(),...readLocations('quest-discoveries').values()];
    for (const { id,map,x,y,z } of sites) {
      if (!existsSync(new URL('../../client/public/assets/map'+map+'.bin',import.meta.url))) continue;
      expect(resolveStep(map,x,y,z,x,y),id).toBe(z);
      expect([[1,0],[0,1],[-1,0],[0,-1]].some(([dx,dy])=>{
        const next=resolveStep(map,x,y,z,x+dx,y+dy);
        return next != null && resolveStep(map,x+dx,y+dy,next,x,y)===z;
      }),id).toBe(true);
    }
  });

  it('resolves every personal cache only while its collection objective is active, without spawning loot', () => {
    const { api,world,discoveries,search } = setup();
    expect(discoveries.apply()).toEqual({added:42,failed:0});
    expect(discoveries.apply().added).toBe(0);
    const player=traveller(world);
    const sys=api.systems.questChains;
    const cacheCount=world.items.size;
    let found=0;
    for (const chain of sys.list()) for (const [stage,part] of chain.stages.entries()) {
      for (const obj of part.objectives) {
        if (obj.kind!=='collect') continue;
        const [row]=api.systems.questDiscoveries(chain.id,obj);
        if (!row) continue;
        const cache=[...world.items.values()].find(i=>i.definitionId==='quest-discovery-'+row.id);
        api.game.mobile.move(player,position(cache));
        player._chainQuests={};
        search(world,cache,player);
        expect(player._chainQuests).toEqual({});
        const progress={stage,counters:{}};
        player._chainQuests[chain.id]=progress;
        search(world,cache,player);
        search(world,cache,player);
        expect(sys.objectiveProgress(progress,obj),row.id).toMatchObject({done:true,current:obj.count??1});
        found++;
      }
    }
    expect(found).toBe(36);
    expect(world.items.size).toBe(cacheCount);
    const removed=discoveries.remove({facets:[5]});
    expect(removed.removed).toBeGreaterThan(0);
    expect(discoveries.apply().added).toBe(removed.removed);
    const restored=setup(snapshotWorld(world));
    expect(restored.discoveries.apply()).toEqual({added:0,failed:0});
  });

  it('keeps the four levers and both chest answers separate for each player, stage and dungeon', () => {
    const { api,world,discoveries,search } = setup();
    discoveries.apply();
    let answer;
    api.gumps={send:(_state,_spec,reply)=>{answer=reply;}};
    const under='underworld-puzzle-room',pit='khaldun-nightmare';
    const player=traveller(world),other=traveller(world);
    for (const p of [player,other]) p._chainQuests={
      [under]:{stage:1,counters:{}}, [pit]:{stage:1,counters:{}},
    };
    const click=(id,p=player)=>{
      const item=[...world.items.values()].find(it=>it.definitionId==='quest-discovery-'+id);
      api.game.mobile.move(p,position(item));
      search(world,item,p);
    };
    const chains=api.systems.questChains;
    const tides=player._chainQuests[under];
    click('tide-dawn');
    click('tide-dawn');
    expect(tides.counters['use:puzzle-lever']).toBe(1);
    expect(other._chainQuests[under].counters).toEqual({});
    expect(chains.advance(player,under).ok).toBe(false);
    for (const name of ['noon','dusk','midnight']) click('tide-'+name);
    expect(chains.advance(player,under)).toMatchObject({ok:true,stage:2});
    click('underworld-chest');
    answer({buttonId:100});
    answer({buttonId:103});
    expect(tides.counters).toEqual({});
    click('underworld-chest');
    api.game.mobile.move(player,{map:1,x:1,y:1,z:0});
    answer({buttonId:103});
    expect(tides.counters).toEqual({});
    click('underworld-chest');
    answer({buttonId:103});
    expect(player._chainQuests[pit].counters).toEqual({});
    expect(chains.advance(player,under)).toMatchObject({ok:true,completedChain:true});
    click('khaldun-chest');
    answer({buttonId:101});
    expect(chains.advance(player,pit)).toMatchObject({ok:true,stage:2});
    expect(other._chainQuests[pit].counters).toEqual({});
    click('khaldun-chest',other);
    answer({buttonId:101});
    expect(chains.advance(other,pit).ok).toBe(true);
  });

  it('recognises current crafting IDs, including the correct material only', () => {
    const { api }=setup();
    const count=api.systems.questChains.collectionCount;
    for (const [definitionId,goal] of [
      ['ChainChest','chain-tunic'],['blank-scroll','scroll-blank'],['Bow','wooden-bow'],
      ['GreaterCurePotion','greater-cure-potion'],['StuddedChest','studded-leather-tunic'],
      ['reagent-grave-dust','grave-dust'],['solen-egg','solen-hive-egg'],
    ]) expect(count([{definitionId,amount:2}],goal)).toBe(2);
    expect(count([{definitionId:'composite-bow',resource:'ash',name:'Yew Composite Bow'}],'yew-composite-bow')).toBe(0);
    expect(count([{definitionId:'composite-bow',resource:'yew'}],'yew-composite-bow')).toBe(1);
    expect(count([{definitionId:'leather-tunic',hue:0x851}],'barbed-leather-tunic')).toBe(0);
  });

  it('places seven Abyss gates and destinations on walkable Ter Mur tiles without gate loops', () => {
    const {api,world}=setup();
    cleanup.push(abyss(api));
    const seed=api.systems.worldContentSeeds.get('sa-dungeons');
    expect(seed.apply({facets:[4]}).added).toBe(0);
    expect(seed.apply({facets:[5]}).added).toBe(7);
    expect(seed.apply().added).toBe(0);
    const pads=[...world.items.values()].filter(i=>i._worldContentSeed==='sa-dungeons');
    expect(pads).toHaveLength(7);
    expect(pads.filter(i=>i.script==='teleporter')).toHaveLength(6);
    expect(pads.find(i=>i.name==='Secret Door')).toMatchObject({requireItemId:0x1010});
    const tiles=new Set(pads.map(p=>[p.x,p.y].join(',')));
    expect(tiles.size).toBe(7);
    const hasMap=existsSync(new URL('../../client/public/assets/map5.bin',import.meta.url));
    for (const pad of pads) {
      expect(tiles.has([pad.teleportTo.x,pad.teleportTo.y].join(',')),pad.name).toBe(false);
      for (const point of [pad,pad.teleportTo]) {
        const {map,x,y,z}=point;
        const label=pad.name+' at '+[map,x,y,z].join(',');
        expect(map,label).toBe(5);
        expect(x>=0 && x<1280 && y>=0 && y<4096,label).toBe(true);
        if (!hasMap) continue;
        expect(resolveStep(map,x,y,z,x,y),label).toBe(z);
        const approaches=[[1,0],[0,1],[-1,0],[0,-1]].filter(([dx,dy])=>{
          const next=resolveStep(map,x,y,z,x+dx,y+dy);
          return next != null && resolveStep(map,x+dx,y+dy,next,x,y)===z;
        });
        expect(approaches.length,label).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it('migrates an owned Tokuno placeholder only during a full repair and preserves its serial', () => {
    function previousShard() {
      const world=new World();
      world._createWorldDone=true;
      world._createWorldVersion=6;
      const legacy=items.createItem(world,{
        name:'Sacred Quest Blocker',x:1010,y:3415,z:-42,map:4,script:'sa-quest-blocker',
        _worldContentSeed:'sa-dungeons',movable:false,itemId:0x1bcb,
      });
      const {api}=setup(snapshotWorld(world));
      cleanup.push(abyss(api));
      const pads=()=>[...api.world.items.values()].filter(i=>i._worldContentSeed==='sa-dungeons');
      expect(pads()).toHaveLength(1);
      expect(pads()[0]).toMatchObject({serial:legacy.serial,...position(legacy)});
      return {seed:api.systems.worldContentSeeds.get('sa-dungeons'),pads,legacy};
    }
    const {seed,pads,legacy}=previousShard();
    expect(seed.apply().added).toBe(6);
    expect(pads()).toHaveLength(7);
    expect(pads().find(i=>i.serial===legacy.serial)).toMatchObject({
      map:5,x:795,y:3438,z:-10,itemId:0x1822,questId:'sacred-quest',
      teleportTo:{map:5,x:41,y:150,z:-5},
    });
    expect(seed.apply().added).toBe(0);
    const filtered=previousShard();
    filtered.seed.apply({facets:[5]});
    const gates=filtered.pads().filter(i=>i.script==='sa-quest-blocker');
    expect(gates).toHaveLength(1);
    expect(gates[0]).toMatchObject({serial:filtered.legacy.serial,...position(filtered.legacy)});
  });

  it('requires an active Sacred Quest or staff access, and a connected player on the pad', () => {
    const {api,world,scripts}=setup();
    cleanup.push(abyss(api));
    api.systems.worldContentSeeds.get('sa-dungeons').apply();
    const pad=[...world.items.values()].find(i=>i.script==='sa-quest-blocker');
    const use=scripts.get('sa-quest-blocker').onWalkOn;
    const player=traveller(world);
    api.game.mobile.move(player,position(pad));
    use(world,pad,player);
    expect(position(player)).toEqual(position(pad));
    const npc=world.createMobile({...position(pad),name:'Guide',hp:100});
    npc._chainQuests={'sacred-quest':{stage:0,counters:{}}};
    use(world,pad,npc);
    expect(position(npc)).toEqual(position(pad));
    expect(api.systems.questChains.start(player,'sacred-quest').ok).toBe(true);
    use(world,pad,player);
    expect(position(player)).toEqual(position(pad.teleportTo));
    api.game.mobile.move(player,position(pad));
    player._chainQuests['sacred-quest'].completed=true;
    use(world,pad,player);
    expect(position(player)).toEqual(position(pad));
    player.accessLevel='Admin';
    player.client.account={accessLevel:'Admin'};
    use(world,pad,player);
    expect(position(player)).toEqual(position(pad.teleportTo));
  });

  it('rebinds controllers and gate conditions without replacing saved objects on reload', () => {
    const {api,world}=setup();
    world._createWorldDone=true;
    world._createWorldVersion=7;
    function bind(ctx) {
      ctx.systems.doomLeverPuzzle=doomLeverPuzzle;
      const dispose=[levers(ctx),abyss(ctx),gates(ctx)];
      return ()=>dispose.reverse().forEach(fn=>fn());
    }
    const ids=w=>[...w.items.values()].filter(i=>i.script==='public-moongate'
      || ['doom-lever-puzzle','sa-dungeons'].includes(i._worldContentSeed)).map(i=>i.serial).sort((a,b)=>a-b);
    const unload=bind(api);
    expect(api.systems.worldContentSeeds.get('sa-dungeons').apply().added).toBe(7);
    const initial=ids(world);
    expect(initial).toHaveLength(37);
    const first=doomLeverPuzzle.getLeverPuzzle('doom-entrance');
    expect(first).toBeTruthy();
    unload();
    expect(ids(world)).toEqual(initial);
    expect(doomLeverPuzzle.getLeverPuzzle('doom-entrance')).toBeFalsy();
    const unload2=bind(api);
    expect(ids(world)).toEqual(initial);
    expect(doomLeverPuzzle.getLeverPuzzle('doom-entrance')).not.toBe(first);
    unload2();
    // The legacy snapshot helper filters decoration items. SQLite saves
    // the complete item batch, including all public moongates.
    const next=setup({...snapshotWorld(world),items:[...world.items.values()].map(item=>serializeItem(item))});
    cleanup.push(bind(next.api));
    expect(ids(next.world)).toEqual(initial);
    expect(doomLeverPuzzle.getLeverPuzzle('doom-entrance')).toBeTruthy();
    const all=[...next.world.items.values()];
    expect(all.find(i=>i.script==='sa-quest-blocker').questId).toBe('sacred-quest');
    const gate=all.find(i=>i.name==='Secret Door');
    expect(gate.requireItemId).toBe(0x1010);
    const player=traveller(next.world);
    const pack=items.createItem(next.world,{itemId:0xe75,layer:21,parent:player.serial,gumpId:0x3c});
    const {onWalkOn}=teleporter(next.api);
    next.api.game.mobile.move(player,position(gate));
    onWalkOn(next.world,gate,player);
    expect(position(player)).toEqual(position(gate));
    items.createItem(next.world,{itemId:0x1010,parent:pack.serial});
    onWalkOn(next.world,gate,player);
    expect(position(player)).toEqual(position(gate.teleportTo));
    const registry=next.api.systems.worldContentSeeds;
    expect(registry.get('doom-lever-puzzle').remove().removed).toBe(5);
    expect(registry.get('sa-dungeons').remove().removed).toBe(7);
    expect(deleteMoongates(next.api).removed).toBe(25);
    expect(ids(next.world)).toEqual([]);
  });

  it('keeps a removed facet empty on restart until the next complete population', () => {
    const {api,world,npcs,seed}=setup();
    cleanup.push(createWorld(api));
    npcs.placeCanonicalNpcs();
    seed.apply();
    world._createWorldDone=true;
    world._createWorldVersion=7;
    const state={account:{accessLevel:'Admin'},sendSystemMessage:vi.fn()};
    api.commands.dispatch('deleteworld 1',{state,sender:null,world});
    expect(world._createWorldDone).toBe(false);
    expect(world._createWorldVersion).toBe(0);
    const restored=setup(snapshotWorld(world));
    expect(restored.actors().some(m=>m.map===1)).toBe(false);
    expect(restored.actors().length).toBeGreaterThan(0);
    expect(restored.markers().some(m=>m.map===1)).toBe(false);
  });

  it('rejects malformed or repeated facets and missing providers before a full wipe or setup', () => {
    const {api,world,npcs} = setup();
    cleanup.push(createWorld(api));
    const messages = [];
    const state = { account:{accessLevel:'Admin'}, sendSystemMessage:m=>messages.push(m) };
    const dispatch = line => api.commands.dispatch(line,{state,sender:null,world});
    for (const cmd of ['createworld 1bad','deleteworld 1 1','recreateworld -2']) {
      dispatch(cmd);
      expect(messages.at(-1)).toMatch(/distinct facets/);
    }
    dispatch('createworld');
    expect(messages.at(-1)).toMatch(/puzzle-trails/);
    expect(world.mobiles.size+world.items.size).toBe(0);
    npcs.placeCanonicalNpcs();
    dispatch('recreateworld');
    expect(messages.at(-1)).toMatch(/puzzle-trails/);
    expect(world.mobiles.size).toBe(107);
    expect(world._createWorldDone).toBe(false);
  });
});
