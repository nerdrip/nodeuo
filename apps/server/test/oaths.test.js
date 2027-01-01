import { describe, expect, it, vi } from 'vitest';
import { World } from '../src/world/world.js';
import { snapshotWorld, restoreWorld } from '../src/world/persistence.js';
import { CommandRegistry } from '../src/net/commands.js';
import { combat, syncMobileEquipmentIndex, buildHandlers, gumps } from '../src/net/handlers.js';
import { existsSync } from 'node:fs';
import { createScriptGameApi } from '../src/script-game-api.js';
import { buildGumpResponse, buildUnicodeSpeech } from '../../client/src/net/outgoing.js';
import * as corpse from '../src/corpse.js';

import register from '../../scripts/src/commands/combat/oaths.js';
import { createOaths, scorecard, trials } from '../../scripts/src/commands/combat/oaths-ledger.js';

// Turn combat and the extended healing rules are optional shard modules.
// Keep the Classic damage and care pipeline covered on a stock installation.
const turnsPath = new URL('../src/net/handlers/turns.js', import.meta.url);
const carePath = new URL('../../scripts/src/_healing.js', import.meta.url);
const { installTurnCombat } = existsSync(turnsPath) ? await import(turnsPath.href) : {};
const { restoreHealth } = existsSync(carePath) ? await import(carePath.href) : {};
const ID = 0x4f415448;
function setup({ turns = false, script = false } = {}) {
  let time = Date.now();
  const world = new World();
  world._corpse = corpse;
  const config = { features: { 'adventure.oaths': true }, encounters: {
    initiative: false, turnTime: false, escape: false,
  } };
  const ctx = { world, config: {}, nodeUOSettings: { value: config }, commands: new CommandRegistry() };
  const sim = { ...combat, rollHit: () => true, rollDamage: () => 101, awardSkill: vi.fn() };
  const battle = turns ? installTurnCombat(ctx, sim, () => time) : null;
  const spawn = name => world.createMobile({ name, x: 100, y: 120, hp: 100, hpMax: 100, flags: 0x40 });
  const player = name => {
    const m = spawn(name);
    m.isPlayer = true;
    m.accountName = name;
    m.client = { ctx, mobile: m, account: { accessLevel: 'Player' }, stage: 'inWorld', nodeUOJsonTransport: turns,
      supportsNodeUO: id => turns && id === 'combat.turns', nodeUOFeatures: new Map([['combat.turns', 1]]),
      sendNodeUOMessage: vi.fn(() => true), send: vi.fn(), sendSystemMessage: vi.fn() };
    return m;
  };
  const hero = player('Wren');
  const enemy = () => Object.assign(spawn('Orc'), { ai: 'aggressive', kind: 'orc', body: 17, notoriety: 5, x: 101 });
  const orc = enemy();
  const api = { ctx, world, commands: ctx.commands, events: world.events,
    game: createScriptGameApi({ world }), dayNight: { hourOfDay: () => 22 },
    gumps: { send(state, spec, cb) { state.spec = spec; return gumps.send(state, spec, cb); } } };
  const desk = createOaths(api, () => time);
  if (!script) for (const [name, handler] of Object.entries(desk.events)) world.events.on(name, handler);
  const dispose = script ? register(api) : () => desk.close();
  const swear = id => expect(desk.choose(hero, trials.find(t => t.id === id), scorecard(hero).revision)).toBe(true);
  const gear = (skill, level = 30) => {
    hero.skills[skill] = level;
    if (skill !== 44) {
      const item = world.createItem({ itemId: skill === 32 ? 0x13b2 : 0x13fe, layer: 1, parent: hero.serial });
      item.weapon = { skill, range: skill === 32 ? 8 : 1, minDamage: 10, maxDamage: 30 };
    }
    syncMobileEquipmentIndex(world, hero);
  };
  const hit = (n = 200, options = {}, attacker = hero, target = orc) =>
    combat.damage(world, target, n, { attacker, ...options });
  const hurt = () => hit(20, {}, orc, hero);
  const aid = m => {
    if (restoreHealth) return restoreHealth(world, hero, m, 'bandage', 10);
    const before = m.hp;
    m.hp = Math.min(m.hpMax, m.hp + 10);
    world.events.emit('care:resolved', { source: hero, target: m, kind: 'bandage', amount: m.hp - before });
  };
  const award = () => hero._annals?.oaths?.proofs;
  const pet = () => Object.assign(spawn('Cat'), { controlled: true, controlMaster: hero.serial });
  return { world, ctx, api, config, hero, orc, player, spawn, enemy, battle, sim, desk, dispose,
    swear, gear, hit, hurt, aid, award, pet, advance(ms) { time += ms; } };
}

describe('the twenty Salt Oaths', () => {
  const strike = { impact: {} };
  const fire = { damageType: 'fire' };
  const wins = {
    steel({ gear, hit }) { gear(41); hit(200, strike); },
    bow({ gear, hit, hero }) { gear(32); hero.x -= 5; hit(200, strike); },
    fist({ gear, hit }) { gear(44); hit(200, strike); },
    wall({ hero, world, hit, hurt }) {
      hero.skills[6] = 45;
      const shield = world.createItem({ itemId: 0x1b73, layer: 2, parent: hero.serial });
      shield.shield = true;
      syncMobileEquipmentIndex(world, hero);
      hurt();
      hit();
    },
    anchor({ hit }) { hit(10); hit(20); hit(); },
    orbit({ hit, hero }) { hit(10); hero.x += 2; hit(20); hero.y++; hit(); },
    close({ hit, hero }) { hero.x -= 4; hit(20); hero.x += 4; hit(); },
    clean({ hit }) { hit(20); hit(); },
    fire({ hit }) { hit(200, fire); },
    prism({ hit }) { hit(30, fire); hit(); },
    echo({ hit }) { hit(20, { statusTick: true }); hit(); },
    spark({ hit }) { hit(20, { impact: { critical: true } }); hit(); },
    study({ hit, world, hero, orc }) {
      hero.skills[2] = 50;
      world.events.emit('creature:studied', { actor: hero, target: orc, skill: 2 });
      hit();
    },
    pack({ hit, pet }) { hit(40); hit(100, {}, pet()); },
    summon({ hit, hero, spawn }) {
      hit(40);
      hit(100, {}, Object.assign(spawn('Spirit'), { summoned: true, summonedBy: hero.serial }));
    },
    care({ hit, pet, aid }) { hit(10); const p = pet(); p.hp = 80; aid(p); hit(); },
    heart({ hurt, aid, hit, hero }) { hurt(); aid(hero); hit(); },
    night({ hit }) { hit(); },
    titan({ hit, orc }) { orc.hp = orc.hpMax = 300; hit(350); },
    duet({ gear, hero, hit, world }) {
      gear(41); hit(30, strike); world.destroyItem(hero._weaponSerial);
      gear(32); hero.x -= 3; hit(200, strike);
    },
  };
  it.each(trials)('seals $id once from actual HP loss and a real death', trial => {
    const f = setup();
    f.swear(trial.id);
    wins[trial.id](f);
    expect(f.world.mobiles.has(f.orc.serial)).toBe(false);
    expect(f.award()[trial.id]).toMatchObject({ max: f.orc.hpMax, mode: 'Real time' });
    expect(f.award()[trial.id].damage).toBeLessThanOrEqual(f.orc.hpMax);
    expect(f.hero._annals.honours).toEqual(['Keeper of Salt']);
    expect(f.hero._annals.oaths.active).toBeNull();
    expect(f.hero._annals.epithet).toBeUndefined();
    expect(f.desk.choose(f.hero, trial, scorecard(f.hero).revision)).toBe(false);
    expect(f.hero.gold).toBe(0);
  });

  it.each(installTurnCombat ? [false, true] : [false])('uses actual weapon resolution and corpse ownership with turns=%s', turns => {
    const { world, hero, orc, sim, swear, gear, award, battle, advance } = setup({ turns });
    swear('steel');
    gear(41);
    // Stock combat uses its imported damage roller. Give the fixture a lethal
    // weapon in both engines so the assertion does not depend on a lucky roll.
    Object.assign(hero._weapon, { minDamage: 300, maxDamage: 300 });
    if (turns) {
      const pkt = Buffer.alloc(5);
      pkt[0] = 5;
      pkt.writeUInt32BE(orc.serial, 1);
      buildHandlers()[5](hero.client, pkt);
      advance(1200);
      battle.tick();
    } else {
      hero.client.combatant = orc.serial;
      sim.tick(world);
    }
    expect(award().steel).toMatchObject({ damage: 100, hits: 1, mode: turns ? 'Turns' : 'Real time' });
    const remains = [...world.items.values()].filter(item => item.itemId === 0x2006);
    expect(remains).toHaveLength(1);
    expect(remains[0]).toMatchObject({ lootOwnerSerial: hero.serial });
    if (!turns) expect(hero.client.sendNodeUOMessage).not.toHaveBeenCalled();
  });

  it.runIf(installTurnCombat)('carries a valid pre-battle observation into a turn encounter', () => {
    const { hero, world, orc, swear, award } = setup({ turns: true });
    swear('study');
    hero.skills[2] = 50;
    world.events.emit('creature:studied', { actor: hero, target: orc, skill: 2 });
    const pkt = Buffer.alloc(5);
    pkt[0] = 5;
    pkt.writeUInt32BE(orc.serial, 1);
    buildHandlers()[5](hero.client, pkt);
    expect(award().study).toMatchObject({ mode: 'Turns', hits: 1 });
  });

  it('grants each achievement only once across all five watches and all trials', () => {
    let book;
    for (const trial of trials) {
      const f = setup();
      f.hero._annals = book;
      f.swear(trial.id);
      wins[trial.id](f);
      book = JSON.parse(JSON.stringify(f.hero._annals));
      if (trial.id === 'heart') expect(book.honours).toEqual(['Keeper of Salt', 'Warden of Five Ways']);
    }
    expect(book.honours).toEqual(['Keeper of Salt', 'Warden of Five Ways', 'The Unbroken Bell']);
    expect(book.rows).toHaveLength(3);
    expect(Object.keys(book.oaths.proofs)).toHaveLength(20);
  });

  it('never counts a summon as a tamed companion or a pet-only kill as personal damage', () => {
    const { swear, hero, spawn, pet, enemy, hit, award } = setup();
    swear('pack');
    hit(25);
    hit(5, {}, pet());
    hit(100, {}, Object.assign(spawn('Spirit'), { summoned: true, summonedBy: hero.serial }));
    hit(150, {}, pet(), enemy());
    expect(award()).toEqual({});
  });

  it('validates the actual party position and restored HP when healing an ally', () => {
    const { hit, swear, hero, player, enemy, aid, award } = setup();
    const ally = player('Kit');
    swear('care');
    hit(10);
    ally.hp = 80;
    aid(ally);
    hero._party = ally._party = { members: [hero.serial, ally.serial] };
    ally.hp = 98;
    aid(ally);
    hit();
    expect(award()).toEqual({});
    const next = enemy();
    hit(20, {}, hero, next);
    ally.hp = 90;
    aid(ally);
    hit(200, {}, hero, next);
    expect(award().care).toMatchObject({ damage: 100 });
  });

  it('rejects a weak finish, unrelated victim, PvP, vendors, pets, arena and unavailable switch', () => {
    const { hero, orc, config, enemy, hit, swear, award, pet } = setup();
    swear('fire');
    orc.hp = 24;
    hit(25, fire);
    for (const flags of [{ isPlayer: true }, { vendorKind: 'baker' }, { _arenaMatchId: 1 },
      { summonedBy: hero.serial }, { notoriety: 1 }, { hpMax: 19, hp: 19 }]) {
      const target = Object.assign(enemy(), flags);
      hit(200, fire, hero, target);
    }
    hit(200, fire, hero, pet());
    config.features['adventure.oaths'] = false;
    hit(200, fire, hero, enemy());
    expect(award()).toEqual({});
    expect(hero._annals.oaths.active).toBe('fire');
  });

  it('distinguishes spell damage from a trained physical swing and checks the actual item', () => {
    const { hero, swear, hit, gear, enemy, world, award } = setup();
    swear('steel');
    gear(41, 29);
    hit(200, strike);
    hero.skills[41] = 100;
    hit(200, fire, hero, enemy());
    world.destroyItem(hero._weaponSerial);
    hit(200, strike, hero, enemy());
    expect(award()).toEqual({});
  });

  it('requires the same target, connection, oath and current fight for all evidence', () => {
    const { hero, orc, hit, enemy, advance, swear, award, desk } = setup();
    swear('prism');
    hit(20, fire);
    hit(200, {}, hero, enemy());
    expect(desk.last(hero)).toContain('Physical');
    advance(120_000);
    hit(200, {}, hero, orc);
    const other = enemy();
    hit(20, fire, hero, other);
    hero.client = { ...hero.client };
    hit(200, {}, hero, other);
    const third = enemy();
    hit(20, fire, hero, third);
    swear('steel');
    swear('prism');
    hit(200, {}, hero, third);
    expect(award()).toEqual({});
  });

  it('does not count a broken clean streak or a stale wound as healing', () => {
    const { swear, hurt, hit, hero, aid, enemy, award } = setup();
    swear('clean');
    hit(30);
    hurt();
    hit();
    swear('heart');
    aid(hero);
    hit(200, {}, hero, enemy());
    expect(award()).toEqual({});
  });

  it('retains the selection, proof and previously earned titles through a world save', () => {
    const { hero, world, swear, hit, award } = setup();
    hero._annals = { honours: ['Old title'], epithet: 'Old title', rows: [] };
    swear('fire');
    hit(200, fire);
    swear('bow');
    const copy = new World();
    restoreWorld(copy, JSON.parse(JSON.stringify(snapshotWorld(world))));
    expect(copy.mobiles.get(hero.serial)._annals).toMatchObject({
      honours: ['Old title', 'Keeper of Salt'], epithet: 'Old title', oaths: { active: 'bow', proofs: award() },
    });
  });

  it('uses the ordinary UO command and replies with stale, disabled and replay protection', () => {
    const { hero, config, dispose, world, hit } = setup({ script: true });
    const handlers = buildHandlers();
    const state = hero.client;
    const send = () => handlers[0xad](state, buildUnicodeSpeech('[oaths'));
    const packet = n => buildGumpResponse({
      serverSerial: hero.serial, gumpSerial: ID, buttonId: [...state.activeGumps.get(ID).buttons][n + 1],
    });
    const press = n => handlers[0xb1](state, packet(n));
    send();
    expect(state.spec.texts[0]).toBe('OATHS   /   FIVE WATCHES');
    press(2);
    press(0);
    expect(state.spec.texts[1]).toBe('Fire in the rain');
    const old = packet(0);
    config.features['adventure.oaths'] = false;
    handlers[0xb1](state, old);
    expect(scorecard(hero).trial).toBeUndefined();
    config.features['adventure.oaths'] = true;
    send(); press(2); press(0); press(0);
    handlers[0xb1](state, old);
    expect(scorecard(hero).trial.id).toBe('fire');
    press(5);
    expect(state.spec.texts).toContain('Release oath');
    hit(200, fire);
    press(0);
    expect(scorecard(hero).total).toBe(1);
    expect(state.sendSystemMessage).toHaveBeenLastCalledWith(expect.stringContaining('book changed'));
    expect(state.sendNodeUOMessage).not.toHaveBeenCalled();
    dispose();
    expect(world.events.listenerCount('care:resolved')).toBe(0);
  });
});
