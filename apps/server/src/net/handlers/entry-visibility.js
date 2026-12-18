import { healthUpdate, mobileIncoming, removeEntity } from '@uo/protocol';
import { inRange, nearbyClients, nearbyMobiles } from '../../world/visibility.js';
import { equipmentWindow } from './equipment-visibility.js';
import { canQueryMobile, clientUpdateRange, hidesPublicInterior, MAX_UPDATE_RANGE } from './query-visibility.js';
import { sceneryItems } from './scenery-window.js';

export function appendItemPacket(state, item, packets) {
  if (typeof state.packetForItem !== 'function') return state.sendItem(item);
  const packet = state.packetForItem(item);
  if (!packet) return;
  packets.push(packet);
  if (item._multiAnchor || item.multiId != null) {
    const revision = state.packetForHouseRevision?.(item);
    if (revision) packets.push(revision);
  }
}

export function appendMobile(packets, mob, equipment) {
  packets.push(mobileIncoming({
    serial: mob.serial, body: mob.body, x: mob.x, y: mob.y, z: mob.z,
    direction: mob.direction, hue: mob.hue, flags: mob.flags, notoriety: mob.notoriety,
    equipment: equipment(mob),
  }), healthUpdate({ serial: mob.serial, current: mob.hp ?? 50, max: mob.hpMax ?? 50 }));
}

export const WINDOW_PACKET_LIMIT = 64;

export function sendWindowPackets(state, packets, emission) {
  if (!packets.length) return;
  const pending = Number(state.ws?.bufferedAmount) || 0;
  if (typeof state.sendBatch === 'function' && pending < (state.backpressureLimits?.soft ?? Infinity)) {
    // Allow room for version-specific equipment hues and Huffman expansion.
    // Near the socket limit retain the original per-packet overflow checks.
    let remaining = Math.min(32 * 1024, ((state.backpressureLimits?.hard ?? Infinity) - pending) / 2);
    for (const packet of packets) remaining -= packet.length;
    if (remaining >= 0) return state.sendBatch(packets, false, emission);
  }
  for (const packet of packets) state.send(packet);
}

// Send only differences. Most ordinary steps do not need a removal list.
export function removeDeparted(state, previous, next) {
  let serials, count = 0;
  for (const serial of previous) {
    if (next.has(serial)) continue;
    count++;
    if (typeof state.sendRemoveBatch === 'function') {
      (serials ??= []).push(serial);
      if (serials.length === WINDOW_PACKET_LIMIT) {
        state.sendRemoveBatch(serials);
        serials = null;
      }
    } else if (typeof state.sendRemove === 'function') state.sendRemove(serial);
    else state.send(removeEntity(serial));
  }
  if (serials) state.sendRemoveBatch(serials);
  return count;
}

// Synchronous, after LoginComplete and the session offer. Publish the entire
// initial window before player:login can trigger any scripted world changes.
export function sendEntryWindow(state) {
  const world = state.ctx.world, mob = state.mobile;
  const equipment = equipmentWindow(world);
  const grouped = typeof state.sendBatch === 'function';
  state._visibleItems = new Set();
  state._visibleMobiles = new Set();
  let packets = [];
  // Stationary NPCs need a snapshot even if they never take a step.
  for (const other of nearbyMobiles(world, mob, mob, clientUpdateRange(state))) {
    if (!canQueryMobile(state, other)) continue;
    appendMobile(packets, other, equipment);
    if (!grouped || packets.length >= WINDOW_PACKET_LIMIT) {
      sendWindowPackets(state, packets);
      packets = [];
    }
    state._visibleMobiles.add(other.serial >>> 0);
  }
  sendWindowPackets(state, packets);

  // Only the canonical pair is common. Each recipient still negotiates its
  // own window, wire version, transport, compression and socket limits.
  const announcement = [], emission = {};
  for (const other of nearbyClients(world, mob, mob, MAX_UPDATE_RANGE)) {
    if (mob.hidden || !inRange(other, mob, clientUpdateRange(other.client))) continue;
    if (!announcement.length) appendMobile(announcement, mob, equipment);
    sendWindowPackets(other.client, announcement, emission);
    other.client._visibleMobiles?.add(mob.serial >>> 0);
  }

  packets = [];
  for (const item of sceneryItems(state, clientUpdateRange(state))) {
    if (hidesPublicInterior(state, item)) continue;
    if (!grouped) state.sendItem(item);
    else {
      appendItemPacket(state, item, packets);
      // The next foundation and its design revision travel as a pair.
      if (packets.length >= WINDOW_PACKET_LIMIT - 1) {
        sendWindowPackets(state, packets);
        packets = [];
      }
    }
    state._visibleItems.add(item.serial >>> 0);
  }
  sendWindowPackets(state, packets);
}
