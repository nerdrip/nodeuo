import { afterEach, describe, expect, it, vi } from 'vitest';
import { World } from '../src/world/world.js';
import { PartyRegistry } from '../src/party.js';
import { CommandRegistry } from '../src/net/commands.js';
import { buildHandlers, gumps } from '../src/net/handlers.js';
import { createScriptGameApi } from '../src/script-game-api.js';
import { buildGumpResponse } from '../../client/src/net/outgoing.js';
import crew from '../../scripts/src/commands/guild/crew.js';
import {
  bearing, contracts, createCrewDesk, kit, lots, polls, suggestedRole,
} from '../../scripts/src/commands/guild/crew-table.js';

const CREW = 0x43524557;
const respond = buildHandlers()[0xb1];
afterEach(() => vi.restoreAllMocks());

function setup(count = 2, rolls = []) {
  const world = new World();
  const party = new PartyRegistry(world);
  const commands = new CommandRegistry();
  const game = createScriptGameApi({ world });
  const features = { 'adventure.crew': true };
  const ctx = { world, partyRegistry: party, nodeUOSettings: { value: { features } } };
  const create = name => {
    const m = world.createMobile({ name, x: 100, y: 120, map: 1 });
    m.isPlayer = true;
    m.client = { mobile: m, ctx, stage: 'inWorld', send: vi.fn(), sendSystemMessage: vi.fn() };
    return m;
  };
  const [a, b, c] = ['Amber', 'Blue', 'Copper'].map(create);
  const join = actor => {
    party.invite(a.serial, actor.serial);
    party.accept(actor.serial, a.serial);
  };
  if (count > 1) join(b);
  if (count > 2) join(c);
  let time = 10_000;
  const advance = ms => { time += ms; };
  const api = { world, party, game, commands, gumps: {
    send(state, spec, cb) {
      state.spec = spec;
      return gumps.send(state, spec, cb);
    },
  } };
  const desk = createCrewDesk(api, { now: () => time, die: () => rolls.shift() });
  const see = m => desk.seat(m.client);
  const act = (m, op, value, view = see(m)) => desk.act(view, m.client, op, value);
  const course = (m, op, view) => act(m, 'course', op, view);
  const dive = (m, op, view) => act(m, 'game', op, view);
  return { api, world, features, a, b, c, party, join, advance, desk, see, act, course, dive };
}

function install(count) {
  const fixture = setup(count);
  const { api, world } = fixture;
  const dispose = crew(api);
  const show = (m, page = '') => api.commands.dispatch('crew ' + page, { sender: m, state: m.client, world });
  const words = m => m.client.spec.texts.join(' ');
  const packet = (m, label, textEntries = []) => {
    const { layout, texts } = m.client.spec;
    const controls = [...layout.matchAll(/\{ button \d+ \d+ 4005 4007 1 0 (\d+) \} \{ croppedtext \d+ \d+ \d+ 22 1153 (\d+) \}/g)];
    const choice = controls.find(([, , i]) => texts[+i] === label);
    expect(choice, label + ' missing on ' + words(m)).toBeDefined();
    return buildGumpResponse({ serverSerial: m.serial, gumpSerial: CREW, buttonId: +choice[1], textEntries });
  };
  const press = (m, label) => respond(m.client, packet(m, label));
  return { ...fixture, show, press, dispose, words, packet };
}

describe('crew desk / ordinary UO packets', () => {
  it('uses the player command and standard layouts on every page, without private features', () => {
    const { a, api, show, press, words, dispose, world, packet } = install(1);
    delete a.client.ctx.nodeUOSettings;
    expect(api.commands.commands.get('crew').access).toBe('Player');
    expect(show(a)).toBe(true);
    expect(words(a)).toContain('Solo');
    for (const page of ['muster', 'roles', 'kit', 'signals', 'vote', 'contract',
      'course', 'run', 'stars', 'dive', 'loot', 'purse', 'log']) {
      show(a, page);
      expect(words(a)).toContain('Crew   /');
      expect(a.client.activeGumps.size).toBe(1);
      press(a, 'Crew desk');
      expect(words(a)).toContain('The Lantern Crew');
    }
    for (const [bytes] of a.client.send.mock.calls) {
      expect([0xb0, 0xdd]).toContain(bytes[0]);
      expect(Buffer.from(bytes).readUInt32BE(7)).toBe(CREW);
    }
    expect(world.events.listenerCount('craft:completed')).toBe(1);
    const reply = packet(a, 'Play Pearl divers');
    dispose();
    expect(world.events.listenerCount('craft:completed')).toBe(0);
    expect(world.events.listenerCount('mobile:killed')).toBe(0);
    expect(api.commands.commands.has('crew')).toBe(false);
    respond(a.client, reply);
    expect(words(a)).toContain('The Lantern Crew');
  });

  it('accepts a new button and ignores the same 0xB1 on its replacement page', () => {
    const { a, show, packet, words, press } = install(1);
    show(a, 'course');
    const light = packet(a, 'Light lantern here');
    respond(a.client, light);
    a.x = 120;
    respond(a.client, light);
    expect(words(a)).not.toContain('2. Trammel');
    press(a, 'Light lantern here');
    expect(words(a)).toContain('2. Trammel');
    press(a, 'Reverse course');
    press(a, 'Go racing');
    press(a, 'Start my trial');
    a.x = 100;
    show(a, 'tag');
    expect(a.client.sendSystemMessage).toHaveBeenLastCalledWith(expect.stringContaining('finished'));
    show(a, 'log');
    expect(words(a)).toContain('Amber finished');
  });

  it('checks the live administrative switch on open, response and timed contributions', () => {
    const { a, b, world, features, words, show, press, packet } = install();
    show(a, 'contract');
    press(a, 'Night shift');
    press(a, 'Sign contract');
    const cancel = packet(a, 'Cancel contract');
    features['adventure.crew'] = false;
    respond(a.client, cancel);
    show(b);
    expect(b.client.spec).toBeUndefined();
    world.events.emit('craft:completed', { player: a, recipe: { id: 1 }, result: { ok: true } });
    features['adventure.crew'] = true;
    show(a, 'contract');
    expect(words(a)).toContain('0 of 3');
    for (const id of [1, 2, 3]) world.events.emit('craft:completed', {
      player: a, recipe: { id }, result: { ok: true },
    });
    show(b, 'contract');
    expect(words(b)).toContain('Completed in');
  });

  it('refreshes aid calls only for the current party and stops stale roster replies', () => {
    const { a, b, c, show, press, words, join } = install();
    show(a, 'signals');
    press(a, 'Help');
    expect(b.client.sendSystemMessage).toHaveBeenCalledOnce();
    expect(c.client.sendSystemMessage).not.toHaveBeenCalled();
    show(c, 'signals');
    expect(words(c)).toContain('No signals.');
    show(b, 'signals');
    press(b, 'Help / Amber');
    expect(words(b)).toContain('100, 120');
    join(c);
    press(b, 'Volunteer');
    expect(b.client.sendSystemMessage).toHaveBeenLastCalledWith(expect.stringContaining('Roster changed'));
    show(c, 'signals');
    expect(words(c)).toContain('No signals.');
  });
});

describe('crew desk / lantern racing', () => {
  function race(count = 2) {
    const f = setup(count);
    for (const x of [100, 120, 140]) {
      f.a.x = x;
      f.course(f.a, 'add');
    }
    f.a.x = 100;
    return f;
  }

  it('lets only captains light up to six spaced gates in the same realm', () => {
    const { a, b, course, see } = race();
    b.x = 160;
    course(b, 'add');
    a.x = 142;
    expect(course(a, 'add')).toContain('eight');
    a.map = 0;
    expect(course(a, 'add')).toContain('facet');
    a.map = 1;
    expect(see(a).route).toHaveLength(3);
    for (const x of [160, 180, 200, 220]) {
      a.x = x;
      course(a, 'add');
    }
    expect(see(a).route).toHaveLength(6);
    course(a, 'back');
    course(a, 'reverse');
    expect(see(b).route[0].x).toBe(180);
    expect(bearing(b, see(b).route[0])).toBe('20 tiles E');
  });

  it('validates each leg under concurrent trials and retains only a personal best', () => {
    const { a, b, advance, course, see } = race();
    course(a, 'trial');
    course(b, 'trial');
    const old = see(a);
    expect(course(a, 'reverse')).toContain('Stop');
    expect(course(a, 'tag')).toContain('Stand');
    a.x = 121;
    course(a, 'tag');
    a.x = 140;
    course(a, 'tag', old);
    expect(see(a).run.index).toBe(2);
    advance(3000);
    expect(course(a, 'tag')).toContain('3.0s');
    expect(see(b).run.index).toBe(1);
    a.x = 100;
    course(a, 'trial');
    advance(5000);
    a.x = 120;
    course(a, 'tag');
    a.x = 140;
    course(a, 'tag');
    expect(see(b).t.bests.get(a.serial)).toBe(3000);
    advance(600_000);
    expect(see(b).run).toBeUndefined();
    course(a, 'reverse');
    expect(see(a).t.bests.size).toBe(0);
  });

  it('rotates a relay baton by roster order and rejects dead or out-of-turn runners', () => {
    const { a, b, course, see } = race();
    course(a, 'relay');
    a.x = 120;
    expect(course(a, 'tag')).toContain('turn');
    b.x = 120;
    b.dead = true;
    expect(course(b, 'tag')).toContain('alive');
    b.dead = false;
    expect(course(b, 'tag')).toContain('Gate 2');
    a.x = 140;
    expect(course(a, 'tag')).toContain('Relay finished');
    expect(see(b).run).toBeUndefined();
    expect(see(a).t.bests.size).toBe(0);
  });

  it('requires all constellation posts to be occupied at the same time and rechecks every holder', () => {
    const { a, b, c, advance, course, see } = race(3);
    b.x = 120;
    c.x = 140;
    course(a, 'stars');
    const old = see(a);
    course(a, 'hold');
    advance(15_000);
    course(b, 'hold');
    expect(see(c).stars.holders.size).toBe(1);
    course(a, 'hold');
    a.x = 114;
    course(c, 'hold');
    expect(see(b).stars.holders.size).toBe(2);
    a.x = 100;
    b.ghost = true;
    course(a, 'hold');
    expect(see(c).stars.holders.has(b.serial)).toBe(false);
    b.ghost = false;
    expect(course(b, 'hold')).toContain('Constellation complete');
    expect(see(a).t.lines).toHaveLength(1);
    course(a, 'stars');
    course(a, 'hold', old);
    expect(see(c).stars.holders.size).toBe(0);
    advance(120_000);
    expect(see(a).stars).toBeNull();
  });

  it('enables a two-person ritual on a player-made course using only gumps', () => {
    const { a, b, show, press, words } = install();
    show(a, 'course');
    press(a, 'Light lantern here');
    a.x += 8;
    press(a, 'Light lantern here');
    press(a, 'Constellation');
    press(a, 'Begin constellation');
    show(b, 'stars');
    press(a, 'Light or renew');
    press(b, 'Light or renew');
    expect(words(b)).toContain('Constellation complete');
    press(a, 'Refresh');
    expect(words(a)).toContain('Constellation complete');
  });
});

describe('crew desk / a fair share', () => {
  it('locks choices, favours need over greed and draws a different ticket for every bidder', () => {
    const { a, b, c, act, see } = setup(3);
    act(a, 'lot', lots[1]);
    act(b, 'bid', 'Greed');
    act(b, 'bid', 'Need');
    act(c, 'bid', 'Greed');
    expect(see(b).lot.rolls).toBeUndefined();
    act(a, 'bid', 'Need');
    const { lot } = see(a);
    expect(lot.rolls[0]).toMatchObject({ bid: 'Need', id: a.serial });
    expect(lot.rolls[1].ticket).toBeGreaterThan(lot.rolls[2].ticket);
    expect(lot.result).toContain('Amber');
    expect(a.gold + b.gold + c.gold).toBe(0);
  });

  it('reveals only the final rolls, with non-respondents and passes removed', () => {
    let time = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => time);
    const { a, b, show, press, words } = install(3);
    show(a, 'loot');
    press(a, 'Weapon');
    press(a, 'Greed');
    show(b, 'loot');
    expect(words(b)).not.toContain('Amber');
    press(b, 'Pass');
    time += 60_000;
    press(b, 'Refresh');
    expect(words(b)).toContain('Amber / Greed');
    expect(words(b)).not.toContain('Copper');
    expect(words(b)).not.toContain('Blue');
  });

  it('calculates whole-coin shares from standard text entries without charging or disclosing gold', () => {
    const { a, b, show, packet, words } = install(3);
    show(a, 'purse');
    const quote = (amount, fee) => respond(a.client, packet(a, 'Calculate', [
      { id: 1, text: amount }, { id: 2, text: fee },
    ]));
    quote('100', '11');
    expect(words(a)).toContain('89 gp');
    expect(words(a)).toContain('29 gp');
    expect(words(a)).toContain('2 gp');
    for (const fee of ['-99', '40', '1e1', '1234567890']) {
      quote('20', fee);
      expect(words(a)).toContain('nine digits');
    }
    expect(a.gold).toBe(0);
    expect(b.client.sendSystemMessage).not.toHaveBeenCalled();
  });
});

describe('crew desk / Pearl divers', () => {
  it('banks half with a single team bell and wins together with no real currency', () => {
    const { a, b, dive, see } = setup(2, [5, 6, 6, 6, 6, 3]);
    dive(a, 'deal');
    dive(a, 'dive');
    expect(dive(a, 'bell')).toContain('Another');
    const old = see(a);
    dive(b, 'bell');
    dive(a, 'dive', old);
    expect(see(a).game).toMatchObject({ safe: 3, bag: 2, bell: false });
    dive(b, 'bell');
    dive(a, 'surface');
    expect(see(b).game.safe).toBe(5);
    for (let i = 0; i < 5; i++) dive(b, 'dive');
    expect(dive(b, 'surface')).toContain('Treasure raised');
    expect(a.gold + b.gold).toBe(0);
    expect(see(a).t.lines).toHaveLength(1);
  });

  it('handles a solo shipwreck, rematch and a stalled teammate', () => {
    const { a, b, see, join, advance, dive } = setup(1, [1, 2, 1, 4]);
    dive(a, 'deal');
    for (let i = 0; i < 3; i++) dive(a, 'dive');
    expect(see(a).game.result).toContain('Shipwreck');
    dive(a, 'deal');
    expect(see(a).game.eels).toBe(0);
    join(b);
    dive(a, 'deal');
    expect(dive(b, 'skip')).toContain('Wait');
    advance(30_000);
    dive(b, 'skip');
    dive(b, 'dive');
    expect(see(a).game).toMatchObject({ seat: 1, bag: 4 });
  });
});

describe('crew desk / preparation and consent', () => {
  it('suggests roles from real skills and inspects nested supplies privately without moving anything', () => {
    const { api, a, b, show, press, words, world } = install();
    a.skills = { 18: 790, 26: 68 };
    expect(suggestedRole(a)).toBe('Medic');
    expect(suggestedRole(b)).toBe('Open');
    const pack = world.createItem({ itemId: 0xe75, layer: 21, parent: a.serial, gumpId: 0x3c });
    const bag = world.createItem({ itemId: 0xe76, parent: pack.serial, gumpId: 0x3c });
    const aid = world.createItem({ itemId: 0xe21, amount: 12, parent: bag.serial });
    for (const itemId of [0xf7a, 0xf7b, 0xf84, 0xf85, 0xf86, 0xf88, 0xf8c, 0xf8d]) {
      world.createItem({ itemId, amount: itemId === 0xf88 ? 3 : 8, parent: pack.serial });
    }
    expect(kit(api, a)[3][1]).toBe(3);
    show(a, 'kit');
    expect(words(a)).toContain('12 / 10');
    expect(aid.parent).toBe(bag.serial);
    show(b, 'kit');
    expect(words(b)).not.toContain('12 / 10');
    show(a, 'roles');
    show(b, 'muster');
    expect(words(b)).not.toContain('Medic');
    press(a, 'Medic / vacant');
    press(b, 'Refresh');
    expect(words(b)).toContain('Medic');
  });

  it('requires a current unanimous roster before the captain can signal departure once', () => {
    const { a, b, act, advance, see } = setup();
    act(b, 'check');
    expect(see(b).check).toBeUndefined();
    act(a, 'check');
    const before = see(b);
    act(a, 'ready', 'Ready');
    act(b, 'ready', 'Need aid', before);
    expect(act(a, 'go')).toContain('Wait');
    act(b, 'ready', 'Ready');
    act(b, 'go');
    expect(see(b).check.sent).toBeUndefined();
    expect(act(a, 'go')).toContain('Move out');
    act(a, 'go');
    expect(see(b).t.lines).toHaveLength(1);
    advance(90_000);
    act(a, 'check');
    act(b, 'ready', 'Ready', before);
    expect(see(a).check.replies.size).toBe(0);
  });

  it('keeps preferences private, counts changed votes once and reports a tie on deadline', () => {
    let time = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => time);
    const { a, b, show, press, words } = install();
    show(a, 'vote');
    press(a, 'Next stop?');
    press(a, 'Hunt');
    press(a, 'Tavern');
    show(b, 'vote');
    expect(words(b)).toContain('Your pick: Undecided');
    expect(words(b)).not.toContain('Tavern 1');
    press(b, 'Hunt');
    time += 60_000;
    press(b, 'Refresh');
    expect(words(b)).toContain('Tie (1 each)');
    expect(words(b)).toContain('Tavern 1');
    press(a, 'Workshop');
    expect(words(a)).toContain('Workshop 0');
  });

  it('rejects stale ballots across sessions, reused leader IDs and an unchanged party after leave/rejoin', () => {
    const { a, b, c, party, join, act, advance, see } = setup(3);
    act(a, 'poll', polls[0]);
    const old = see(b);
    advance(60_000);
    expect(see(b).vote.result).toBe('No votes');
    act(a, 'poll', polls[0]);
    act(b, 'pick', 'Hunt', old);
    expect(see(a).vote.picks.size).toBe(0);
    party.leave(c.serial);
    join(c);
    expect(see(a).vote).toBeUndefined();
    act(a, 'role', 'Scout');
    party.leave(a.serial);
    join(b);
    expect(see(b).t.roles.size).toBe(0);
    act(b, 'role', 'Medic');
    advance(30 * 60_000);
    expect(see(a).t.roles.size).toBe(0);
  });
});

describe('crew desk / rescue and field work', () => {
  it('stores a stationary opt-in pin, handles volunteer handoff and validates the facet, layer and height', () => {
    const { a, b, c, act, see } = setup(3);
    a.dead = true;
    act(a, 'pin', 'Help');
    const original = see(a).pin;
    a.x += 400;
    expect(original.x).toBe(100);
    act(b, 'help', original);
    act(c, 'help', original);
    expect(see(a).pin.helper).toBe(b.serial);
    act(b, 'release', see(a).pin);
    act(c, 'help', see(a).pin);
    const joined = see(a).pin;
    c.map = 0;
    expect(bearing(c, joined)).toContain('facet');
    expect(act(c, 'help', joined)).toContain('Reach');
    c.map = 1;
    c.nodeUOWorldLayer = 'private';
    expect(act(c, 'help', joined)).toContain('Reach');
    c.nodeUOWorldLayer = 'base';
    c.z = 8;
    expect(act(c, 'help', joined)).toContain('Reach');
    c.z = 0;
    expect(act(c, 'help', joined)).toContain('reached');
    expect(a.dead).toBe(true);
    expect(see(b).t.pins.size).toBe(0);
  });

  it('respects muting, signal cooldowns, cancellation and three-minute expiry', () => {
    const { a, b, act, advance, see } = setup();
    act(b, 'mute');
    act(a, 'pin', 'Danger');
    act(a, 'pin', 'Help');
    expect(see(a).pin.label).toBe('Danger');
    expect(b.client.sendSystemMessage).not.toHaveBeenCalled();
    act(a, 'recall');
    act(b, 'mute');
    advance(10_000);
    act(a, 'pin', 'Supplies');
    expect(b.client.sendSystemMessage).toHaveBeenCalledOnce();
    advance(180_000);
    expect(see(b).t.pins.size).toBe(0);
  });

  it('counts unique successful recipes and eligible kills by volunteers or their pets only', () => {
    const { a, b, c, world, desk, act, see } = setup();
    act(a, 'offer', contracts[2]);
    act(a, 'enrol');
    const craft = (player, id, ok) => desk.craft({ player, recipe: { id }, result: { ok } });
    craft(a, 2, true);
    craft(a, 2, true);
    craft(a, 3, false);
    craft(b, 3, true);
    craft(c, 3, true);
    expect(see(a).contract.recipes.size).toBe(1);
    act(b, 'enrol');
    craft(b, 3, true);
    act(b, 'enrol');
    const monster = () => world.createMobile({ name: 'Ogre', notoriety: 5 });
    const foe = monster();
    for (const victim of [a, c, { ...monster(), controlled: true }, { ...monster(), summonedBy: c.serial },
      { ...monster(), vendorKind: 'baker' }, { ...monster(), notoriety: 1 }, foe, foe]) {
      desk.killed({ killer: a, victim });
    }
    desk.killed({ killer: b, victim: monster() });
    expect(see(b).contract.foes.size).toBe(1);
    desk.killed({ killer: { controlMaster: a.serial }, victim: monster() });
    desk.killed({ killer: a, victim: monster() });
    expect(see(b).contract.result).toContain('Completed');
    expect(see(a).t.lines).toHaveLength(1);
    expect(a.gold).toBe(0);
  });

  it('closes a challenge on deadline even without another player opening the panel', () => {
    const { a, act, advance, see, desk } = setup(1);
    act(a, 'offer', contracts[0]);
    act(a, 'enrol');
    const earlier = see(a);
    advance(600_000);
    desk.craft({ player: a, recipe: { id: 1 }, result: { ok: true } });
    expect(earlier.contract.result).toContain('Time ran out');
    expect(earlier.contract.recipes.size).toBe(0);
  });
});
