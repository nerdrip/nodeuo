import assert from 'node:assert/strict';
import { barber } from './originals-wardrobe-barber.mjs';
import { horns } from './originals-wardrobe-horns.mjs';
import { blades } from './originals-wardrobe-blades.mjs';
import { propAnchor } from './originals-wardrobe-motion.mjs';
import { poles } from './originals-wardrobe-poles.mjs';
import { relics } from './originals-wardrobe-relics.mjs';
import { shields } from './originals-wardrobe-shields.mjs';
import { accessory } from './originals-wardrobe-accessories.mjs';
import { forge } from './originals-wardrobe-forge.mjs';
import { millinery } from './originals-wardrobe-millinery.mjs';
import { tailor } from './originals-wardrobe-tailor.mjs';

// Some decorative orientations still have a valid layer and gump in
// TileData. Accept their exact historical metadata for scripted outfits.
// This does not grant permission to equip the scenery item on the server.
const orientations = [
  [13,538,0x13bd,0x13c2], [4,540,0x13c1], [19,544,0x13c8,0x13cf],
  [4,543,0x13c9,0x13d0,0x13df], [13,542,0x13d1], [19,523,0x13d7,0x13de],
  [13,521,0x13e0], [4,549,0x13e5,0x13e6], [13,548,0x13e8], [19,550,0x13e9,0x13ea],
];

// Retired pieces sometimes have no animation number. Other IDs share an
// animation across unrelated slots. Resolve the physical item first.
function cut(layer, item, animation) {
  if (layer === 20 && [0x2309,0x230a].includes(item)) return -1;
  if (animation) return animation;
  if (layer === 3) return [0x2653,0x2654].includes(item) ? -1 : -2;
  if (layer === 4) return [0x264f,0x2650].includes(item) ? -1 : -2;
  if (layer === 22) return [0x279e,0x27e9].includes(item) ? -1 : -2;
  return 0;
}

export function wardrobeDesigns(variants, statics) {
  const resolved = new Map(), designs = new Map();
  for (const [layer, choices] of variants) {
    if ([11,15,16].includes(layer)) {
      const cuts = new Map();
      for (const [id,shape] of choices) {
        const anim = statics[id]?.animId;
        cuts.set(id, horns(layer,id,anim) ?? barber(layer,id,anim) ?? shape);
      }
      resolved.set(layer, cuts);
      continue;
    }
    const entries = new Map();
    for (const item of choices.keys()) {
      const anim = cut(layer, item, statics[item].animId);
      if (layer === 1 || layer === 2) {
        const input = { layer, itemId: item, anim, art: choices.get(item), name: statics[item].name };
        const style = blades(input) ?? poles(input) ?? shields(input) ?? relics(input);
        assert(style?.id && style.grip && style.sprite && style.base, 'Missing Originals prop ' + JSON.stringify(input));
        const key = 'h' + layer + '-' + style.id;
        const attach = style.attach ?? propAnchor(style.base, layer === 2);
        if (!designs.has(key)) designs.set(key, { ...style, attach, held: true, layer, anim, key });
        entries.set(item, designs.get(key));
        continue;
      }
      const slot = layer === 24 ? 4 : layer;
      const exception = [0xb1c0,0xb448].includes(item) ? 'b' : [0xa1f6,0xaf05].includes(item) ? 'p' : '';
      const key = 'w' + slot + 'a' + anim + exception;
      if (!designs.has(key)) {
        const design = accessory(slot,anim,item) ?? ([6,20].includes(slot) ? millinery(slot,anim)
          : [3,4,7,19,23].includes(slot) ? forge(slot,anim) : tailor(slot,anim));
        assert(design?.paint && design.sprite && design.base, 'Missing Originals design ' + [layer,item,anim,statics[item].name]);
        designs.set(key, { ...design, layer: slot, anim, key });
      }
      entries.set(item, designs.get(key));
    }
    resolved.set(layer, entries);
  }
  for (const [layer, anim, ...ids] of orientations) {
    const design = designs.get('w' + layer + 'a' + anim);
    if (!design) continue;
    for (const id of ids) {
      if (statics[id]?.layer === layer && statics[id].animId === anim) resolved.get(layer).set(id, design);
    }
  }
  // Some older outfits stored studded gloves in the torso slot. Keep
  // the serial and slot intact while drawing the actual gauntlets.
  const gloves = resolved.get(7)?.get(0x13d5);
  if (gloves?.anim === 524 && resolved.has(13) && !resolved.get(13).has(0x13d5)) {
    resolved.get(13).set(0x13d5,gloves);
  }
  return resolved;
}
