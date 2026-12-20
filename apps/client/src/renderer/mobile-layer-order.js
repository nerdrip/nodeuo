import { paperdollBodyGump } from '../shared/bodies.js';
import { animationItemId, validModelId } from '../assets/equipment-presentation.js';
import { paperdollLayerOrder, LAYER_ARMS, LAYER_BRACELET, LAYER_CLOAK, LAYER_GLOVES, LAYER_HELM, LAYER_HAIR,
  LAYER_LEGS, LAYER_NECK, LAYER_ONE_HANDED, LAYER_PANTS, LAYER_ROBE, LAYER_SHOES, LAYER_SKIRT,
  LAYER_TORSO, LAYER_TUNIC, LAYER_TWO_HANDED } from '../shared/layers.js';

// One-handed book graphics, including the alternate Magery and Mastery art.
const CLASSIC_BOOKS = new Set([
  0x0e3b, 0x0efa, 0x2252, 0x2253, 0x2254, 0x225a, 0x225b, 0x238c, 0x23a0, 0x2d50, 0x2d9d,
]);

function animationTrack(item, statics, graphicsVersion) {
  if (graphicsVersion === 'classic' && validModelId(item?.classicAnimationId)) return item.classicAnimationId;
  return statics?.[animationItemId(item, graphicsVersion)]?.animId | 0;
}

// The world uses the paperdoll's item-dependent order, except the cloak
// depends on the original UO facing. North and west share animation bank 3
// but paint the cloak on opposite sides of the helmet.
export function worldLayerOrder(direction, body, equipment, statics, fittedPerson = false, graphicsVersion = 'classic') {
  const anatomy = paperdollBodyGump(body);
  const altTorso = anatomy === 0x000d || anatomy === 0x000f || anatomy === 0x0299 || anatomy === 0x029a;
  const order = paperdollLayerOrder(layer => animationTrack(equipment?.get(layer), statics, graphicsVersion), altTorso);
  order.splice(order.indexOf(LAYER_CLOAK), 1);
  const insert = direction === 0 ? order.length : direction === 3 ? 0 : order.indexOf(LAYER_HELM);
  order.splice(insert, 0, LAYER_CLOAK);
  // North already draws the cloak last. Classic books also cross the cape
  // in the west and straight-back views. Let the cloak's alpha mask them.
  const held = animationItemId(equipment?.get(LAYER_ONE_HANDED), graphicsVersion);
  const bookBehind = fittedPerson ? direction === 6 && held === 0x0efa
    : graphicsVersion === 'classic' && (direction === 6 || direction === 7) && CLASSIC_BOOKS.has(held);
  if (bookBehind && equipment.has(LAYER_CLOAK)) {
    order.splice(order.indexOf(LAYER_ONE_HANDED), 1);
    order.splice(order.indexOf(LAYER_CLOAK), 0, LAYER_ONE_HANDED);
  }
  if (fittedPerson && equipment) placeHeldItems(order, direction, equipment);
  return order;
}

// These fitted sheets keep continuous sword handles and separate gloves.
// The mirrored views use the same occlusion as their source animation bank.
function placeHeldItems(order, direction, equipment) {
  const arms = animationItemId(equipment.get(LAYER_ARMS));
  const offhand = animationItemId(equipment.get(LAYER_TWO_HANDED));
  const blade = animationItemId(equipment.get(LAYER_ONE_HANDED));
  const gloves = animationItemId(equipment.get(LAYER_GLOVES));
  const watch = arms === 0x1410 && offhand === 0x1b76;
  const leaf = arms === 0x2fc8 && offhand === 0x1b7a;
  const ranged = arms === 0x2fc8 && gloves === 0x2fc6
    && (offhand === 0x26c3 || offhand === 0x2d1e);
  if (!watch && !leaf && !ranged) return;

  const back = direction === 0 || direction === 6 || direction === 7;
  const profile = direction === 1 || direction === 5;
  const sword = (watch && blade === 0x0f61 && gloves === 0x1414)
    || (leaf && blade === 0x2d22 && gloves === 0x2fc6);

  // The vest hides the hands reaching forward, including the hand on
  // the bowstring. Watch pauldrons instead sit outside the cuirass.
  if (back && (ranged || (leaf && sword))) {
    order.splice(order.indexOf(LAYER_ARMS), 1);
    order.splice(order.indexOf(LAYER_GLOVES), 1);
    order.splice(order.indexOf(LAYER_TORSO), 0, LAYER_ARMS, LAYER_GLOVES);
  }
  // The outer face covers the left hand. On the inner face the forearm
  // crosses the wood and passes through the painted leather loop.
  if ((watch || leaf) && (back || profile)) {
    order.splice(order.indexOf(LAYER_TWO_HANDED), 1);
    order.splice(order.indexOf(LAYER_ARMS), 0, LAYER_TWO_HANDED);
  }
  if (sword) {
    order.splice(order.indexOf(LAYER_ONE_HANDED), 1);
    order.splice(order.indexOf(profile ? LAYER_TWO_HANDED : LAYER_GLOVES), 0, LAYER_ONE_HANDED);
  }
}

// Unmirrored, item-independent order for preview and corpse callers.
const front = Object.freeze(worldLayerOrder(3));
const side = Object.freeze(worldLayerOrder(4));
export function pickLayerOrder(animDir) {
  return animDir === 0 ? front : side;
}

export function robeCoversHead(robe, body) {
  if (!robe) return false;
  if ([0x2042, 0x2043, 0x204e, 0x204f, 0x2050, 0x2fb9, 0x3173].includes(robe)
    || (robe >= 0x2683 && robe <= 0x2687)) return true;
  const gargoyle = [0x0299, 0x029a].includes(paperdollBodyGump(body));
  return !gargoyle && ([0x4b9d, 0x7816, 0xb2b7].includes(robe) || (robe >= 0xa0ab && robe <= 0xa0af));
}

/** A robe's raw graphic and an equipment animation ID belong to different banks. */
export function isLayerCovered(mob, layer, statics, available = -1, fittedPerson = false, graphicsVersion = null) {
  const get = l => (available & (1 << l)) ? mob?.equipment?.get?.(l) : undefined;
  // Paperdolls pass their own item view and leave world models disabled.
  const graphic = l => animationItemId(get(l), graphicsVersion) | 0;
  const animation = l => animationTrack(get(l), statics, graphicsVersion);
  const robe = graphic(LAYER_ROBE);
  const robeAnim = animation(LAYER_ROBE);
  const openRobe = [0x9985, 0x9986, 0xa2ca, 0xa2cb, 0xa412, 0xb1de].includes(robe);
  const fittedRobe = (robeAnim >= 0x4e8 && robeAnim <= 0x4eb) || (robeAnim >= 0x5e2 && robeAnim <= 0x5e5);
  const pantsAnim = animation(LAYER_PANTS);
  const shortPants = [0x1eb, 0x1fa, 0x200].includes(pantsAnim);
  const openSkirt = [0x1c7, 0x1e4].includes(animation(LAYER_SKIRT));
  switch (layer) {
    case LAYER_SHOES: {
      const pants = graphic(LAYER_PANTS);
      if (robeAnim === 0x504 || pantsAnim === 0x513 || pantsAnim === 0x514 || [0xaeb1, 0xaec0].includes(pants)) return true;
      // Fitted plate greaves end at the ankle. The watch's leather
      // boots supply the missing toe and heel on their own track.
      if (pants === 0x1411 && !(fittedPerson && graphic(LAYER_SHOES) === 0x170b)) return true;
      return ![0xaea2, 0xaecf].includes(pants) && Boolean(get(LAYER_LEGS));
    }
    case LAYER_PANTS:
      return Boolean(get(LAYER_LEGS)) || robeAnim === 0x504
        || (shortPants && (Boolean(get(LAYER_SKIRT)) && !openSkirt || Boolean(robe) && robeAnim !== 0x229 && !fittedRobe));
    case LAYER_TUNIC:
      return animation(LAYER_TUNIC) === 0x238 && Boolean(robe) && !openRobe;
    case LAYER_TORSO: {
      const tunic = graphic(LAYER_TUNIC);
      return (Boolean(robe) && !openRobe)
        || (Boolean(tunic) && ![0x1541, 0x1542].includes(tunic) && [0x782a, 0x782b].includes(graphic(LAYER_TORSO)));
    }
    case LAYER_ARMS:
      return Boolean(robe) && !openRobe;
    case LAYER_NECK:
      return Boolean(robe) && !fittedRobe && ![0x5f2, 0x5f5].includes(robeAnim) && animation(LAYER_NECK) === 0x5ec;
    case LAYER_BRACELET:
      return graphic(LAYER_BRACELET) === 0xb1c0 && Boolean(get(LAYER_ARMS));
    case LAYER_HAIR:
    case LAYER_HELM: {
      if (layer === LAYER_HAIR && [0xa42b, 0xa42c].includes(graphic(LAYER_HELM))) return true;
      return robeCoversHead(robe, mob?.body);
    }
    case LAYER_SKIRT:
      return openSkirt && shortPants;
    default:
      return false;
  }
}
