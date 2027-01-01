import { existsSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { World } from '../src/world/world.js';
import { createItem, destroyItem } from '../src/world/items.js';
import { restoreWorld, snapshotWorld } from '../src/world/persistence.js';
import { registerItemScript, unregisterItemScript } from '../src/world/item-scripts.js';
import { canSee } from '../src/world/ai-perception.js';
import { findStandingZ, resolveStep } from '../src/world/movement.js';
import { findPath } from '../src/world/pathfind.js';
import { loadCatalog } from '../../scripts/src/commands/admin/telgen.js';
import { createScriptGameApi } from '../src/script-game-api.js';
import { CommandRegistry } from '../src/net/commands.js';
import { buildHandlers, gumps, quest } from '../src/net/handlers.js';
import { buildGumpResponse, buildUseReq } from '../../client/src/net/outgoing.js';
import register from '../../scripts/src/systems/eight-secrets.js';
import { decorationSources, secretDecorationSources, deleteDecorations } from '../../scripts/src/commands/admin/decorate.js';
import { nextMove, siteKey } from '../../scripts/src/_puzzle-engine.js';

const cleanup=[];
afterEach(()=>{while (cleanup.length) cleanup.pop()();});

const source=secretDecorationSources();
const ground=({x,y,z,map})=>({x,y,z,map});
const mapAvailable=map=>existsSync(new URL('../../client/public/assets/map'+map+'.bin',import.meta.url));
const approach=item=>item.map===3 ?
  {...ground(item), x:item.x+(item.x===1073?-1:1)} : item.x===1136 ?
    {map:5,x:1135,y:1166,z:-16} : {map:5,x:1141,y:1165,z:-32};

function fixture(previous) {
  const world=new World();
  if (previous) restoreWorld(world,JSON.parse(JSON.stringify(snapshotWorld(previous.world))));
  const commands=new CommandRegistry();
  const game=createScriptGameApi({world});
  const features={};
  const ctx={world,nodeUOSettings:{value:{features}}};
  const handlers=buildHandlers();
  const api={
    world,commands,ctx,systems:{},quest,
    game:{...game,movement:{...game.movement,findStandingZ:(map,x,y,z)=>mapAvailable(map)?findStandingZ(map,x,y,z):z}},
    ai:{canSee:vi.fn((actor,item)=>!mapAvailable(item.map) || canSee(actor,item))},
    gumps:{send(peer,spec,cb){peer.panel=spec;return gumps.send(peer,spec,cb);}},
    itemScripts:{register:registerItemScript,unregister:unregisterItemScript},
  };
  const dispose=register(api);
  cleanup.push(dispose);
  const controller=api.systems.eightSecrets;
  const props=()=>[...world.items.values()].filter(i=>i._worldContentSeed==='eight-secrets');
  function player(who=world.createMobile({name:'Scribe',hp:100,body:400})) {
    who.isPlayer=true;
    const state=who.client={stage:'inWorld',mobile:who,ctx,send:vi.fn(),sendSystemMessage:vi.fn(),account:{username:'tester'}};
    world.markMobileOnline(who);
    const stand=item=>api.game.mobile.move(who,approach(item));
    const use=item=>handlers[0x06](state,buildUseReq(item.serial));
    function packet(key) {
      const spec=state.panel;
      expect(spec).toBeTruthy();
      const buttons=[...spec.layout.matchAll(/\{ button \d+ \d+ 4005 4007 1 0 (\d+) \} \{ croppedtext \d+ \d+ \d+ \d+ \d+ (\d+) \}/g)];
      const target=typeof key==='number'?buttons[key]:buttons.find(m=>spec.texts[+m[2]]===key);
      expect(target,String(key)+' missing in '+spec.texts.join(' / ')).toBeDefined();
      return buildGumpResponse({serverSerial:who.serial,gumpSerial:spec.gumpId,buttonId:+target[1]});
    }
    const reply=message=>handlers[0xb1](state,message);
    const press=key=>reply(packet(key));
    function solve(item) {
      stand(item);
      use(item);
      const site=controller.sites().get(siteKey(item));
      const run=who._annals?.sealedHalls?.[site.id];
      expect(run,site.name).toBeTruthy();
      for (let i=0;i<32 && !run.finished;i++) {
        const index=nextMove(site,run.board);
        expect(index).not.toBeNull();
        press(index);
      }
      expect(run.finished,site.name).toBeGreaterThan(0);
      return run;
    }
    return {who,state,packet,reply,press,stand,use,solve};
  }
  return {api,world,controller,props,player,features,dispose};
}

describe('Eight secrets',()=>{
  it('delegates exactly the eight wall surfaces and verifies both sides on the installed maps',()=>{
    expect(source).toHaveLength(8);
    const physical=new Set(source.map(siteKey));
    expect(physical.size).toBe(8);
    const shared=decorationSources().filter(it=>physical.has(siteKey(it)));
    expect(shared.some(row=>source.some(it=>siteKey(it)===siteKey(row) && it.itemId===row.itemId))).toBe(false);
    // The lower wall shares a tile with a different piece of scenery.
    expect(shared.some(it=>it.itemId===1008 && it.hue===1945)).toBe(true);
    const {controller,world}=fixture();
    expect(controller.preview().counts).toEqual([0,0,0,6,0,2]);
    expect(world.items.size).toBe(0);
    for (const site of source) {
      if (!mapAvailable(site.map)) continue;
      const points=[approach(site)];
      if (site.map===3) points.push({...ground(site),x:site.x+(site.x===1073?1:-1)});
      for (const point of points) {
        const {map,x,y,z}=point;
        expect(findStandingZ(map,x,y,z)).toBe(z);
        expect(canSee(point,site)).toBe(true);
        const paths=[[0,1],[0,-1],[1,0],[-1,0]].filter(([dx,dy])=>{
          if (physical.has(siteKey({map,x:x+dx,y:y+dy,z}))) return false;
          const nz=resolveStep(map,x,y,z,x+dx,y+dy);
          return nz!=null && resolveStep(map,x+dx,y+dy,nz,x,y)===z;
        });
        expect(paths.length,siteKey(site)).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it('walks both ways from the expedition landings without using the locked walls or unrelated teleporters',()=>{
    const pads=loadCatalog();
    const go={map:1,x:4194,y:3260,z:5,destMap:5,destX:1127,destY:1215,destZ:5};
    const back={map:5,x:1127,y:1215,z:5,destMap:1,destX:4194,destY:3261,destZ:5};
    expect(pads).toEqual(expect.arrayContaining([expect.objectContaining(go),expect.objectContaining(back)]));
    const obstacles=[...source,...pads];
    function walk(facet,[sx,sy,sz],[gx,gy,gz]) {
      if (!mapAvailable(facet)) return;
      const path=findPath({facet,sx,sy,sz,gx,gy,maxNodes:30000,goalRadius:0});
      expect(path).not.toBeNull();
      let x=sx,y=sy,z=sz;
      for (const dir of path) {
        const nx=x+[0,1,1,1,0,-1,-1,-1][dir], ny=y+[-1,-1,0,1,1,1,0,-1][dir];
        z=resolveStep(facet,x,y,z,nx,ny);
        x=nx;
        y=ny;
        if (x!==gx || y!==gy) expect(obstacles.some(m=>m.map===facet && m.x===x && m.y===y && Math.abs(z-m.z)<16)).toBe(false);
      }
      expect([x,y,z]).toEqual([gx,gy,gz]);
    }
    function both(facet,from,to) {walk(facet,from,to);walk(facet,to,from);}
    walk(1,[4194,3262,5],[4194,3260,5]);
    walk(1,[4194,3261,5],[4194,3262,5]);
    both(5,[1127,1215,5],[1135,1166,-16]);
    for (const x of [1072,1079]) {
      const centre=[x,451,-90];
      both(3,[1013,527,-69],centre);
      for (const y of [450,452]) both(3,centre,[x,y,-90]);
    }
  });

  it('adopts untouched v7 decorations by serial, protects edits and removes only managed objects on selected facets',()=>{
    const f=fixture();
    const legacy=source.map(row=>createItem(f.world,{...ground(row),itemId:row.itemId,
      hue:0,movable:false,isDecoration:true,decoType:row.type}));
    const custom=createItem(f.world,{...ground(legacy[0]),x:1061,itemId:legacy[0].itemId,movable:false});
    expect(f.controller.apply({facets:[5]})).toEqual({added:0,repaired:2,failed:0});
    expect(f.props().map(i=>i.serial)).toEqual(legacy.filter(i=>i.map===5).map(i=>i.serial));
    const edited=legacy.find(i=>i.map===3);
    edited.name='My own stone';
    expect(f.controller.apply()).toEqual({added:0,repaired:5,failed:1});
    expect(edited.script).toBeFalsy();
    expect(f.world.items.size).toBe(9);
    edited.name=undefined;
    expect(f.controller.apply()).toEqual({added:0,repaired:1,failed:0});
    expect(f.props()).toHaveLength(8);
    expect(deleteDecorations(f.api).removed).toBe(0);
    expect(f.controller.apply()).toEqual({added:0,repaired:0,failed:0});
    expect(f.controller.remove({facets:[5]}).removed).toBe(2);
    expect(f.controller.apply({facets:[3]}).added).toBe(0);
    expect(f.controller.apply().added).toBe(2);
    expect(f.controller.remove().removed).toBe(8);
    expect([...f.world.items.keys()]).toEqual([custom.serial]);
    f.dispose();
    const next=fixture(f);
    expect(next.props()).toHaveLength(0);
    expect(next.controller.apply().added).toBe(8);
  });

  it('plays all eight via classic 0x06 and 0xb1, grants one keepsake per character and preserves solved seals',()=>{
    const f=fixture();
    expect(f.controller.apply()).toEqual({added:8,repaired:0,failed:0});
    const p=f.player(),stranger=f.player();
    const pack=createItem(f.world,{itemId:0xe75,parent:p.who.serial,layer:21,gumpId:0x3c});
    f.api.commands.dispatch('secrets',{state:p.state,sender:p.who,world:f.world});
    expect(p.state.panel.texts.join(' ')).toContain('0 / 8');
    for (const item of f.props()) {
      const run=p.solve(item);
      const message=p.packet('Claim seal');
      p.reply(message);
      p.reply(message);
      expect(run.claimed).toBe(true);
      expect(p.state.panel.texts.join(' ')).not.toContain('Claim seal');
      expect(item.solid).toBe(true);
      p.press('Pass through');
      if (item.map===3) {
        expect(p.who.x).toBe(item.x+(item.x===1073?1:-1));
        p.use(item);
        p.press('Pass through');
        expect(ground(p.who)).toEqual(approach(item));
      } else {
        const other=f.props().find(it=>it.map===5&&it!==item);
        expect(ground(p.who)).toEqual(approach(other));
        p.use(other);
        p.press(p.state.panel.texts.includes('Return')?'Return':'Pass through');
        expect(ground(p.who)).toEqual(approach(item));
      }
    }
    const seals=[...f.world.items.values()].filter(i=>i.parent===pack.serial);
    expect(seals).toHaveLength(8);
    expect(new Set(seals.map(i=>i.definitionId)).size).toBe(8);
    expect(seals.every(i=>i.blessed && i.accountBound)).toBe(true);
    expect(p.who._annals.honours).toEqual(['Keeper of the Eighth Door']);
    expect(stranger.who._annals?.sealedHalls).toBeUndefined();
    stranger.stand(f.props()[0]);
    stranger.use(f.props()[0]);
    expect(stranger.state.panel.texts).not.toContain('Pass through');
    f.dispose();
    const g=fixture(f);
    expect(g.controller.apply()).toEqual({added:0,repaired:0,failed:0});
    const actor=g.player(g.world.mobiles.get(p.who.serial));
    actor.stand(g.props()[0]);
    actor.use(g.props()[0]);
    expect(actor.state.panel.texts).toContain('Pass through');
    expect(actor.state.panel.texts).not.toContain('Claim seal');
    expect(actor.who._annals.honours).toEqual(['Keeper of the Eighth Door']);
  });

  it('saves unfinished boards, supports hints and reset, and leaves failed claims recoverable',()=>{
    const f=fixture();
    f.controller.apply();
    const item=f.props()[0];
    const p=f.player();
    p.stand(item);
    p.use(item);
    p.press('Hint');
    const site=f.controller.sites().get(siteKey(item));
    const run=p.who._annals.sealedHalls[site.id];
    expect(run.hints).toBe(1);
    p.press('Reset');
    p.press(nextMove(site,run.board));
    expect(run.moves).toBe(1);
    f.dispose();
    const g=fixture(f);
    const person=g.player(g.world.mobiles.get(p.who.serial));
    expect(person.who._annals.sealedHalls[site.id]).toEqual(run);
    const solved=person.solve(g.world.items.get(item.serial));
    person.press('Claim seal');
    expect(solved.claimed).toBeFalsy();
    const pack=createItem(g.world,{itemId:0xe75,parent:person.who.serial,layer:21,gumpId:0x3c});
    person.press('Claim seal');
    expect(solved.claimed).toBe(true);
    expect([...g.world.items.values()].filter(i=>i.parent===pack.serial)).toHaveLength(1);
  });

  it('keeps the player on the original tile if the other wall vanishes or its exit is blocked',()=>{
    const f=fixture();
    f.controller.apply();
    const p=f.player();
    const [upper,lower]=f.props().filter(it=>it.map===5).sort((a,b)=>a.x-b.x);
    p.solve(upper);
    destroyItem(f.world,lower.serial);
    p.press('Pass through');
    expect(ground(p.who)).toEqual(approach(upper));
    expect(f.controller.apply({facets:[5]}).added).toBe(1);
    const obstacle=createItem(f.world,{...approach(lower),itemId:0x242,movable:false,solid:true,height:20});
    p.use(upper);
    p.press('Pass through');
    expect(ground(p.who)).toEqual(approach(upper));
    destroyItem(f.world,obstacle.serial);
    p.use(upper);
    p.press('Pass through');
    expect(ground(p.who)).toEqual(approach(lower));
  });

  it('rechecks position, layer, life, sight, serial and connection on every packet',()=>{
    const f=fixture();
    f.controller.apply();
    const p=f.player();
    const item=f.props()[0];
    p.stand(item);
    f.features['adventure.puzzles']=false;
    p.use(item);
    expect(p.state.panel).toBeUndefined();
    f.features['adventure.puzzles']=true;
    p.use(item);
    const run=p.who._annals.sealedHalls[f.controller.sites().get(siteKey(item)).id];
    for (const attr of [{ghost:true},{dead:true},{hp:0},{nodeUOWorldLayer:'other'},{x:1},{map:0},{z:70}]) {
      p.use(item);
      const key=Object.keys(attr)[0],previous=p.who[key];
      Object.assign(p.who,attr);
      p.press(0);
      p.who[key]=previous;
      expect(run.moves).toBe(0);
    }
    p.use(item);
    f.api.ai.canSee.mockReturnValueOnce(false);
    p.press(0);
    p.use(item);
    p.state._closed=true;
    p.press(0);
    p.state._closed=false;
    p.use(item);
    const stale=p.packet(0);
    destroyItem(f.world,item.serial);
    expect(f.controller.apply().added).toBe(1);
    p.reply(stale);
    expect(run.moves).toBe(0);
  });
});
