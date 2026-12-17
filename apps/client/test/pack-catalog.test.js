import { describe, expect, it } from 'vitest';
import { catalog } from '../src/managers/pack-catalog.js';
import { fittingDraft } from '../src/managers/fitting-draft.js';
import { markOf } from '../src/ui/voyage.js';

const label = item => item.name;
const layerOf = item => item.layer;
function fixture() {
  const pack = { serial: 2, itemId: 10, layer: 21, parent: 1, name: 'Pack' };
  const hat = { serial: 3, itemId: 11, layer: 6, parent: 1, name: 'Cap' };
  const bag = { serial: 4, itemId: 12, parent: 2, name: 'Bag' };
  const ring = { serial: 5, itemId: 13, layer: 8, parent: 4, name: 'Ring', gridX: 75, gridY: 91 };
  const bank = { serial: 6, itemId: 14, parent: 1, layer: 29, name: 'Bank' };
  const gem = { serial: 7, itemId: 15, parent: 6, name: 'Sapphire', amount: 10 };
  const items = new Map([pack, hat, bag, ring, bank, gem].map(i => [i.serial, i]));
  const world = {
    player: { serial: 1, equipment: new Map([[21, pack], [6, hat]]) }, items,
    descendantsOf: () => [bag, ring],
    childrenOf: id => [...items.values()].filter(i => i.parent === id),
  };
  const sets = [{ name: 'Winter', owner: 1, slots: [ring] }, { name: 'Other', owner: 2, slots: [hat] }];
  const marks = { [markOf(gem)]: { favorite: true, note: 'For guild' } };
  const list = (options = {}) => catalog(world, { opened: [2, 4, 6], label, layerOf, sets, marks, ...options });
  return { world, list, items, ring, gem, hat };
}

describe('field kit catalog', () => {
  it('searches live bags, notes and outfits without treating bank contents as equippable', () => {
    const { list, items } = fixture();
    const before = structuredClone(items);
    expect(list()).toHaveLength(4);
    expect(list()[0]).toMatchObject({ name: 'Sapphire', carried: false, favorite: true, source: 'Bank' });
    expect(list({ scope: 'pack' })).toHaveLength(2);
    expect(list({ search: 'guild', scope: 'pack' })).toHaveLength(0);
    expect(list({ search: 'guild', scope: 'open' })).toHaveLength(1);
    expect(list({ search: 'winter' })).toMatchObject([{ name: 'Ring', carried: true }]);
    expect(list({ scope: 'worn' })).toMatchObject([{ name: 'Cap', worn: true, outfits: [] }]);
    expect(list({ category: 'Sets' })).toMatchObject([{ name: 'Ring', outfits: ['Winter'] }]);
    expect(list({ scope: 'open', opened: [2, 4] })).toHaveLength(2);
    expect(list({ marks: {}, order: 'stacks' })[0].name).toBe('Sapphire');
    expect(items).toEqual(before);
  });

  it('keeps samples and preview colors out of the equip queue', () => {
    const { world, hat, ring } = fixture();
    const shop = { itemId: 123, serial: 90, layer: 6, hue: 5 };
    const draft = fittingDraft(world, new Map([[8, ring.serial]]), new Map([[6, 66]]), layerOf, shop);
    expect(draft.equipment.get(6)).toMatchObject({ serial: 90, hue: 66 });
    expect(shop.hue).toBe(5);
    expect(draft.set.slots).toEqual([{ layer: 8, serial: ring.serial, itemId: ring.itemId }]);
    expect(world.player.equipment.get(6)).toBe(hat);
  });
});
