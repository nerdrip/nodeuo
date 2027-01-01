import { existsSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { World } from '../src/world/world.js';
import { createScriptGameApi } from '../src/script-game-api.js';
import { findStandingZ, resolveStep } from '../src/world/movement.js';
import { applyMoongates, MOONGATE_LOCATIONS } from '../../scripts/src/spawns/moongates.js';
import publicGate from '../../scripts/src/items/scripts/world/public-moongate.js';

const installed=map=>existsSync(new URL('../../client/public/assets/map'+map+'.bin',import.meta.url));
it('lands precisely on each public gate with a way out on the installed facets',()=>{
  for (const {map,x,y,z,name} of MOONGATE_LOCATIONS) {
    if (!installed(map)) continue;
    expect(findStandingZ(map,x,y,z),name).toBe(z);
    const approaches=[[0,-1],[1,0],[0,1],[-1,0]].filter(([dx,dy])=>{
      const nz=resolveStep(map,x,y,z,x+dx,y+dy);
      return nz!=null && resolveStep(map,x+dx,y+dy,nz,x,y)===z;
    });
    expect(approaches.length,name).toBeGreaterThanOrEqual(2);
  }
});

it('repairs the old New Magincia gate and addresses without replacing serials',()=>{
  const world=new World();
  const api={world,game:createScriptGameApi({world})};
  const generate=()=>applyMoongates(api,{facets:[1]});
  expect(generate()).toMatchObject({added:9,failed:0});
  const gates=[...world.items.values()];
  const magincia=gates.find(g=>g.name==='Public Moongate (New Magincia)');
  const britain=gates.find(g=>g.name==='Public Moongate (Britain)');
  const legacy=magincia.gateNetwork.map(g=>g.name==='New Magincia'?{...g,z:20}:g);
  for (const gate of gates) gate.gateNetwork=legacy;
  api.game.item.move(magincia,{map:1,x:3563,y:2139,z:20});
  expect(magincia.z).toBe(20);
  expect(generate()).toEqual({added:0,skipped:9,failed:0});
  expect(world.items.get(magincia.serial)).toBe(magincia);
  expect(magincia).toMatchObject({x:3563,y:2139,z:31});
  for (const gate of gates) expect(gate.gateNetwork.find(g=>g.name==='New Magincia').z).toBe(31);
  expect(generate()).toEqual({added:0,skipped:9,failed:0});
  if (!installed(1)) return;

  // Travel in both directions using exactly the choices sent to the client.
  const visitor=world.createMobile({name:'Visitor',map:1,x:1336,y:1997,z:5,body:400,hp:100});
  visitor.isPlayer=true;
  visitor.client={mobile:visitor,send:vi.fn(),sendSystemMessage:vi.fn()};
  let destination='New Magincia';
  api.gumps={send(state,panel,select){
    const row=panel.texts.indexOf(destination);
    expect(row).toBeGreaterThan(0);
    select({buttonId:100+(row-1)/2});
  }};
  const gate=publicGate(api);
  gate.onUse(world,britain,visitor);
  expect(visitor).toMatchObject({map:1,x:3563,y:2139,z:31});
  destination='Britain';
  gate.onUse(world,magincia,visitor);
  expect(visitor).toMatchObject({map:1,x:1336,y:1997,z:5});
});
