// The same item map drives character sheets and paperdolls. Network IDs
// address the local static table directly, without the land art offset.
import { FLAG_WEARABLE } from '../../apps/client/src/shared/tiledata-flags.js';
import { hairStyle, headwearType } from '../../apps/client/src/renderer/diorama-hair-styles.js';

// Use the client style catalogue: many hair graphics have no tile name.
const hair = {
  short: 'hairShort', receding: 'hairPart', medium: 'hairPart', pageboy: 'hairBob',
  mohawk: 'hairSpike', spiked: 'hairSpike', long: 'hairWaves', mullet: 'hairWaves',
  feather: 'hairWaves', flower: 'hairWaves', pony: 'hairPony', braid: 'hairBraid',
  pigtails: 'hairBuns', buns: 'hairBuns', bun: 'hairBuns', afro: 'hairCurls',
  knot: 'hairKnot', topknot: 'hairKnot', horns: 'horns',
};

function headgear(id, name, anim) {
  if ([419, 492, 694].includes(anim) || /bandana|skullcap|hachimaki/.test(name)) return 'bandana';
  if (anim === 560) return 'helm'; // leather armour cap
  if (anim === 409) return 'wizard';
  switch (headwearType({ id, name })) {
    case 'closed': case 'veil': case 'mask': return 'fullHelm';
    case 'helmet': case 'horned': case 'winged': case 'hood': case 'pelt': return 'helm';
    case 'circlet': case 'glasses': return 'crown';
    case 'wizard': return 'wizard';
    default: return 'hat';
  }
}

// Animation numbers are scoped to the worn layer. In particular 668–671
// denote staves in the two-handed bank and Gargish weapons in the other.
function held(layer, name, anim) {
  if (layer === 2 && anim >= 668 && anim <= 671) return 'staff';
  if (/shiel|buckler/.test(name) || (anim >= 576 && anim <= 582)
      || [335, 336, 337, 338, 339, 340, 343, 344, 605, 888, 992, 993].includes(anim)) return 'shield';
  if (/book|tome/.test(name) || [427, 877, 878, 879, 880, 882, 883, 884, 984, 1062].includes(anim)) return 'book';
  if (/torch|lantern|candle|light source|orb|bottle/.test(name) || (anim >= 500 && anim <= 505)) return 'torch';
  if (/bow|yumi|fukiya/.test(name) || [575, 616, 649, 651, 661, 938, 939, 950, 951].includes(anim)) return 'bow';
  if (/staff|wand|crook|scepter|fishing pole/.test(name)
      || [586, 590, 597, 603, 604, 617, 621, 628, 648, 676, 677, 933, 935, 957, 980, 981, 982, 983].includes(anim)) return 'staff';
  if (/fork|spear|\bpike|lance|javelin|yari|naginata|lajatang|glaive/.test(name)
      || [626, 636, 639, 641, 645, 659, 663, 675, 934, 936].includes(anim)) return 'spear';
  if (/axe|hatchet|bardich|halberd|scythe|harvest|kama/.test(name)
      || [611, 612, 613, 614, 615, 624, 634, 635, 644, 653, 654, 662, 930, 960].includes(anim)) return 'axe';
  if (/hammer|mace|maul|club|pick|tetsubo|otsuchi|nunchaku|escrima/.test(name)
      || [620, 625, 631, 633, 640, 642, 646, 667, 674, 956].includes(anim)) return 'hammer';
  if (/dagger|knife|butcherskni|tanto|assassin spike|tekagi|sai|boomerang|tessen|shortblade/.test(name)
      || [622, 629, 638, 673, 678, 953, 1030, 1035].includes(anim)) return 'dagger';
  if (/sword|blade|katana|scimitar|kryss|cleaver|cutlass|machete|bokuto|wakizashi|tachi|dachi|talwar|daisho/.test(name)
      || [464, 467, 519, 618, 619, 623, 627, 630, 637, 643, 664, 666, 690, 691, 940, 954, 961].includes(anim)) return 'sword';
  if (anim === 433) return 'shield'; // handheld Halloween mask
  // The atlas has no separate thrown disc or whip.
  return layer === 1 ? 'sword' : 'staff';
}

function shape(id, { layer, animId: anim, name: label }) {
  const name = (label ?? '').toLowerCase().replace(/[-_]+/g, ' ');
  switch (layer) {
    case 1: case 2: return held(layer, name, anim);
    case 3:
      if (anim === 479 || /sandal|waraji/.test(name)) return 'sandals';
      if ([480, 716, 1267].includes(anim) || /shoe|^tabi$/.test(name)) return 'shoes';
      return 'boots';
    case 4: case 24:
      if (/skirt|kilt/.test(name)) return 'skirt';
      if (anim === 430 || /short/.test(name)) return 'shorts';
      if (/leath|studded|hide|lt armor|tiger/.test(name) || [522, 543, 589, 590, 976].includes(anim)) return 'leatherLegs';
      if (/mail|plate|stone|bone|dragon|turtle/.test(name)
          || [529, 540, 549, 555, 597, 598, 609, 610, 683, 874, 946, 1589].includes(anim)) return 'plateLegs';
      return 'pants';
    case 5:
      if (/harness|armor/.test(name)) return 'leather';
      return anim === 435 || /fancy|blouse/.test(name) ? 'blouse' : 'shirt';
    case 6: return headgear(id, name, anim);
    case 7:
      // Gargoyle kilts take the human gloves slot.
      return /kilt/.test(name) || [595, 596, 603, 604, 658, 659, 663, 664, 1590].includes(anim) ? 'skirt' : 'gloves';
    case 8: return 'ring';
    case 9: case 10: return 'neck';
    case 11: return hair[hairStyle({ id, name })];
    case 12: return anim === 466 || /apron/.test(name) ? 'apron' : 'belt';
    case 13:
      if (/mail|plate|stone|bone|dragon|turtle/.test(name)
          || [459, 527, 538, 548, 554, 593, 594, 601, 602, 680, 871, 922, 942, 948, 1588].includes(anim)) return 'plate';
      if (/clothing/.test(name) || [656, 657].includes(anim)) return 'tunic';
      return anim === 571 ? 'coat' : 'leather';
    case 14: return 'bracelet';
    case 16: return 'beard';
    case 17:
      if (anim === 465 || /apron/.test(name)) return 'apron';
      if (anim === 490 || /sash/.test(name)) return 'sash';
      if (anim === 910 || /tabard|surcoat/.test(name)) return 'tabard';
      return anim === 568 ? 'coat' : 'tunic';
    case 18: return 'earring';
    case 19: return 'sleeves';
    case 20: return anim === 1639 || /backpack/.test(name) ? null : 'cape';
    case 22:
      if (anim === 1522 || /tabard/.test(name)) return 'tabard';
      if (/apron/.test(name)) return 'apron';
      return /kimono|epaulet|coat/.test(name) ? 'coat' : 'robe';
    case 23: return 'skirt';
    default: return null; // face markers, backpack, mount and server-only slots
  }
}

// Preserve the native mapping AND the slot actually sent by each preset.
// A vendor's apron (12:1539) is also a player's pair of pants (4:1539).
const wornAs = [
  // Character creation, NPC templates and the outfit command.
  [24, 0x13cb, 'leatherLegs'], [12, 0x1541, 'sash'], [22, 0x153d, 'apron'], [5, 0x1f7b, 'tunic'],
  // Vendor outfits: animal trainer, armorer, smith, baker, innkeeper and tailor.
  [20, 0x152c, 'cape'], [22, 0x153b, 'apron'], [12, 0x1539, 'apron'], [4, 0x1f00, 'skirt'],
  // The dock porter carries a parcel. Use the closest handheld silhouette.
  [2, 0x0e3c, 'book'],
  // Race-specific jaw horns are sent as facial hair despite the static slot.
  [16, 0x42ad, 'beard'], [16, 0x42ae, 'beard'], [16, 0x42af, 'beard'], [16, 0x42b0, 'beard'],
  // Weapon definitions also equip these graphics in the opposite hand bank.
  [2, 0x13b2, 'bow'], [2, 0x0f50, 'bow'], [2, 0x13fd, 'bow'],
  [2, 0x1439, 'hammer'], [2, 0x143d, 'hammer'], [1, 0x1403, 'spear'], [2, 0x26bc, 'spear'],
];

/** @returns {Map<number, Map<number, string>>} layer → item ID → artwork */
export function wardrobeItems(statics) {
  const layers = new Map();
  function add(layer, id, art) {
    if (!layers.has(layer)) layers.set(layer, new Map());
    layers.get(layer).set(id, art);
  }
  for (const [key, tile] of Object.entries(statics)) {
    const id = Number(key);
    if (!(tile?.flags & FLAG_WEARABLE) || !Number.isInteger(id) || id < 1 || id > 0xffff) continue;
    const art = shape(id, tile);
    if (art) add(tile.layer, id, art);
  }
  for (const [layer, id, art] of wornAs) if (statics[id]) add(layer, id, art);
  return layers;
}
