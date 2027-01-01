import { afterEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { World } from '../src/world/world.js';
import { CommandRegistry } from '../src/net/commands.js';
import { createItem } from '../src/world/items.js';
import { resolveItemType } from '../src/world/item-types.js';
import { createScriptGameApi } from '../src/script-game-api.js';
import * as quests from '../src/systems/quests/quests.js';
import * as mlQuests from '../src/systems/quests/mlquests.js';
import classic from '../../scripts/src/quests.js';
import journal from '../../scripts/src/commands/quest/questbook.js';
import bulk from '../../scripts/src/quests/bulk-extracted.js';
import escorts from '../../scripts/src/quests/escortables.js';
import sources from '../../scripts/src/quests/import-sources.js';
import stories from '../../scripts/src/quests/restored-stories.js';
import xml from '../../scripts/src/quests/xml-encounters.js';

const templates=new Map(JSON.parse(readFileSync(new URL('../../scripts/src/data/config/items.json',import.meta.url),'utf8'))
  .map(t=>[t.definitionId,{...t,itemId:t.artId}]));
const cleanup=[];
afterEach(()=>{
  while (cleanup.length) cleanup.pop()();
  mlQuests.clearAll();
});

function fixture() {
  const handlers=new Map(), world=new World();
  const api={
    world,systems:{quests},mlQuests,commands:new CommandRegistry(),quest:{show:vi.fn()},
    itemScripts:{register:h=>handlers.set(h.name,h),unregister:key=>handlers.delete(key)},
    templates,itemTypes:{resolve:resolveItemType},game:createScriptGameApi({world}),log:vi.fn(),
    gumps:{send(state,spec,reply){state.panel={spec,reply};}},
  };
  for (const register of [classic,bulk,journal,escorts,sources,stories,xml]) cleanup.push(register(api));
  const player=world.createMobile({name:'Merida',x:1495,y:1627,z:10,map:1,hp:100});
  player.isPlayer=true;
  const state=player.client={mobile:player,send:vi.fn(),sendSystemMessage:vi.fn(),account:{accessLevel:'Player'}};
  const pack=createItem(world,{itemId:0x0e75,parent:player.serial,layer:21,gumpId:0x3c});
  const run=line=>api.commands.dispatch(line,{state,sender:player,world});
  const button=(label,panel=state.panel)=>{
    const i=panel.spec.texts.slice(2).findIndex(t=>t.includes(label));
    expect(i,panel.spec.texts.join(' / ')).toBeGreaterThanOrEqual(0);
    return ()=>panel.reply({buttonId:100+i});
  };
  return {api,handlers,player,world,state,pack,run,button};
}

it('indexes the live quest definitions, pinpoints missing providers and preserves local replacements',()=>{
  const {api,world,handlers,player,state,button,run}=fixture();
  const board=api.systems.worldContentSeeds.get('quest-ledger');
  expect(board.preview().counts).toEqual([0,1,0,0,0,0]);
  expect(board.apply({facets:[0]}).added).toBe(0);
  expect(board.apply().added).toBe(1);
  expect(board.apply().added).toBe(0);
  const it=[...world.items.values()].find(i=>i.script==='quest-ledger');
  const use=()=>handlers.get('quest-ledger').onUse(world,it,player);
  player.x+=5;
  use();
  expect(state.panel).toBeUndefined();
  player.x-=5;
  use();
  button('All adventures   /   154')();
  expect(state.panel.spec.texts[1]).toBe('Page 1/20');
  state.panel.reply({buttonId:11});
  expect(state.panel.spec.texts[1]).toBe('Page 2/20');
  const {inspect}=api.systems.chronicles;
  const full=inspect();
  expect(full.filter(q=>q.reason || !q.sites.length || !q.payout)).toEqual([]);
  expect(full.filter(q=>q.restored)).toHaveLength(53);
  expect(full.filter(q=>q.category==='parcel')).toHaveLength(27);
  const original=api.systems.importSources;
  delete api.systems.importSources;
  expect(inspect().filter(q=>q.reason==='Missing objective source')).toHaveLength(100);
  api.systems.importSources=original;
  run('chronicles aemaeth-one');
  button('Read the story')();
  expect(state.panel.spec.texts.join(' ')).toContain('Yew');
  expect(player.mlQuests??[]).toEqual([]);
  run('quests-catalog rock and hard');
  button('Rock And Hard Place')();
  const stale=button('Accept this quest');
  const local=mlQuests.replaceQuest({id:'rock-and-hard-place',title:'Private commission',objectives:[{type:'talk',keyword:'hello'}]});
  stale();
  expect(player.activeQuests??[]).toEqual([]);
  expect(inspect().find(q=>q.id===local.id)).toMatchObject({title:local.title,reason:null,sites:[]});
  expect(board.remove().removed).toBe(1);
});

it.each([false,true])('accepts, tracks and pays once through standard gumps (ML %s)',ml=>{
  const {world,state,pack,player,api,run,button}=fixture();
  const id='rock-and-hard-place';
  const def=mlQuests.getQuest(id);
  const route=api.systems.importSources.locations(id);
  run('chronicles '+id);
  const old=button('Accept this quest');
  run('chronicles '+id);
  old();
  expect(player.activeQuests??[]).toEqual([]);
  button(ml?'Accept in the Mondain':'Accept this quest')();
  const entry=ml?player.mlQuests[0]:player.activeQuests[0];
  expect(entry.id).toBe(id);
  run('questaccept '+id);
  expect(player.activeQuests?.length??0).toBe(ml?0:1);
  button('Trammel '+route[0].x)();
  expect(api.quest.show).toHaveBeenLastCalledWith(state,route[0].x,route[0].y);
  player.map=0;
  button('Trammel '+route[0].x)();
  expect(api.quest.show).toHaveBeenCalledTimes(1);
  player.map=1;
  for (const o of def.objectives) {
    createItem(world,{parent:pack.serial,definitionId:o.definitionId,itemId:resolveItemType(o.definitionId).itemId,amount:o.count});
  }
  run('chronicles active');
  button('Rock And Hard Place')();
  const collect=button('Collect reward');
  collect();
  collect();
  const paid=[...world.items.values()].filter(i=>i.parent===pack.serial);
  expect(paid).toMatchObject([{itemId:0x0eed,amount:270}]);
  expect(ml?entry.turnedIn:!player.activeQuests.length).toBe(true);
});
