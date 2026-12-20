import { afterEach, describe, expect, it, vi } from 'vitest';
import * as protocol from '@uo/protocol';
import { World } from '../src/world/world.js';
import { restoreWorld, snapshotWorld } from '../src/world/persistence.js';
import { createItem, destroyItem, setItemParent } from '../src/world/items.js';
import { registerTemplate, spawn, unregisterTemplate, useItem } from '../src/world/templates.js';
import { dispatchItemEvent, dispatchTileWalkEvents, registerItemScript, unregisterItemScript } from '../src/world/item-scripts.js';
import { effectiveSkill, effectiveStat } from '../src/combat-formulas.js';
import { maxWeight } from '../src/world/weight.js';
import { CommandRegistry } from '../src/net/commands.js';
import { buildHandlers, combat } from '../src/net/handlers.js';
import { Stage } from '../src/net/net-state.js';
import registerCommand from '../../scripts/src/commands/item.js';
import registerHiding from '../../scripts/src/skills/hide.js';
import { magerySkill } from '../../scripts/src/spells/_helpers.js';

const point = { map: 1, x: 138, y: 112, z: 0 };
const id = 'test-studio-charm';
const script = 'test-studio-script';
const shirt = { definitionId: id, artId: 0x1517, equipLayer: 5 };
const bonuses = {
  statBonuses: { str: 10, dex: -2, int: 9 },
  skillBonuses: [{ skill: 26, value: 5.2 }, { skill: 58, value: 7 }],
};
const message = text => ({ type: 'message', text });

afterEach(() => {
  unregisterTemplate(id);
  unregisterItemScript(script);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function fixture(settings, extra = {}) {
  registerTemplate({ ...shirt, itemStudio: settings, ...extra });
  const world = new World();
  world._combat = combat;
  const mob = world.createMobile({ ...point, skills: { 26: 45 }, hp: 23, mana: 11, stam: 19 });
  mob.isPlayer = true;
  const pack = createItem(world, { ...point, itemId: 0x0e75, gumpId: 0x3c, parent: mob.serial, layer: 21 });
  const item = spawn(world, id, { ...point, parent: pack.serial });
  const handlers = buildHandlers();
  const commands = new CommandRegistry();
  registerCommand({ world, commands, itemScripts: { dispatch: dispatchItemEvent } });
  const sent = [];
  const state = {
    stage: Stage.InWorld, mobile: mob, openContainers: new Set(), heldItem: null,
    ctx: { world, handlers, config: {}, commands }, account: { accessLevel: 'Player' },
    send: packet => sent.push(Buffer.from(packet)), sendSystemMessage: vi.fn(),
  };
  mob.client = state;
  function packet(op, serial, size) {
    const raw = Buffer.alloc(size);
    raw[0] = op;
    raw.writeUInt32BE(serial, 1);
    return raw;
  }
  function lift(piece) {
    const raw = packet(7, piece.serial, 7);
    raw.writeUInt16BE(1, 5);
    handlers[7](state, raw);
  }
  function equip(piece) {
    lift(piece);
    const raw = packet(0x13, piece.serial, 10);
    raw[5] = 5;
    raw.writeUInt32BE(mob.serial, 6);
    handlers[0x13](state, raw);
  }
  return {
    world, mob, pack, item, state, sent, handlers, lift, equip,
    command: word => commands.dispatch('item ' + word, { sender: mob, world, state }),
    use: piece => handlers[6](state, packet(6, piece.serial, 5)),
  };
}

describe('Item Studio runtime', () => {
  it('frees both hands for an explicit two-handed item, in either equip order', () => {
    const { world, mob, pack, item, equip } = fixture({}, { studioDefinition:true, twoHanded:true, equipLayer:1 });
    const shield = createItem(world, {...point, itemId:0x1b72, parent:mob.serial, layer:2, shield:true, equipLayer:2});
    equip(item);
    expect(item.layer).toBe(1);
    expect(shield.parent).toBe(pack.serial);
    equip(shield);
    expect(item.parent).toBe(pack.serial);
    expect(shield.layer).toBe(2);
  });

  it('keeps an inventory-only studio item in the pack even with clothing art or a stale equip layer', () => {
    const { pack, item, state, handlers, equip, command } = fixture({
      command: 'rune', effects: { onCommand: [message('activated')] },
    }, { studioDefinition: true, equipLayer: undefined });
    expect(item.itemId).toBe(shirt.artId);
    equip(item); // Client-supplied layer 5
    expect(item.parent).toBe(pack.serial);
    expect(state.heldItem).toBeNull();
    expect(state.sendSystemMessage).toHaveBeenCalledWith('That item cannot be equipped.');
    item.equipLayer = 5;
    const packet = Buffer.from([0xec, 0, 8, 1, 0, 0, 0, 0]);
    packet.writeUInt32BE(item.serial, 4);
    handlers[0xec](state, packet);
    expect(item.parent).toBe(pack.serial);
    command('rune');
    expect(state.sendSystemMessage).toHaveBeenLastCalledWith('activated');
  });

  it('lets a legacy reward acquire its native script on the first double click', () => {
    const { world, mob, pack, use } = fixture({});
    const reward = createItem(world, {
      ...point, parent: pack.serial, itemId: 0x14f0, name: 'a power hour scroll',
    });
    const onUse = vi.fn(() => true);
    registerItemScript({ name: 'power-hour-scroll', onUse });
    try {
      use(reward);
      expect(onUse).toHaveBeenCalledExactlyOnceWith(world, reward, mob);
    } finally {
      unregisterItemScript('power-hour-scroll');
    }
  });

  it('applies exactly one bonus per worn piece, updates status, and removes it on lift or swap', () => {
    const { world, mob, pack, item, state, sent, lift, equip } = fixture({
      ...bonuses, effects: { onEquip: [message('worn')], onUnequip: [message('removed')] },
    });
    const plain = createItem(world, { ...point, itemId: shirt.artId, parent: pack.serial, equipLayer: 5 });
    expect(effectiveStat(mob, 'str')).toBe(50);
    expect(effectiveSkill(mob, 26)).toBe(45);
    equip(item);
    expect(effectiveStat(mob, 'str')).toBe(60);
    expect(maxWeight(mob)).toBe(310);
    expect(effectiveSkill(mob, 26)).toBe(50.2);
    expect(effectiveSkill(mob, 58)).toBe(7);
    const status = sent.find(p => p[0] === 0x11);
    expect([44, 46, 48].map(offset => status.readUInt16BE(offset))).toEqual([60, 48, 59]);
    const skill = sent.find(p => p[0] === 0x3a && p.readUInt16BE(4) === 25);
    expect([skill.readUInt16BE(6), skill.readUInt16BE(8)]).toEqual([502, 450]);
    equip(plain);
    expect(item.parent).toBe(pack.serial);
    expect(effectiveStat(mob, 'str')).toBe(50);
    expect(effectiveSkill(mob, 58)).toBe(0);
    equip(item);
    lift(item);
    expect(effectiveStat(mob, 'str')).toBe(50);
    expect(state.sendSystemMessage.mock.calls.map(([text]) => text)).toEqual(['worn', 'removed', 'worn', 'removed']);
    expect(mob).toMatchObject({ str: 50, dex: 50, int: 50, skills: { 26: 45 } });
  });

  it.each([false, true])('shares equipment effects with macros and ignores repeated or foreign serials (extended %s)', extended => {
    const { world, mob, pack, item, state, handlers } = fixture({
      ...bonuses, effects: { onEquip: [message('in')], onUnequip: [message('out')] },
    });
    const equip = serial => {
      const req = extended ? Buffer.from([0xbf, 0, 10, 0, 0x2e, 1, 0, 0, 0, 0]) : Buffer.from([0xec, 0, 8, 1, 0, 0, 0, 0]);
      req.writeUInt32BE(serial, req.length - 4);
      handlers[req[0]](state, req);
    };
    const other = world.createMobile(point);
    const foreign = spawn(world, id, { ...point, parent: other.serial, layer: 5 });
    equip(foreign.serial);
    expect(foreign.parent).toBe(other.serial);
    equip(item.serial);
    equip(item.serial);
    expect(effectiveStat(mob, 'str')).toBe(60);
    const remove = extended ? Buffer.from([0xbf, 0, 7, 0, 0x2f, 1, 5]) : Buffer.from([0xed, 0, 5, 1, 5]);
    handlers[remove[0]](state, remove);
    handlers[remove[0]](state, remove);
    expect(effectiveStat(mob, 'str')).toBe(50);
    expect(item.parent).toBe(pack.serial);
    expect(state.sendSystemMessage.mock.calls).toEqual([['in'], ['out']]);
  });

  it('restores bonuses on reconnect without replaying consumable effects or saving modified stats', () => {
    const { world, mob, item, equip } = fixture({ ...bonuses, effects: { onEquip: [{ type: 'heal', value: 5 }] } });
    mob.accountName = 'player';
    equip(item);
    const saved = JSON.stringify(snapshotWorld(world));
    expect(saved).not.toContain('itemStudio');
    const fresh = new World();
    restoreWorld(fresh, JSON.parse(saved));
    const player = fresh.mobiles.get(mob.serial);
    const state = {
      stage: Stage.CharList, accountName: 'player', account: { username: 'player', mobileSerial: player.serial },
      ctx: { world: fresh, config: { characterSlots: 1 }, accounts: { saveSync: vi.fn() } },
      send: vi.fn(), sendItem: vi.fn(), close: vi.fn(),
    };
    const select = Buffer.alloc(73);
    select[0] = 0x5d;
    buildHandlers()[0x5d](state, select);
    expect(state.stage).toBe(Stage.InWorld);
    expect(state.mobile).toBe(player);
    const status = state.send.mock.calls.find(([p]) => p[0] === 0x11);
    expect(Buffer.from(status[0]).readUInt16BE(44)).toBe(60);
    expect(player).toMatchObject({ hp: 28, str: 50, skills: { 26: 45 } });
    expect(effectiveStat(player, 'str')).toBe(60);
    expect(effectiveSkill(player, 26)).toBe(50.2);
    registerTemplate({ ...shirt, itemStudio: { statBonuses: { str: 4 } } });
    expect(effectiveStat(player, 'str')).toBe(54);
    expect(effectiveSkill(player, 26)).toBe(45);
    unregisterTemplate(id);
    expect(effectiveStat(player, 'str')).toBe(50);
  });

  it('computes a skill gain from the trained value and sends both skill fields in tenths', () => {
    const { mob, item, handlers, state, sent, equip } = fixture(bonuses);
    equip(item);
    expect(combat.awardSkill(mob, 26, 45, () => 0)).toBe(46);
    expect(mob.skills[26]).toBe(46);
    expect(effectiveSkill(mob, 26)).toBe(51.2);
    const last = sent.filter(p => p[0] === 0x3a).at(-1);
    expect([last.readUInt16BE(6), last.readUInt16BE(8)]).toEqual([512, 460]);
    const query = Buffer.from([0x34, 0, 0, 0, 0, 5, 0, 0, 0, 0]);
    query.writeUInt32BE(mob.serial, 6);
    handlers[0x34](state, query);
    const snapshot = sent.at(-1);
    const offset = 4 + 25 * 9;
    expect([0, 2, 4].map(pos => snapshot.readUInt16BE(offset + pos))).toEqual([26, 512, 460]);
  });

  it('uses the parent index for spawned gear and immediately loses bonuses on destruction or transfer', () => {
    const { world, mob, pack } = fixture(bonuses);
    const one = spawn(world, id, { ...point, parent: mob.serial, layer: 5 });
    const two = spawn(world, id, { ...point, parent: mob.serial, layer: 13 });
    const scan = vi.spyOn(world.items, 'values');
    const lookup = vi.spyOn(world.items, 'get');
    expect(effectiveSkill(mob, 31)).toBe(0);
    expect(lookup).not.toHaveBeenCalled();
    expect(effectiveStat(mob, 'str')).toBe(70);
    expect(effectiveSkill(mob, 26)).toBe(55.4);
    expect(scan).not.toHaveBeenCalled();
    setItemParent(world, one, pack.serial);
    expect(effectiveStat(mob, 'str')).toBe(60);
    destroyItem(world, two.serial);
    expect(effectiveStat(mob, 'str')).toBe(50);
  });

  it('uses worn bonuses for actual skill checks and keeps trained skill values intact', () => {
    const { world, mob, state, item, equip } = fixture({
      skillBonuses: [{ skill: 22, value: 80 }, { skill: 26, value: -7.5 }],
    });
    const commands = state.ctx.commands;
    registerHiding({ commands, world, protocol });
    vi.spyOn(Math, 'random').mockReturnValue(0.7);
    commands.dispatch('hide', { state, sender: mob, world });
    expect(mob.hidden).toBeFalsy();
    equip(item);
    commands.dispatch('hide', { state, sender: mob, world });
    expect(mob.hidden).toBe(true);
    expect(magerySkill(mob)).toBe(37.5);
    expect(mob.skills).toEqual({ 26: 45 });
  });

  it('removes worn bonuses and fires onUnequip when gear breaks', () => {
    const { world, mob, state, item, equip } = fixture({
      ...bonuses, effects: { onUnequip: [message('broken')] },
    });
    equip(item);
    item.durability = 1;
    vi.spyOn(Math, 'random').mockReturnValue(0);
    combat._decayDurability(world, mob, mob);
    expect(world.items.has(item.serial)).toBe(false);
    expect(effectiveStat(mob, 'str')).toBe(50);
    expect(effectiveSkill(mob, 26)).toBe(45);
    expect(state.sendSystemMessage).toHaveBeenCalledWith('broken');
  });

  it('stops effects at a lethal hit and leaves a corpse item out of the cursor', () => {
    const { world, mob, state, pack, item, equip } = fixture({
      effects: { onUnequip: [{ type: 'damage', value: 100 }, { type: 'heal', value: 99 }] },
    });
    const plain = createItem(world, { ...point, itemId: shirt.artId, parent: pack.serial, equipLayer: 5 });
    const corpse = createItem(world, { ...point, itemId: 0x2006 });
    world._corpse = { killMobile: vi.fn(() => {
      mob.ghost = true;
      setItemParent(world, plain, corpse.serial);
    }) };
    equip(item);
    equip(plain);
    expect(world._corpse.killMobile).toHaveBeenCalledTimes(1);
    expect(mob.hp).toBe(0);
    expect(state.heldItem).toBeNull();
    expect(plain.parent).toBe(corpse.serial);
  });

  it('only activates one owned item, including nested bags, and never treats commands as scripts', () => {
    const { world, mob, pack, item, state, command, use } = fixture({
      command: 'rune-a', effects: { onCommand: [message('fired')], onUse: [message('used')] },
    });
    const bag = createItem(world, { ...point, itemId: 0x0e76, gumpId: 0x3c, parent: pack.serial });
    setItemParent(world, item, bag.serial);
    const other = world.createMobile(point);
    const copy = spawn(world, id, { ...point, parent: mob.serial, layer: 5 });
    command('RuNe-A');
    expect(state.sendSystemMessage).toHaveBeenCalledTimes(1);
    setItemParent(world, copy, other.serial);
    command('rune-a');
    const bank = createItem(world, { ...point, itemId: 0x9ab, parent: mob.serial, layer: 29, gumpId: 0x3d });
    setItemParent(world, bag, bank.serial);
    command('rune-a');
    command('rune-a [reload');
    use(copy);
    use(item);
    setItemParent(world, item, null);
    command('rune-a');
    item.x += 8;
    use(item);
    expect(state.sendSystemMessage.mock.calls.filter(([text]) => text === 'fired')).toHaveLength(2);
    expect(state.sendSystemMessage).not.toHaveBeenCalledWith('used');
  });

  it('shares cooldown across copies and command/use, while preserving both native hooks exactly once', () => {
    vi.useFakeTimers();
    const native = vi.fn(() => false), template = vi.fn();
    registerItemScript({ name: script, onUse: native });
    const { world, pack, item, mob, command, use } = fixture({
      cooldownMs: 1200, command: 'pulse',
      effects: { onCommand: [{ type: 'heal', value: 9 }], onUse: [{ type: 'heal', value: 4 }] },
    }, { script, onUse: template });
    const second = spawn(world, id, { ...point, parent: pack.serial });
    use(item);
    expect(mob.hp).toBe(27);
    expect(native).toHaveBeenCalledTimes(1);
    expect(template).toHaveBeenCalledTimes(1);
    command('pulse');
    expect(mob.hp).toBe(27);
    vi.advanceTimersByTime(1200);
    command('pulse');
    expect(mob.hp).toBe(36);
    useItem(world, second, mob);
    expect(mob.hp).toBe(36);
    expect(native).toHaveBeenCalledTimes(2);
    expect(template).toHaveBeenCalledTimes(2);
  });

  it('dispatches both floor triggers through sector and legacy tile queries, excluding items in packs', () => {
    const { world, mob, state } = fixture({
      cooldownMs: 1000, effects: { onWalkOn: [message('in')], onWalkOff: [message('out')] },
    });
    const tile = spawn(world, id, point);
    const before = { ...point, x: point.x - 1 };
    dispatchTileWalkEvents(world, mob, before, { ...point, z: 20 });
    expect(state.sendSystemMessage).not.toHaveBeenCalled();
    dispatchTileWalkEvents(world, mob, before, point);
    dispatchTileWalkEvents(world, mob, point, before);
    expect(state.sendSystemMessage.mock.calls).toEqual([['in'], ['out']]);
    const other = world.createMobile(point);
    other.client = { sendSystemMessage: vi.fn() };
    const legacy = { items: new Map([[tile.serial, tile]]) };
    dispatchTileWalkEvents(legacy, other, before, point);
    dispatchTileWalkEvents(legacy, other, point, before);
    expect(other.client.sendSystemMessage.mock.calls).toEqual([['in'], ['out']]);
  });

  it('uses combat shields, caps resource gains, and broadcasts only nearby sounds and graphics', () => {
    const { world, mob, use, item, sent } = fixture({
      effects: { onUse: [
        { type: 'heal', value: 1000 }, { type: 'stamina', value: 99 }, { type: 'mana', value: 10 },
        { type: 'sound', value: 44 }, { type: 'effect', value: 0x375a }, { type: 'damage', value: 15 },
      ] },
    });
    const near = world.createMobile(point), far = world.createMobile({ ...point, map: 0 });
    near.client = { send: vi.fn() };
    far.client = { send: vi.fn() };
    mob._attuneUntil = Date.now() + 5000;
    mob._attuneAbsorb = 8;
    use(item);
    expect(mob).toMatchObject({ hp: 43, stam: 50, mana: 21, _attuneAbsorb: 0 });
    expect(sent.map(p => p[0])).toEqual(expect.arrayContaining([0xa1, 0xa2, 0xa3, 0x54, 0x70]));
    expect(near.client.send.mock.calls.map(([p]) => p[0])).toEqual(expect.arrayContaining([0x54, 0x70]));
    expect(far.client.send).not.toHaveBeenCalled();
  });
});
