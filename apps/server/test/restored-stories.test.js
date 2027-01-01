import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { createScriptGameApi } from '../src/script-game-api.js';
import { Spawner } from '../src/spawner.js';
import { World } from '../src/world/world.js';
import { createItem } from '../src/world/items.js';
import { playerQuestTrace } from '../src/admin/player-quest-trace.js';
import { restoreWorld, snapshotWorld } from '../src/world/persistence.js';
import { registerItemScript, unregisterItemScript } from '../src/world/item-scripts.js';
import { resolveItemType } from '../src/world/item-types.js';
import * as mlQuests from '../src/systems/quests/mlquests.js';
import * as quests from '../src/systems/quests/quests.js';
import { CommandRegistry } from '../src/net/commands.js';
import { buildHandlers, gumps, quest } from '../src/net/handlers.js';
import { buildGumpResponse, buildUseReq } from '../../client/src/net/outgoing.js';
import registerJournal from '../../scripts/src/commands/quest/questbook.js';
import registerAuthored from '../../scripts/src/quests/_bulk-quests.js';
import registerBulk from '../../scripts/src/quests/bulk-extracted.js';
import registerEscorts from '../../scripts/src/quests/escortables.js';
import register from '../../scripts/src/quests/restored-stories.js';
import { posts, readStories, seedId } from '../../scripts/src/quests/_restored-catalog.js';

const read = file => JSON.parse(readFileSync(new URL('../../scripts/src/data/config/' + file + '.json', import.meta.url), 'utf8'));
const templates = new Map(read('items').map(t => [t.definitionId, { ...t, itemId: t.artId }]));
const monsters = new Map(read('monsters').map(t => [t.definitionId, t]));
const stories = readStories();
const cleanup = [];
afterEach(() => {
  for (const fn of cleanup.splice(0).reverse()) fn();
  mlQuests.clearAll();
});

function fixture(world = new World(), actor, override) {
  const hooks = new Set(), handlers = buildHandlers(), commands = new CommandRegistry();
  const who = actor ?? world.createMobile({name:'Merida', hp:100, x:1496, y:1624, z:10, map:1});
  who.isPlayer = true;
  const state = who.client = { stage:'inWorld', mobile:who, ctx:{world}, send:vi.fn(), sendSystemMessage:vi.fn() };
  if (!actor) createItem(world,{ itemId:0x0e75, parent:who.serial, layer:21, gumpId:0x3c });
  let panel;
  const bindings = new Map(), behaviours = new Map();
  const ai = {
    canSee: () => true,
    registerBehavior: b => behaviours.set(b.name,b),
    unregisterBehavior: id => behaviours.delete(id),
    attach: (m,id) => bindings.set(m.serial,{ behaviour:id, state:{} }),
    detach: m => bindings.delete(m.serial),
    stepMobile: (m,d) => {
      const dirs = [[0,-1],[1,-1],[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1]];
      m.x += dirs[d][0]; m.y += dirs[d][1];
      m.z = who.z;
      return true;
    },
  };
  const game = createScriptGameApi({ world, query: { findStandingZ: (_map,_x,_y,z) => z } });
  const api = { world, systems:{quests}, mlQuests, ai, quest, commands, monsters, templates, log:vi.fn(),
    spawner: new Spawner(world, (_w,kind,pos) => world.createMobile({...pos,kind})),
    game, itemTypes:{ resolve:resolveItemType },
    itemScripts:{register:registerItemScript,unregister:unregisterItemScript},
    corpse:{ addKillHook: hook => { hooks.add(hook); return () => hooks.delete(hook); } },
    gumps:{send(peer, spec, cb){ panel = spec; return gumps.send(peer,spec,cb); }},
  };
  const unload = [registerAuthored(api),registerBulk(api),registerEscorts(api),registerJournal(api)];
  if (override) mlQuests.replaceQuest(override);
  unload.push(register(api));
  const stop = () => { for (const fn of unload.splice(0).reverse()) fn(); };
  cleanup.push(stop);
  const seed = api.systems.worldContentSeeds.get(seedId);
  const ctrl = api.systems.restoredStories;
  const stand = ({map,x,y,z}) => { Object.assign(who, {map,x,y,z}); world.sectors?.moveMobile?.(who); };
  const station = id => [...world.items.values()].find(i => i.data?.post===id);
  const send = line => expect(commands.dispatch(line,{state,world,sender:who})).toBe(true);
  const open = id => send('stories ' + id);
  const q = id => who.mlQuests?.find(r => r.id === id);
  const use = id => handlers[0x06](state,buildUseReq(station(id).serial));
  const packet = label => {
    const buttons = [...panel.layout.matchAll(/\{ button (\d+) (\d+) 4005 4007 1 0 (\d+) \} \{ croppedtext \d+ \d+ \d+ \d+ \d+ (\d+) \}/g)];
    const match = buttons.find(b=>panel.texts[+b[4]]===label);
    expect(match, label + ' missing on ' + panel.texts.join(' | ')).toBeTruthy();
    return buildGumpResponse({serverSerial:who.serial,gumpSerial:panel.gumpId,buttonId:+match[3]});
  };
  const reply = bytes => handlers[0xb1](state,bytes);
  const press = (...labels) => labels.forEach(label => reply(packet(label)));
  const start = s => { stand(s.route[0]); open(s.id); press('Accept assignment'); };
  const kill = victim => { for (const hook of hooks) hook(world, victim, who); };
  function follow(s,now) {
    const npc = world.mobiles.get(q(s.id).story.guestSerial);
    const binding = bindings.get(npc.serial);
    expect(binding?.behaviour).toBe('night-post-escort');
    behaviours.get(binding.behaviour).tick({now},npc,binding.state);
    return npc;
  }
  function walk(s) {
    const [a,b] = s.route;
    let npc;
    let now = Date.now();
    for (let i=1;i<=24;i++) {
      stand({map:a.map,x:a.x+Math.sign(b.x-a.x)*i,y:a.y+Math.sign(b.y-a.y)*i,z:Math.round(a.z+(b.z-a.z)*i/24)});
      npc = follow(s,now+=500);
    }
    return npc;
  }
  return { api, ctrl, seed, world, who, state, stand, station, send, open, use, q, packet, reply, press, walk, follow, start, kill, stop,
    text:()=>panel?.texts.join(' ') ?? '' };
}

it('installs only once per selected facet, restores controllers and leaves unrelated items and groups alone', () => {
  const f = fixture();
  const row = posts.get('britain');
  const stray = createItem(f.world, {...row, movable:false, itemId:0x0e2d});
  expect(f.seed.preview().counts).toEqual([0,26,0,0,0,2]);
  expect(f.world.items.size).toBe(2);
  expect(f.api.spawner.groups.size).toBe(0);
  expect(f.seed.apply({facets:[5]})).toEqual({added:2,removed:0,failed:0});
  expect(f.seed.apply({facets:[1]})).toEqual({added:26,removed:0,failed:0});
  expect(f.seed.apply()).toEqual({added:0,removed:0,failed:0});
  const origin = f.station('britain');
  createItem(f.world,{...origin, serial:undefined});
  expect(f.seed.apply()).toMatchObject({removed:1});
  expect(f.station('britain')).toBe(origin);
  f.stop();
  const g = fixture(f.world, f.who);
  expect(g.api.spawner.groups.size).toBe(2);
  expect(g.seed.remove({facets:[1]})).toMatchObject({removed:26});
  expect(g.station('dugan')).toBeTruthy();
  expect(g.seed.remove()).toMatchObject({removed:2});
  expect(g.seed.remove()).toMatchObject({removed:0});
  expect(g.world.items.get(stray.serial)).toBe(stray);
  g.stop();
  const h = fixture(g.world, g.who);
  expect(h.api.spawner.groups.size).toBe(0);
  expect(h.station('britain')).toBeUndefined();
  h.open('honest-beggar');
  expect(h.text()).toContain('route is closed');
});

it('keeps following down Dugan’s steep entrance but never pursues across facets or layers', () => {
  const f = fixture();
  const s = stories.get('escort-to-dugan');
  f.seed.apply();
  f.start(s);
  const descent = {map:5,x:1098,y:1155,z:-42};
  const now = Date.now();
  f.stand({...descent,map:1});
  expect(f.follow(s,now)).toMatchObject({map:5,x:1098,y:1158,z:-33});
  f.stand(descent);
  f.who.nodeUOWorldLayer = 'private';
  expect(f.follow(s,now+500).y).toBe(1158);
  delete f.who.nodeUOWorldLayer;
  expect(f.follow(s,now+1000).y).toBe(1157);
  expect(f.follow(s,now+1500).y).toBe(1156);
});

it('owns two solo hunting groups and releases their templates on facet removal and reload', () => {
  const f = fixture();
  const registry = Object.assign(new Map(monsters), {
    register(def) { this.set(def.definitionId,def); },
    unregister(id) { return this.delete(id); },
  });
  f.api.monsters = registry;
  expect(f.seed.apply().failed).toBe(0);
  for (const kind of ['acid-elemental','blood-elemental']) {
    const group = f.api.spawner.groups.get(seedId+':'+kind);
    const echo = 'expedition-'+kind;
    expect(group.kinds[0].kind).toBe(echo);
    expect(registry.get(echo)).toMatchObject({tameable:false,loot:[],gold:[0,0]});
    expect(registry.get(kind)).toBe(monsters.get(kind));
  }
  f.seed.remove({facets:[5]});
  expect(registry.size).toBe(monsters.size+2);
  f.seed.remove({facets:[1]});
  expect(registry.size).toBe(monsters.size);
  expect(f.seed.apply().failed).toBe(0);
  f.stop();
  expect(registry.size).toBe(monsters.size);
});

it('plays all 52 restored stories and Dugan with native buttons, server kill hooks, escort AI and real reward hand-ins', () => {
  const f = fixture();
  expect(f.seed.apply().failed).toBe(0);
  expect(stories.size).toBe(53);
  for (const s of stories.values()) {
    expect(f.ctrl.has(s.id),s.id).toBe(true);
    expect(f.ctrl.locations(s.id)[0],s.id).toMatchObject({x:s.route[0].x,y:s.route[0].y});
    const def = mlQuests.getQuest(s.id);
    expect(def.unavailableReason,s.id).toBeFalsy();
    expect(def.rewards.length,s.id).toBeGreaterThan(0);
    f.start(s);
    const row = f.q(s.id);
    expect(row.story.owner,s.id).toBe(f.who.serial);
    if (s.hunt) {
      f.kill({kind:s.hunt.kind,controlled:true});
      f.kill({kind:'expedition-unknown'});
      expect(row.progress['slay:'+s.hunt.kind]).toBe(0);
      for (let n=0;n<12;n++) f.kill({kind:n%2 ? 'expedition-'+s.hunt.kind : s.hunt.kind});
      expect(row.progress['slay:'+s.hunt.kind]).toBe(12);
      expect(row.completed).toBe(false);
    }
    let guest;
    if (s.guest) guest = f.walk(s);
    f.stand(s.route[1]);
    f.open(s.id);
    if (s.role==='Escort') {
      f.press('Sign in together');
      expect(f.world.mobiles.has(guest.serial)).toBe(false);
    } else if (s.role==='Hunt') f.press('Submit field report');
    else if (s.role==='Courier') {
      expect(row.story.parcel).toMatchObject({type:s.cargo.type,amount:s.cargo.amount});
      f.press(s.recipient);
      expect(row.story.parcel).toBeUndefined();
    } else {
      for (const [,answers,right] of s.rounds) f.press(answers[right]);
      if (s.role==='Collection') {
        expect(row.completed).toBe(false);
        f.stand(s.route[2]); f.open(s.id); f.press('Donate exhibit');
        expect(row.story.donation).toBe(s.cargo.type);
      }
    }
    expect(f.ctrl.canClaim(f.who,s.id),s.id).toBe(true);
    const before = [...f.world.items.values()];
    const packet = f.packet('Claim reward');
    f.reply(packet);
    expect(row.turnedIn,s.id + ': ' + f.state.sendSystemMessage.mock.lastCall).toBe(true);
    for (const reward of def.rewards.filter(r=>r.type==='item')) {
      const rewards = [...f.world.items.values()].filter(i=>!before.includes(i));
      expect(rewards.some(i=>i.definitionId===reward.definitionId),s.id).toBe(true);
    }
    const size = f.world.items.size;
    f.reply(packet);
    f.send('mlquest turn '+s.id);
    expect(f.world.items.size).toBe(size);
    expect(f.ctrl.canClaim(f.who,s.id)).toBe(false);
  }
  const gold = [...f.world.items.values()].filter(i=>i.itemId===0xeed).reduce((sum,i)=>sum+i.amount,0);
  expect(gold).toBe(5*180 + 14*320 + 3*400 + 12*500);
});

it('rejects stale and remote assignments and restores both a sealed parcel and an escort from disk', () => {
  const f = fixture();
  f.seed.apply();
  const s = stories.get('heave-ho'), escort = stories.get('escort-to-minoc');
  f.stand(s.route[0]); f.use('minoc');
  expect(f.text()).toContain('Minoc dispatch');
  f.press(mlQuests.getQuest(s.id).title);
  const packet = f.packet('Accept assignment');
  f.stand(s.route[1]); f.reply(packet);
  expect(f.q(s.id)).toBeUndefined();
  f.start(s);
  f.start(escort);
  const guest = f.q(escort.id).story.guestSerial;
  f.stop();
  const restored = new World();
  restoreWorld(restored,JSON.parse(JSON.stringify(snapshotWorld(f.world))));
  const g = fixture(restored, restored.mobiles.get(f.who.serial));
  expect(g.q(s.id).story.parcel).toMatchObject({type:'CrateForSledge',amount:5});
  expect(g.q(escort.id).story.guestSerial).toBe(guest);
  g.stand(escort.route[1]); g.open(escort.id); g.press('Sign in together');
  expect(g.q(escort.id).completed).toBe(false);
  g.walk(escort);
  g.open(escort.id); g.press('Sign in together');
  expect(g.q(escort.id).completed).toBe(true);
  g.stand(s.route[1]); g.open(s.id); g.press('Harbour porter');
  expect(g.q(s.id).completed).toBe(false);
  const give = g.packet(s.recipient);
  g.stand(s.route[0]); g.reply(give);
  expect(g.q(s.id).completed).toBe(false);
  g.stand(s.route[1]); g.open(s.id);
  g.q(s.id).story.parcel.amount--;
  g.press(s.recipient);
  expect(g.q(s.id).completed).toBe(false);
  g.q(s.id).story.parcel.amount++;
  g.open(s.id); g.press(s.recipient);
  expect(g.q(s.id).completed).toBe(true);
});

it('keeps old completions unpaid, requires a new receipt and never overwrites a shard author', () => {
  const id = 'aemaeth-one', s = stories.get(id);
  const f = fixture(undefined,undefined,{id:'lost-and-found',title:'Local script',objectives:[{type:'talk',keyword:'hello'}]});
  expect(f.ctrl.has('lost-and-found')).toBe(false);
  f.seed.apply();
  const legacy = { id, completed:true, progress:{'deliver:basin':true} };
  f.who.mlQuests = [legacy];
  expect(mlQuests.turnIn(f.who,id)).toEqual([]);
  f.send('mlquest turn '+id);
  expect(legacy.turnedIn).toBeFalsy();
  f.stand(s.route[0]); f.open(id); f.press('Reissue assignment');
  expect(legacy.previousAssignment.progress).toEqual({'deliver:basin':true});
  expect(legacy.completed).toBe(false);
  f.stand(s.route[1]); f.open(id); f.press(s.recipient,'Claim reward');
  expect(legacy.turnedIn).toBe(true);
  f.stop();
  expect(mlQuests.getQuest('lost-and-found').title).toBe('Local script');
  expect(mlQuests.getQuest(id)).toBeNull();
});

it('requires a valid landing and disallows packet boat passage while busy or away from the dock', () => {
  const f = fixture();
  f.seed.apply();
  const board = () => f.use('britain');
  const sail = () => f.press("Packet boat to Nujel'm dispatch");
  f.stand(posts.get('britain')); board();
  f.state.heldItem = {};
  sail();
  expect(f.who.x).toBe(1491);
  delete f.state.heldItem;
  board(); f.who.x+=4; sail();
  expect(f.who.x).toBe(1495);
  f.stand(posts.get('britain')); board(); sail();
  expect(f.who.x).toBe(3763);
  f.use('nujelm'); f.press('Packet boat to Britain dispatch');
  expect(f.who.x).toBe(1491);
  for (const name of ['magincia', 'cove', 'serpents-hold']) {
    const port = posts.get(name);
    board(); f.press('Packet boat to ' + port.name);
    expect(f.who).toMatchObject({map:port.map,x:port.x,y:port.y,z:port.z});
    f.use(name); f.press('Packet boat to Britain dispatch');
    expect(f.who.x).toBe(1491);
  }
  const s = stories.get('escort-to-britain');
  f.start(s);
  const guest = f.q(s.id).story.guestSerial;
  board(); sail();
  expect(f.who.x).toBe(1491);
  f.send('mlquest abandon '+s.id);
  expect(f.world.mobiles.has(guest)).toBe(false);
});

it('guards the original escort and journal against bypass, but honours a real historical Dugan arrival', () => {
  const f = fixture();
  f.seed.apply();
  for (const id of stories.keys()) {
    expect(mlQuests.offer(f.who,id),id).toEqual({ok:false,reason:'visit-dispatch'});
  }
  const id = 'escort-to-dugan';
  f.start(stories.get(id));
  mlQuests.trackEscortArrive(f.who, 'npc-encampment', id);
  expect(f.q(id).completed).toBe(false);
  expect(mlQuests.turnIn(f.who,id)).toEqual([]);
  expect(playerQuestTrace(f.api,f.who).quests.at(-1)).toMatchObject({ready:false,reason:expect.stringContaining('[stories')});
  f.send('mlquest abandon '+id);
  const past = { id, completed:true, acceptedAt:100, completedAt:120, progress:{escort:true} };
  f.who.mlQuests = [past];
  expect(f.ctrl.canClaim(f.who,id)).toBe(false);
  past.escortSerial = 435;
  expect(f.ctrl.canClaim(f.who,id)).toBe(true);
  expect(playerQuestTrace(f.api,f.who).quests.at(-1).ready).toBe(true);
  f.send('mlquest turn '+id);
  expect(past.turnedIn).toBe(true);
});

it('fails closed on a replaced post, stale answers, layer mismatch, death and a lost guest', () => {
  const f = fixture();
  f.seed.apply();
  const s = stories.get('getting-even');
  f.start(s); f.stand(s.route[1]); f.open(s.id);
  const stale=f.packet('Five');
  f.seed.remove(); f.seed.apply();
  f.reply(stale);
  expect(f.q(s.id).story.round).toBe(0);
  f.open(s.id); f.press('Six');
  expect(f.q(s.id).story.round).toBe(0);
  const wrongLayer = f.packet('Five');
  f.who.nodeUOWorldLayer = 'private';
  f.reply(wrongLayer);
  expect(f.q(s.id).story.round).toBe(0);
  f.who.nodeUOWorldLayer = 'base';
  f.open(s.id); f.press('Five');
  expect(f.q(s.id).story.round).toBe(1);
  const fatal = f.packet('Four');
  f.who.ghost = true; f.reply(fatal);
  expect(f.q(s.id).story.round).toBe(1);
  f.who.ghost = false;
  const e = stories.get('escort-to-yew');
  f.start(e);
  const old = f.q(e.id).story.guestSerial;
  f.world.destroyMobile(old);
  f.open(e.id); f.press('Meet guest again');
  expect(f.q(e.id).story.guestSerial).not.toBe(old);
});
