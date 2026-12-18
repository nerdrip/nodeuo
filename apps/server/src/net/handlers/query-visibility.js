// Classic serial-based queries must see the same facet, layer and real
// object as the requesting player. A remembered serial isn't visibility.
import { inRange, inWorldLayer, clientUpdateRange } from '../../world/visibility.js';
import { lineOfSight } from '../../world/los.js';
export { clientUpdateRange, MAX_UPDATE_RANGE } from '../../world/visibility.js';

// 0x12/0x58 supplies a direction implicitly, without an item serial.
// Only a door at the character's own level can be the target.
export function facingDoor(state, [dx, dy]) {
  const m = state.mobile;
  if (m.dead || m.isDead || m.ghost) return;
  const world = state.ctx.world;
  for (const serial of world.sectors.itemSerialsAt(m.map, m.x + dx, m.y + dy)) {
    const it = world.items.get(serial);
    if (!it || it.parent || it.hidden || (!it.door && it.script !== 'door')) continue;
    if (it.z + (it.height || 20) <= m.z || it.z >= m.z + 16) continue;
    if (queryTarget(state, serial) === it && lineOfSight(m.map, m, it)) return serial;
  }
}

// 0xFB is a per-viewer presentation preference. It must never grant access
// to a private house, override a veil, or hide the building itself.
export function hidesPublicInterior(state, item) {
  if (state.showPublicHouseContent !== false || !state.mobile || !item || item.parent
      || item._multiAnchor || item.multiId != null || item._customHouseId != null
      || item.door || item.sign || item.teleporter || item.static
      || ['door', 'sign', 'teleporter', 'static'].includes(item.kind)) return false;
  const houses = state.ctx?.houses ?? state.ctx?.systems?.houses;
  const house = houses?.houseAt?.(item.x, item.y, item.map);
  if (!house?.isPublic || item.y >= house.sign?.y || item.serial === house.multiSerial) return false;
  if (!house.lockdowns?.has(item.serial) && !house.secures?.has(item.serial)
      && (item._multiInstance != null || house.spawnedItems?.includes(item.serial))) return false;
  const viewer = state.mobile;
  return viewer.map !== house.map || viewer.x < house.x1 || viewer.x > house.x2
    || viewer.y < house.y1 || viewer.y > house.y2;
}

export function mobileInViewerLayer(viewer, mobile) {
  if (!viewer || !mobile) return false;
  if (viewer.serial === mobile.serial) return true;
  return !(mobile.isPlayer && !mobile.client) && !mobile.mounted && !mobile.hidden && mobile.visible !== false
    && viewer.map === mobile.map && inWorldLayer(viewer, mobile);
}

export function canQueryMobile(state, mobile) {
  const viewer = state.mobile;
  return mobileInViewerLayer(viewer, mobile)
    && (viewer.serial === mobile.serial || inRange(viewer, mobile, clientUpdateRange(state)));
}

export function queryTarget(state, serial) {
  const { world, wards } = state.ctx;
  const viewer = state.mobile;
  if (!viewer || !world || !serial) return null;
  const mobile = world.mobiles?.get(serial);
  if (mobile) return canQueryMobile(state, mobile) ? mobile : null;
  const item = world.items?.get(serial);
  // Container x/y are UI coordinates. Walk to the actual owner or ground
  // tile, with a bound for cyclic/corrupt save data.
  let node = item;
  for (let depth = 0; node && depth < 64; depth++) {
    if (node.visible === false || node.deleted) return null;
    if (!node.parent) {
      if (hidesPublicInterior(state, node)) return null;
      if (!inWorldLayer(viewer, node) || !inRange(viewer, node, clientUpdateRange(state))) return null;
      if (wards?.project && wards.project(node, viewer) !== node) return null;
      return depth === 0 || state.openContainers?.has(item.parent) ? item : null;
    }
    const owner = world.mobiles?.get(node.parent);
    if (owner) {
      if (owner === viewer) return item;
      if (!canQueryMobile(state, owner)) return null;
      // Another character's equipment is public. Contents of their pack,
      // bank box or trade inventory are not equipment.
      if (node.layer >= 1 && node.layer <= 25 && depth === 0) return item;
      return node.layer === 21 && state.openContainers?.has(item.parent) ? item : null;
    }
    const parent = world.items.get(node.parent);
    // Secure trade containers have no world item. Both parties explicitly
    // open the virtual serial and lose it on cancel/commit.
    if (!parent) return state.openContainers?.has(node.parent) ? item : null;
    node = parent;
  }
  return null;
}
