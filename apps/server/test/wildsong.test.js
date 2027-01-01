import { describe, expect, it, vi } from 'vitest';
import { World } from '../src/world/world.js';
import { snapshotWorld, restoreWorld } from '../src/world/persistence.js';
import { CommandRegistry } from '../src/net/commands.js';
import { validateGumpDefinition } from '../src/net/gump-security.js';
import { createWildsong } from '../src/systems/wildsong.js';
import { clue, HERD, key, MINUTE, PASS, sites } from '../src/systems/wildsong-field.js';
import { adjustMarket } from '../src/systems/living-markets.js';
import register from '../../scripts/src/commands/system/wildsong.js';

const NOW = 2_000_000 * PASS;
const britain = sites(false).find(s => s.town === 'Britain');
function login(m) {
  m.isPlayer = true;
  m.client = { mobile: m, send: vi.fn(), sendSystemMessage: vi.fn(),
    ctx: { nodeUOSettings: { value: { features: {} } } } };
}

function fixture({ lab = false, site = lab ? sites(true)[0] : britain, world = new World(), serial } = {}) {
  const { x, y, z, map } = site;
  const m = serial ? world.mobiles.get(serial) : world.createMobile({ x, y, z, map, name: 'Wren', str: 100 });
  login(m);
  const pack = serial ? [...world.items.values()].find(i => i.parent === serial && i.layer === 21)
    : world.createItem({ itemId: 0xe75, gumpId: 0x3c, layer: 21, parent: m.serial, x: 0, y: 0, z: 0 });
  const put = (itemId, amount = 5, extra = {}) => world.createItem({
    itemId, amount, parent: pack.serial, x: 44, y: 44, z: 0, ...extra,
  });
  const dayNight = { hourOfDay: () => 10 };
  const houses = { houseAt: vi.fn() };
  const service = createWildsong({ world, dayNight, lab, houses });
  const d = {
    dayNight, houses, m, world, service, put, now: NOW,
    move(dx, dy) {
      Object.assign(m, { x: x + dx, y: y + dy, z, map });
      world.sectors.moveMobile(m);
    },
    view() { return d.page = service.view(m, d.now); },
    click(label) {
      const current = d.page;
      const i = [...current.actions.map(a => a.label), ...current.tabs].findIndex(name => name.startsWith(label));
      if (i < 0) throw Error('Missing ' + label + ' in ' + JSON.stringify(current));
      return d.page = service.reply(m, current.ticket, i, d.now);
    },
    restore() {
      const copy = new World();
      restoreWorld(copy, JSON.parse(JSON.stringify(snapshotWorld(world))));
      return fixture({ lab, site, world: copy, serial: m.serial });
    },
    get run() { return m._annals?.wildsong?.run; },
  };
  return d;
}

function track(d, quiet = false) {
  d.move(0, 0);
  d.view();
  d.click(quiet ? 'Quiet trail' : 'Start here');
  d.move(16, 0);
  d.click('Listen');
  d.move(16, 16);
  d.click('Listen');
}
function solve(d, quiet = false) {
  track(d, quiet);
  const name = HERD[d.run.id][0];
  d.click(name);
  d.move(0, 0);
  d.click('Check position');
  return name;
}

describe('Wildsong / field notes', () => {
  it('exposes an unambiguous three-trait key at every reading order', () => {
    expect(new Set(HERD.map((_, id) => key(id))).size).toBe(8);
    for (const offset of [0, 1, 2]) {
      const clues = HERD.map((_, id) => [0, 1, 2].map(i => clue({ id, offset }, i)).join('|'));
      expect(new Set(clues).size).toBe(8);
    }
  });

  it('walks actual non-collinear stations, rejects distant releases and reloads the same trail', () => {
    const d = fixture();
    d.view();
    expect(d.world._livingWorld).toBeUndefined();
    expect(d.m._annals).toBeUndefined();
    d.click('Start');
    d.click('Listen');
    expect(d.run.points).toHaveLength(1);
    d.move(13, 0);
    d.click('Listen');
    d.move(25, 0);
    expect(d.click('Listen').lines.join(' ')).toContain('line');
    expect(d.run.points).toHaveLength(2);
    const r = d.restore();
    expect(r.run).toEqual(d.run);
    r.now += PASS;
    r.view();
    r.move(15, 15);
    expect(r.click('Listen').actions).toHaveLength(8);
    r.click(HERD[r.run.id][0]);
    expect(r.page.actions.map(a => a.label)).not.toContain('Release into shelter');
    r.move(1, 0);
    r.click('Check position');
    r.move(8, 0);
    r.click('Release');
    expect(r.run.solved).toBe(true);
    r.move(0, 0);
    r.click('Check position');
    const ticket = r.page.ticket;
    r.click('Release');
    expect(r.run).toBeUndefined();
    expect(r.service.reply(r.m, ticket, 0, r.now)).toBeNull();
    expect(r.world._livingWorld.wildsong.Britain.shelter).toBe(r.now + PASS);
    expect(r.restore().world._livingWorld.wildsong.Britain.shelter).toBe(r.now + PASS);
    expect(r.page.actions.some(a => a.label === 'Start here')).toBe(false);
  });

  it('uses the original conditions after the weather changes, then shares shelter with another player', () => {
    const d = fixture();
    Object.assign(d.dayNight, { weatherKind: 1, weatherIntensity: 45 });
    d.view();
    d.click('Start');
    d.move(10, 0);
    d.click('Listen');
    expect(d.run.points).toHaveLength(1);
    d.dayNight.weatherKind = 0xfe;
    d.m.skills = { 39: 50, 3: 50 };
    d.click('Listen');
    expect(d.page.lines.join(' ')).toContain('  -  ');
    d.move(10, 10);
    d.click('Listen');
    const id = d.run.id;
    d.click(HERD[id][0]);
    d.move(0, 0);
    d.click('Check position');
    d.click('Release');
    expect(d.m._annals.wildsong.entries[id].forms.Storm).toBe(true);
    expect(d.world._livingWorld.wildsong.Britain.shelter).toBe(NOW + 25 * MINUTE);
    const other = fixture({ world: d.world });
    other.view();
    other.click('Start');
    other.move(7, 0);
    other.click('Listen');
    expect(other.run.points).toHaveLength(2);
    other.now += 26 * MINUTE;
    other.view();
    other.move(7, 7);
    other.click('Listen');
    expect(other.run.points).toHaveLength(2);
  });

  it('limits the scent aid to a nearby owned, living, visible pet outside quiet mode', () => {
    const d = fixture();
    const pet = d.world.createMobile({ x: britain.x + 16, y: britain.y + 16, z: 0, map: 1 });
    Object.assign(pet, { controlled: true, controlMaster: d.m.serial, summoned: true });
    track(d);
    expect(d.page.actions).toHaveLength(8);
    pet.summoned = false;
    pet.controlMaster = 9999;
    expect(d.view().actions).toHaveLength(8);
    pet.controlMaster = d.m.serial;
    pet.hidden = true;
    expect(d.view().actions).toHaveLength(8);
    pet.hidden = false;
    expect(d.view().actions).toHaveLength(4);
    expect(d.page.actions.some(x => x.label === HERD[d.run.id][0])).toBe(true);
    d.click(d.page.actions.find(a => a.label !== HERD[d.run.id][0]).label);
    expect(d.run.points).toHaveLength(2);
    d.click('Listen');
    expect(d.run.points).toHaveLength(2);
    d.move(16, 23);
    d.click('Listen');
    expect(d.run.points).toHaveLength(3);
  });

  it('restarts on a quiet mistake and awards all species, weather and quiet seals in a bounded folio', () => {
    const d = fixture({ lab: true });
    track(d, true);
    d.click(HERD[(d.run.id + 1) % 8][0]);
    expect(d.run).toBeUndefined();
    expect(d.m._annals.wildsong.visited).toEqual({});
    for (let k = 0; k < 24; k++) {
      d.now = NOW + PASS * k;
      d.dayNight.hourOfDay = () => k < 8 ? 12 : 22;
      if (k >= 16) Object.assign(d.dayNight, { weatherKind: 3, weatherIntensity: 50 });
      solve(d, true);
      d.click('Release');
    }
    const { honours, rows, wildsong } = d.m._annals;
    expect(honours).toEqual(['Echo Reader', 'Keeper of the Chorus', 'Silent Cartographer', 'All Weathers']);
    expect(rows.length).toBeLessThanOrEqual(20);
    expect(Object.keys(wildsong.entries)).toHaveLength(8);
    expect(Object.keys(wildsong.visited)).toEqual(['Green Acres']);
    expect(d.click('Folio').subtitle).toContain('24 of 24');
  });

  it('starts in every real district and keeps the practice grounds separate', () => {
    const ids = new Set();
    for (const site of sites(false)) {
      const d = fixture({ site });
      d.view();
      d.click('Start');
      expect(d.run.town).toBe(site.town);
      ids.add(d.run.id);
    }
    expect(ids.size).toBe(7);
    expect(fixture({ lab: true, site: britain }).view().actions.some(a => a.label === 'Start here')).toBe(false);
    expect(fixture({ site: sites(true)[0] }).view().actions.some(a => a.label === 'Start here')).toBe(false);
  });
});

describe('Wildsong / workshops and shared posts', () => {
  it('fits a shared vane with real iron, rechecks another builder, and spends no protected material', () => {
    const a = fixture();
    const b = fixture({ world: a.world });
    a.m.skills = { 38: 60 };
    a.put(0x1bf2, 5, { questItem: true });
    a.view();
    expect(a.click('Shelter').actions.some(v => v.label.startsWith('Fit'))).toBe(false);
    const iron = a.put(0x1bf2, 7);
    const reserve = b.put(0x1bf2);
    a.click('Refresh');
    b.view();
    b.click('Shelter');
    a.click('Fit');
    b.click('Fit');
    expect(iron.amount).toBe(2);
    expect(reserve.amount).toBe(5);
    expect(a.world._livingWorld.wildsong.Britain.vane).toBe(NOW + 30 * MINUTE);
    b.click('Trail');
    b.click('Start');
    b.move(10, 0);
    b.click('Listen');
    expect(b.click('Use wind vane').actions).toHaveLength(8);
    b.click(HERD[(b.run.id + 1) % 8][0]);
    expect(b.page.actions.some(v => v.label.startsWith('Use'))).toBe(false);
  });

  it('keeps wheat when the order changes, then supplies only the agreed workshop', () => {
    const d = fixture();
    const wheat = d.put(0x1ebd, 6);
    solve(d);
    adjustMarket(d.world, 'Britain', 2, -15, NOW);
    d.click('Lead');
    expect(wheat.amount).toBe(6);
    expect(d.run.solved).toBe(true);
    const ticket = d.page.ticket;
    d.click('Lead');
    expect(d.service.reply(d.m, ticket, 2, NOW)).toBeNull();
    expect(wheat.amount).toBe(1);
    expect(d.world._livingWorld.markets['Britain:2'].stock).toBe(62);
    expect(d.world._livingWorld.wildsong).toBeUndefined();
  });

  it('binds one signed tradeable book per sighting, survives save, rejects a switched or protected stack', () => {
    const d = fixture();
    const name = solve(d);
    d.click('Release');
    d.put(0x1bdd, 5, { blessed: true });
    d.click('Folio');
    d.click(name);
    expect(d.page.actions).toHaveLength(1);
    const logs = d.put(0x1bdd, 10);
    d.click('Folio');
    d.click(name);
    logs.hue = 12;
    d.click('Bind');
    expect(logs.amount).toBe(10);
    logs.hue = 0;
    d.click('Folio');
    d.click(name);
    d.click('Bind');
    expect(logs.amount).toBe(5);
    expect(d.page.actions).toHaveLength(1);
    const books = [...d.restore().world.items.values()].filter(i => i.script === 'readable-book');
    expect(books).toHaveLength(1);
    expect(books[0]).toMatchObject({ title: 'Wildsong - ' + name, author: 'Wren', readOnly: true, movable: true });
    expect(books[0].pages.every(p => p.length <= 8 && p.every(line => line.length <= 20))).toBe(true);
  });
});

describe('Wildsong / classic gump boundary', () => {
  it('rechecks the location, life, ownership, age and live switch on every reply', () => {
    const d = fixture();
    for (const state of [{ map: 0 }, { hidden: true }, { nodeUOWorldLayer: 'other' }, { _boardedBoat: 1 }]) {
      d.move(0, 0);
      d.view();
      Object.assign(d.m, state);
      d.click('Start');
      expect(d.run).toBeUndefined();
      for (const key of Object.keys(state)) delete d.m[key];
    }
    d.move(0, 0);
    d.view();
    d.houses.houseAt.mockReturnValue({});
    d.click('Start');
    expect(d.run).toBeUndefined();
    d.houses.houseAt.mockReturnValue(null);
    const old = d.view().ticket;
    d.view();
    expect(d.service.reply(d.m, old, 0, NOW)).toBeNull();
    d.now += 3 * MINUTE;
    d.click('Start');
    expect(d.run).toBeUndefined();
    d.m.dead = true;
    expect(d.click('Start')).toBeNull();
    d.m.dead = false;
    d.view();
    login(d.m);
    expect(d.click('Start')).toBeNull();
    d.view();
    d.m.client.ctx.nodeUOSettings.value.features['adventure.wildsong'] = false;
    expect(d.click('Start')).toBeNull();
    expect(d.run).toBeUndefined();
  });

  it('registers a player command and validates stock controls, duplicate clicks and shutdown', () => {
    const d = fixture();
    const commands = new CommandRegistry();
    const gumps = { send: vi.fn() };
    const stop = register({ commands, gumps, systems: { wildsong: d.service } });
    const cmd = commands.commands.get('wildsong');
    const state = d.m.client;
    expect(cmd.access).toBe('Player');
    cmd.run({ state });
    const [, panel, callback] = gumps.send.mock.lastCall;
    const first = spec => [...validateGumpDefinition(spec).metadata.buttons].find(i => i > 0);
    const start = first(panel);
    expect(start).toBeGreaterThan(0);
    expect(panel.layout).not.toContain('tilepicfit');
    callback({ buttonId: start });
    callback({ buttonId: start });
    expect(gumps.send).toHaveBeenCalledTimes(2);
    expect(validateGumpDefinition(gumps.send.mock.lastCall[1]).metadata.buttons.has(start)).toBe(false);
    d.move(15, 0);
    gumps.send.mock.lastCall[2]({ buttonId: first(gumps.send.mock.lastCall[1]) });
    d.move(15, 15);
    gumps.send.mock.lastCall[2]({ buttonId: first(gumps.send.mock.lastCall[1]) });
    const [, choice, answer] = gumps.send.mock.lastCall;
    expect(validateGumpDefinition(choice).metadata.buttons.size).toBe(13);
    expect(choice.texts).toContain(key(d.run.id));
    state.ctx.nodeUOSettings.value.features['adventure.wildsong'] = false;
    answer({ buttonId: first(choice) + d.run.id });
    cmd.run({ state });
    expect(d.run.solved).toBeUndefined();
    expect(state.sendSystemMessage).toHaveBeenLastCalledWith('The field guild is closed.');
    stop();
    expect(commands.commands.has('wildsong')).toBe(false);
  });
});
