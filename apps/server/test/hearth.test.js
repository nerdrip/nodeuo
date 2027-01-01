import { describe, expect, it, vi } from 'vitest';
import { World } from '../src/world/world.js';
import { restoreWorld, snapshotWorld } from '../src/world/persistence.js';
import { CommandRegistry } from '../src/net/commands.js';
import { validateGumpDefinition } from '../src/net/gump-security.js';
import { createHearth } from '../src/systems/hearth.js';
import { adjustMarket } from '../src/systems/living-markets.js';
import register from '../../scripts/src/commands/system/hearth.js';

const NOW = 1_800_000_000_000;
const MINUTE = 60_000;
const BRITAIN = { map: 1, x: 1495, y: 1629, z: 0 };
const LAB = { map: 1, x: 5782, y: 1132, z: 0 };

function fixture(world = new World(), lab = false) {
  const pos = lab ? LAB : BRITAIN;
  const houses = { houseAt: vi.fn() };
  const hearth = createHearth({ world, houses, lab });
  const town = lab ? 'Green Acres' : 'Britain';
  const env = {
    world, houses, hearth, pos, now: NOW,
    get pot() { return world._livingWorld?.hearth?.[town]; },
    player(serial) {
      const m = serial ? world.mobiles.get(serial) : world.createMobile({ ...pos, name: 'Sage', stam: 5, stamMax: 50 });
      m.isPlayer = true;
      m.client = { mobile: m, send: vi.fn(), sendSystemMessage: vi.fn(),
        ctx: { nodeUOSettings: { value: { features: {} } } } };
      const pack = serial ? [...world.items.values()].find(i => i.parent === m.serial && i.layer === 21)
        : world.createItem({ ...pos, itemId: 0xe75, gumpId: 60, layer: 21, parent: m.serial });
      const d = {
        m,
        put(itemId, amount = 5, extra = {}) {
          return world.createItem({ itemId, amount, x: 30, y: 40, z: 0, parent: pack.serial, ...extra });
        },
        view() { return d.page = hearth.view(m, env.now); },
        click(label) {
          const opts = [...d.page.actions.map(a => a.label), ...d.page.tabs];
          const n = opts.findIndex(name => name.startsWith(label));
          if (n < 0) throw Error('Missing ' + label + ' in ' + JSON.stringify(d.page));
          return d.page = hearth.reply(m, d.page.ticket, n, env.now);
        },
        start(recipe = 'Quay') {
          d.put(0x1ebd);
          d.view();
          d.click(recipe);
          return d.click('Use');
        },
        next(delay = 8000) {
          env.now += delay;
          return d.click(d.page.actions[0].label);
        },
        meal(recipe = 'Quay') {
          d.start(recipe);
          for (let i = 0; i < 3; i++) d.next();
        },
      };
      return d;
    },
    restore() {
      const copy = new World();
      restoreWorld(copy, JSON.parse(JSON.stringify(snapshotWorld(world))));
      const restored = fixture(copy, lab);
      restored.now = env.now;
      return restored;
    },
  };
  return env;
}

describe('The Seven Kitchens', () => {
  it('reserves one pot and one payment even when two cooks start at the same time', () => {
    const e = fixture();
    const a = e.player(), b = e.player();
    const stack = a.put(0x1ebd, 6);
    const gold = b.put(0xeed, 25);
    a.view(); b.view();
    expect(e.world._livingWorld).toBeUndefined();
    a.click('Miller'); b.click('Ember');
    a.click('Use'); b.click('Buy');
    expect(stack.amount).toBe(1);
    expect(gold.amount).toBe(25);
    expect(e.pot).toMatchObject({ id: 1, step: 0, cooks: [a.m.serial] });
    expect(b.page.title).toContain('Miller');
  });

  it('preserves the local wheat reserve, rejects moved stacks, and consumes paid supplies on a new order', () => {
    const e = fixture();
    const a = e.player();
    const stack = a.put(0x1ebd, 8);
    const gold = a.put(0xeed, 25);
    a.view(); a.click('Quay');
    stack.blessed = true;
    a.click('Use');
    expect(stack.amount).toBe(8);
    a.click('Quay');
    adjustMarket(e.world, 'Britain', 4, -21, e.now);
    a.click('Buy');
    expect(gold.amount).toBe(25);
    expect(e.pot).toBeUndefined();
    adjustMarket(e.world, 'Britain', 4, 1, e.now);
    a.click('Quay'); a.click('Buy');
    expect(gold.amount).toBe(10);
    expect(e.world._livingWorld.markets['Britain:4'].stock).toBe(40);
    e.now += 5 * MINUTE;
    expect(a.view().actions[0].label).toBe('Quay flatbread');
    expect(a.click('Quay').actions.map(op => op.label)).toEqual(['Check kitchen']);
  });

  it('scores each timing window once, rewards collaboration and the harvest, and retains oak smoke on restart', () => {
    const e = fixture();
    e.world._farming = { version: 1, plots: {}, markets: { Britain: { until: NOW + 2 * MINUTE } } };
    const cook = e.player(), helper = e.player();
    const firewood = cook.put(0x1bdd, 6);
    cook.start();
    cook.click('Smoke');
    expect(firewood.amount).toBe(1);
    helper.view();
    cook.click('Knead');
    expect(e.pot.step).toBe(0);
    cook.next(3000);
    helper.click('Knead');
    expect(e.pot).toMatchObject({ step: 1, stars: 1 });
    helper.m.skills = { 14: 100 };
    helper.next(16000);
    expect(e.pot).toMatchObject({ step: 2, stars: 2 });
    const copy = e.restore();
    const chef = copy.player(cook.m.serial);
    chef.view();
    chef.next(18000);
    expect(copy.pot).toMatchObject({ servings: 5, stars: 2, energy: 19, until: copy.now + 10 * MINUTE });
    expect(copy.world._livingWorld.news[0].text).toContain('Quay');
  });

  it('limits each guest to one portion, rechecks combat and flags, and protects the last serving', () => {
    const e = fixture();
    const cook = e.player(), other = e.player(), last = e.player(), extra = e.player();
    cook.meal();
    for (const guest of [other, last, extra]) guest.view();
    other.m.client.combatant = 1;
    other.click('Eat');
    expect(other.m.stam).toBe(5);
    other.m.client.combatant = 0;
    other.view();
    other.m.flags |= 0x40;
    other.click('Eat');
    expect(e.pot.servings).toBe(3);
    other.m.flags = 0;
    other.view();
    other.click('Eat');
    expect(other.m.stam).toBe(26);
    expect(other.page.actions.map(a => a.label)).toEqual(['Check kitchen']);
    cook.click('Eat');
    last.click('Eat');
    extra.click('Eat');
    expect(e.pot.servings).toBe(0);
    expect(extra.m.stam).toBe(5);
    expect(e.pot.guests).toHaveLength(3);
    expect(extra.page.actions[0].label).toContain('Quay');
  });

  it('rechecks worker, parcel, town and range on delivery and writes the citizen memory once', () => {
    const e = fixture();
    const chef = e.player();
    const worker = e.world.createMobile({ ...BRITAIN, name: 'Mila' });
    Object.assign(worker, { vendorKind: 'blacksmith', _artisan: { hunger: 50, fatigue: 19 } });
    chef.meal();
    chef.click('Pack');
    worker.hidden = true;
    chef.click('Serve Mila');
    expect(worker._artisan.hunger).toBe(50);
    worker.hidden = false;
    const r = e.restore();
    const lunch = r.player(chef.m.serial);
    const smith = r.world.mobiles.get(worker.serial);
    lunch.view();
    lunch.click('Delivery');
    lunch.m.x += 8;
    lunch.click('Serve');
    expect(smith._artisan.hunger).toBe(50);
    lunch.m.x -= 8;
    lunch.click('Check nearby');
    const ticket = lunch.page.ticket;
    lunch.click('Serve');
    expect(r.hearth.reply(lunch.m, ticket, 1, r.now)).toBeNull();
    expect(smith._artisan).toMatchObject({ hunger: 10, fatigue: 9 });
    expect(smith._artisan.memories).toHaveLength(1);
    expect(lunch.m._annals.hearth).toMatchObject({ deliveries: 1 });
    expect(lunch.m._annals.hearth.parcel).toBeUndefined();
  });

  it('expires parcels independently of the table and refuses vendors on another layer', () => {
    const e = fixture();
    const a = e.player();
    const npc = e.world.createMobile({ ...BRITAIN, name: 'Ada' });
    Object.assign(npc, { vendorKind: 'tailor', _artisan: { hunger: 12 }, nodeUOWorldLayer: 'other' });
    a.meal(); a.click('Pack');
    expect(a.page.actions).toHaveLength(1);
    delete npc.nodeUOWorldLayer;
    e.now += 4 * MINUTE;
    a.view();
    expect(a.click('Delivery').actions).toHaveLength(2);
    e.now += MINUTE;
    a.click('Serve');
    expect(npc._artisan.hunger).toBe(12);
    expect(a.page.subtitle).toContain('Pick up');
  });

  it('earns repeatable recipe records but unique honours in Green Acres', () => {
    const e = fixture(new World(), true);
    const a = e.player();
    for (const recipe of ['Quay', 'Miller', 'Ember', 'Quay']) {
      a.meal(recipe);
      a.click('Eat');
      e.now += 3 * MINUTE;
    }
    expect(a.m._annals.honours).toEqual(['Golden Ladle', 'Seven Ports Taster']);
    expect(a.m._annals.hearth.tasted).toHaveLength(3);
    expect(a.m.stam).toBe(50);
    expect(e.world._livingWorld.hearth.Britain).toBeUndefined();
    expect(a.view().title).toContain('Green Acres');
    expect(a.click('Diary').lines[0]).toContain('3 stars');
  });

  it('uses a distinct control range per stock gump and ignores a switch disabled after opening', () => {
    const e = fixture();
    const a = e.player();
    const commands = new CommandRegistry();
    const gumps = { send: vi.fn() };
    const stop = register({ commands, gumps, systems: { hearth: e.hearth } });
    const command = commands.commands.get('hearth');
    expect(command.access).toBe('Player');
    const state = a.m.client;
    command.run({ state });
    const first = spec => [...validateGumpDefinition(spec).metadata.buttons].find(i => i > 0);
    const [, spec, reply] = gumps.send.mock.lastCall;
    expect(spec.gumpId).toBe(0x48454152);
    reply({ buttonId: first(spec) });
    const [, next, start] = gumps.send.mock.lastCall;
    expect(first(next)).not.toBe(first(spec));
    const gold = a.put(0xeed, 20);
    state.ctx.nodeUOSettings.value.features['adventure.hearth'] = false;
    start({ buttonId: first(next) });
    expect(gold.amount).toBe(20);
    expect(e.pot).toBeUndefined();
    expect(a.view()).toBeNull();
    stop();
    expect(commands.commands.has('hearth')).toBe(false);
  });
});
