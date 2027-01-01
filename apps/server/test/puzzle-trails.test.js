import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { World } from '../src/world/world.js';
import { createItem, destroyItem } from '../src/world/items.js';
import { restoreWorld, snapshotWorld } from '../src/world/persistence.js';
import { dispatchItemEvent, registerItemScript, unregisterItemScript } from '../src/world/item-scripts.js';
import { CommandRegistry } from '../src/net/commands.js';
import { buildHandlers, gumps, quest } from '../src/net/handlers.js';
import { buildGumpResponse, buildUseReq } from '../../client/src/net/outgoing.js';
import register from '../../scripts/src/commands/system/puzzles.js';
import {
  applyRegisteredWorldContent, removeRegisteredWorldContent, previewRegisteredWorldContent,
} from '../../scripts/src/_world-content.js';
import { nextMove } from '../../scripts/src/_puzzle-engine.js';

const cleanup = [];
afterEach(() => {
  for (const fn of cleanup.splice(0).reverse()) fn();
});
function temporary() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'puzzle-fixture-'));
  cleanup.push(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}

function fixture({saveDir,world = new World(),actor} = {}) {
  const features = {};
  const ctx = { nodeUOSettings:{value:{features}}, world };
  const who = actor ?? world.createMobile({name:'Helena', hp:100, x:1498, y:1629, z:10, map:1});
  who.isPlayer = true;
  const state = who.client = { stage:'inWorld', mobile:who, ctx, send:vi.fn(), sendSystemMessage:vi.fn() };
  const commands = new CommandRegistry();
  let panel;
  const api = { world, ctx, systems:{}, commands, quest, persistence:{saveDir},
    items:{createItem,destroyItem}, itemScripts:{register:registerItemScript,unregister:unregisterItemScript},
    ai:{canSee:()=>true},
    gumps:{send(peer, spec, cb){
      panel = spec;
      return gumps.send(peer,spec,cb);
    }} };
  const stop = register(api);
  cleanup.push(stop);
  const controller = api.systems.puzzleTrails;
  const library = controller.library;
  const installed = library.trails();
  const prop = (trail = 0, index = 0) => [...world.items.values()].find(item =>
    item.data?.trail === installed[trail].id && item.data.stop === index);
  const place = facets => applyRegisteredWorldContent(api,{facets});
  const remove = facets => removeRegisteredWorldContent(api,{facets});
  const journal = (id = '') => commands.dispatch('puzzles '+id,{state,sender:who,world});
  const use = item => dispatchItemEvent(world,item,'onUse',who);
  const stand = ({x,y,z,map}) => Object.assign(who,{x,y,z,map});
  const record = (i=0) => who._annals?.puzzles?.[installed[i].id];
  const reply = buildHandlers()[0xb1];
  function packet(selector) {
    const buttons = [...panel.layout.matchAll(/\{ button (\d+) (\d+) 4005 4007 1 0 (\d+) \} \{ croppedtext \d+ \d+ \d+ \d+ \d+ (\d+) \}/g)];
    expect(new Set(buttons.map(b=>b[1]+','+b[2])).size).toBe(buttons.length);
    const match = typeof selector === 'number' ? buttons[selector] : buttons.find(b=>panel.texts[+b[4]]===selector);
    expect(match, selector + ' missing on ' + panel.texts.join(' | ')).toBeDefined();
    return buildGumpResponse({serverSerial:who.serial,gumpSerial:panel.gumpId,buttonId:+match[3]});
  }
  const press = (...selectors) => selectors.forEach(s=>reply(state,packet(s)));
  return {api, world, who, controller, library, state, features, prop, place, remove, journal, use, stand,
    record, reply, packet, press, stop, text:()=>panel?.texts.join(' ') ?? ''};
}
function localStage(f, map=1) {
  const {stages} = f.library.snapshot().installed[0];
  return {id:'local-clocks',name:'The midnight chime',intro:'Ready the gears.',ending:'Dawn breaks.',
    title:'Maker of Clocks',secret:false,stages:[{...stages[0],x:1412,map}]};
}

describe('Puzzle trail world sites',()=>{
  it('uses the RuntimeLandmarks lifecycle and never spawns on registration or reload',()=>{
    const f=fixture();
    expect(previewRegisteredWorldContent(f.api)).toEqual([{id:'puzzle-trails',counts:[0,5,0,0,0,0]}]);
    expect(f.world.items.size).toBe(0);
    expect(f.place([0])).toMatchObject({added:0, failed:0});
    expect(f.place([1])).toMatchObject({added:5, failed:0});
    const lamp=f.prop();
    expect(f.place()).toMatchObject({added:0,removed:0,failed:0});
    expect(f.prop()).toBe(lamp);
    expect(f.controller.placed()).toEqual({'tide-forgot':3,'spare-heart':2});
    const duplicate=createItem(f.world,{...lamp,serial:undefined});
    const stranger=createItem(f.world,{itemId:lamp.itemId,name:lamp.name,map:lamp.map,x:lamp.x,y:lamp.y,z:lamp.z,movable:false});
    expect(f.place()).toMatchObject({added:0,removed:1});
    expect(f.world.items.has(duplicate.serial)).toBe(false);
    expect(f.remove([0]).removed).toBe(0);
    expect(f.remove([1]).removed).toBe(5);
    expect(f.remove().removed).toBe(0);
    f.stop();
    const g=fixture({world:f.world});
    expect([...g.world.items.keys()]).toEqual([stranger.serial]);
    expect(g.place().added).toBe(5);
    g.stop();
    expect(g.world.items.size).toBe(6);
  });

  it('keeps installed sites and drafts independent from a selectively applied local trail',()=>{
    const f=fixture({saveDir:temporary()});
    const local=localStage(f,0);
    f.library.change({revision:0,action:'draft',trail:local});
    expect(f.place().added).toBe(5);
    const lamp=f.prop();
    f.library.change({revision:1,action:'publish',trail:local});
    expect(f.place([1]).added).toBe(0);
    expect(f.place([0]).added).toBe(1);
    expect(f.controller.placed()[local.id]).toBe(1);
    local.stages[0].x++;
    f.library.change({revision:2,action:'publish',trail:local});
    expect(f.controller.refresh()).toEqual({added:1,removed:1,failed:0});
    expect(f.prop()).toBe(lamp);
    f.library.change({revision:3,action:'remove',id:local.id});
    expect(f.controller.refresh()).toEqual({added:0,removed:1,failed:0});
    expect(f.world.items.size).toBe(5);
  });

  it('does not remove old sites if creating replacements fails',()=>{
    const f=fixture({saveDir:temporary()});
    const local=localStage(f);
    f.library.change({revision:0,action:'publish',trail:local});
    f.place();
    const ids=[...f.world.items.keys()];
    local.stages.push({...local.stages[0],x:1431});
    local.stages[0].x++;
    f.library.change({revision:1,action:'publish',trail:local});
    f.api.items.createItem=(world,data)=>data.x===1431 ? null : createItem(world,data);
    expect(f.place().failed).toBe(1);
    expect([...f.world.items.keys()]).toEqual(ids);
  });

  it('preserves local sites on a damaged publication file without certifying a full pass',()=>{
    const saveDir=temporary();
    const f=fixture({saveDir});
    f.library.change({revision:0,action:'publish',trail:localStage(f)});
    expect(f.place().added).toBe(6);
    f.stop();
    fs.writeFileSync(path.join(saveDir,'puzzle-trails.json'),'{bad');
    const g=fixture({saveDir,world:f.world});
    expect(g.place()).toMatchObject({failed:1,removed:0,added:0});
    expect(g.world.items.size).toBe(6);
    expect(fs.readFileSync(path.join(saveDir,'puzzle-trails.json'),'utf8')).toBe('{bad');
  });
});

describe('Puzzle trails through native item use and 0xb1',()=>{
  it('handles a normal 0x06 double-click, rejects disabled and distant users, and hides answers',()=>{
    const f=fixture();
    f.place();
    const use=buildHandlers()[0x06];
    const packet=buildUseReq(f.prop().serial);
    f.features['adventure.puzzles']=false;
    use(f.state,packet);
    expect(f.text()).toBe('');
    f.features['adventure.puzzles']=true;
    f.who.x+=3;
    use(f.state,packet);
    expect(f.record()).toBeUndefined();
    f.who.x-=3;
    use(f.state,packet);
    expect(f.text()).toContain('The Ship the Tide Forgot');
    expect(f.text()).not.toContain('The Spare Heart');
    expect(f.text()).not.toContain('The Last Watch');
    expect(f.prop().data).toEqual({trail:'tide-forgot',stop:0});
  });

  it('runs all three mechanisms, keeps an unfinished board through a save, then awards exactly one title',()=>{
    const f=fixture();
    f.place();
    const [main]=f.library.trails();
    f.journal();
    f.press(main.name,'Track');
    expect(f.state._questArrow?.serial).toBe(f.prop().serial);
    f.press('Play',0,4,8);
    expect(f.state._questArrow).toBeNull();
    expect(f.record().stop).toBe(1);
    expect(f.text()).toContain(main.stages[1].name);
    f.stand(f.prop(0,1));
    expect(f.use(f.prop(0,1))).toBe(true);
    f.press('7','5','4');
    const before=structuredClone(f.record());
    f.stop();
    const world=new World();
    restoreWorld(world,JSON.parse(JSON.stringify(snapshotWorld(f.world))));
    const g=fixture({world,actor:world.mobiles.get(f.who.serial)});
    expect(g.record()).toEqual(before);
    expect(g.place()).toMatchObject({added:0,removed:0,failed:0});
    g.use(g.prop(0,1));
    g.press('2','1','4','5','8');
    expect(g.record().stop).toBe(2);
    g.stand(g.prop(0,2));
    g.use(g.prop(0,2));
    g.press('Moon','Sun');
    expect(g.record().board).toEqual([]);
    g.press('Moon','Wave','Star','Bell');
    const final=g.packet('Bell');
    g.reply(g.state,final);
    g.reply(g.state,final);
    expect(g.text()).toContain('ENDING');
    expect(g.record().finished).toBeGreaterThan(0);
    expect(g.who._annals.honours).toEqual([main.title]);
    expect(g.who._annals.rows).toHaveLength(1);
    expect(g.world.items.size).toBe(5);
    for(const [packet] of g.state.send.mock.calls) expect([0xb0,0xdd]).toContain(packet[0]);
    g.stand(g.prop());
    g.use(g.prop());
    g.press('Play again');
    expect(g.record().stop).toBe(0);
    expect(g.who._annals.honours).toEqual([main.title]);
  });

  it('requires discovering the actual first secret prop and keeps progress private',()=>{
    const f=fixture();
    f.place();
    const secret=f.library.trails()[1];
    f.journal(secret.id);
    expect(f.text()).not.toContain(secret.name);
    f.stand(f.prop(1,1));
    f.use(f.prop(1,1));
    f.journal();
    expect(f.text()).not.toContain(secret.name);
    f.stand(f.prop(1));
    f.use(f.prop(1));
    f.press('Journal',secret.name,'Play','Key','Eye','Leaf','Eye','Key');
    expect(f.record(1).stop).toBe(1);
    f.stand(f.prop(1,1));
    f.use(f.prop(1,1));
    for(let i=0;i<6;i++) f.press(nextMove(secret.stages[1],f.record(1).board));
    expect(f.who._annals.honours).toEqual([secret.title]);
    const stranger=f.world.createMobile({name:'Other',hp:100});
    stranger.isPlayer=true;
    const state=stranger.client={mobile:stranger,ctx:f.state.ctx,send:vi.fn()};
    f.api.commands.dispatch('puzzles',{sender:stranger,state,world:f.world});
    expect(f.text()).not.toContain(secret.name);
    expect(stranger._annals?.puzzles).toBeUndefined();
  });

  it('provides board-specific help, undo and a confirmed reset without skipping stops',()=>{
    const f=fixture();
    f.place();
    f.use(f.prop());
    f.press('Play',0);
    const changed=[...f.record().board];
    f.press('Help','Clue','Show move');
    expect(f.text()).toContain('Column');
    expect(f.record().hints).toBe(2);
    expect(f.record().board).toEqual(changed);
    f.press(3,'Undo','Reset','Keep board');
    expect(f.record().board).toEqual(changed);
    f.press('Reset','Reset now');
    expect(f.record().resets).toBe(1);
    expect(f.record().board).toEqual(f.library.trails()[0].stages[0].start);
    expect(f.record().moves).toBe(2);
    f.stand(f.prop(0,2));
    f.use(f.prop(0,2));
    expect(f.text()).toContain('Stop 1 of 3');
    expect(f.text()).not.toContain('Play');
  });

  it.each(['range','height','map','layer','obstruction','combat','death','disabled','removed','peer','reload'])(
    'checks %s again on button response',reason=>{
      const f=fixture();
      f.place();
      f.use(f.prop());
      f.press('Play');
      const packet=f.packet(0);
      if(reason==='range') f.who.x+=3;
      if(reason==='height') f.who.z+=9;
      if(reason==='map') f.who.map=0;
      if(reason==='layer') f.who.nodeUOWorldLayer='other';
      if(reason==='obstruction') f.api.ai.canSee=()=>false;
      if(reason==='combat') f.api.ctx.turnCombat={active:()=>true};
      if(reason==='death') f.who.ghost=true;
      if(reason==='disabled') f.features['adventure.puzzles']=false;
      if(reason==='removed') f.remove();
      if(reason==='peer') f.who.client={};
      if(reason==='reload') f.stop();
      f.reply(f.state,packet);
      expect(f.record().moves).toBe(0);
    });

  it('refuses stale buttons after a live edit and starts the new version without inheriting a solution',()=>{
    const f=fixture({saveDir:temporary()});
    const trail=localStage(f);
    f.library.change({revision:0,action:'publish',trail});
    f.place();
    const prop=[...f.world.items.values()].find(i=>i.data?.trail===trail.id);
    f.stand(prop);
    f.use(prop);
    f.press('Play',0,4);
    const final=f.packet(8);
    trail.ending='A revision.';
    f.library.change({revision:1,action:'publish',trail});
    f.controller.refresh();
    f.reply(f.state,final);
    expect(f.who._annals.honours).toBeUndefined();
    f.use(prop);
    expect(f.who._annals.puzzles[trail.id].moves).toBe(0);
    f.press('Play',0,4,8);
    expect(f.text()).toContain('A revision.');
    expect(f.who._annals.honours).toEqual([trail.title]);
  });
});
