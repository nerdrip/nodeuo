// A complete index can be empty, and a raw item insert can leave a populated
// one incomplete. Only legacy worlds need the size heuristic.
function equipmentIndex(world) {
  const index = world._childrenByParent;
  return (world.parentIndexComplete?.() ?? index?.size) ? index : null;
}

/**
 * Build the equipment payload embedded in mobile-incoming packets.
 *
 * Runtime worlds maintain a parent -> children index, so the normal path is
 * proportional to the number of items worn by one mobile. The full item walk
 * is intentionally retained for small legacy/test worlds that populate the
 * item map directly without updating the reverse index.
 *
 * @param {import('../../world/world.js').World} world
 * @param {import('../../world/world.js').Mobile} mobile
 * @param {Map<number, import('../../world/world.js').Item[]> | null} [byOwner]
 * @returns {{serial:number, itemId:number, layer:number, hue:number}[]}
 */
export function equipmentFor(world, mobile, byOwner = null) {
  const equipment = [];
  if (byOwner) {
    appendEquipment(equipment, byOwner.get(mobile.serial) ?? []);
    return equipment;
  }

  const index = equipmentIndex(world);
  if (index) {
    const indexed = index.get(mobile.serial);
    if (!indexed) return equipment;
    const layers = new Set();
    for (const serial of indexed) appendEquipmentItem(equipment, world.items.get(serial),layers);
    return equipment;
  }

  const layers = new Set();
  for (const item of world.items.values()) {
    if (item.parent === mobile.serial) appendEquipmentItem(equipment, item,layers);
  }
  return equipment;
}

// Share one fallback pass and one payload per mobile across all recipients.
export function equipmentWindow(world) {
  const fallback = equipmentIndex(world) ? null : buildEquipmentByOwner(world);
  const cache = new Map();
  return mobile => {
    let rows = cache.get(mobile.serial);
    if (!rows) {
      rows = equipmentFor(world,mobile,fallback);
      cache.set(mobile.serial,rows);
    }
    return rows;
  };
}

/**
 * Bucket all worn items once before publishing a group of mobiles. This keeps
 * world join, teleport and resync at O(indexed items + visible mobiles), not
 * O(all world items * visible mobiles).
 *
 * @param {import('../../world/world.js').World} world
 * @returns {Map<number, import('../../world/world.js').Item[]>}
 */
export function buildEquipmentByOwner(world) {
  /** @type {Map<number, import('../../world/world.js').Item[]>} */
  const byOwner = new Map();
  const parentIndex = equipmentIndex(world);

  if (parentIndex) {
    for (const [parent, serials] of parentIndex) {
      for (const serial of serials) addWornItem(byOwner, parent, world.items.get(serial));
    }
    return byOwner;
  }

  for (const item of world.items.values()) addWornItem(byOwner, item.parent, item);
  return byOwner;
}

function addWornItem(byOwner, parent, item) {
  if (!parent || !item?.layer) return;
  let items = byOwner.get(parent);
  if (!items) {
    items = [];
    byOwner.set(parent, items);
  }
  items.push(item);
}

function appendEquipment(out, items) {
  const layers = new Set();
  for (const item of items) appendEquipmentItem(out, item, layers);
}

function appendEquipmentItem(out, item, layers) {
  if (!item?.layer) return;
  const layer = item.layer | 0;
  // A mobile-incoming snapshot can encode only one item per equipment
  // layer. Legacy worlds occasionally retained duplicate bank boxes; keep
  // the first stable entry instead of publishing a packet the client cannot
  // represent (and previously rejected in full).
  if (layers.has(layer)) return;
  layers.add(layer);
  out.push({
    serial: item.serial,
    itemId: item.itemId,
    layer,
    hue: item.hue ?? 0,
  });
}
