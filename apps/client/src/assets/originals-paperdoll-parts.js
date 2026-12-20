// Pure selection and stacking of Originals paperdoll plates. Shared by the
// client and the NPC Studio renderer, without loading browser textures.
import { originalsOutfitKey } from './original-art-index.js';
import { validOriginalsFitItemOverrides } from './originals-fit-item-overrides.js';
import { paperdollBodyGump } from '../shared/bodies.js';
import { LAYER_BEARD, LAYER_BRACELET, LAYER_CLOAK, LAYER_FACE, LAYER_GLOVES, LAYER_HAIR, LAYER_HELM,
  LAYER_NECK, LAYER_PANTS, LAYER_RING, LAYER_ROBE, LAYER_SHIRT, LAYER_TORSO, LAYER_ONE_HANDED, LAYER_SKIRT,
  LAYER_TUNIC, LAYER_TWO_HANDED, LAYER_WAIST, WORN_LAYERS } from '../shared/layers.js';

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const validInteger = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;

export function hasShardGump(manager, id) {
  const override = manager._assetOverrides?.gump?.get(id);
  return Boolean(override && !override.gfxV2);
}

export const canonicalPaperdollOverride = (manager, id) => hasShardGump(manager, id) || manager._patches?.gumps?.has(id);

export function originalPaperdollFitKey(gumpId, itemId, layer) {
  if (itemId === undefined) return gumpId;
  return layer === undefined ? `${gumpId}:${itemId}` : `${gumpId}:${itemId}:${layer}`;
}

export function layerBinding(fit, layer, itemId) {
  return fit.layerOverrides?.[layer]?.[itemId]?.gumpId ?? fit.itemOverrides?.[itemId]?.gumpId;
}

function validLayerOverrides(fit) {
  if (fit.layerOverrides === undefined) return true;
  return isRecord(fit.layerOverrides) && Object.entries(fit.layerOverrides).every(([layer, items]) =>
    String(Number(layer)) === layer && WORN_LAYERS.includes(Number(layer))
    && validOriginalsFitItemOverrides(items, {}, fit.paperdolls, fit.wearer));
}

// A cloak in characterSets is an entire back plate. Older paperdolls use
// a pre-cut overlay, so preserve the native order on every fallback.
export function paperdollStack(fit, rows) {
  if (!fit?.characterPaperdoll) return rows;
  const visible = rows.filter(row => !fit.coveredLayers?.has(row.layer));
  // Keep the loose shirt hem in front of the waistband on the shared pose.
  const shirt = visible.findIndex(row => row.layer === LAYER_SHIRT);
  const pants = visible.findIndex(row => row.layer === LAYER_PANTS);
  if (shirt >= 0 && pants > shirt) visible.splice(shirt, 0, ...visible.splice(pants, 1));
  // The frontal gloves cover the entire hand. Keep smaller accessories
  // visible and pickable on top, without moving them over held equipment.
  const gloves = visible.find(row => row.layer === LAYER_GLOVES);
  if (gloves) {
    // Some gargoyle kilts also occupy the gloves slot.
    if (fit.coversHands) {
      const last = visible.findLastIndex(row => [LAYER_SKIRT,LAYER_ROBE,LAYER_WAIST].includes(row.layer));
      const from = visible.indexOf(gloves);
      if (last > from) visible.splice(last, 0, ...visible.splice(from, 1));
    }
    const jewelry = visible.filter(row => row.layer === LAYER_RING || row.layer === LAYER_BRACELET);
    for (const piece of jewelry) visible.splice(visible.indexOf(piece), 1);
    visible.splice(visible.indexOf(gloves) + 1, 0, ...jewelry);
  }
  const cloak = visible.find(row => row.layer === LAYER_CLOAK);
  return cloak ? [cloak, ...visible.filter(row => row !== cloak)] : visible;
}

export function characterPaperdollParts(manager, wearer, parts, fit, equipment) {
  const bodyId = paperdollBodyGump(wearer);
  if (fit?.registration !== 'front' || (fit.complete !== undefined && fit.complete !== true) || !parts.has(bodyId)) return null;
  if (!validLayerOverrides(fit) || (fit.ignoreFace !== undefined && typeof fit.ignoreFace !== 'boolean')) return null;
  const layers = new Map();
  for (const [layer, eq] of equipment ?? []) {
    if (eq?.itemId) layers.set(eq.itemId, Number(layer));
  }
  const coveredLayers = new Set();
  let coversHands = false;
  for (const { gumpId, itemId, layer = layers.get(itemId) } of parts.values()) {
    if (layer === LAYER_FACE && fit.ignoreFace) coveredLayers.add(LAYER_FACE);
    const plate = fit.paperdolls[layerBinding(fit, layer, itemId) ?? gumpId];
    if (layer === LAYER_GLOVES && plate?.coversHands === true) coversHands = true;
    if (layer === LAYER_HELM && plate?.coversHair === true) coveredLayers.add(LAYER_HAIR);
    if ((layer === LAYER_HELM || layer === LAYER_NECK) && plate?.coversBeard === true) coveredLayers.add(LAYER_BEARD);
    if (plate?.coversShirt === true && [LAYER_TORSO, LAYER_TUNIC, LAYER_ROBE].includes(layer)) {
      coveredLayers.add(LAYER_SHIRT);
    }
  }
  const visible = new Map();
  const items = [];
  const bindings = new Set([bodyId]);
  let grasp = 0;
  let mainHand, otherHand, winglessBody;
  for (const [key, part] of parts) {
    const { gumpId, itemId, layer = layers.get(itemId) } = part;
    if (layer === LAYER_FACE && fit.ignoreFace) continue;
    // A helmet can mask a worn item without changing the exact outfit key.
    if (key !== bodyId) items.push(itemId);
    if (coveredLayers.has(layer)) continue;
    const mapped = layerBinding(fit, layer, itemId);
    // Missing TileData art is normal for several vendor and retired items.
    // Keep an unmapped, invisible slot out of the general pose. Tailored
    // outfits still require a binding for every participating item.
    if (gumpId === 0 && mapped === undefined && part.characterOnly && fit.outfitKey === undefined) {
      coveredLayers.add(layer);
      continue;
    }
    // A compact catalogue allocates its own plate IDs. A native ID that
    // happens to match one of them does not identify a wearable.
    if (key !== bodyId && fit.requireItemBinding && mapped === undefined) return null;
    if (gumpId && canonicalPaperdollOverride(manager, gumpId)) return null;
    visible.set(key, { ...part, plateId: mapped ?? gumpId });
    const plate = fit.paperdolls[mapped ?? gumpId];
    if (layer === LAYER_ONE_HANDED) mainHand = visible.get(key);
    if (layer === LAYER_TWO_HANDED) otherHand = visible.get(key);
    if (layer === LAYER_CLOAK) winglessBody = plate?.winglessBody;
    if (plate?.grasp !== undefined) {
      if ((layer !== LAYER_ONE_HANDED && layer !== LAYER_TWO_HANDED) || !validInteger(plate.grasp, 1, 2)) return null;
      grasp |= plate.grasp;
    }
    const dye = plate?.dyeMode;
    if (dye !== undefined && dye !== 'skin' && dye !== 'partial' && dye !== 'full') return null;
    if (key === bodyId) continue;
    if ((mapped ?? gumpId) === bodyId || (mapped !== undefined && canonicalPaperdollOverride(manager, mapped))) return null;
    // A tailored outfit binds each visible item to its own clickable plate.
    if (fit.outfitKey !== undefined) {
      if (mapped === undefined || bindings.has(mapped)) return null;
      bindings.add(mapped);
    }
  }
  if (fit.outfitKey !== undefined && (typeof fit.outfitKey !== 'string' || originalsOutfitKey(items) !== fit.outfitKey)) return null;
  // Only swap the artwork. Keep the equipped layer, dye and hit target.
  const swap = (part, id) => {
    const plate = fit.paperdolls[part.plateId];
    if (!validInteger(id, 1, 65535) || !fit.paperdolls[id] || fit.paperdolls[id].dyeMode !== plate.dyeMode) return false;
    part.plateId = id;
    return true;
  };
  // Wing armour replaces the natural wings behind the wearer. This swaps
  // only the skin in this request, leaving the shared base intact.
  if (winglessBody !== undefined && (fit.paperdolls[bodyId]?.dyeMode !== 'skin'
    || !swap(visible.get(bodyId), winglessBody))) return null;
  // Both slots can prefer the same fist (e.g. spellbook and staff).
  // A paired weapon yields its left grip when both slots are occupied.
  if (mainHand && otherHand) {
    const main = fit.paperdolls[mainHand.plateId], other = fit.paperdolls[otherHand.plateId];
    if (main?.alternateHand !== undefined && other?.hand !== undefined) {
      if (!validInteger(main.hand, 1, 2) || !validInteger(other.hand, 1, 3)) return null;
      if (other.hand === 3 && !swap(otherHand, other.alternateHand)) return null;
      const occupied = other.hand === 3 ? 1 : other.hand;
      if (main.hand === occupied && !swap(mainHand, main.alternateHand)) return null;
    }
  }
  // Legacy packs can switch between open and closed hands.
  if (grasp) for (const part of visible.values()) {
    const plate = fit.paperdolls[part.plateId];
    const pose = plate?.grips?.[grasp];
    if (pose === undefined) continue;
    if (!swap(part, pose)) return null;
  }
  return { visible, coveredLayers, coversHands };
}
