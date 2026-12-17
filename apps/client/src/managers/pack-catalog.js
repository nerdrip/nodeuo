import { carriedBy, packCategory, wearable } from './field-outfits.js';
import { markOf } from '../ui/voyage.js';

// Query loaded objects by parent. Avoid scanning ground items or moving any
// server-owned bag coordinates to sort the view.
export function catalog(world, { opened = [], scope = 'all', order = 'name', sets, marks = {},
  search = '', category = 'All', label, layerOf }) {
  const player = world.player;
  if (!player) return [];
  const pack = player.equipment.get(21)?.serial;
  const query = search.trim().toLowerCase();
  const bySlot = new Map(), seen = new Set(), rows = [];
  for (const set of Array.isArray(sets) ? sets : []) {
    if (set?.owner !== player.serial || !Array.isArray(set.slots)) continue;
    for (const slot of set.slots) {
      if (!slot?.serial) continue;
      const key = slot.serial + '/' + slot.itemId;
      if (!bySlot.has(key)) bySlot.set(key, []);
      bySlot.get(key).push(set.name);
    }
  }
  function include(item, bag, worn = false) {
    if (!item?.serial || seen.has(item.serial)) return;
    seen.add(item.serial);
    const mark = marks[markOf(item)] || {};
    const name = label(item);
    const layer = layerOf(item);
    const group = packCategory(layer, name);
    const outfits = bySlot.get(item.serial + '/' + item.itemId) ?? [];
    const carried = !worn && carriedBy(world, item.serial, pack);
    const parent = world.items.get(item.parent);
    const source = worn ? 'Equipped' : parent && item.parent !== pack ? label(parent)
      : carried ? 'Backpack' : 'Container ' + bag.toString(16);
    if (query && ![name, source, mark.note, ...outfits, item.serial, '0x' + item.serial.toString(16)]
      .join(' ').toLowerCase().includes(query)) return;
    if (category !== 'All' && group !== category && !(category === '★' && mark.favorite)
        && !(category === 'Sets' && outfits.length)) return;
    rows.push({ name, layer, item, group, favorite: !!mark.favorite, source, outfits, carried, worn });
  }
  if (scope === 'all' || scope === 'pack') {
    for (const item of world.descendantsOf(pack)) include(item, pack);
  }
  if (scope === 'all' || scope === 'open') {
    for (const serial of opened) for (const item of world.childrenOf(serial)) include(item, serial);
  }
  if (scope === 'all' || scope === 'worn') {
    for (const [layer, item] of player.equipment) if (wearable(layer)) include(item, 0, true);
  }
  const by = {
    name: () => 0,
    stacks: (a, b) => (b.item.amount || 1) - (a.item.amount || 1),
    source: (a, b) => a.source.localeCompare(b.source),
    slot: (a, b) => (a.layer || 100) - (b.layer || 100),
  }[order];
  return rows.sort((a, b) => Number(b.favorite) - Number(a.favorite) || by(a, b)
    || a.name.localeCompare(b.name) || a.item.serial - b.item.serial);
}
