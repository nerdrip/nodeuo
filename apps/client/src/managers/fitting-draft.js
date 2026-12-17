import { wearable, carriedBy } from './field-outfits.js';
import { LAYER_HAIR, LAYER_BEARD } from '../shared/layers.js';
import { uoDisplayText } from '../shared/uo-markup.js';

export const isHairLayer = (layer) => layer === LAYER_HAIR || layer === LAYER_BEARD;

// A draft is a visual overlay. Do not copy simulated hues to a shard request.
export function fittingDraft(world, choices, dyes, layerOf, shopPreview = null) {
  const p = world.player;
  const pack = p?.equipment?.get(21)?.serial;
  const equipment = new Map(p?.equipment);
  const slots = [];
  // Shop samples can dress only the preview. Never offer their serials to the outfit queue.
  if (shopPreview && wearable(layerOf(shopPreview))) equipment.set(layerOf(shopPreview), shopPreview);
  for (const [layer, serial] of choices) {
    if (!pack || !wearable(layer) || equipment.get(layer)?.serial === serial) continue;
    const item = world.items.get(serial);
    if (!item || layerOf(item) !== layer || !carriedBy(world, serial, pack)) continue;
    slots.push({ serial, itemId: item.itemId, layer });
    equipment.set(layer, item);
  }
  for (const [layer, hue] of dyes) {
    const item = equipment.get(layer);
    if (item && (wearable(layer) || isHairLayer(layer)) && Number.isInteger(hue) && hue >= 0 && hue <= 0x3fff)
      equipment.set(layer, { ...item, hue: (item.hue & 0x8000) | hue });
  }
  return { equipment, set: { owner: p?.serial, slots } };
}

export function remainingWear(lines, resolve) {
  for (const line of lines ?? []) {
    const value =
      line.cliloc === 1060639
        ? String(line.args).trim().replace(/\s+|,/g, '/')
        : uoDisplayText(resolve(line), ' ')
            .trim()
            .match(/^(?:durability|condition)\s*[: ]?\s*(\d+\s*\/\s*\d+)/i)?.[1];
    if (!value) continue;
    const [dur, max] = value.split('/').map(Number);
    if (Number.isFinite(max) && max > 0 && dur >= 0 && dur <= max) return { dur, max };
  }
}
