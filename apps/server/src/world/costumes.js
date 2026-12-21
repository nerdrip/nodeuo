// ServUO BaseCostume changes the wearer, not the equipment animation.
// The mask graphic is shared by the entire family, including a blank base.
import { mobileMoving, mobileUpdate } from '@uo/protocol';
import { broadcastBodyChange } from '../../../scripts/src/spells/_helpers.js';
import { defaultItemType } from './item-types.js';
import { EntityDirty } from './interest-management.js';

const bodyPackets = { protocol: { mobileMoving, mobileUpdate } };

export function costumeDefinition(item) {
  // Neither a lookalike nor a copy with arbitrary instance fields grants
  // a form. An override of the same stable ID keeps its original ability.
  const id = item?.definitionId ?? item?.template;
  if (!id) return;
  const row = defaultItemType(id);
  if (row && row.servuoClass === row.definitionId
      && Number.isInteger(row.costumeBody) && row.costumeBody > 0 && row.costumeBody <= 0xffff
      && Number.isInteger(row.costumeHue) && row.costumeHue >= -1 && row.costumeHue <= 0xffff) return row;
}

export function costumeConflict(mob, replacing = false) {
  if (mob.mountedFrom || mob._mountItemSerial || mob.mounted || mob.flying) {
    return 'You cannot use this while mounted or flying.';
  }
  if (mob.ghost || mob.dead || mob.hp <= 0 || mob.bodyMod || (mob.hueMod ?? -1) >= 0
      || mob._formBackup || mob.incognito || mob.disguised || mob.polymorphed
      || (!replacing && (mob.isBodyMod || mob._origBody != null || mob._origHue != null || mob._costumeSerial))) {
    return 'You cannot use that item in this form.';
  }
}

function publish(world, mob) {
  world.interest?.mark?.(mob.serial, EntityDirty.Appearance, 'mobile');
  broadcastBodyChange(bodyPackets, world, mob);
}

// Use the same rollback slots as polymorph. This excludes other forms
// and keeps the normal body and skin in the save, never a permanent mask.
export function wearCostume(world, mob, item, definition, notify = true) {
  if (item.parent !== mob.serial || !(item.layer > 0) || costumeConflict(mob)) return;
  mob._costumeSerial = item.serial;
  mob.isBodyMod = true; // Appearance tokens require the wearer's original form.
  mob._origBody = mob.body ?? mob.bodyId;
  mob._origHue = mob.hue ?? 0;
  mob.body = mob.bodyId = definition.costumeBody;
  if (definition.costumeHue >= 0) mob.hue = definition.costumeHue;
  if (notify) publish(world, mob);
}

export function removeCostume(world, mob, serial, notify = true) {
  if (!serial || mob?._costumeSerial !== serial) return;
  delete mob._costumeSerial;
  delete mob.isBodyMod;
  if (mob._origBody != null) mob.body = mob.bodyId = mob._origBody;
  if (mob._origHue != null) mob.hue = mob._origHue;
  delete mob._origBody;
  delete mob._origHue;
  if (notify) publish(world, mob);
}
