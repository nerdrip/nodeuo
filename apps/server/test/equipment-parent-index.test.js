import { describe, expect, it, vi } from 'vitest';
import { buildEquipmentByOwner, equipmentFor, equipmentWindow } from '../src/net/handlers/equipment-visibility.js';
import { createItem } from '../src/world/items.js';
import { World } from '../src/world/world.js';

describe('equipment snapshots and parent index coverage', () => {
  it('skips all ground items when no one has equipment in an indexed world', () => {
    const world = new World();
    for (let i = 0; i < 2048; i++) {
      const serial = 0x48000000 + i;
      world.items.set(serial, { serial, itemId: 1, parent: null, x: i, y: 1, z: 0, map: 1 });
    }
    world.enableSpatialIndexes();
    expect(world._childrenByParent.size).toBe(0);
    const scans = vi.spyOn(world.items, 'values');
    expect(equipmentFor(world, { serial: 1 })).toEqual([]);
    expect(buildEquipmentByOwner(world).size).toBe(0);
    const read = equipmentWindow(world);
    for (let serial = 1; serial <= 32; serial++) expect(read({ serial })).toEqual([]);
    expect(scans).not.toHaveBeenCalled();
  });

  it('walks an incomplete index once per window for both absent and partially indexed owners', () => {
    const world = new World();
    const first = { serial: 1 }, second = { serial: 2 };
    const shirt = createItem(world, { itemId: 0x1517, parent: first.serial, layer: 5 });
    world.enableSpatialIndexes();
    const hat = { serial: 0x48000001, itemId: 0x1714, parent: first.serial, layer: 6 };
    const robe = { serial: 0x48000002, itemId: 0x1f03, parent: second.serial, layer: 22 };
    world.items.set(hat.serial, hat);
    world.items.set(robe.serial, robe);
    expect(world.parentIndexComplete()).toBe(false);
    expect(equipmentFor(world, first).map(row => row.serial)).toEqual([shirt.serial, hat.serial]);
    expect(buildEquipmentByOwner(world).get(second.serial)).toEqual([robe]);
    const scans = vi.spyOn(world.items, 'values');
    const read = equipmentWindow(world);
    expect(read(first).map(row => row.serial)).toEqual([shirt.serial, hat.serial]);
    expect(read(second).map(row => row.serial)).toEqual([robe.serial]);
    expect(read({ serial: 3 })).toEqual([]);
    expect(scans).toHaveBeenCalledTimes(1);
  });

  it('still finds raw equipment in a legacy world with an empty index', () => {
    const hat = { serial: 0x48000001, itemId: 0x1714, parent: 1, layer: 6 };
    const world = { items: new Map([[hat.serial, hat]]), _childrenByParent: new Map() };
    expect(equipmentWindow(world)({ serial: 1 })).toEqual([{ serial: hat.serial, itemId: hat.itemId, layer: 6, hue: 0 }]);
  });
});
