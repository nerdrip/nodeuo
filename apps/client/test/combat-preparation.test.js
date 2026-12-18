// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assets } from '../src/assets/asset-manager.js';
import { bus } from '../src/core/event-bus.js';
import { NetClient } from '../src/net/net-client.js';
import { buildAttackReq } from '../src/net/outgoing.js';
import { CombatPreparation } from '../src/renderer/combat-preparation.js';
import { clientPerformanceGovernor } from '../src/shared/runtime-governor.js';
import { acceptCombatCues } from '../src/world/combat-cues.js';
import { world } from '../src/world/world.js';

let prep, me, them, warm, previous, sprites;
function actor(serial, body, x) {
  return Object.assign(world.ensureMobile(serial), { body, map: 1, x, y: 1, direction: 4, hp: 100 });
}
function war(value) {
  me.warMode = value;
  bus.emit('player:warmode', { warMode: value });
}
const poses = () => warm.mock.calls.map(args => args.slice(0, 4));

beforeEach(() => {
  previous = {
    art: assets.mobileRevision, pack: assets.graphicsVersion, bank: assets._classicCombat,
    player: world.player, mobiles: world.mobiles, cues: world.combatTelegraphs, level: clientPerformanceGovernor.level,
  };
  assets.graphicsVersion = 'classic';
  assets._classicCombat = new Map([[9, {}]]);
  world.mobiles = new Map();
  world.combatTelegraphs = [];
  world.player = me = actor(0x121, 400, 10);
  them = actor(0x123456, 401, 11);
  sprites = new Map();
  prep = new CombatPreparation(sprites);
  vi.spyOn(assets, 'mobileDefinitionArtBody').mockImplementation(body => body);
  vi.spyOn(assets, 'isMobileBodyMetadataReady').mockReturnValue(true);
  vi.spyOn(assets, 'resolveEquipAnim').mockImplementation((body, itemId) => ({ animBody: itemId }));
  warm = vi.spyOn(assets, 'prepareClassicCombat').mockResolvedValue(true);
});
afterEach(() => {
  prep.destroy();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  clientPerformanceGovernor.level = previous.level;
  assets.mobileRevision = previous.art;
  assets.graphicsVersion = previous.pack;
  assets._classicCombat = previous.bank;
  world.mobiles = previous.mobiles;
  world.player = previous.player;
  world.combatTelegraphs = previous.cues;
});

describe('Classic combat prediction', () => {
  it('prepares just the swing and recoil for the wearer and uncovered layers once per outfit', async () => {
    me.equipment = new Map([[13, { itemId: 527 }], [3, { itemId: 530 }], [21, { itemId: 700 }]]);
    sprites.set(me.serial, { _equipRevision: 0, _coveredLayers: 1 << 3 });
    war(true);
    war(true);
    prep.observe(me);
    await Promise.resolve();
    expect(poses()).toEqual([[400, 9, 1, false], [527, 9, 1, 400], [400, 20, 1, false], [527, 20, 1, 400]]);
    for (let i = 0; i < 80; i++) {
      me.direction = i & 7;
      prep.observe(me);
    }
    await Promise.resolve();
    expect(warm).toHaveBeenCalledTimes(4);
    me._equipmentRevision++;
    me.equipment.set(2, { itemId: 0x13b2 });
    prep.observe(me);
    await Promise.resolve();
    expect(poses()).toContainEqual([530, 18, 4, 400]);
    expect(warm.mock.calls[0][4]()).toBe(false);
  });

  it.each([
    [0, false, 9], [0, true, 26], [0x13b2, false, 18], [0x13b2, true, 27],
    [0x13fd, false, 19], [0x0f50, true, 28], [0x4068, true, 18],
  ])('uses the wire group for weapon %i and mounted=%s', async (weapon, mounted, action) => {
    if (weapon) me.equipment.set(2, { itemId: weapon });
    if (mounted) me.equipment.set(25, { itemId: 0x3e9f });
    war(true);
    await Promise.resolve();
    expect(poses()[0]).toEqual([400, action, 1, false]);
    expect(poses().every(([body]) => body !== 0x3e9f)).toBe(true);
  });

  it('cancels interrupted war starts and retries when the player returns', async () => {
    war(true);
    war(false);
    await Promise.resolve();
    expect(warm).not.toHaveBeenCalled();
    war(true);
    await Promise.resolve();
    expect(warm).toHaveBeenCalledTimes(2);
    const current = warm.mock.calls[0][4];
    expect(current()).toBe(true);
    war(false);
    expect(current()).toBe(false);
  });

  it('reacts to a sent attack outside war mode, never a click, a failed send or an invalid target', async () => {
    const net = new NetClient();
    net.ws = { readyState: 1, bufferedAmount: 0, send: vi.fn() };
    bus.emit('target:last-changed', { serial: them.serial });
    bus.emit('combat:target', { serial: them.serial });
    net.ws.send.mockImplementationOnce(() => { throw Error('offline'); });
    expect(() => net.send(buildAttackReq(them.serial))).toThrow('offline');
    for (const serial of [0, me.serial, actor(999, 401, 23).serial, 0x40000001]) net.send(buildAttackReq(serial));
    await Promise.resolve();
    expect(warm).not.toHaveBeenCalled();
    net.send(buildAttackReq(them.serial));
    await Promise.resolve();
    expect(poses()).toEqual([[400, 9, 1, false], [401, 20, 1, false]]);
    const current = warm.mock.calls[1][4];
    net.send(buildAttackReq(0));
    expect(current()).toBe(false);
  });

  it('drops stale opponents when the attack changes to a creature or the player moves to another map', async () => {
    bus.emit('combat:attack-request', { serial: them.serial });
    await Promise.resolve();
    const [playerJob, opponentJob] = warm.mock.calls.map(call => call[4]);
    const monster = actor(0x456, 0x11, 12);
    bus.emit('combat:attack-request', { serial: monster.serial });
    await Promise.resolve();
    expect(opponentJob()).toBe(false);
    expect(playerJob()).toBe(true);
    expect(warm).toHaveBeenCalledTimes(2);
    me.map = 0;
    expect(playerJob()).toBe(false);
  });

  it('uses only fresh verified wind-ups involving the player, with one remote actor at a time', async () => {
    const bystander = actor(0x180, 400, 9);
    const now = Date.now();
    const cue = (source, target, shape = 'target') => ({
      sourceSerial: source.serial, targetSerial: target.serial, map: 1, shape,
      cursor: 9, startsAt: now, expiresAt: now + 500,
    });
    acceptCombatCues(world, { telegraphs: [cue(them, me, 'focus'), cue(bystander, them)] });
    bus.emit('combat:telegraphs', { telegraphs: [cue(them, me)] });
    await Promise.resolve();
    expect(warm).not.toHaveBeenCalled();
    acceptCombatCues(world, { telegraphs: [cue(them, me)] });
    bus.emit('combat:telegraphs');
    bus.emit('combat:telegraphs');
    await Promise.resolve();
    expect(poses()).toEqual([[400, 20, 1, false], [401, 9, 1, false]]);
    const current = warm.mock.calls[1][4];
    them.hidden = true;
    expect(current()).toBe(false);
    them.hidden = false;
    bus.emit('combat:attack-request', { serial: bystander.serial });
    expect(current()).toBe(false);
  });

  it('ignores a quick fly-by, warms one cast after a dwell and treats a hotkey as immediate intent', async () => {
    vi.useFakeTimers();
    bus.emit('spell:aim', { id: 4 });
    await vi.advanceTimersByTimeAsync(60);
    bus.emit('spell:aim', null);
    await vi.advanceTimersByTimeAsync(150);
    expect(warm).not.toHaveBeenCalled();
    bus.emit('spell:aim', { id: 4 });
    await vi.advanceTimersByTimeAsync(100);
    bus.emit('diorama:spell', { id: 4 });
    await Promise.resolve();
    expect(poses()).toEqual([[400, 16, 1, false]]);
    me._equipmentRevision++;
    bus.emit('diorama:spell', { id: 18 });
    await Promise.resolve();
    expect(warm).toHaveBeenCalledTimes(2);
    expect(warm.mock.calls[0][4]()).toBe(false);
  });

  it('suppresses remote work under pressure and rejects stale lookups on teardown', async () => {
    clientPerformanceGovernor.level = 'critical';
    bus.emit('combat:attack-request', { serial: them.serial });
    await Promise.resolve();
    expect(poses()).toEqual([[400, 9, 1, false]]);
    const current = warm.mock.calls[0][4];
    vi.useFakeTimers();
    bus.emit('spell:aim', { id: 4 });
    prep.destroy();
    expect(current()).toBe(false);
    war(true);
    await vi.advanceTimersByTimeAsync(500);
    expect(warm).toHaveBeenCalledOnce();
  });

  it('respects missing art, data saver, hidden tabs, other packs and ghosts', async () => {
    vi.stubGlobal('navigator', { connection: { saveData: true } });
    war(true);
    await Promise.resolve();
    vi.unstubAllGlobals();
    vi.spyOn(document, 'hidden', 'get').mockReturnValueOnce(true);
    war(true);
    await Promise.resolve();
    assets.graphicsVersion = 'originals';
    war(true);
    bus.emit('diorama:spell', { id: 4 });
    await Promise.resolve();
    assets.graphicsVersion = 'classic';
    me.dead = true;
    war(true);
    await Promise.resolve();
    me.dead = false;
    assets._classicCombat = null;
    war(true);
    await Promise.resolve();
    expect(warm).not.toHaveBeenCalled();
  });
});
