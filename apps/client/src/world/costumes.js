import { isHumanoidBody } from '../shared/bodies.js';

// Keep the serial and layer with the form. A delayed message can never
// dress an unrelated creature or affect a later spell transformation.
function matches(mob, costume) {
  return costume && costume.form === mob?.body
    && costume.item === mob.equipment?.get(costume.layer)?.serial;
}

export function acceptCostume(mob, costume) {
  if (!mob || !Number.isInteger(costume?.item) || !Number.isInteger(costume.body)
      || !isHumanoidBody(costume.body) || !Number.isInteger(costume.hue)
      || costume.hue < 0 || costume.hue > 0xffff || !matches(mob, costume)) return false;
  mob.costume = costume;
  return true;
}

// A read-only view for both portrait renderers and for drag previews.
// The actual mobile and its equipment index stay authoritative.
export function paperdollWearer(mob) {
  const costume = mob?.costume;
  if (!matches(mob, costume)) return mob;
  return { ...mob, body: costume.body, bodyId: costume.body, hue: costume.hue };
}
