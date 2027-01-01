import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { World } from '../src/world/world.js';
import { restoreWorld, snapshotWorld } from '../src/world/persistence.js';
import { createLivingWorld } from '../src/systems/living-world.js';
import { CommandRegistry } from '../src/net/commands.js';
import { buildHandlers, gumps } from '../src/net/handlers.js';
import { validateGumpDefinition } from '../src/net/gump-security.js';
import { buildGumpResponse } from '../../client/src/net/outgoing.js';
import prospect, { mineLayout } from '../../scripts/src/commands/system/prospect.js';
import orchard from '../../scripts/src/commands/system/orchard.js';
import convoy from '../../scripts/src/commands/system/convoy.js';

const reply = buildHandlers()[0xb1];
const base = { x: 1495, y: 1629, map: 1, z: 0 };
const vesper = { x: 2895, y: 676, map: 1, z: 0 };
const time = Date.UTC(2026, 11, 28, 1);
const cleanup = [];
let now;
beforeEach(() => {
  now = time;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
});
afterEach(() => {
  for (const fn of cleanup.splice(0)) fn();
  vi.restoreAllMocks();
});

function fixture(world = new World(), id) {
  const who = id ? world.mobiles.get(id) : world.createMobile({ ...base, name: 'Sage', hp: 100, str: 100 });
  who.isPlayer = true;
  const pack = id ? [...world.items.values()].find(x => x.parent === id && x.layer === 21) :
    world.createItem({ itemId: 0xe75, gumpId: 0x3c, layer: 21, parent: who.serial });
  const put = (itemId, amount = 5, extra = {}) => world.createItem({ itemId, amount,
    map: 1, z: 0, x: 48, y: 38, parent: pack.serial, ...extra });
  const features = {};
  const ctx = { nodeUOSettings: { value: { features } }, world };
  const state = who.client = { mobile: who, ctx, stage: 'inWorld', send: vi.fn(), sendSystemMessage: vi.fn() };
  const commands = new CommandRegistry();
  const life = createLivingWorld({ world, dayNight: { hourOfDay: () => 10 } });
  let spec;
  const api = { world, commands, systems: { livingWorld: life }, gumps: { send(peer, page, cb) {
    spec = page;
    const valid = validateGumpDefinition(spec);
    expect(valid.layout).toBeTruthy();
    return gumps.send(peer, page, cb);
  } } };
  const stop = [prospect, orchard, convoy].map(register => register(api));
  cleanup.push(...stop, () => life.dispose());
  const open = name => commands.dispatch(name, { sender: who, world, state });
  const words = () => spec.texts.join(' | ');
  const packet = prefix => {
    const pairs = [...spec.layout.matchAll(/\{ button \d+ \d+ 4005 4007 1 0 (\d+) \} \{ croppedtext \d+ \d+ \d+ \d+ \d+ (\d+) \}/g)];
    const pair = pairs.find(([, , i]) => spec.texts[+i].startsWith(prefix));
    expect(pair, prefix + ' missing in ' + words()).toBeDefined();
    return buildGumpResponse({ serverSerial: who.serial, gumpSerial: spec.gumpId, buttonId: +pair[1] });
  };
  const press = (...labels) => { for (const label of labels) reply(state, packet(label)); };
  const resume = () => {
    const copy = new World();
    restoreWorld(copy, JSON.parse(JSON.stringify(snapshotWorld(world))));
    return fixture(copy, who.serial);
  };
  const move = (offset, origin = base) => Object.assign(who, { ...origin, x: origin.x + offset });
  return { who, world, state, features, pack, put, open, press, packet, words, resume, move, life,
    get spec() { return spec; }, get book() { return who._annals; },
    merchant(at = base, type = 'blacksmith') {
      const npc = world.createMobile({ ...at, name: 'Orin' });
      npc.vendorKind = type;
      return npc;
    } };
}

// Search a route on the server-side model to verify solvability, then
// execute it through ordinary UO replies rather than editing the save.
function solve(gas, all = true) {
  const pending = [[0, 0, []]];
  const seen = new Set();
  for (const [at, bits, path] of pending) {
    if (at === 24 && (all ? bits === 7 : bits === 3 || bits === 5 || bits === 6)) return path;
    for (const [i, name] of [[at + 1,'East'], [at + 5,'South'], [at - 1,'West'], [at - 5,'North']]) {
      if (i < 0 || i > 24 || gas.includes(i) || Math.abs(i % 5 - at % 5) > 1) continue;
      const next = bits | ({ 4: 1, 12: 2, 20: 4 }[i] ?? 0);
      if (seen.has(i * 8 + next)) continue;
      seen.add(i * 8 + next);
      pending.push([i, next, [...path, name]]);
    }
  }
}

describe('District trails', () => {
  it.each(['prospect','orchard','convoy'])('registers a standard %s gump and closes stale replies', key => {
    const f = fixture();
    f.open(key);
    expect(f.spec.definitionId).toBe('server:ventures:' + key);
    expect(f.words()).toContain(key.toUpperCase());
    f.press('Districts','Back','Journal','Back','Rules','Back');
    expect(f.who._annals).toBeUndefined();
    const old = f.packet('Districts');
    f.features['adventure.' + key] = false;
    reply(f.state, old);
    expect(f.words()).not.toContain('Trammel plazas');
    f.open(key);
    expect(f.state.sendSystemMessage).toHaveBeenLastCalledWith('This district service is closed.');
    for (const [packet] of f.state.send.mock.calls) expect([0xb0,0xdd]).toContain(packet[0]);
  });

  it('rejects stale starts, avatars in other layers, hidden actors and death', () => {
    const f = fixture();
    f.open('prospect');
    const old = f.packet('Open survey');
    f.open('prospect');
    reply(f.state, old);
    expect(f.book).toBeUndefined();
    for (const patch of [{ nodeUOWorldLayer: 'secret' }, { nodeUOWorldLayer: 'base', hidden: true },
      { hidden: false, dead: true }]) {
      f.open('prospect');
      Object.assign(f.who, patch);
      f.press('Open survey');
      expect(f.book).toBeUndefined();
    }
  });
});

describe('Prospect', () => {
  it('offers a clean-air three-pocket path in all 233 generated shifts within 18 lamps', () => {
    for (let n = 0; n < 233; n++) {
      const gas = mineLayout(n);
      expect(new Set(gas).size).toBe(5);
      expect(solve(gas).length).toBeLessThanOrEqual(18);
    }
  });
  it('records a Blackout cast after a restart, locks the shift and reopens it after 30 minutes', () => {
    const f = fixture();
    f.open('prospect');
    f.press('Blackout survey');
    const path = solve(f.book.prospect.run.gas);
    f.press(...path.slice(0, 6));
    const g = f.resume();
    g.open('prospect');
    g.press(...path.slice(6), 'Take lift');
    expect(g.book.prospect).toMatchObject({ completed: 1, dust: 1 });
    expect(g.book.honours).toContain('Miner of Midnight');
    expect(g.words()).toContain('Seam resting');
    g.press('Collection');
    expect(g.words()).toContain('1 of 8');
    now += 1800000;
    g.open('prospect');
    g.press('Open survey');
    expect(g.book.prospect.run).toBeTruthy();
  });
  it('checks living position, carried tools, ore comparison, probe charges and retreat', () => {
    const f = fixture();
    f.who.skills = { 46: 550 };
    f.put(0xe86, 1, { script: 'pickaxe' });
    const ore = f.put(0x19b7, 2);
    f.open('prospect');
    f.press('Open survey');
    const run = f.book.prospect.run;
    expect(run).toMatchObject({ probes: 3, braces: 2 });
    f.press('Compare carried ore','Probe a tile','East');
    expect(ore.amount).toBe(2);
    expect(run.tested).toEqual([1]);
    expect(run.probes).toBe(3);
    f.move(9);
    f.press('East');
    expect(run.at).toBe(0);
    expect(f.words()).toContain('Return to Britain');
    f.move(0);
    f.press('Refresh','Leave survey','Leave without finds');
    expect(f.book.prospect.run).toBeUndefined();
  });
  it('ends an exhausted, repeated track without unlocking rewards', () => {
    const f = fixture();
    f.open('prospect');
    f.press('Open survey');
    for (let i = 0; i < 13; i++) f.press('East','West');
    expect(f.book.prospect.completed).toBe(0);
    expect(f.book.prospect.run).toBeUndefined();
    f.press('Journal');
    expect(f.words()).toContain('Lamp expired');
  });
});

function flower(f, kind = 'Moon pear', prune = true) {
  f.open('orchard');
  f.press('Plant a tree','Plant ' + kind);
  for (let turn = 0; turn < 2 && f.book.orchard.run.needed; turn++) {
    if (!f.book.orchard.run.flask) {
      f.move(7);
      f.press('Collect dew');
      f.move(0);
    }
    f.press('Water tree');
  }
  if (prune) f.press('Prune');
  else { now += 45_000; f.press('Refresh'); }
}
function remedy(f) {
  f.press(['Release ladybirds','Set a snail ring','Hang wind chimes'][f.book.orchard.run.pest]);
}

describe('Orchard', () => {
  it('ties dew to a real trip, blocks watering from afar and preserves growth on restart', () => {
    const f = fixture();
    f.open('orchard');
    f.press('Plant a tree','Plant Moon pear','Collect dew');
    expect(f.book.orchard.run.flask).toBeFalsy();
    f.move(8);
    f.press('Collect dew','Water tree');
    expect(f.book.orchard.run.needed).toBe(1);
    f.move(0);
    f.press('Water tree');
    expect(f.words()).toContain('Prune');
    const g = f.resume();
    now += 16000;
    g.open('orchard');
    g.press('Pollen / Moon');
    remedy(g);
    g.press('Pick 3');
    expect(g.book.orchard).toMatchObject({ completed: 1, fruit: 3, run: { round: 2 } });
    expect(g.world._livingWorld.orchards.Britain.flowers).toEqual([0]);
  });
  it('shares pollen between players, enables the hive and times out a stale yield', () => {
    const a = fixture(), b = fixture(a.world), c = fixture(a.world);
    flower(a,'Moon pear');
    a.press('Pollen / Moon');
    flower(b,'Ember apple');
    b.press('Pollen / Moon');
    flower(c,'Lantern fig',false);
    c.press('Pollen / Ember');
    remedy(c);
    expect(c.words()).toContain('Pick 6');
    now += 121000;
    c.press('Pick 6');
    expect(c.book.orchard.completed).toBe(0);
    c.press('Pick 5');
    expect(c.book.orchard.album['Ruby wick']).toBe(1);
    expect(c.world._livingWorld.orchards.Britain.visits).toBe(3);
    expect(c.world._livingWorld.news[0].text).toContain('All three');
  });
  it('uses a cutting and spends actual fruit for stamina and cheaper preserves', () => {
    const f = fixture();
    f.who.stam = 13;
    f.who.skills = { 14: 500 };
    f.open('orchard');
    f.press('Plant a tree','Plant Ember apple','Replace tree','Cut and uproot');
    flower(f,'Lantern fig');
    f.press('Cutting / Ember');
    remedy(f);
    f.press('Pick 4','Fruit press','Eat one','Boil 2');
    expect(f.who.stam).toBe(18);
    expect(f.book.orchard).toMatchObject({ fruit: 1, preserves: 1 });
    expect(f.book.orchard.cutting).toBeUndefined();
  });
  it('uses one dust charge against drought and checks pollen expiry at midnight UTC', () => {
    now += 3600000;
    const f = fixture();
    f.who._annals = { prospect: { dust: 1 } };
    f.open('orchard');
    f.press('Plant a tree','Plant Moon pear','Mulch');
    expect(f.book.prospect.dust).toBe(0);
    expect(f.book.orchard.run.needed).toBe(1);
    f.move(7);
    f.press('Collect dew');
    f.move(0);
    f.press('Water tree','Prune','Pollen / Moon');
    now = Date.UTC(2026, 11, 28, 23, 59, 55);
    const g = fixture(f.world);
    flower(g,'Ember apple');
    now += 7000;
    g.press('Pollen / Moon');
    expect(g.book.orchard.run.pollen).toBeUndefined();
    expect(g.words()).not.toContain('Pollen / Moon');
  });
});

const hazardNames = ['Split the load','Fold the awning','Lay a plank road','Raise the packs','Ask for the charter','Douse the lanterns'];
function sign(f, mode = 'Start standard', route = 'Local circuit') {
  f.merchant();
  const stack = f.put(0x1bf2, 10);
  f.open('convoy');
  f.press(route,'Sign / iron',route === 'Local circuit' ? 'Britain' : 'Vesper',mode);
  return stack;
}
function stamp(f, offset, origin, choice) {
  f.move(offset, origin);
  f.press('Stamp this post');
  f.press(choice ?? hazardNames[f.book.convoy.run.encounter]);
}

describe('Convoy', () => {
  it('accepts a donation only once through the market service after two real stops', () => {
    const f = fixture();
    const stack = sign(f,'Start express');
    f.press('Stamp this post');
    expect(f.book.convoy.run.posts).toHaveLength(0);
    stamp(f,13);
    f.move(18);
    f.press('Stamp this post');
    expect(f.book.convoy.run.posts).toHaveLength(1);
    stamp(f,-13);
    f.move(0);
    f.press('Refresh');
    const old = f.packet('Donate 5');
    reply(f.state, old); reply(f.state, old);
    expect(stack.amount).toBe(5);
    expect(f.book.convoy).toMatchObject({ completed: 1, best: 220 });
    expect(f.book.honours).toContain('Swift Freight');
    expect(f.life.town(f.who).markets[0].stock).toBe(70);
  });
  it('does not debit a stale quote, moved stack or a timed-out manifest', () => {
    const f = fixture();
    const stack = sign(f);
    stamp(f,13);
    stamp(f,-13);
    f.move(0);
    f.press('Refresh');
    const order = f.life.town(f.who).profile;
    f.life.deliver(f.who, order, now);
    f.press('Donate 5');
    expect(stack.amount).toBe(5);
    expect(f.book.convoy.completed).toBe(0);
    stack.amount = 4;
    f.press('Donate 5');
    expect(f.words()).toContain('Original cargo missing');
    stack.amount = 5;
    f.press('Refresh');
    now += 15 * 60000 - 1000;
    f.open('convoy');
    now += 2000;
    f.press('Donate 5');
    expect(stack.amount).toBe(5);
    expect(f.book.convoy.run).toBeUndefined();
  });
  it('preserves cross-town manifests through snapshots and accepts only the specified town', () => {
    const f = fixture();
    const stack = sign(f,'Start standard','Long haul');
    stamp(f,13);
    const g = f.resume();
    g.merchant(vesper);
    g.open('convoy');
    g.move(-13);
    g.press('Stamp this post');
    expect(g.book.convoy.run.posts).toHaveLength(1);
    stamp(g,13,vesper);
    g.move(0,vesper);
    g.press('Refresh','Donate 5');
    expect(g.world.items.get(stack.serial).amount).toBe(5);
    expect(g.book.convoy).toMatchObject({ chain: 1, ports: { Vesper: true } });
  });
  it('uses food and dust to repair trade risk and loses no items when seals break', () => {
    const f = fixture();
    f.who._annals = { prospect: { dust: 1 }, orchard: { preserves: 1 } };
    const stack = sign(f,'Start express');
    stamp(f,13,base,'Rush');
    f.move(-13);
    f.press('Stamp this post','Patch','Feed crew');
    expect(f.book.convoy.run.seals).toBe(2);
    expect(f.book.prospect.dust).toBe(0);
    expect(f.book.orchard.preserves).toBe(0);
    f.move(0);
    f.press('Withdraw','Release manifest');
    f.open('convoy');
    f.press('Local circuit','Sign / iron','Britain','Start express');
    stamp(f,13,base,'Rush');
    stamp(f,-13,base,'Rush');
    expect(f.book.convoy.run).toBeUndefined();
    expect(stack.amount).toBe(10);
  });
});
