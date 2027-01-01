import { describe, expect, it, vi } from 'vitest';
import { World } from '../src/world/world.js';
import { setItemParent } from '../src/world/items.js';
import { createWorldQueryApi } from '../src/world/query-api.js';
import { snapshotWorld, restoreWorld } from '../src/world/persistence.js';
import { CommandRegistry } from '../src/net/commands.js';
import { validateGumpDefinition } from '../src/net/gump-security.js';
import { HouseRegistry } from '../src/systems/housing/houses.js';
import { createLivingWorld } from '../src/systems/living-world.js';
import register from '../../scripts/src/commands/housing/heirlooms.js';

const POS = { x: 5782, y: 1132, z: 0, map: 1 };

function fixture(world = new World()) {
  const commands = new CommandRegistry();
  const houses = new HouseRegistry();
  houses.attachWorld(world);
  if (world._persistedHouses) houses.restoreSnapshot(world._persistedHouses);
  const livingWorld = createLivingWorld({ world, houses, dayNight: { hourOfDay: () => 10 } });
  const api = { world, commands, query: createWorldQueryApi(world), systems: { livingWorld },
    gumps: { send(state, spec, reply) {
      expect(spec.definitionId).toBe('server:ventures:heirlooms');
      expect(spec.gumpId).toBe(0x48454952);
      const layout = validateGumpDefinition(spec).layout;
      const controls = new Map();
      for (const match of layout.matchAll(/\{ button (\d+) (\d+) 4005 4007 1 0 (\d+) \} \{ croppedtext \d+ \d+ \d+ 24 1153 (\d+) \}/g)) {
        const [,x,y,id,i] = match;
        const key = x + ',' + y;
        expect([...controls.values()].some(v => v.key === key)).toBe(false);
        controls.set(spec.texts[+i], { key, id: +id, run: () => reply({ buttonId: +id }) });
      }
      state.panel = { texts: spec.texts, controls };
    } },
  };
  const dispose = register(api);
  return {
    api, houses, life: livingWorld, world, dispose,
    restore() {
      const copy = new World();
      restoreWorld(copy, JSON.parse(JSON.stringify(snapshotWorld(world))));
      return fixture(copy);
    },
    player(name = 'Elda', serial) {
      const m = serial ? world.mobiles.get(serial) : world.createMobile({ ...POS, name, str: 100 });
      m.isPlayer = true;
      m.accountName = name + '-private-account';
      const state = m.client = { mobile: m, send: vi.fn(), sendSystemMessage: vi.fn(), ctx: {
        nodeUOSettings: { value: { features: {} } },
      } };
      const pack = serial ? [...world.items.values()].find(i => i.parent === serial && i.layer === 21)
        : world.createItem({ ...POS, itemId: 0xe75, gumpId: 60, layer: 21, parent: m.serial });
      const d = {
        m, state, pack,
        put(title = 'Brass clock', made = true, art = 0x104b) {
          const item = world.createItem({ ...POS, itemId: art, name: title, parent: pack.serial });
          if (made) world.events.emit('craft:completed', { crafter: m, result: { ok: true, item } });
          return item;
        },
        publish(item) {
          const row = livingWorld.inventory(m).find(r => r.serial === item.serial);
          expect(livingWorld.record(m, { action: 'exhibit', ...row })).toContain('public display');
        },
        get all() { return state.panel.texts.join('|'); },
        open(args = []) { commands.commands.get('heirlooms').run({ state }, args); },
        control(label) {
          const keys = [...state.panel.controls.keys()];
          const actual = keys.find(k => k === label) ?? keys.find(k => k.startsWith(label));
          if (!actual) throw Error('Missing: ' + label + ' in ' + JSON.stringify(keys));
          return state.panel.controls.get(actual);
        },
        click(...labels) { for (const label of labels) d.control(label).run(); },
      };
      return d;
    },
  };
}

describe('Heirlooms / private workbench', () => {
  it('can begin private records, pin, compare and forget a missing item without tracking the new owner', () => {
    const e = fixture();
    const a = e.player(), b = e.player('Mara');
    const item = a.put('Glass clock', false);
    a.put('Tower clock');
    a.open();
    a.click('My case', '[0] Glass clock', 'Begin item history', 'Pin for comparison');
    expect(item._legend.entries[0].kind).toBe('bound');
    expect(e.world._museum).toBeUndefined();
    a.click('Back', '[1] Tower clock', 'Compare with pin');
    expect(a.all).toContain('Same design');
    const old = a.control('Open pinned item');
    setItemParent(e.world, item, b.pack.serial);
    old.run();
    expect(a.all).toContain('Not carried');
    expect(a.all).not.toContain('Mara');
    expect(a.all).not.toContain('Glass clock');
    a.click('Remove pin');
    expect(a.m._annals.heirlooms.pin).toBeNull();
  });

  it('honours all three new marks on pledged pieces and never awards earlier work retroactively', () => {
    const e = fixture();
    const a = e.player();
    const item = a.put();
    const reforge = () => e.world.events.emit('craft:reforged', { item, actor: a.m });
    reforge();
    a.open(); a.click('My case', '[2]', 'Commission', 'Pledge / Reforged');
    expect(a.all).not.toContain('Claim seal');
    reforge();
    a.click('Check progress');
    const claim = a.control('Claim seal');
    claim.run(); claim.run();
    expect(a.m._annals.heirlooms.finished).toEqual(['reforged']);
    a.open(); a.click('My case', '[3]', 'Commission', 'Pledge / Victory');
    setItemParent(e.world, item, a.m.serial);
    item.layer = 1;
    e.world.events.emit('mobile:killed', { victim: { name: 'Giant', hpMax: 350 }, killer: a.m });
    a.click('Check progress', 'Claim seal');
    a.open(); a.click('My case', '[4]', 'Commission', 'Pledge / Recovered');
    const corpse = e.world.createItem({ ...POS, itemId: 0x2006 });
    setItemParent(e.world, item, corpse.serial);
    item.layer = 0;
    a.click('Check progress');
    expect(a.all).not.toContain('Claim seal');
    setItemParent(e.world, item, a.pack.serial);
    a.click('Check progress', 'Claim seal');
    expect(a.m._annals.honours).toContain('Keeper of Three Marks');
    expect(a.m._annals.heirlooms.finished).toEqual(['reforged', 'triumph', 'returned']);
  });

  it('persists an active commission, only checks retained new events and rechecks possession on claim', () => {
    const e = fixture();
    const a = e.player();
    const item = a.put();
    a.open(); a.click('My case', '[1]', 'Commission', 'Pledge / Reforged');
    const r = e.restore();
    const chef = r.player('Elda', a.m.serial);
    const copy = r.world.items.get(item.serial);
    r.world.events.emit('craft:reforged', { item: copy, actor: chef.m });
    chef.open(); chef.click('Commissions');
    const claim = chef.control('Claim seal');
    setItemParent(r.world, copy, null);
    claim.run();
    expect(chef.m._annals.heirlooms.finished).toBeUndefined();
    chef.click('Commissions', 'Release pledge');
    expect(chef.m._annals.heirlooms.job).toBeNull();
  });

  it('combines term search, filters, sorting, paging and public design matching', () => {
    const e = fixture();
    const a = e.player();
    for (let k = 0; k < 8; k++) a.put('Brass tower ' + k);
    a.put('Lime');
    const other = e.player('Reed');
    other.publish(other.put('Brass beacon'));
    other.publish(other.put('Ruby glass', true, 0x13b9));
    a.open(['tower', 'BRASS']);
    expect(a.all).toContain('8 pieces');
    a.click('Theme', 'Sort', 'Next');
    expect(a.all).toContain('Page 2 of 2');
    a.click('[1]', 'Public design matches');
    expect(a.all).toContain('Brass beacon');
    expect(a.all).not.toContain('Ruby glass');
    a.click('Clear filters');
    expect(a.all).toContain('Ruby glass');
  });

  it('flags new events on the pin and recognises matching maker marks across distinct designs', () => {
    const e = fixture();
    const a = e.player();
    const item = a.put();
    a.put('Glass sword', true, 0x13b9);
    a.open();
    a.click('My case', '[1] Brass', 'Pin for comparison');
    e.world.events.emit('craft:reforged', { item, actor: a.m });
    a.click('Desk');
    expect(a.all).toContain('New marks');
    a.click('Inspect pin', 'Full entry', 'Next');
    expect(a.all).toContain('Reforged by Elda');
    a.click('Desk', 'My case', '[1] Glass', 'Compare with pin', 'Study matching marks');
    expect(a.m._annals.honours).toContain('Collector of Signatures');
  });
});

describe('Heirlooms / public and physical tours', () => {
  it('completes the eight-mark passport from actual crafting, battle, recovery, binding and inheritance', () => {
    const e = fixture();
    const host = e.player(), heir = e.player('Heir'), guest = e.player('Reader');
    const plain = host.put('Watch', false);
    e.life.record(host.m, { action: 'start', ...e.life.inventory(host.m)[0] });
    host.publish(plain);
    const item = host.put();
    const corpse = e.world.createItem({ ...POS, itemId: 0x2006 });
    setItemParent(e.world, item, corpse.serial);
    setItemParent(e.world, item, host.pack.serial);
    e.world.events.emit('craft:reforged', { item, actor: host.m });
    setItemParent(e.world, item, host.m.serial);
    item.layer = 1;
    e.world.events.emit('mobile:killed', { victim: { name: 'Giant', hpMax: 350 }, killer: host.m });
    item.layer = 0;
    setItemParent(e.world, item, host.pack.serial);
    heir.m.client = null;
    heir.m.accountName = host.m.accountName;
    host.state.account = { characters: [{ mobileSerial: heir.m.serial }] };
    const row = e.life.inventory(host.m).find(r => r.serial === item.serial);
    expect(e.life.record(host.m, { action: 'inherit', heir: heir.m.serial, ...row })).toContain('original heirloom');
    heir.m.client = heir.state;
    heir.publish(item);
    const answers = { made: 'Crafted', bound: 'First record', lost: 'Lost', returned: 'Recovered', reforged: 'Reforged',
      triumph: 'Victory', keeper: 'New keeper', inheritance: 'Inherited' };
    const expected = [...new Set(e.life.archives(guest.m, 'museum').flatMap(r => r.entries.map(mark => mark.kind)))];
    expect(expected).toHaveLength(8);
    guest.open(); guest.click('Passport');
    for (const kind of expected) guest.click('Next unseen mark', 'Test me', answers[kind]);
    expect(guest.m._annals.honours).toEqual(['Museum Guide', 'Historian of the Eight']);
    expect(guest.m._annals.heirlooms.marks).toEqual(expected);
    guest.click('Next unseen mark');
    expect(guest.state.sendSystemMessage).toHaveBeenLastCalledWith('No new marks are available on this tour.');
  });

  it('reconstructs the first occurrence of five distinct event types and checks withdrawals mid-puzzle', () => {
    const e = fixture();
    const host = e.player(), guest = e.player('Reader');
    const item = host.put();
    const corpse = e.world.createItem({ ...POS, itemId: 0x2006 });
    setItemParent(e.world, item, corpse.serial);
    setItemParent(e.world, item, host.pack.serial);
    for (let i = 0; i < 2; i++) e.world.events.emit('craft:reforged', { item, actor: host.m });
    setItemParent(e.world, item, host.m.serial);
    item.layer = 1;
    e.world.events.emit('mobile:killed', { victim: { name: 'Giant', hpMax: 350 }, killer: host.m });
    host.publish(item);
    guest.open();
    guest.click('Public tours', '[6]', 'Bind lost pages', 'Reforged');
    expect(guest.all).toContain('Bind lost pages');
    guest.click('Bind lost pages', 'Crafted', 'Lost');
    e.life.record(host.m, { action: 'withdraw' });
    guest.click('Recovered');
    expect(guest.all).not.toContain('Brass clock');
    expect(guest.m._annals?.honours).toBeUndefined();
    host.publish(item);
    guest.click('Public tours', '[6]', 'Bind lost pages', 'Crafted', 'Lost', 'Recovered', 'Reforged', 'Victory');
    expect(guest.m._annals.honours).toEqual(['Binder of Lost Pages', 'Chronologist']);
  });

  it('validates a copied exhibit before each answer and retains only a kind, never an identity or serial', () => {
    const e = fixture();
    const guest = e.player('Guest'), host = e.player();
    const clock = host.put();
    host.publish(clock);
    guest.open(); guest.click('Public tours', '[1]', 'Test me', 'Recovered');
    expect(guest.m._annals?.heirlooms).toBeUndefined();
    guest.click('Test me');
    const old = guest.control('Crafted');
    e.life.record(host.m, { action: 'withdraw' });
    old.run();
    expect(guest.m._annals?.heirlooms).toBeUndefined();
    host.publish(clock);
    guest.click('Passport', 'Next unseen mark', 'Test me', 'Crafted');
    expect(guest.m._annals.heirlooms).toEqual({ marks: ['made'], cabinet: false });
    expect(guest.all).not.toContain(host.m.accountName);
    expect(guest.all).not.toContain(String(clock.serial));
    expect(guest.all).not.toContain(host.m.name);
  });

  it('opens only an approved cabinet and repeats the house access test in a pending quiz', () => {
    const e = fixture();
    const host = e.player(), guest = e.player('Visitor');
    const house = e.houses.place(host.m, { x1: POS.x - 6, x2: POS.x + 6, y1: POS.y - 6, y2: POS.y + 6, map: 1 });
    host.publish(host.put());
    host.open(); host.click('Exhibition planner', 'From Hammer', 'Cancel');
    expect(e.life.gallery(host.m).venue).toBeNull();
    host.click('From Hammer', 'Open cabinet here');
    expect(e.life.gallery(host.m).venue.title).toBe('From Hammer to Hero');
    guest.open(); guest.click('Visit a cabinet');
    expect(guest.all).not.toContain('Brass clock');
    house.isPublic = true;
    guest.click('Visit a cabinet', '[1]', 'Test me');
    house.isPublic = false;
    guest.click('Crafted');
    expect(guest.m._annals?.heirlooms).toBeUndefined();
    house.isPublic = true;
    guest.click('Visit a cabinet', '[1]', 'Test me', 'Crafted');
    expect(guest.m._annals.honours).toContain('Cabinet Reader');
    expect(guest.m._annals.heirlooms.cabinet).toBe(true);
    house.ownerSerial = guest.m.serial;
    guest.click('Visit a cabinet');
    expect(guest.all).not.toContain('Brass clock');
  });

  it('rejects stale menus, dead users, and the live switch even in a callback', () => {
    const e = fixture();
    const a = e.player();
    const item = a.put('Test', false);
    a.open(); a.click('My case', '[0]');
    const old = a.control('Begin item history');
    a.open();
    old.run();
    expect(item._legend).toBeUndefined();
    a.click('My case', '[0]');
    a.m.dead = true;
    a.click('Begin item history');
    expect(item._legend).toBeUndefined();
    a.m.dead = false;
    a.open(); a.click('My case', '[0]');
    a.state.ctx.nodeUOSettings.value.features['adventure.heirlooms'] = false;
    a.click('Begin item history');
    a.open();
    expect(a.state.sendSystemMessage).toHaveBeenLastCalledWith('The desk is closed.');
    expect(item._legend).toBeUndefined();
    e.dispose();
    expect(e.api.commands.commands.has('heirlooms')).toBe(false);
  });
});
