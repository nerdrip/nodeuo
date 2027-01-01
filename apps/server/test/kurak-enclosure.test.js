import { afterEach, expect, it, vi } from 'vitest';
import * as protocol from '@uo/protocol';
import { World } from '../src/world/world.js';
import { snapshotWorld, restoreWorld } from '../src/world/persistence.js';
import { createScriptGameApi } from '../src/script-game-api.js';
import { resolveItemType } from '../src/world/item-types.js';
import { AIScheduler } from '../src/world/ai.js';
import { findPath } from '../src/world/pathfind.js';
import * as mlQuests from '../src/systems/quests/mlquests.js';
import * as quests from '../src/systems/quests/quests.js';
import { CommandRegistry } from '../src/net/commands.js';
import { applyXmlSpawners, deleteXmlSpawners, tickXmlItems } from '../../scripts/src/commands/admin/xmlload.js';
import register from '../../scripts/src/quests/xml-encounters.js';
import journal from '../../scripts/src/commands/quest/questbook.js';
import { XML_OBJECT_BUILDERS } from '../../scripts/src/items/scripts/world/xml-objects.js';

const opts={facets:[5],fileFilter:'cubencl'};
const cleanup=[];
afterEach(()=>{while(cleanup.length) cleanup.pop()();vi.restoreAllMocks();});

function fixture(snapshot) {
  const world = new World();
  if (snapshot) restoreWorld(world,JSON.parse(JSON.stringify(snapshot)));
  const api = {
    game:createScriptGameApi({world,protocol}), protocol, ai:new AIScheduler(world,{}), world,
    commands:new CommandRegistry(), events:world.events, mlQuests, quests, systems:{},
    itemTypes:{resolve:resolveItemType}, spawner:{groups:new Map()},log:vi.fn(),
    gumps:{send(state,opts,reply){state.answer=buttonId=>reply({buttonId});state.labels=opts.texts;}},
    combat:{damage:vi.fn()},poison:{applyPoison:vi.fn()},
  };
  const registry=XML_OBJECT_BUILDERS.map(build=>build(api));
  api.itemScripts={get:name=>registry.find(r=>r.name===name)};
  cleanup.push(register(api),journal(api));
  const result=applyXmlSpawners(api,opts);
  const cages=()=>[...world.items.values()].filter(i=>i.script==='enclosure-door');
  const door=cages()[0];
  const player=api.game.findMobile(m=>m.name==='Kurak visitor') ?? world.createMobile({
    name:'Kurak visitor',x:door.x,y:door.y+1,z:door.z,map:5,hp:100,body:400,
  });
  const state={mobile:player,send:vi.fn(),sendSystemMessage:vi.fn(),account:{accessLevel:'Player'}};
  player.client=state;
  if (!snapshot) api.game.item.create({itemId:0xe75,parent:player.serial,layer:21,gumpId:0x3c});
  const script=api.itemScripts.get('enclosure-door');
  const use=item=>script.onUse(world,item,player);
  const tick=item=>{
    const cub=api.game.mobileBySerial(item.cage.cub);
    if (cub && api.ai.bindings.has(cub.serial)) {
      api.ai.pathfinding.beginPulse();
      api.ai.behaviors.get('kurak-rescue').tick({broadcastMove(){}},cub);
    }
    script.onTick(world,item);
  };
  const choose=dir=>{
    const i=state.labels.slice(2).findIndex(s=>s.startsWith(dir));
    expect(i,state.labels.join(' / ')).toBeGreaterThanOrEqual(0);
    state.answer(100+i);
  };
  const solve=()=>{
    for (const dir of ['East','East','East','South','South','South']) choose(dir);
  };
  return {api,player,world,state,cages,use,tick,solve,choose,result};
}

it('keeps the occupants inside locked pens even after a script reload',()=>{
  const {api,cages,tick}=fixture();
  for (const door of cages()) {
    const cub=api.game.mobileBySerial(door.cage.cub);
    const inside={x:door.x,y:door.y-1,z:door.z,map:door.map};
    expect(api.ai.bindings.get(cub.serial)?.behavior).toBe('kurak-rescue');
    api.ai.detach(cub);
    tick(door);
    expect(api.ai.bindings.get(cub.serial)?.behavior).toBe('kurak-rescue');
    for (let i=0;i<30;i++) tick(door);
    expect(cub).toMatchObject(inside);
  }
});

it('opens real cages and credits five cubs only after they arrive alive with their protector',()=>{
  vi.spyOn(Math,'random').mockReturnValue(0);
  const {api,player,world,state,cages,use,tick,solve,choose,result}=fixture();
  expect(result).toMatchObject({items:8,dropped:0,itemGroups:3});
  expect(world.items.size).toBe(89);
  const first=cages()[0];
  use(first);state.answer(100);
  const q=player.mlQuests.find(q=>q.id==='pride-of-the-ambush');
  use(first);choose('South');
  expect(api.poison.applyPoison).toHaveBeenCalledWith(player,3);
  use(first);const stale=state.answer;
  player.x+=7;stale(100);player.x-=7;
  expect(first.cage.owner).toBeUndefined();
  for (let i=0;i<5;i++) {
    const door=cages()[0];
    const cub=api.game.mobileBySerial(door.cage.cub);
    api.game.mobile.move(player,{map:5,x:door.x,y:door.y+1,z:door.z});
    use(door);solve();
    expect(cub.invulnerable).toBe(false);
    expect(q.progress['rescue:tiger-cub']).toBe(i);
    const path=findPath({facet:5,sx:player.x,sy:player.y,sz:player.z,gx:354,gy:1894,maxNodes:16000,goalRadius:0});
    expect(path,'walkable route from '+door.x+','+door.y).toBeTruthy();
    for(const dir of path) {
      player.direction=dir;
      expect(api.ai.stepMobile(player,dir)).toBe(true);
      if (world.items.has(door.serial)) {tick(door);tick(door);}
    }
    for (let j=0;j<20&&world.items.has(door.serial);j++) tick(door);
    expect(q.progress['rescue:tiger-cub'],JSON.stringify([i,cub.x,cub.y,player.x,player.y])).toBe(i+1);
    expect(world.mobiles.has(cub.serial)).toBe(false);
    expect(world.items.has(door.serial)).toBe(false);
  }
  expect(q.completed).toBe(true);
  for (let i=0;i<2;i++) api.commands.dispatch('mlquest turn pride-of-the-ambush',{world,state,sender:player});
  expect(q.turnedIn).toBe(true);
  expect([...api.game.inventory.packItems(player)].filter(i=>i.definitionId==='SkullOfMotazz')).toHaveLength(1);
});

it('does not duplicate the enclosure after restore or credit an abandoned or dead cub',()=>{
  vi.spyOn(Math,'random').mockReturnValue(0);
  const a=fixture();
  const door=a.cages()[0];
  a.use(door);a.state.answer(100);a.use(door);a.solve();
  const b=fixture(snapshotWorld(a.world));
  expect(b.result).toMatchObject({items:0,itemGroups:3});
  expect(b.cages()).toHaveLength(8);
  const restored=b.world.items.get(door.serial);
  expect(restored.cage.owner).toBe(b.player.serial);
  b.world.mobiles.get(restored.cage.cub).hp=0;
  b.tick(restored);
  expect(b.player.mlQuests[0].completed).toBe(false);
  const now=Date.now();
  tickXmlItems(b.api,now);
  expect(tickXmlItems(b.api,now+600001)).toBe(1);
  expect(deleteXmlSpawners(b.api,opts).removed).toBe(3);
  expect(b.world.items.size).toBe(1);
  expect(b.world.mobiles.size).toBe(1);
});
