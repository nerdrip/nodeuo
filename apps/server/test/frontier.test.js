import { describe, expect, it, vi } from 'vitest';
import { World } from '../src/world/world.js';
import { restoreWorld, snapshotWorld } from '../src/world/persistence.js';
import { landProvider } from '../src/world/land-provider.js';
import { startBoatSystem } from '../src/systems/boats.js';
import { point } from '../src/systems/frontier-common.js';
import { createFrontier } from '../src/systems/frontier-world.js';
import { createMarkets } from '../src/systems/living-markets.js';
import register from '../../scripts/src/commands/system/frontier/atlas.js';

function player(w, p, name = 'Corin') {
  const m = w.createMobile({ ...p, name });
  m.isPlayer = true;
  m.client = { mobile: m, send: vi.fn(), sendSystemMessage: vi.fn() };
  w.markMobileOnline(m);
  const pack = w.createItem({ itemId: 0xe75, parent: m.serial, layer: 21 });
  const money = w.createItem({ itemId: 0xeed, parent: pack.serial, amount: 2000 });
  return { m, pack, money };
}
function fixture(p, lab = true) {
  const world = new World();
  const ctx = {
    world,
    landProvider,
    spawnFactory: (w, role, where) =>
      Object.assign(w.createMobile({ ...where, name: role }), { vendorKind: role }),
  };
  const boats = startBoatSystem(ctx);
  boats.stop();
  const dayNight = { season: 1, weatherKind: 0xfe, cyclePeriodMs: 1_440_000 };
  const env = { lab, ctx, world, boats, dayNight, houses: { houseAt: () => null } };
  const service = createFrontier(env);
  const hero = player(world, p);
  world.enableSpatialIndexes();
  let now = Date.now();
  const open = (section, m = hero.m) => service.view(m, section, now);
  const click = (page, label, input = '', m = hero.m) => {
    expect(page.lines.length).toBeLessThanOrEqual(page.field ? 5 : 8);
    expect(page.actions.length).toBeLessThanOrEqual(8);
    const index = [...page.actions, ...page.tabs].findIndex((text) => text.startsWith(label));
    expect(index, `${label} missing on ${JSON.stringify(page)}`).toBeGreaterThanOrEqual(0);
    return service.reply(m, page.ticket, index, input, now);
  };
  const advance = (ms) => {
    now += ms;
    service.tick(now);
  };
  return { ...env, ...hero, open, click, advance, service, env };
}
function move(world, m, p) {
  Object.assign(m, { x: p.x, y: p.y, z: p.z, map: p.map });
  world.sectors.moveMobile(m);
}
const ledger = (w) => w._livingWorld?.frontier;
const restored = (w) => {
  const copy = new World();
  restoreWorld(copy, structuredClone(snapshotWorld(w)));
  return copy;
};
describe('Frontier gameplay on the standard UO wire', () => {
  it('uses standard buttons, consumes tickets once, and binds them to the player and client', () => {
    const { open, m, service, world, money } = fixture(point(5789, 1238));
    const commands = new Map();
    const send = vi.fn();
    const unload = register({
      systems: { frontier: service },
      commands: { register: (v) => commands.set(v.name, v), unregister: (k) => commands.delete(k) },
      gumps: { send },
    });
    expect([...commands.keys()]).toEqual([
      'frontier',
      'caravan',
      'settlement',
      'lives',
      'wildlife',
      'regatta',
    ]);
    commands.get('settlement').run({ state: m.client });
    const [, page, respond] = send.mock.calls.at(-1);
    expect(page.gumpId).toBe(0x46524e54);
    expect(page.layout).toContain('textentrylimited');
    expect(page.layout).not.toContain('tilepicfit');
    const input = { buttonId: 1, textEntries: [{ entryId: 1, text: 'Åland' }] };
    respond(input);
    respond(input);
    expect(ledger(world)?.towns?.[0]?.name).toBe('Åland');
    expect(money.amount).toBe(1925);
    const token = open('settlement').ticket;
    expect(service.reply(player(world, m).m, token, 2)).toBeNull();
    m.client = { ...m.client };
    expect(service.reply(m, token, 2)).toBeNull();
    expect(service.reply(m, open('settlement').ticket, 99999)).toBeNull();
    expect(money.amount).toBe(1925);
    unload();
    expect(commands.size).toBe(0);
  });
  it('reserves market stock once, pays active guides and removes temporary actors after delivery', () => {
    const { m, money, open, click, advance, service, world: w } = fixture(point(5782, 1132));
    const manifest = click(click(open('caravan'), 'Choose freight'), 'iron');
    const board = click(manifest, 'Send 10');
    expect(money.amount).toBe(1966);
    expect(service.reply(m, manifest.ticket, 0)).toBeNull();
    expect(w._livingWorld.markets['Green Acres:0'].stock).toBe(55);
    const c = ledger(w).convoys[0];
    click(board, 'Guide');
    expect(c.guide).toBe(m.serial);
    for (let i = 0; i < 80 && ledger(w).convoys.length; i++) {
      move(w, m, w.mobiles.get(c.driver));
      advance(1000);
    }
    expect(w._livingWorld.markets['Moonwell depot:0']?.stock).toBe(75);
    expect(ledger(w).convoys).toHaveLength(0);
    expect(w.mobiles.has(c.driver)).toBe(false);
    expect(w.mobiles.has(c.mule)).toBe(false);
    expect(m._annals.frontier.funds).toBe(40);
    const copy = restored(w);
    expect(copy.mobiles.get(m.serial)._annals.frontier.funds).toBe(40);
    const pay = open('caravan');
    click(pay, 'Collect');
    expect(service.reply(m, pay.ticket, 0)).toBeNull();
    expect(m._annals.frontier.funds).toBe(0);
    expect(
      [...w.items.values()].filter((i) => i.itemId === 0xeed).reduce((sum, i) => sum + i.amount, 0),
    ).toBe(2006);
  });
  it('walks the Vesper to Minoc road and refunds missing drivers without duplicating cargo', () => {
    const { open, click, advance, world: w, m } = fixture(point(2891, 680), false);
    const send = () => click(click(click(open('caravan'), 'Choose freight'), 'timber'), 'Send 20');
    send();
    const [order] = ledger(w).convoys;
    w.destroyMobile(order.driver);
    advance(5000);
    expect(m._annals.frontier.funds).toBe(54);
    expect(w._livingWorld.markets['Vesper:1'].stock).toBe(65);
    advance(300_000);
    send();
    for (let i = 0; i < 720 && ledger(w).convoys.length; i++) advance(1000);
    expect(ledger(w).convoys).toHaveLength(0);
    expect(w._livingWorld.markets['Minoc:1']?.stock).toBe(85);
  });
  it('credits only iron successfully unloaded at Minoc towards road relief', () => {
    const { open, click, advance, world: w } = fixture(point(2891, 680), false);
    const market = createMarkets({ world: w });
    market.setMinocShortage(true);
    const send = () => click(click(click(open('caravan'), 'Choose freight'), 'iron'), 'Send 20');
    send();
    const [order] = ledger(w).convoys;
    w.destroyMobile(order.driver);
    advance(5000);
    expect(market.minocStatus().remaining).toBe(20);
    advance(300_000);
    send();
    for (let i = 0; i < 720 && ledger(w).convoys.length; i++) advance(1000);
    expect(market.minocStatus().active).toBe(false);
    expect(w._livingWorld.markets['Minoc:0'].stock).toBe(85);
  });
  it('prevents remote payments, repeated builds and house overlap, then elects a successor', () => {
    const p = point(5789, 1238);
    const { open, click, m, world: w, advance, env, money } = fixture(p);
    const friend = player(w, point(5789, 1239), 'Lyra').m;
    const old = open('settlement');
    move(w, m, point(5776, 1238));
    click(old, 'Found', 'Oak Coast');
    expect(money.amount).toBe(2000);
    move(w, m, p);
    click(open('settlement'), 'Found', 'Oak Coast');
    const town = ledger(w).towns[0];
    const plans = () => click(open('settlement'), 'Public works');
    env.houses.houseAt = () => true;
    click(plans(), 'Build Sawmill');
    expect(money.amount).toBe(1925);
    env.houses.houseAt = () => null;
    click(plans(), 'Build Sawmill');
    expect(town.built[0]?.npc).toBeTruthy();
    expect(plans().actions.join('')).not.toContain('Build Sawmill');
    click(click(plans(), 'Civic services'), 'Build Town hall');
    click(click(open('settlement'), 'Invite neighbours'), 'Invite Lyra');
    click(open('settlement', friend), 'Join', '', friend);
    expect(town.members).toHaveLength(2);
    click(click(open('settlement'), 'Council'), 'Vote Lyra');
    expect(town.mayor).toBe(m.serial);
    click(click(open('settlement', friend), 'Council', '', friend), 'Vote Lyra', '', friend);
    expect(town.mayor).toBe(friend.serial);
    advance(30_000);
    expect(w._livingWorld.markets['Green Acres:1'].stock).toBe(67);
    expect(ledger(restored(w)).towns[0].mayor).toBe(friend.serial);
    advance(360_000);
    expect(town.food).toBe(0);
    click(open('settlement'), 'Stock up');
    expect(town.food).toBe(6);
  });
  it.each([
    [2792, 750],
    [1786, 2677],
    [655, 783],
  ])('fits all eight workshops around the surveyed site %i, %i', (x, y) => {
    const { open, click, world: w } = fixture(point(x, y), false);
    click(open('settlement'), 'Found', 'Kingfisher Cove');
    const town = ledger(w).towns[0];
    for (let i = 0; i < 8; i++) {
      let page = click(open('settlement'), 'Public works');
      if (i >= 4) page = click(page, 'Civic services');
      click(page, 'Build');
      expect(town.built[i]).toBeDefined();
    }
    expect(new Set(Object.values(town.built).map((v) => w.mobiles.get(v.npc)?.vendorKind)).size).toBe(8);
  });
  it('persists shared stories and ties partnership returns to merchant sales and trust', () => {
    const { open, click, m, world: w, ctx, pack, advance } = fixture(point(5782, 1132));
    const npc = ctx.spawnFactory(w, 'carpenter', point(5782, 1133));
    ctx.spawnFactory(w, 'banker', point(5783, 1133));
    expect(open('lives').actions).not.toContain('banker');
    const logs = w.createItem({ itemId: 0x1bdd, parent: pack.serial, amount: 5 });
    const visit = () => click(open('lives'), 'carpenter');
    click(visit(), 'Hear');
    const workshop = click(visit(), 'Deliver');
    expect(w.items.has(logs.serial)).toBe(false);
    click(workshop, 'Invest');
    const life = npc._artisan;
    expect(life.contract?.id).toBe(m.serial);
    expect(visit().actions.join('')).not.toContain('Collect');
    const markets = createMarkets({ world: w });
    markets.purchase(npc, m, 10, Date.now(), 25);
    expect(life.sold).toBe(10);
    const stale = visit();
    npc._customerHistory = new Map([[m.serial, { lastAssault: Date.now() }]]);
    click(stale, 'Collect');
    expect(life.contract.paid).toBe(0);
    advance(10_000);
    click(visit(), 'Make amends');
    click(visit(), 'Collect');
    expect(life.contract.paid).toBe(5);
    expect(visit().actions.join('')).not.toContain('Collect');
    expect(restored(w).mobiles.get(npc.serial)._artisan.contract.paid).toBe(5);
  });
  it('sleeps away from visitors, breeds, migrates, hunts, protects controlled pets and respects winter', () => {
    const p = point(5699, 1113);
    const { world: w, open, click, advance, m, dayNight } = fixture(p);
    click(open('wildlife'), 'Track');
    const h = ledger(w).herd;
    expect(h.animals).toHaveLength(6);
    const pet = w.mobiles.get(h.animals.find((v) => v.kind === 'hare').id);
    pet.controlMaster = m.serial;
    move(w, m, point(5778, 1154));
    advance(20_000);
    expect(h.step).toBe(0);
    move(w, m, p);
    click(open('wildlife'), 'Guard');
    for (let i = 0; i < 22; i++) advance(2000);
    expect(h.hunts).toBe(0);
    expect(h.births).toBeGreaterThan(0);
    expect(h.moves).toBeGreaterThan(0);
    expect(h.animals.some((v) => v.id === pet.serial)).toBe(false);
    expect(w.mobiles.has(pet.serial)).toBe(true);
    dayNight.season = 3;
    const births = h.births;
    for (let i = 0; i < 90; i++) advance(2000);
    expect(h.births).toBe(births);
    expect(h.hunts).toBeGreaterThan(0);
    expect(h.animals.length).toBeLessThanOrEqual(10);
  });
});
function launch({ boats, world, ctx, m }) {
  const boat = boats.placeCanonical(ctx, {
    ownerSerial: m.serial,
    multiId: 0,
    x: 3076,
    y: 800,
    z: -5,
    map: 1,
  });
  m._boardedBoat = boat.serial;
  move(world, m, point(3076, 801, -2));
  boat.boat.riders.add(m.serial);
  boats.raiseAnchor(boat);
  return boat;
}
describe('Regatta with real boats', () => {
  it('counts ordered checkpoints, includes crew, cleans beacons and records the result once', () => {
    const env = fixture(point(3076, 800, -2)),
      { m, boats, world: w, open, click, service } = env;
    const boat = launch(env);
    const crew = player(w, point(3076, 800, -2), 'Lyra').m;
    crew._boardedBoat = boat.serial;
    boat.boat.riders.add(crew.serial);
    click(open('regatta', crew), 'Start', '', crew);
    expect(ledger(w)?.races?.length ?? 0).toBe(0);
    click(open('regatta'), 'Start');
    expect(ledger(w).buoys.length).toBe(8);
    click(open('regatta', crew), 'Spread', '', crew);
    expect(ledger(w).races[0].trim).toBeTruthy();
    for (const dir of ['S', 'E', 'N', 'W']) {
      expect(boats.setFacing(boat, dir)).toBe(true);
      for (let i = 0; i < 16; i++) expect(boats.sailOnce(boat)).toBe(true);
    }
    expect(ledger(w).races).toHaveLength(0);
    expect(ledger(w).records).toHaveLength(1);
    expect(ledger(w).records[0].crew).toBe(2);
    expect(crew._annals.honours).toContain('Beacon runner');
    expect(m._annals.honours).toContain('Beacon runner');
    expect([...w.items.values()].some((it) => it.name?.startsWith('Race beacon'))).toBe(false);
    service.dispose();
    expect(w.events.listenerCount('boat:moved')).toBe(0);
  });
  it('disqualifies a teleported boat and never awards a skipped port', () => {
    const env = fixture(point(3076, 800, -2)),
      { world: w, open, click } = env;
    const boat = launch(env);
    click(open('regatta'), 'Start');
    boat.y += 16;
    w.events.emit('boat:moved', { boat });
    expect(ledger(w).races).toHaveLength(0);
    expect(ledger(w).records).toBeUndefined();
  });
  it('sails all three Trammel stages with a full shard day in each port', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const env = fixture(point(3076, 800, -2), false),
        { world: w, boats, open, click, advance } = env;
      const boat = launch(env);
      click(open('regatta'), 'Start');
      const r = ledger(w).races[0];
      const travel = (dir, n) => {
        expect(boats.setFacing(boat, dir)).toBe(true);
        for (let i = 0; i < n; i++) {
          if (!boats.sailOnce(boat)) throw Error('Grounded at ' + boat.x + ',' + boat.y + ' facing ' + dir);
        }
      };
      const layover = () => {
        expect(r.resumeAt).toBeGreaterThan(Date.now());
        expect(boat.boat.anchored).toBe(true);
        click(open('regatta'), 'Start next');
        expect(r.resumeAt).toBeGreaterThan(0);
        vi.setSystemTime(Date.now() + 1_440_000);
        advance(1_440_000);
        click(open('regatta'), 'Start next');
        expect(r.resumeAt).toBe(0);
        boats.raiseAnchor(boat);
      };
      travel('S', 140);
      travel('E', 1142);
      layover();
      travel('S', 760);
      travel('W', 468);
      travel('S', 268);
      layover();
      travel('N', 268);
      travel('W', 674);
      travel('N', 900);
      expect(ledger(w).records).toHaveLength(1);
      expect(ledger(w).records[0].time).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  }, 15000);
});
