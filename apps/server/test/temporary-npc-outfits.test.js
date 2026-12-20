import { afterEach, describe, expect, it, vi } from 'vitest';
import { mobileIncoming } from '@uo/protocol';
import { killMobile } from '../src/corpse.js';
import { createScriptGameApi } from '../src/script-game-api.js';
import { MonsterRegistry } from '../src/world/monsters.js';
import { NpcRegistry } from '../src/world/npcs.js';
import { World } from '../src/world/world.js';
import registerGuards from '../../scripts/src/commands/guards.js';
import registerCatalog from '../../scripts/src/npcs/00-servuo-mobile-catalog.js';
import registerMobiles from '../../scripts/src/npcs/servuo-p1-mobiles.js';
import { buildKronusScroll, buildMaabusCoffin } from '../../scripts/src/items/scripts/functional/servuo-p1-items.js';

const disposers = [];
afterEach(() => {
  for (const dispose of disposers.splice(0).reverse()) dispose();
  vi.useRealTimers();
});

function fixture() {
  vi.useFakeTimers();
  const world = new World();
  const commands = new Map();
  const sender = world.createMobile({ map: 3, x: 2085, y: 1350, z: 0 });
  const state = sender.client = { send: vi.fn(), sendSystemMessage: vi.fn() };
  const api = {
    world, game: createScriptGameApi({ world }), monsters: new MonsterRegistry(), npcs: new NpcRegistry(),
    commands: { register: cmd => commands.set(cmd.name, cmd), unregister: key => commands.delete(key) },
    statusEffects: { apply: vi.fn() }, regions: { isGuarded: () => true }, protocol: { mobileIncoming },
  };
  const run = (name, ...args) => commands.get(name).run({ sender, state, args });
  function checkClothing(mob, layers) {
    const equipment = [...api.game.inventory.equipped(mob)];
    expect(equipment.map(item => item.layer).sort((a, b) => a - b)).toEqual(layers);
    for (const item of equipment) {
      expect(item).toMatchObject({ movable: false, blessed: true });
      expect(item.ar ?? item.weapon ?? item.script ?? item.definitionId).toBeUndefined();
    }
    expect(state.send).toHaveBeenCalledWith(mobileIncoming({ ...mob, equipment }));
  }
  return { api, world, sender, run, checkClothing, last: () => [...world.mobiles.values()].at(-1) };
}

describe('temporary NPC appearances', () => {
  it('dresses all six training dummies before the first packet and removes their clothes on death', () => {
    const { api, world, run, checkClothing, last } = fixture();
    disposers.push(registerMobiles(api));
    for (const kind of ['fence', 'sword', 'nox', 'stun', 'super', 'assassin']) {
      run('summondummy', kind);
      const dummy = last();
      expect(dummy.kind).toBe('dummy-' + kind);
      checkClothing(dummy, [3, 4, 5]);
      expect(killMobile(world, dummy)).toBeNull();
      expect(world.items.size).toBe(0);
    }
  });

  it('keeps fallback guard equipment out of loot and leaves the guard timer intact', () => {
    const { api, world, run, checkClothing, last } = fixture();
    disposers.push(registerGuards(api));
    run('guards', 'me');
    const guard = last();
    expect(guard).toMatchObject({ invulnerable: true, hp: 4000, str: 250 });
    checkClothing(guard, [3, 4, 6, 13, 20]);
    vi.advanceTimersByTime(5000);
    expect(world.mobiles.has(guard.serial)).toBe(false);
    expect(world.items.size).toBe(0);
    run('guards', 'me');
    const corpse = killMobile(world, last());
    expect([...world.items.values()].filter(item => item.parent === corpse.serial)).toEqual([]);
  });

  it('summons a clothed paladin without adding a weapon, armour rating or loot', () => {
    const { api, world, sender, checkClothing, last } = fixture();
    buildKronusScroll(api).onUse(world, {}, sender);
    api.statusEffects.apply.mock.calls[0][1].onRemove(sender, world);
    const paladin = last();
    expect(paladin).toMatchObject({ kind: 'summoned-paladin', hp: 150, str: 110, controlMaster: sender.serial });
    checkClothing(paladin, [3, 4, 6, 13, 20]);
    expect(killMobile(world, paladin)).toBeNull();
    expect(world.items.size).toBe(0);
  });

  it('uses the Maabus catalogue body and hue when opening his coffin', () => {
    const { api, world, sender, last } = fixture();
    disposers.push(registerCatalog(api));
    const { body, hue } = api.npcs.get('maabus');
    const coffin = world.createItem({ itemId: 0x1c2b, map: 3, x: 2084, y: 1350, z: 0 });
    buildMaabusCoffin(api).onUse(world, coffin, sender);
    expect(last()).toMatchObject({ kind: 'maabus', body, hue, hp: 120, str: 90 });
    expect([...api.game.inventory.equipped(last())]).toEqual([]);
    vi.advanceTimersByTime(10000);
    expect(world.mobiles.size).toBe(1);
    expect(coffin.maabusMobileSerial).toBe(0);
  });
});
