import { describe, it, expect, vi } from 'vitest';
import { World } from '../src/world/world.js';
import { snapshotWorld, restoreWorld } from '../src/world/persistence.js';
import { inspectGumpLayout } from '../src/net/gump-security.js';
import { createLivingWorld } from '../src/systems/living-world.js';
import { createHerald } from '../src/systems/realm-press.js';
import { createMinoc } from '../src/lab/minoc.js';
import { resolveStep } from '../src/world/movement.js';
import { landProvider } from '../src/world/land-provider.js';

function setup(save, start = 1800000000000) {
  let now = start;
  const world = new World();
  if (save) restoreWorld(world, save);
  const controlled = new Set(),
    bindings = new Map();
  const dayNight = { hourOfDay: () => 12, cyclePeriodMs: 1200000 };
  const clock = () => now;
  const livingWorld = createLivingWorld({ world, dayNight }),
    herald = createHerald(world, clock);
  const gumps = { send: vi.fn() };
  const ctx = {
    world,
    dayNight,
    systems: { livingWorld, herald },
    scriptRuntime: { api: { gumps } },
    connections: new Set(),
    protocol: { removeEntity: vi.fn() },
    handlers: { refreshSurroundings: vi.fn() },
    game: { mobile: { giveItem: vi.fn(() => true) } },
    ai: { bindings, detach: (m) => bindings.delete(m.serial) },
    spawnFactory: (world, kind, pos) => {
      const m = world.createMobile({ ...pos, kind });
      bindings.set(m.serial, kind);
      return m;
    },
  };
  const player = (accessLevel = 'GM') => {
    const m = world.createMobile({ name: 'Meriel', map: 1, x: 2564, y: 486, z: 0 });
    m.isPlayer = true;
    const s = { mobile: m, sendSystemMessage: vi.fn(), send: vi.fn(), account: { accessLevel } };
    m.client = s;
    ctx.connections.add(s);
    return s;
  };
  const minoc = createMinoc(ctx, (m, p) => Object.assign(m, p), controlled, clock);
  const raid = () => world._livingWorld?.minocRaid;
  const kill = (id) => world.events.emit('mobile:killed', { victim: world.mobiles.get(id) });
  return {
    ctx,
    world,
    herald,
    controlled,
    gumps,
    minoc,
    player,
    kill,
    raid,
    advance: (ms) => {
      now += ms;
      minoc.tick();
    },
    status: () => livingWorld.minocStatus(now),
  };
}

describe('The Fall of Minoc', () => {
  it('only credits registered losses, prevents re-entry and pays out once after a successful hand-in', () => {
    const { ctx, world, minoc, player, kill, raid, status, controlled, advance, gumps } = setup();
    const s = player(),
      guest = player('Player');
    minoc.run(guest, 'start');
    expect(raid()).toBeUndefined();
    minoc.run(s);
    const [, panel, reply] = gumps.send.mock.lastCall;
    expect(() => inspectGumpLayout(panel.layout)).not.toThrow();
    reply({ buttonId: 3 });
    expect(status().surchargePct).toBe(20);
    const guards = [...raid().guards];
    world.events.emit('combat:damage', {
      victim: s.mobile,
      attacker: world.mobiles.get(guards[0]),
      amount: 12,
    });
    expect(world._livingWorld.events?.Minoc).toBeUndefined();
    const outsider = world.createMobile({ kind: 'orc' });
    kill(outsider.serial);
    minoc.run(guest, 'stop');
    minoc.run(s, 'start');
    expect(raid().guards).toEqual(guards);
    kill(guards[0]);
    kill(guards[0]);
    kill(guards[1]);
    expect(raid().phase).toBe('defence');
    kill(guards[2]);
    minoc.run(guest, 'load');
    expect(raid().carrier).toBe(0);
    const m = guest.mobile;
    Object.assign(m, { x: 2575, y: 478 });
    expect(minoc.use(guest, raid().ore)).toBe(true);
    expect(raid().carrier).toBe(m.serial);
    minoc.run(guest, 'join');
    expect(m.x).toBe(2575);
    minoc.run(guest, 'deliver');
    expect(ctx.game.mobile.giveItem).not.toHaveBeenCalled();
    m.dead = true;
    advance(3000);
    expect(raid().carrier).toBe(0);
    m.dead = false;
    minoc.run(guest, 'load');
    Object.assign(m, { x: 2564, y: 486 });
    minoc.run(guest, 'deliver');
    expect(ctx.game.mobile.giveItem).not.toHaveBeenCalled();
    const pack = world.createItem({ itemId: 0xe75, layer: 21, parent: m.serial });
    const stone = world.createItem({ itemId: 0x19b9, amount: 500, parent: pack.serial });
    stone.weight = 5;
    minoc.run(guest, 'deliver');
    expect(ctx.game.mobile.giveItem).not.toHaveBeenCalled();
    world.destroyItem(stone.serial);
    ctx.game.mobile.giveItem.mockReturnValueOnce(false);
    minoc.run(guest, 'deliver');
    expect(raid().phase).toBe('freight');
    minoc.use(guest, raid().mara);
    minoc.run(guest, 'deliver');
    expect(ctx.game.mobile.giveItem).toHaveBeenCalledTimes(2);
    expect(raid().phase).toBe('won');
    expect(status().active).toBe(false);
    expect([...controlled]).toEqual([raid().mara]);
    expect(world._livingWorld.ironRelitAt).toBeGreaterThan(0);
    expect(raid().refs).not.toContain(raid().ore);
    expect(world.items.has(raid().ore)).toBe(false);
    expect(raid().refs.some(id => world.items.get(id)?.itemId === 0xfb1)).toBe(true);
    expect(world.mobiles.has(outsider.serial)).toBe(true);
    advance(29_999);
    expect(world.mobiles.has(raid().mara)).toBe(true);
    advance(1);
    expect(world.mobiles.has(raid().mara)).toBe(false);
    expect(controlled.size).toBe(0);
    expect([...world.items.keys()]).toEqual([pack.serial]);
    advance(901000);
    advance(2000);
    expect(world._livingWorld.news.filter((e) => e.text.includes('Morning edition'))).toHaveLength(1);
    expect(world._livingWorld.news[0].text).toContain('Meriel');
  });

  it('resumes a siege from the save, never treats a despawn as a kill, then limits the economic penalty', () => {
    const scene = setup();
    scene.minoc.run(scene.player(), 'start');
    const { world, minoc, raid, status, advance } = setup(snapshotWorld(scene.world));
    expect(raid().phase).toBe('defence');
    world.destroyMobile(raid().guards[0]);
    advance(600001);
    expect(raid().phase).toBe('lost');
    expect(status().active).toBe(true);
    advance(1200000);
    expect(status().active).toBe(false);
    minoc.reset();
    expect(raid()).toBeUndefined();
  });

  it('publishes pre-dawn losses at the next sunrise, even after the active siege was cleared', () => {
    const { ctx, world, player, minoc, advance } = setup();
    ctx.dayNight.hourOfDay = () => 2;
    minoc.run(player(), 'start');
    advance(600001);
    minoc.reset();
    advance(199999);
    expect(world._livingWorld.morningEditions).toHaveLength(1);
    advance(1);
    expect(world._livingWorld.morningEditions).toHaveLength(0);
  });

  it('unwinds a failed spawn without affecting prices', () => {
    const { ctx, world, minoc, player, controlled, status } = setup();
    ctx.spawnFactory = vi.fn(ctx.spawnFactory).mockReturnValueOnce(null);
    const gm = player();
    minoc.run(gm, 'start');
    expect(controlled.size).toBe(0);
    expect(world.mobiles.size).toBe(1);
    expect(status().active).toBe(false);
  });

  it('has a traversable surface under the mountain all the way to the vein', () => {
    if (!landProvider.landAt(1, 2564, 486)) return;
    let x = 2564,
      y = 486;
    for (const [dx, dy] of [
      [1, -1],
      [1, -1],
      [1, -1],
      [1, -1],
      [1, -1],
      [1, -1],
      [1, -1],
      [1, -1],
      [1, 0],
      [1, 0],
      [1, 0],
    ]) {
      expect(resolveStep(1, x, y, 0, x + dx, y + dy)).toBe(0);
      x += dx;
      y += dy;
    }
    expect([x, y]).toEqual([2575, 478]);
  });
});

it('signs, filters, throttles, persists, withdraws and expires Herald notices', () => {
  const { world, player, gumps, herald, advance } = setup();
  const a = player('Player'),
    b = player('Player');
  herald.open(a, gumps, 'write');
  const [, form, reply] = gumps.send.mock.lastCall;
  expect(() => inspectGumpLayout(form.layout)).not.toThrow();
  reply({ buttonId: 11, textEntries: [{ entryId: 1, text: '  <Selling>   ore!' }] });
  expect(herald.entries()).toMatchObject([
    { owner: a.mobile.serial, text: 'Selling ore!', section: 'Help wanted' },
  ]);
  expect(herald.publish(a.mobile, 'Trade', 'More iron')).toMatch(/Wait/);
  herald.open(b, gumps, 'ads');
  expect(gumps.send.mock.lastCall[1].serial).toBeGreaterThan(0);
  gumps.send.mock.lastCall[2]({ buttonId: 30 });
  expect(herald.entries()).toHaveLength(1);
  const restored = setup(snapshotWorld(world));
  expect(restored.herald.entries()).toHaveLength(1);
  herald.open(a, gumps, 'ads');
  gumps.send.mock.lastCall[2]({ buttonId: 30 });
  expect(herald.entries()).toHaveLength(0);
  expect(herald.publish(b.mobile, 'Guild', 'Looking for miners')).toBe('');
  advance(86400001);
  expect(herald.entries()).toHaveLength(0);
});
