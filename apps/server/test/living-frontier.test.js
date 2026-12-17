import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { World } from '../src/world/world.js';
import { restoreWorld, snapshotWorld } from '../src/world/persistence.js';
import { childrenOf } from '../src/world/items.js';
import { killMobile } from '../src/corpse.js';
import { Spawner } from '../src/spawner.js';
import { createLivingWorld } from '../src/systems/living-world.js';
import { createFrontier } from '../src/systems/frontier-world.js';
import { adjustMarket } from '../src/systems/living-markets.js';

const now = 1_800_000_000_000;
const town = { map: 1, x: 1495, y: 1629, z: 0 };
const woods = { map: 1, x: 628, y: 972, z: 0 };
const dungeon = { map: 1, x: 5710, y: 770, z: 0 };
const at = (w, p, extra) => Object.assign(w.createMobile({ ...p, hp: 100, hpMax: 100, name: 'Rook' }), extra);
const hero = (w, p) => {
  const m = at(w, p, { isPlayer: true });
  m.client = { mobile: m, send: vi.fn(), sendSystemMessage: vi.fn() };
  w.markMobileOnline(m);
  return m;
};
const camp = life => life.frontierReport().camps.find(c => c.name === 'Wrong');
const restart = w => {
  const world = new World();
  restoreWorld(world, structuredClone(snapshotWorld(w)));
  return world;
};
function habitat(w, id, kind, pos) {
  const spawner = new Spawner(w, (world, name, p) => at(world, p, { kind: name }));
  const { x, y } = pos;
  const group = spawner.add({ id, kinds: [kind], map: 1, maxCount: 6, respawnMs: [0, 0],
    rect: { x1: x - 10, x2: x + 10, y1: y - 10, y2: y + 10 }, nextSpawnAt: 1 });
  return () => {
    spawner.tick(Date.now());
    return w.mobiles.get([...group.spawnedSerials].at(-1));
  };
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now);
});
afterEach(() => vi.useRealTimers());

describe('Frontier consequences on a stock UO client', () => {
  it('surcharges the iron trade once, accepts real iron and expires offline without taking supplies', () => {
    const world = new World();
    const life = createLivingWorld({ world });
    const smith = at(world, town, { vendorKind: 'blacksmith' });
    const mage = at(world, town, { vendorKind: 'mage' });
    const player = hero(world, town);
    const pack = world.createItem({ itemId: 0xe75, gumpId: 0x3c, layer: 21, parent: player.serial });
    const stack = world.createItem({ itemId: 0x1bf2, amount: 20, parent: pack.serial });
    const goods = [{ price: 100 }];
    const status = life.setMinocShortage(true);
    expect(life.setMinocShortage(true, now + 1000)).toEqual(status);
    expect(life.quote(smith, player, goods)[0].price).toBe(120);
    expect(life.quote(mage, player, goods)).toBe(goods);
    expect(life.restock(smith)).toBe(.5);
    const offer = life.town(player, smith.serial).profile;
    expect(life.deliver(player, offer)).toMatch(/Delivered/);
    expect(life.deliver(player, offer)).toMatch(/changed/);
    expect(stack.amount).toBe(15);
    expect(life.minocStatus().remaining).toBe(15);
    const copy = restart(world);
    const recovered = createLivingWorld({ world: copy });
    expect(recovered.minocStatus().remaining).toBe(15);
    recovered.tick(now + 31 * 60_000);
    expect(recovered.minocStatus(now + 31 * 60_000).active).toBe(false);
    expect(copy.items.get(stack.serial).amount).toBe(15);
    for (let i = 0; i < 3; i++) expect(life.deliver(player, life.town(player, smith.serial).profile)).toMatch(/Delivered/);
    expect(life.minocStatus().active).toBe(false);
    expect(life.inspect(smith.serial).stock).toBe(85);
    expect(life.quote(smith, player, goods)).toBe(goods);
    expect(world.items.has(stack.serial)).toBe(false);
  });

  it('does one recovery mutation after a long pause and never banks quiet windows at equilibrium', () => {
    const world = new World();
    const life = createLivingWorld({ world });
    const market = adjustMarket(world, 'Britain', 0, -55, now);
    const later = now + 180 * 86_400_000;
    life.tick(later);
    expect(market).toMatchObject({ stock: 65, revision: 2 });
    adjustMarket(world, 'Britain', 0, -30, later + 1_000_000);
    life.tick(later + 1_000_001);
    expect(market.stock).toBe(35);
  });

  it('only opens a real iron order on a critical Minoc sale after the cooldown', () => {
    const world = new World();
    const life = createLivingWorld({ world });
    const minoc = { ...town, x: 2479, y: 439 };
    const smith = at(world, minoc, { vendorKind: 'blacksmith' });
    const player = hero(world, minoc);
    const deplete = t => {
      for (let i = 0; i < 3; i++) life.purchase(smith, player, 15, t);
    };
    deplete(now);
    expect(life.minocStatus().active).toBe(true);
    life.setMinocShortage(false);
    adjustMarket(world, 'Minoc', 0, 45, now);
    deplete(now + 100);
    expect(life.minocStatus().active).toBe(false);
    adjustMarket(world, 'Minoc', 0, 45, now);
    deplete(now + 91 * 60_000);
    expect(life.minocStatus(now + 91 * 60_000).active).toBe(true);
  });

  it('shifts real Yew births, excludes pets and lets the pressure fade without a tick', () => {
    const world = new World();
    const life = createLivingWorld({ world });
    const spawn = habitat(world, 'yew-forest', 'wolf', woods);
    const pet = spawn();
    pet.controlMaster = 12;
    killMobile(world, pet);
    expect(life.frontierReport().reserves[0].pressure).toBe(0);
    killMobile(world, spawn());
    killMobile(world, spawn());
    expect(spawn().kind).toBe('great-hart');
    expect(life.frontierReport().reserves[0].phase).toBe('grazing');
    const copy = restart(world);
    const restored = createLivingWorld({ world: copy });
    expect(restored.frontierReport().reserves[0].phase).toBe('grazing');
    vi.setSystemTime(now + 16 * 60_000);
    expect(restored.frontierReport().reserves[0].phase).toBe('balanced');
    expect(spawn().kind).toBe('wolf');
  });

  it('moves wolves to the woodline in a depleted area without changing the configured cap', () => {
    const world = new World();
    const life = createLivingWorld({ world });
    const spawn = habitat(world, 'yew-forest', 'great-hart', woods);
    killMobile(world, spawn());
    killMobile(world, spawn());
    expect(life.frontierReport().reserves[0].phase).toBe('prowling');
    expect(spawn().kind).toBe('wolf');
    expect(world._spawner.groups.get('yew-forest').maxCount).toBe(6);
  });

  it('draws a lich to fresh NPC corpses, admits two rivals and rebuilds on the ordinary spawn budget', () => {
    const world = new World();
    const life = createLivingWorld({ world });
    const spawn = habitat(world, 'wrong-orcs', 'orc', dungeon);
    const one = spawn(), two = spawn(), three = spawn();
    killMobile(world, one);
    killMobile(world, two);
    killMobile(world, three);
    expect(camp(life)).toMatchObject({ phase: 'contested', fallen: 3, intruders: 2 });
    expect(spawn().kind).toBe('lich');
    expect(spawn().kind).toBe('ratman-archer');
    expect(spawn().kind).toBe('ratman-archer');
    expect(spawn().kind).toBe('orc');
    expect(camp(life)).toMatchObject({ phase: 'rebuilding', intruders: 0 });
    vi.setSystemTime(now + 11 * 60_000);
    expect(camp(life).phase).toBe('settled');
  });

  it('promotes only on distinct victories, leaves player gear in place and makes a separate trophy', () => {
    const world = new World();
    const life = createLivingWorld({ world });
    const mob = habitat(world, 'wrong-orcs', 'orc', dungeon)();
    const victim = at(world, dungeon, { isPlayer: true });
    const pack = world.createItem({ itemId: 0xe75, parent: victim.serial, layer: 21 });
    const sword = world.createItem({ itemId: 0xf60, parent: pack.serial });
    const corpse = killMobile(world, victim, mob);
    world.events.emit('mobile:killed', { victim, killer: mob, corpse });
    expect(camp(life).captains).toBe(0);
    killMobile(world, at(world, dungeon, { isPlayer: true }), mob);
    expect(camp(life).captains).toBe(1);
    expect(mob.title).toBe('Captain of Wrong');
    expect(sword.parent).toBe(corpse.serial);
    const copy = restart(world);
    const restored = createLivingWorld({ world: copy });
    expect(camp(restored).captains).toBe(1);
    const dead = killMobile(copy, copy.mobiles.get(mob.serial), at(copy, dungeon, { isPlayer: true }));
    expect([...childrenOf(copy, dead.serial)].filter(item => item.itemId === 0x1224)).toHaveLength(1);
    expect(copy.items.get(sword.serial).parent).toBe(corpse.serial);
    expect(camp(restored).captains).toBe(0);
  });

  it('opens both report pages with single-use standard field guide controls and leaves previews clean', () => {
    const world = new World();
    const actor = hero(world, town);
    const atlas = createFrontier({ world });
    const home = atlas.view(actor);
    const report = atlas.reply(actor, home.ticket, home.actions.indexOf('Field reports'));
    expect(report.lines).toHaveLength(8);
    expect(report.lines.join(' ')).toContain('Wrong');
    const more = atlas.reply(actor, report.ticket, 0);
    expect(more.lines.join(' ')).toContain('Shame');
    expect(atlas.reply(actor, report.ticket, 0)).toBeNull();
    expect(world._livingWorld).toBeUndefined();
  });
});
