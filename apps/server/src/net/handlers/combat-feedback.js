import { damagePacket, healthUpdate } from '@uo/protocol';
import { nearbyClients, inRange, clientUpdateRange, MAX_UPDATE_RANGE } from '../../world/visibility.js';
import { trySendNodeUOCombatDamage } from './nodeuo-modern.js';

// All encoding caches belong to a single hit. Recipient selection stays
// live, including negotiated range, instance, protocol and backpressure.
export function broadcastDamage(world, feedback) {
  const { target, amount } = feedback;
  const emission = {};
  const vitals = { serial: target.serial, current: target.hp, max: target.hpMax ?? 50 };
  let packets;
  for (const viewer of nearbyClients(world, target, target, MAX_UPDATE_RANGE)) {
    const state = viewer.client;
    if (!inRange(viewer, target, clientUpdateRange(state))) continue;
    if (trySendNodeUOCombatDamage(state, feedback, emission)) continue;
    packets ??= [damagePacket({ serial: target.serial, amount }), healthUpdate(vitals)];
    // Preserve individual logging and the original send threshold when
    // the pair no longer fits in the socket's remaining allowance.
    const available = (state.backpressureLimits?.hard ?? Infinity) - (Number(state.ws?.bufferedAmount) || 0);
    if (typeof state.sendBatch === 'function' && !state.ctx?.config?.logPackets
        && available >= packets[0].length + packets[1].length) {
      state.sendBatch(packets, false, emission);
    } else {
      state.send(packets[0]);
      state.send(packets[1]);
    }
  }
  // The classic victim's HUD receives only 0xA1, unlike bystanders.
  if (target.client && !trySendNodeUOCombatDamage(target.client, feedback, emission)) {
    target.client.send(packets?.[1] ?? healthUpdate(vitals));
  }
}
