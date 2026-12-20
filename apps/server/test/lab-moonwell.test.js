import { describe, expect, it, vi } from 'vitest';
import { center, prepareTown, zoneFor, zones } from '../src/lab/green-acres.js';
import { nearestStation, stationForUse, stationNotes } from '../src/lab/field-guide.js';
import { townRevision } from '../src/lab/moonwell-town.js';
import { dressResident } from '../src/lab/ember-yard.js';
import { HouseRegistry } from '../src/systems/housing/houses.js';
import * as items from '../src/world/items.js';
import { World } from '../src/world/world.js';

const at = (dx, dy) => ({ ...center, x: center.x + dx, y: center.y + dy });
const groundAt = (world, point) => [...world.items.values()].filter(item =>
  !item.parent && item.map === point.map && item.x === point.x && item.y === point.y);

function fixture() {
  const world = new World();
  const houses = new HouseRegistry().attachWorld(world);
  // Keep the real item, equipment and house indexes. Only the script-backed
  // placement and creature factories need stand-ins in this in-memory world.
  const place = vi.fn((owner, { x, y, z, map, multiId }) => {
    const root = world.createItem({ x, y, z, map, itemId: 0x4000 + multiId, movable: false });
    houses.place(owner, {
      x1: x - 3, y1: y - 3, x2: x + 4, y2: y + 4, z, map, multiId, multiSerial: root.serial,
    });
    return { ok: true, serial: root.serial };
  });
  const spawnFactory = vi.fn((w, kind, position) => Object.assign(
    w.createMobile({ ...position, body: 400, name: kind }),
    { kind, vendorKind: position.spawnAs === 'vendor' ? kind : null },
  ));
  return { world, items, houses, systems: { multiEditor: { place } }, spawnFactory };
}

describe('GM Land · Moonwell', () => {
  it('keeps template aprons without adding another to the arms slot', () => {
    const ctx = fixture();
    const keeper = ctx.spawnFactory(ctx.world, 'innkeeper', { ...at(3, 2), spawnAs: 'vendor' });
    const apron = ctx.world.createItem({ parent: keeper.serial, itemId: 0x153b, layer: 12, hue: 41 });
    prepareTown(ctx, 'town', {});
    const worn = () => [...items.childrenOf(ctx.world, keeper.serial)];
    expect(worn().find(i => i.layer === 5)).toBeDefined();
    expect(worn().some(i => i.layer === 19)).toBe(false);
    dressResident(ctx.world, keeper, 0);
    expect(worn().filter(i => i.layer === 12 || i.layer === 19)).toEqual([apron]);
    expect(apron.hue).toBe(41);
  });

  it('adds a usable night market once without overwriting an occupied guild stall', () => {
    const ctx = fixture();
    const site = at(-56,42);
    const updated = prepareTown(ctx,'town',{revision:4});
    const [chest] = groundAt(ctx.world,site);
    expect(chest).toMatchObject({itemId:0xe42,gumpId:0x49,movable:false});
    expect([...items.childrenOf(ctx.world,chest.serial)].map(i=>i.itemId)).toEqual([0xeed,0xf0c,0x100f,0xf26,0xef4]);
    expect(prepareTown(ctx,'town',updated)).toBeNull();
    const occupied=fixture();
    const original=occupied.world.createItem({...site,itemId:0xe40});
    prepareTown(occupied,'town',{revision:4});
    expect(groundAt(occupied.world,site)).toEqual([original]);
  });
  it('leaves a fresh field empty and never decorates a field with existing player work', () => {
    const ctx = fixture();
    const { world } = ctx;
    const marker = prepareTown(ctx, 'field', null);
    expect(marker.created).toBe(0);
    expect(world.items.size + world.mobiles.size + ctx.houses.houses.size).toBe(0);
    const chest = world.createItem({ ...center, itemId: 0xe40, name: 'Field equipment' });
    expect(prepareTown(ctx, 'field', marker)).toBeNull();
    expect([...world.items.values()]).toEqual([chest]);
    expect(ctx.spawnFactory).not.toHaveBeenCalled();
    expect(ctx.systems.multiEditor.place).not.toHaveBeenCalled();
  });

  it('creates a furnished settlement once and never downgrades a newer save', () => {
    const ctx = fixture();
    const marker = prepareTown(ctx, 'town', null);
    expect(marker.revision).toBe(townRevision);
    expect(marker.buildings.length).toBeGreaterThan(0);
    expect(new Set(marker.buildings).size).toBe(marker.buildings.length);
    expect(groundAt(ctx.world, at(-30, -2))).toMatchObject([{ name: 'Green Acres lantern', light: 1 }]);
    for (const id of ['build', 'plains']) {
      expect(groundAt(ctx.world, zoneFor(id))).toEqual([]);
    }
    // Removing town scenery after the upgrade must survive subsequent boots.
    const [lamp] = groundAt(ctx.world, at(-30, -2));
    ctx.world.destroyItem(lamp.serial);
    const serials = [...ctx.world.items.keys()];
    const mobiles = [...ctx.world.mobiles.keys()];
    ctx.systems.multiEditor.place.mockClear();
    for (const revision of [townRevision, townRevision + 1]) {
      expect(prepareTown(ctx, 'town', { ...marker, revision })).toBeNull();
    }
    expect([...ctx.world.items.keys()]).toEqual(serials);
    expect([...ctx.world.mobiles.keys()]).toEqual(mobiles);
    expect(ctx.systems.multiEditor.place).not.toHaveBeenCalled();
  });

  it('upgrades unversioned saves around existing buildings, players and ground items', () => {
    const ctx = fixture();
    const { world, houses } = ctx;
    const keeper = ctx.spawnFactory(world, 'innkeeper', { ...at(3, 2), spawnAs: 'vendor' });
    const player = Object.assign(world.createMobile({ ...at(-47, -47), body: 400, name: 'Vera' }),
      { isPlayer: true, vendorKind: 'mage' });
    const bag = world.createItem({ parent: player.serial, itemId: 0xe75, layer: 21 });
    const gold = world.createItem({ parent: bag.serial, itemId: 0xeed, amount: 230 });
    const chest = world.createItem({ ...at(14, -8), itemId: 0xe40, name: 'My supplies' });
    const relic = world.createItem({ ...at(31, 2), z: 8, itemId: 0x1224, hue: 23 });
    const house = houses.place(player, {
      x1: center.x - 14, y1: center.y - 14, x2: center.x - 5, y2: center.y - 7,
      map: center.map, title: 'Vera’s workshop',
    });
    house.friends.add(keeper.serial);
    const oldHouse = structuredClone(house);
    const oldItems = structuredClone([...world.items.values()]);
    const previous = { created: 9, buildings: [0x40000099], custom: 'player plan' };
    const result = prepareTown(ctx, 'town', previous);
    expect(result).toMatchObject({ revision: townRevision, custom: 'player plan' });
    expect(result.created).toBeGreaterThan(previous.created);
    expect(previous.buildings).toEqual([0x40000099]);
    expect(ctx.systems.multiEditor.place).toHaveBeenCalledExactlyOnceWith(
      keeper, expect.objectContaining(at(-10, 16)),
    );
    expect(result.buildings).toEqual([...previous.buildings, groundAt(world, at(-10, 16))[0].serial]);
    expect(houses.houses.get(house.id)).toEqual(oldHouse);
    expect([...world.items.values()].filter(item => houses.houseAt(item.x, item.y, item.map) === house)).toEqual([]);
    expect(groundAt(world, relic)).toEqual([relic]);
    expect(groundAt(world, chest)).toEqual([chest]);
    expect(oldItems.map(it => world.items.get(it.serial))).toEqual(oldItems);
    expect([...items.childrenOf(world, player.serial)]).toEqual([bag]);
    expect([...items.childrenOf(world, bag.serial)]).toEqual([gold]);
    expect([...world.mobiles.values()]).toEqual([keeper, player, world.mobiles.get(result.guide),
      world.mobiles.get(result.lamplighter)]);
  });

  it('recovers a revision 2 town without blueprints and never replaces player work', () => {
    const ctx = fixture();
    const { world, systems: { multiEditor } } = ctx;
    multiEditor.catalog = () => [];
    const initial = prepareTown(ctx, 'town', null);
    expect(initial.buildings).toEqual([]);
    expect(initial.housingPending).toBe(true);
    expect(prepareTown(ctx, 'town', initial)).toBeNull();
    const old = { created: initial.created, buildings: [], revision: 2 };
    const chest = world.createItem({ ...at(2, -11), itemId: 0xe40, name: 'Private chest' });
    const [lamp] = groundAt(world, at(-30, -2));
    world.destroyItem(lamp.serial);
    const residents = [...world.mobiles.keys()];
    const player = world.createMobile({ ...at(15, -29), name: 'Elias' });
    player.isPlayer = true;
    multiEditor.catalog = () => [0x64, 0x66, 0x68, 0x6a, 0x7a].map(id =>
      ({ id, kind: 'house', tileCount: 40, bounds: [-3, -3, 4, 4] }));
    const repaired = prepareTown(ctx, 'town', old);
    expect(repaired.buildings.length).toBeGreaterThanOrEqual(5);
    expect(repaired.guide).toBe(initial.guide);
    expect([...world.mobiles.keys()]).toEqual([...residents, player.serial]);
    expect(groundAt(world, lamp)).toHaveLength(0);
    expect(groundAt(world, chest)).toEqual([chest]);
    for (const pos of [player, chest, zoneFor('build'), zoneFor('plains')])
      expect(ctx.houses.houseAt(pos.x, pos.y, pos.map)).toBeFalsy();
    expect(prepareTown(ctx, 'town', repaired)).toBeNull();
  });

  it('offers the local guide only for nearby public station objects and its own guide', () => {
    const ctx = fixture();
    const { world } = ctx;
    const marker = prepareTown(ctx, 'town', null);
    const use = (p, id) => stationForUse(world, p, id, zones);
    expect(use(center, marker.guide)).toBe('gate');
    expect(use(zoneFor('lamps'), marker.lamplighter)).toBe('lamps');
    expect(use({ ...center, map: 0 }, marker.guide)).toBeFalsy();
    expect(use(at(12, 12), marker.guide)).toBeFalsy();
    for (const zone of zones) {
      expect(nearestStation(zone, zones)).toBe(zone);
      expect(stationNotes[zone.id]).toHaveLength(5);
    }
    expect(nearestStation(at(-30, -57), zones).id).toBe('run');
    const sign = groundAt(world, at(-26, -16)).find(i => i.itemId === 0xb97);
    expect(use(zoneFor('academy'), sign.serial)).toBe('academy');
    expect(use(center, sign.serial)).toBeFalsy();
    sign.name = 'Private sign';
    expect(use(zoneFor('academy'), sign.serial)).toBeFalsy();
    expect(use(center, groundAt(world, at(3,-3))[0].serial)).toBe('lamps');
  });

  it('adds only missing clothes to local residents and preserves custom gear and other facets', () => {
    const ctx = fixture();
    const { world } = ctx;
    const mage = ctx.spawnFactory(world, 'mage', { ...at(1, 1), spawnAs: 'vendor' });
    const remote = ctx.spawnFactory(world, 'mage', { ...at(1, 1), map: 0, spawnAs: 'vendor' });
    const robe = world.createItem({ parent: mage.serial, layer: 22, itemId: 0x1f03, hue: 78 });
    prepareTown(ctx, 'town', { revision: 1 });
    const gear = [...items.childrenOf(world, mage.serial)];
    expect(gear.filter(i => i.layer === 22)).toEqual([robe]);
    expect(robe.hue).toBe(78);
    expect(gear.some(i => i.layer === 5)).toBe(true);
    expect([...items.childrenOf(world, remote.serial)]).toEqual([]);
  });

  it('migrates only historical town signs, including the double-spaced Moonwell inscription', () => {
    const ctx = fixture();
    const sign = (p, name, itemId = 0xb97) => ctx.world.createItem({ ...p, name, itemId, movable: false });
    const station = sign(at(-4, 4), 'Moonwell / [lab gate');
    const well = sign(at(0, -3), 'Moonwell  /  [lab', 0xf6c);
    const privateSign = sign(at(7, 9), 'Workshop / [lab gate');
    const otherFacet = sign({ ...at(-4, 4), map: 0 }, 'Moonwell / [lab gate');
    prepareTown(ctx, 'town', { revision: 1 });
    expect(station.name).toBe('Moonwell / [gmland gate');
    expect(well.name).toContain('[gmland');
    expect(privateSign.name).toBe('Workshop / [lab gate');
    expect(otherFacet.name).toBe('Moonwell / [lab gate');
  });
});
