import { animationAction } from '@uo/protocol/animation';
import { BODY_ELF_FEMALE, BODY_GARGOYLE_FEMALE, BODY_GARGOYLE_MALE, BODY_HUMAN_FEMALE,
  livingPaperdollBody, paperdollBodyGump } from '../shared/bodies.js';
import { LAYER_BACKPACK } from '../shared/layers.js';
import { resolvedMobileBody } from './mobile-atlas.js';
import { paperdollItemId } from './equipment-presentation.js';

const originalsAnimationConversions = {
  [BODY_HUMAN_FEMALE]: new Set([1249]),
  [BODY_ELF_FEMALE]: new Set([1249]),
  [BODY_GARGOYLE_FEMALE]: new Set([1049, 1051, 1058, 1251]),
};

// Some Gargoyle world layers have a dedicated animation bank even when
// Equipconv.def has no row for them. Paperdolls use different banks.
const gargoyleAnimations = {
  469: 342, 970: 547, 984: 329, 882: 330, 884: 328, 879: 327, 878: 328,
  1062: 1067, 1529: 1531, 1530: 1532,
};

// Some retired TileData tracks now contain entire elves, gargoyles or
// monsters. Require both the original item and the conflicting animation.
// Prefer explicit conversions, painted tracks and exact paperdoll plates.
const retiredTracks = new Map([
  [605, [576, 0x256a]], [666, [618, 0x257e]], [667, [642, 0x257f]],
  [692, [425, 0x26a3, 0x26a4]], [694, [492, 0x268b, 0x268c]],
  [695, [542, 0x2673, 0x2674]], [713, [411, 0x26a1, 0x26a2]],
  [715, [430, 0x2649, 0x264a]], [716, [480, 0x2655, 0x2656]],
  [732, [469, 0x25ee, 0x25ef]], [733, [434, 0x265f, 0x2660]],
  [734, [434, 0x2661, 0x2662]], [735, [434, 0x2663, 0x2664]],
  [736, [434, 0x2665, 0x2666]], [740, [411, 0x269d, 0x269e]],
  [744, [631, 0x2563]], [745, [631, 0x256f]],
]);

// In current UOP archives these older item numbers overlap Gargoyle
// armor and hand layers. Never apply the substitution to Gargoyle items
// that legitimately reference the same animation number.
const retiredUopTracks = new Map([
  [585, 646], [586, 617], [587, 631], [588, 641], [589, 620],
  [590, 628], [591, 614], [592, 620], [593, 644], [594, 618],
  [595, 644], [596, 637], [597, 628], [598, 641], [599, 653],
  [600, 633], [601, 620], [602, 611], [603, 617], [604, 617],
  [668, 617], [669, 617], [670, 617], [671, 617],
  [654, 615], [661, 649], [655, 618], [656, 618], [657, 618], [658, 618],
  [659, 624], [660, 519], [662, 635], [663, 641], [664, 618],
]);
const retiredClothing = new Map([
  [0x264d, [678, 491]], [0x2651, [693, 423]], [0x2667, [691, 571]],
  [0x266b, [676, 473]], [0x2671, [675, 459]], [0x2677, [677, 424]],
  [0x2681, [690, 558]], [0x268f, [674, 462]],
]);

function uopReplacement(atlas, itemId, id) {
  if (!(atlas?.mobTypes?.[id]?.flags & 0x10000)) return id;
  if (itemId >= 0x2555 && itemId <= 0x257c) return retiredUopTracks.get(id) ?? id;
  const row = retiredClothing.get(itemId % 2 ? itemId : itemId - 1);
  return row && row[0] === id ? row[1] : id;
}

function legacyTrack(atlas, itemId, id) {
  // Old custom archives can provide distinct equipment in the same slot.
  if (!(atlas?.animationLayout >= 2)) return id;
  const row = retiredTracks.get(id);
  if (row?.includes(itemId, 1) && ['MONSTER', 'HUMAN'].includes(atlas?.mobTypes?.[id]?.type)) return row[0];
  if ((id === 731 || id === 584) && !atlas.bodies?.[id]
      && !atlas.shards?.[Math.floor(id / atlas.shardSize)]?.bodyIds?.includes(id)) {
    if (id === 731 && [0x25f0, 0x25f1, 0x2685, 0x2686].includes(itemId)) return 970;
    if (id === 584 && itemId === 0x2554) return 618;
  }
  return uopReplacement(atlas, itemId, id);
}

const gargishFemaleDollItems = new Set([
  0x41d8,0x41d9,0x42de,0x42df,0x457e,0x457f,0x4b9f,0x4ba0,
  0x450d,0x450e,0x45b1,0x45b3,0x46aa,0x46ab,0x50d8,0x50d9,0xa1c0,0xa1c1,0xa1c2,0xa1c3,
  0xaea8,0xaea9,0xaeaa,0xaeab,0xb2b8,0xb2ba,
  0x48b0,0x48b1,0x48b2,0x48b3,0x48b4,0x48b5,0x48b6,0x48b7,0x48b8,0x48b9,
  0x48bc,0x48bd,0x48be,0x48bf,0x48c0,0x48c1,0x48c2,0x48c3,0x48c4,0x48c5,
  0x48c8,0x48c9,0x48cc,0x48cd,0x48ce,0x48cf,0x48d0,0x48d1,0x0901,0x406c,
  0x0902,0x0903,0x0904,0x0905,0x0906,0x0907,0x0908,0x090a,0x090c,
  0x406a,0x406b,0x406d,0x406e,0x406f,0x4070,0x4073,0x4075,0x4076,
  0x08fd,0x08fe,0x08ff,0x0900,0x090b,0x4067,0x4068,0x4071,0x4072,0x4074,
  0x48ae,0x48af,0x48ba,0x48bb,0x48c6,0x48c7,0x48ca,0x48cb,
]);

export function resolveEquipmentConversion(atlas, tiledata, graphicsVersion, bodyType, itemId, track) {
  const renderBody = resolvedMobileBody(atlas, bodyType | 0);
  const conversions = atlas?.equipConv;
  const animation = track ?? tiledata?.statics?.[itemId]?.animId;
  // Legacy shard definitions without TileData can supply an item-keyed row.
  // Retail Equipconv keys are animation IDs. Ground art IDs overlap those
  // IDs and would otherwise select an unrelated item.
  if (animation == null) return conversions?.[bodyType]?.[itemId] ?? conversions?.[renderBody]?.[itemId];
  if (!animation) return undefined;
  // Originals outfit manifests use their own pre-conversion tracks. Preserve
  // the authored banks except for the explicitly registered female variants.
  if (graphicsVersion === 'originals' && !originalsAnimationConversions[renderBody]?.has(animation)) return undefined;
  const conversion = conversions?.[bodyType]?.[animation] ?? conversions?.[renderBody]?.[animation];
  if (conversion) return conversion;
  if (renderBody === BODY_GARGOYLE_MALE || renderBody === BODY_GARGOYLE_FEMALE) {
    const replacement = gargoyleAnimations[animation];
    if (replacement && (atlas?.mobTypes?.[replacement]?.type === 'EQUIPMENT' || atlas?.bodies?.[replacement])) {
      return { animBody: replacement };
    }
  }
  return undefined;
}

// ClassicUO MobileView resolves on-foot Gargoyle equipment separately from
// the wearer. A native UOP stand is often 37 even when the body uses 4.
// Resolve per direction. Some books only have four of the five facings.
export function classicEquipmentAction(bank, info, wearer, group, direction) {
  const primary = animationAction(bank, group);
  if ((wearer !== BODY_GARGOYLE_MALE && wearer !== BODY_GARGOYLE_FEMALE)
      || info?.type !== 'EQUIPMENT' || !(info.flags & 0x10000)) return primary;
  const has = action => {
    const dirs = bank?.actions?.[action]?.dirs;
    return direction == null ? !!dirs : !!dirs?.[direction]?.length;
  };
  if (group === 4 || group === 2) {
    const preferred = animationAction(bank, group === 4 ? 37 : 24);
    if (has(preferred) || (group === 4 && !bank?.actions?.[primary] && bank?.actions?.[preferred])) return preferred;
  }
  if ((group === 0 || group === 2 || group === 7) && !has(primary)) {
    const alternate = animationAction(bank, group + 1);
    if (has(alternate)) return alternate;
  }
  return primary;
}

// Sparse UOP strips retain their timing. Hold the preceding key or, for
// leading blanks, the first authored pose. Never borrow another facing.
export function equipmentFrameAt(rows, index) {
  for (let i = index; i >= 0; i--) if (rows[i]) return rows[i];
  return rows.find(Boolean);
}

// Pairs verified against TileData, mobtypes, Bodyconv, Equipconv and the
// native archives. This is diagnostic only, never a filter on an entire
// layer. An installed animation or a manual binding always gets first try.
const unanimatedClassicArt = new Map([
  [0x19bc, 433], [0x4211, 436], [0x4213, 437], [0x4212, 438], [0x4210, 439],
  [0x1085, 493], [0x1f05, 493], [0x1089, 494], [0x1086, 495], [0x1087, 496],
  [0x1f07, 496], [0x1088, 497], [0x108a, 498], [0x1f06, 508], [0x1f08, 510],
  [0x1f09, 511], [0x1413, 531], [0x3bb5, 865], [0x2b6e, 962], [0x2b6f, 963],
  [0x2b70, 964], [0x4d0a, 1072], [0x4d0b, 1073], [0x1096, 1234], [0x2f58, 1235],
  [0x2f59, 1236], [0x2f5a, 1237], [0x2f5b, 1238], [0x9986, 1257], [0x9985, 1259],
  [0x9e28, 1313], [0xa1c9, 1482], [0xa294, 1502], [0xa295, 1504], [0xa2ca, 1506],
  [0xa429, 9972], [0xa349, 9978],
]);

export function classicWorldOmission(itemId, track, bank, info, wearer, group = 4, direction = 0) {
  if (track === 0xffff) return 'suppressed';
  if (!bank && unanimatedClassicArt.get(itemId) === track && track) return 'no-bank';
  // No authored reverse-facing keys for some books, facial hair and
  // armour. A different direction or a moving pose would draw through the body.
  const action = classicEquipmentAction(bank, info, wearer, group, direction);
  const dirs = bank?.actions?.[action]?.dirs;
  if (dirs && !dirs[direction]?.length && Object.values(dirs).some(frames => frames?.length)) return 'facing';
  if (wearer !== BODY_GARGOYLE_MALE && wearer !== BODY_GARGOYLE_FEMALE
      && info?.type === 'EQUIPMENT' && (info.flags & 0x10000)
      && !bank?.actions?.[animationAction(bank, 4)] && bank?.actions?.[animationAction(bank, 37)]) {
    return 'gargoyle';
  }
  return null;
}

export function equipmentAnimationBody(assets, itemId, conversion, wearer) {
  const animId = conversion?.animBody ?? assets.tiledata?.statics?.[itemId]?.animId ?? itemId;
  // Zero and the Equipconv -1 sentinel explicitly suppress world art.
  if (!(animId > 0 && animId < 0xffff)) return 0;
  if (conversion || assets._customMobileBodies?.has(animId)
      || (assets.graphicsVersion === 'originals' && assets._originalEquipmentAnimations?.get(animId)?.items?.includes(itemId))) return animId;
  const replacement = legacyTrack(assets.mobilesAtlas, itemId, animId);
  if (replacement === animId) return animId;
  if (replacement === 558 && (wearer === BODY_HUMAN_FEMALE || wearer === BODY_ELF_FEMALE)) return 559;
  const mapped = assets.graphicsVersion !== 'originals' ? assets.mobilesAtlas?.equipConv?.[wearer]?.[replacement] : null;
  return mapped?.animBody === 0xffff ? 0 : mapped?.animBody ?? replacement;
}

export function equipmentPaperdollGump(assets, body, itemOrId) {
  const equipment = itemOrId && typeof itemOrId === 'object' ? itemOrId : null;
  const itemId = equipment ? paperdollItemId(equipment, assets.graphicsVersion ?? 'classic') | 0 : itemOrId | 0;
  const paperdollBody = paperdollBodyGump(body);
  const gargishFemale = paperdollBody === 0x0299
    && (assets.graphicsVersion !== 'originals' || gargishFemaleDollItems.has(itemId));
  const isFemale = paperdollBody === 0x000D || paperdollBody === 0x000F || gargishFemale;
  // A definition can supply its own gump independently of its ground art.
  const explicit = Number(isFemale
    ? (equipment?.paperdollFemaleGumpId || equipment?.paperdollGumpId || equipment?.paperdollMaleGumpId)
    : (equipment?.paperdollMaleGumpId || equipment?.paperdollGumpId || equipment?.paperdollFemaleGumpId));
  if (Number.isInteger(explicit) && explicit > 0 && equipment.itemId === itemId) return explicit;
  const tile = assets.tiledata?.statics?.[itemId];
  const tiles = assets.gumpAtlas?.tiles;
  const hasPlate = id => Boolean(tiles?.[id] || assets._assetOverrides?.gump?.has(id));
  let animation = tile?.animId | 0;
  if ((equipment?.layer ?? tile?.layer) === LAYER_BACKPACK && animation > 0) {
    return hasPlate(animation + 50000) ? animation + 50000 : 0;
  }
  if (animation === 0x03ca && (body === 0x02b6 || body === 0x02b7)) animation = 0x0223;
  const atlas = assets.mobilesAtlas;
  const convertedBody = resolvedMobileBody(atlas, livingPaperdollBody(body));
  const conversion = atlas?.equipConv?.[convertedBody]?.[animation]
    ?? atlas?.equipConv?.[body]?.[animation] ?? assets.equipmentConversion(body, itemId);
  let animId = conversion?.gump | 0;
  // Equipconv may store the base ID or a complete gump ID in either bank.
  if (animId > 50000) animId -= animId >= 60000 ? 60000 : 50000;
  if (animId <= 0) animId = uopReplacement(atlas, itemId, animation);
  if (animId === 558 && animation === 690 && isFemale && hasPlate(60559)) animId = 559;
  if (!hasPlate(animId + 50000) && !hasPlate(animId + 60000)) {
    const alias = atlas?.aliases?.[animId];
    const target = alias?.trueBody ?? alias?.body;
    if (atlas?.mobTypes?.[target]?.type === 'EQUIPMENT') animId = target;
    else if (itemId === 0x2307 || itemId === 0x2308) animId = 477;
    else if (animId === 971 && (itemId === 0x25f2 || itemId === 0x25f3)) animId = 449;
    else animId = legacyTrack(atlas, itemId, animId);
  }
  if (animId > 0) {
    const femaleId = animId + 60000;
    const maleId = animId + 50000;
    if (isFemale && hasPlate(femaleId)) return femaleId;
    if (hasPlate(maleId)) return maleId;
    return hasPlate(femaleId) ? femaleId : 0;
  }
  const legacyId = itemId + 50000;
  return hasPlate(legacyId) ? legacyId : 0;
}
