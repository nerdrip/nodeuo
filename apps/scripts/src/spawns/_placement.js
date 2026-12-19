import { moveMobile } from '../_movement.js';
import { mobileBySerial } from '../_entities.js';

// Keep saved identities, inventories and shops. Only reposition an owned
// town NPC if it is blocked, stacked or on the wrong storey.
export function repairCivicPosition(api, mob, anchor = mob, floor) {
  if (!mob || mob.isPlayer || mob.client || mob.controlMaster || mob.controlled || mob.summoned || mob.ownerSerial) return;
  // In older saves an obstructed spawn defaulted to zero even in cities
  // above sea level. Recover its floor when there is no explicit height.
  const { x, y, z, map } = anchor;
  const pos = api.spawner?.findCivicPosition?.({ x, y, z: floor ?? (z || undefined), map }, mob.serial);
  if (!pos || (pos.map === mob.map && pos.x === mob.x && pos.y === mob.y && pos.z === mob.z)) return;
  moveMobile(api, mob, pos);
  mob.homeX = pos.x;
  mob.homeY = pos.y;
  mob.homeZ = pos.z;
  api.world.markEntityProperties?.(mob, 'mobile');
}

// Scripted land encounters use the walkable-tile check on every respawn.
// Only move an existing actor if its home AND its current position still
// match a retired spawn area. Do not recall roaming or tamed creatures.
export function addLandGroup(api, group, oldArea) {
  const live = api.spawner.add({ ...group, walkable: true });
  if (!oldArea || !live?.spawnedSerials?.size) return;
  const [map, x1, y1, x2, y2] = oldArea;
  const inside = (x, y) => x >= x1 && x <= x2 && y >= y1 && y <= y2;
  const rect = group.rect;
  const anchor = { map: group.map, x: (rect.x1 + rect.x2) >> 1, y: (rect.y1 + rect.y2) >> 1 };
  for (const serial of live.spawnedSerials) {
    const mob = mobileBySerial(api, serial);
    if (mob?.spawnerId !== group.id || mob.map !== map || !inside(mob.homeX, mob.homeY) || !inside(mob.x, mob.y)) continue;
    repairCivicPosition(api, mob, anchor);
  }
}
