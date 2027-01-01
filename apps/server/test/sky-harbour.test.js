import { describe, expect, it, vi } from 'vitest';
import { World } from '../src/world/world.js';
import { restoreWorld, snapshotWorld } from '../src/world/persistence.js';
import { CommandRegistry } from '../src/net/commands.js';
import { buildHandlers, gumps } from '../src/net/handlers.js';
import { buildGumpResponse } from '../../client/src/net/outgoing.js';
import registerOrrery, { orrery } from '../../scripts/src/commands/system/orrery.js';
import registerDeepways, { deepways } from '../../scripts/src/commands/system/deepways.js';
import registerVigil, { vigil } from '../../scripts/src/commands/system/vigil.js';
import registerVentures from '../../scripts/src/commands/system/ventures.js';
import { voyages } from '../../scripts/src/commands/system/_sky-harbour.js';
import { neighbour } from '../../scripts/src/commands/system/_night-game.js';

function setup(world = new World(), actor) {
  const who = actor ?? world.createMobile({ name: 'Alba', hp: 100, stam: 100, gold: 301 });
  who.isPlayer = true;
  const features = {};
  const ctx = { nodeUOSettings: { value: { features } }, world };
  const state = who.client = { mobile: who, ctx, stage: 'inWorld', send: vi.fn(), sendSystemMessage: vi.fn() };
  const commands = new CommandRegistry();
  let panel;
  const api = { world, systems: {}, commands, gumps: { send(peer, spec, cb) {
    panel = spec;
    return gumps.send(peer, spec, cb);
  } } };
  const close = [registerVentures, registerOrrery, registerDeepways, registerVigil].map(start => start(api));
  const open = cmd => commands.dispatch(cmd, { state, sender: who, world });
  const reply = buildHandlers()[0xb1];
  function packet(prefix) {
    const all = [...panel.layout.matchAll(/\{ button (\d+) (\d+) 4005 4007 1 0 (\d+) \} \{ croppedtext \d+ \d+ \d+ \d+ \d+ (\d+) \}/g)];
    expect(new Set(all.map(m=>m[1]+','+m[2])).size).toBe(all.length);
    const match = all.find(m=>panel.texts[+m[4]].startsWith(prefix));
    expect(match, prefix + ' missing in ' + panel.texts.join(' / ')).toBeDefined();
    return buildGumpResponse({ serverSerial: who.serial, gumpSerial: panel.gumpId, buttonId: +match[3] });
  }
  const press = (...labels) => labels.forEach(label => reply(state, packet(label)));
  return { world, who, state, features, open, packet, press, reply, commands,
    text: () => panel.texts.join(' '), stop: () => close.forEach(fn => fn()) };
}
function take(rules, r, prefix) {
  const row = rules.describe(r).choices.find(([name])=>name.startsWith(prefix));
  if (!row) throw Error(prefix + ' not available at ' + JSON.stringify(r));
  return rules.move(r,row[1]);
}
describe('Sky Harbour · classic packets', () => {
  it('pins, filters and honours verified milestones without depending on client JSON', () => {
    const f = setup();
    f.open('ventures');
    f.press('Sky Harbour','Pin stop','Orrery');
    expect(f.who._annals.ventures.focus).toBe('orrery');
    f.press('Pinned / Orrery','Free captain','North','South','South','North','Dock and finish');
    expect(f.who._annals.orrery.wins).toBe(1);
    expect(f.who._annals.honours).toContain('Pilot of Two Suns');
    f.press('Harbour','Unfinished');
    expect(f.text()).not.toContain('[orrery');
    f.press('Show all','Passport','Next','Next');
    expect(f.text()).toContain('+   Bring a skyship');
    for (const [name] of voyages) f.who._annals[name] = { completed: 1, wins: 1 };
    f.press('Next');
    const claim = f.packet('Claim title');
    f.who._annals.vigil.wins = 0;
    f.reply(f.state,claim);
    expect(f.who._annals.honours).not.toContain('Keeper of Nine Windows');
    f.who._annals.vigil.wins = 1;
    f.press('Previous','Next','Claim title');
    expect(f.who._annals.honours).toContain('Keeper of Nine Windows');
    for (const [p] of f.state.send.mock.calls) expect([0xb0,0xdd]).toContain(p[0]);
    f.stop();
  });
  it('keeps the original flight across a world snapshot and rejects stale or disabled actions', () => {
    const f = setup();
    f.open('orrery');
    f.press('Free captain');
    const first = f.packet('North');
    f.reply(f.state, first);
    f.reply(f.state, first);
    expect(f.who._annals.orrery.run.turns).toBe(1);
    f.open('orrery');
    const before = structuredClone(f.who._annals.orrery);
    f.features['adventure.orrery'] = false;
    f.press('South');
    expect(f.who._annals.orrery).toEqual(before);
    const copy = new World();
    restoreWorld(copy, JSON.parse(JSON.stringify(snapshotWorld(f.world))));
    const g = setup(copy,copy.mobiles.get(f.who.serial));
    g.open('orrery');
    g.press('South','South','North','Dock and finish','Replay this chart');
    expect(g.who._annals.orrery.run.seed).toBe(before.run.seed);
    expect(g.who.gold).toBe(301);
    g.stop(); f.stop();
  });
  it.each([orrery, deepways, vigil])('revokes actions on death and saves no false win for $key', rules => {
    const f = setup();
    f.open(rules.key);
    f.press('Rules','Next','Previous','Back');
    f.who.ghost = true;
    f.press(rules.modes[0][0]);
    expect(f.who._annals?.[rules.key]).toBeUndefined();
    f.who.ghost = false;
    f.open(rules.key);
    f.press(rules.modes[1][0],'Log','Return to play','Retire','Keep playing','Retire','Retire for zero');
    expect(f.who._annals[rules.key].history[0]).toMatchObject({ win:false,points:0 });
    expect(f.who._annals[rules.key].wins).toBeUndefined();
    f.stop();
  });
  it('rechecks all three scores at the moment of claiming the Night Cup',()=>{
    const f=setup();
    f.who._annals={orrery:{wins:1,best:400},deepways:{wins:1,best:400},vigil:{wins:1,best:400}};
    f.open('ventures harbour');f.press('Passport','Next','Next','Night Cup');
    expect(f.text()).toContain('1200 / 1200');
    f.who._annals.vigil.best=399;
    f.press('Claim Night');
    expect(f.who._annals.honours).toBeUndefined();
    f.who._annals.vigil.best=402;
    f.press('Passport','Night Cup','Claim Night');
    expect(f.who._annals.honours).toContain('Night Triathlete');
    f.stop();
  });
  it('closes a destination while a pin menu is still open', () => {
    const f = setup();
    f.open('ventures harbour'); f.press('Pin stop');
    f.features['adventure.vigil'] = false;
    f.press('Vigil');
    expect(f.who._annals?.ventures?.focus).toBeUndefined();
    expect(f.text()).not.toContain('[vigil');
    f.stop();
  });
});
describe('Orrery · travel and services', () => {
  it.each([0,1,2])('has a winning route through every wind and storm cycle for mode %i', mode => {
    for (let seed=0;seed<16;seed++) {
      const r=orrery.start(mode,seed);
      const plan = mode===0 ? ['North','South','South','North'] :
        mode===1 ? ['West','Collect','South','Bless','East','East','North','North','Fill','West','South'] :
          ['North','East','Fill','South','South','West','West','Bless','North','North','Take','East','South'];
      for (const name of plan) {
        const options=orrery.describe(r).choices;
        if (r.pump && r.gas<5) take(orrery,r,'Burn');
        if (options.some(([s])=>s.startsWith('Patch')) && r.hp===1) take(orrery,r,'Patch');
        const isMove = ['North','East','South','West'].includes(name);
        if (mode===2 && isMove && r.tacks>0) {
          for (let i=0;i<2 && r.tacks>0 && orrery.describe(r).choices.some(([s])=>s.startsWith(name)&&s.includes('/ 3'));i++) take(orrery,r,'Turn wind');
        }
        expect(take(orrery,r,name)).toBeUndefined();
      }
      expect(take(orrery,r,'Dock')[0]).toBe(true);
      if (mode===1) expect(r.onTime).toBe(true);
      if (mode===2) expect(r.rescued).toBe(true);
    }
  });
  it('leaps over the harbour and does not invent an island stop',()=>{
    const r=orrery.start(0,20);
    take(orrery,r,'North');take(orrery,r,'Leap South');
    expect(r.at).toBe(7);expect(r.leap).toBe(0);
    expect(r.log).toEqual([4,1,7]);
  });
});
describe('Deepways · exploration', () => {
  it('preserves all room counts for 233 seeds and never reveals the key on a different floor',()=>{
    for(let i=0;i<233;i++){
      const r=deepways.start(0,i);
      expect(r.tiles.filter(t=>t==='idol')).toHaveLength(2);
      expect(r.tiles).toEqual(deepways.start(0,i).tiles);
      take(deepways,r,'Locate');
      expect(r.seen).toContain(r.tiles.indexOf('key'));
      expect(r.oil).toBe(20);
      take(deepways,r,'Throw');
      expect(r.seen.length).toBeGreaterThan(8);
    }
  });
  it('allows a verified sun gate escape, including both idols and the key',()=>{
    const r=deepways.start(1,11);
    r.tiles = ['gate','key','trap','idol','shrine','cache','grate','torch','well','tomb','mirror','idol','door','torch','floor','exit'];
    for (const cmd of ['East','Disarm','East','East','South','South','South']) take(deepways,r,cmd);
    expect(take(deepways,r,'Open')).toEqual([true,'The twin idols']);
    expect(r.relics).toBe(2); expect(r.gold).toBe(28);
  });
  it('uses the well to lift the crown curse and the thread only once',()=>{
    const r=deepways.start(2,7);
    r.tiles[1]='tomb'; r.tiles[2]='well';
    take(deepways,r,'East');take(deepways,r,'Take cursed');take(deepways,r,'East');
    expect(r.oil).toBe(13);expect(r.curse).toBe(false);expect(r.crown).toBe(true);
    take(deepways,r,'Thread');expect(r.at).toBe(0);
    expect(deepways.describe(r).choices.some(([n])=>n.startsWith('Thread'))).toBe(false);
  });
  it('crosses a locked grate by mirror without a pick and requires the full cost of a cursed step',()=>{
    const r=deepways.start(0,7);
    r.at=13; r.tiles[13]='mirror';r.tiles[2]='grate';r.picks=0;
    take(deepways,r,'Mirror');
    expect(r.at).toBe(2);expect(r.picks).toBe(0);
    Object.assign(r,{at:14,curse:true,oil:1,key:true});
    expect(take(deepways,r,'East')).toEqual([false,'Last ember']);
  });
  it('never wraps across a grid edge',()=>{
    expect(neighbour(3,1,4)).toBe(-1);expect(neighbour(4,3,4)).toBe(-1);
  });
});
describe('Vigil · simultaneous lanes',()=>{
  it.each([0,1,2])('can hold the gate under all arrival rotations in mode %i', mode=>{
    for(let seed=0;seed<12;seed++) {
      const r=vigil.start(mode,seed);
      let result;
      for(let step=0;step<18&&!result;step++){
        const prior=r.turns;
        const target=[...r.foes].sort((a,b)=>a.dist-b.dist||b.hp-a.hp)[0];
        const lane=['Pier','Gate','Tower'][target.lane];
        if (r.charge===3 && (r.foes.length>1 || target.hp>=4)) {
          take(vigil,r,'Spells');result=take(vigil,r,'Ring');
        } else if (target.hp>3 && r.mana>=2) {
          take(vigil,r,'Spells');result=take(vigil,r,'Bolt '+lane);
        } else result=take(vigil,r,'Strike '+lane);
        expect(r.turns).toBe(prior+1);
      }
      expect(result?.[0]).toBe(true);
    }
  });
  it('keeps free navigation separate from a real turn and accounts for the trap',()=>{
    const r=vigil.start(0,0);
    take(vigil,r,'Defences');expect(r.turns).toBe(0);
    take(vigil,r,'Trap Pier');expect(r.traps[0]).toBe(0);expect(r.kills).toBe(1);
    take(vigil,r,'Spells');take(vigil,r,'Freeze');
    expect(r.frost).toBe(3);expect(r.foes.length).toBe(2);
  });
  it('fails when a passive guard leaves the heart exposed',()=>{
    const r=vigil.start(2,1);
    let result;
    for(let n=0;n<17&&!result;n++) result=take(vigil,r,'Reload');
    expect(result).toEqual([false,'The broken gate']);
  });
});
