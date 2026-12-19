import { afterEach, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { World } from '../src/world/world.js';
import { MonsterRegistry } from '../src/world/monsters.js';
import { AIScheduler } from '../src/world/ai.js';
import { CommandRegistry } from '../src/net/commands.js';
import { createScriptGameApi } from '../src/script-game-api.js';
import { snapshotWorld, restoreWorld, saveWorldSync, loadWorldSync } from '../src/world/persistence.js';
import * as mlQuests from '../src/systems/quests/mlquests.js';
import upgrade from '../../scripts/src/commands/admin/questlandmarks.js';
import haochi from '../../scripts/src/quests/haochi.js';
import dungeons from '../../scripts/src/quests/xml-encounters.js';
import weald from '../../scripts/src/systems/twisted-weald.js';
import exodus from '../../scripts/src/systems/exodus-encounter.js';
import { ROOM_ITEMS } from '../../scripts/src/items/scripts/world/underworld-room.js';
import { CITADEL_ITEMS } from '../../scripts/src/items/scripts/world/citadel.js';

const cleanup = [];
afterEach(() => { while (cleanup.length) cleanup.pop()(); });

function boot(snapshot) {
  const world = new World();
  if (typeof snapshot === 'string') expect(loadWorldSync(world,snapshot)).toBe(true);
  else if (snapshot) restoreWorld(world,JSON.parse(JSON.stringify(snapshot)));
  const save = vi.fn();
  const api = {
    world, game:createScriptGameApi({world}), systems:{mlQuests}, events:world.events,
    commands:new CommandRegistry(), monsters:new MonsterRegistry(), ai:new AIScheduler(world,{}),
    persistence:{ requestSave:save },
  };
  for (const register of [haochi,dungeons,weald,exodus,upgrade]) cleanup.push(register(api));
  const other = vi.fn();
  api.systems.worldContentSeeds.set('unrelated', {apply:other,remove:other});
  const state = { sendSystemMessage:vi.fn(), account:{accessLevel:'Admin'} };
  const run = text => api.commands.dispatch('questlandmarks '+text, {state, world});
  return {world,api,run,state,save,other};
}

it('only adds missing quest landmarks on admin request and survives two restarts without duplicates',()=>{
  let session = boot();
  const {world,api,run,state,save,other}=session;
  const custom = api.game.item.create({itemId:0x14f0, map:2, x:30,y:20,z:0,name:'My shard'});
  run('apply');
  world._createWorldDone=true;
  state.account.accessLevel='Player';
  run('apply');
  state.account.accessLevel='Admin';
  run('apply typo');
  run('');
  expect(world.items.size).toBe(1);
  expect(save).not.toHaveBeenCalled();
  run('apply haochi');
  expect(world.mobiles.size).toBe(3);
  const wardrobe = [...world.items.values()].filter(i => world.mobiles.has(i.parent));
  for (const npc of world.mobiles.values()) {
    const layers = wardrobe.filter(i => i.parent === npc.serial).map(i => i.layer);
    expect(layers.some(layer => [5,13,17,22].includes(layer))).toBe(true);
    expect(layers.some(layer => [4,22,23,24].includes(layer))).toBe(true);
  }
  expect(world.items.size).toBe(1 + wardrobe.length);
  run('apply');
  const total = 1 + wardrobe.length + ROOM_ITEMS.length + CITADEL_ITEMS.length + 2 + 1;
  expect(world.items.size).toBe(total);
  expect(world.mobiles.size).toBe(3);
  expect(save).toHaveBeenCalledTimes(2);
  expect(other).not.toHaveBeenCalled();
  const existing = [...world.items.keys()].sort();
  const dir=mkdtempSync(join(tmpdir(),'nodeuo-quest-landmarks-'));
  saveWorldSync(world,dir);
  for(let i=0;i<2;i++){
    const snapshot=i===0 ? dir : snapshotWorld(session.world);
    while(cleanup.length) cleanup.pop()();
    try { session=boot(snapshot); }
    finally { if (i===0) rmSync(dir,{recursive:true,force:true}); }
    expect(session.world._createWorldDone).toBe(true);
    session.run('apply');
    expect(session.world.mobiles.size).toBe(3);
    expect([...session.world.items.keys()].sort()).toEqual(existing);
    expect(session.world.items.get(custom.serial)?.name).toBe('My shard');
    expect(session.other).not.toHaveBeenCalled();
    expect(session.save).not.toHaveBeenCalled();
  }
  const missing=session.api.game.findItem(i=>i.script==='twisted-weald-altar');
  session.api.game.item.destroy(missing);
  session.run('apply dungeons');
  expect(session.world.items.size).toBe(total-1);
  session.run('apply weald');
  expect(session.world.items.size).toBe(total);
  expect(session.save).toHaveBeenCalledOnce();
});
