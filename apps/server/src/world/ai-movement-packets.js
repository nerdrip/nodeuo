import { mobileIncoming, mobileMoving } from '@uo/protocol';
import { viewerNotoriety } from '../notoriety.js';

function wornItems(query, mob) {
  const equipment = [];
  for (const item of query.childrenOf(mob.serial)) {
    if (item.layer) equipment.push(item);
  }
  return equipment;
}

// One synchronous broadcast of one NPC. Only notoriety varies by observer.
// Never share a colour decision between viewers, or bytes between steps.
export function npcMovementPackets(world, query, mob) {
  const variants = [];
  let equipment;
  return (viewer) => {
    const notoriety = viewerNotoriety(mob, viewer?.mobile ?? viewer, world) & 0xff;
    if (variants[notoriety]) return variants[notoriety];
    const fields = {
      serial: mob.serial, body: mob.body, x: mob.x, y: mob.y, z: mob.z,
      direction: mob.direction, hue: mob.hue, flags: mob.flags, notoriety,
    };
    let incoming;
    const variant = {
      moving: mobileMoving(fields),
      // Only a new observer needs a snapshot. All colours use the same gear.
      incoming() {
        equipment ??= wornItems(query, mob);
        return incoming ??= mobileIncoming({ ...fields, equipment });
      },
    };
    variants[notoriety] = variant;
    return variant;
  };
}
