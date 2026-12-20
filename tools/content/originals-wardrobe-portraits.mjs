// Every plate uses the same raised stance and its own alpha hit mask.
// Gear slots and dye channels stay independent of the portrait pose.
import { paperdollBodyGump } from '../../apps/client/src/shared/bodies.js';
import { canvas, piece, png, resize, stamp } from './originals-wardrobe-sheets.mjs';
import { posedBody, flatAnatomy } from './originals-wardrobe-posed-body.mjs';
import { raiseSleeves } from './originals-wardrobe-raised-sleeves.mjs';
import { propHands, raisedProp } from './originals-wardrobe-raised-props.mjs';
import { reframe } from './originals-wardrobe-stance.mjs';

const helmets = ['helm', 'fullHelm', 'hat', 'wizard', 'bandana', 'cap', 'hood', 'leatherCap'];
const hair = {
  hairShort: [126, 144, 118], hairPart: [119, 142, 113], hairBob: [125, 141, 110], hairSpike: [124, 132, 117],
  hairWaves: [170, 147, 195], hairPony: [151, 123, 212, 19], hairBraid: [151, 147, 215, -10],
  hairBuns: [158, 130, 130], hairCurls: [163, 128, 141], hairKnot: [128, 118, 126],
  horns: [159, 130, 135], beard: [80, 227, 58], moustache: [57, 235, 17], goatee: [52, 234, 44],
  longBeard: [83, 230, 107], jawHorns: [97, 219, 64],
};
const artByStore = new WeakMap();

async function paintPlate(style,female,anatomy) {
  if (style.held || ['gloves','ring','bracelet'].includes(style.base)) return raisedProp(style,female);
  const flat = canvas(1040,948);
  if (typeof style === 'string') {
    // The creation and barber catalogues share the same hair and beard art.
    const [w,y,h,dx=0] = hair[style];
    const chin = ['moustache','beard','goatee','longBeard','jawHorns'].includes(style);
    const art = await resize(await piece(style),w,h);
    stamp(flat,art,Math.round(365+dx-w/2),y+(female && chin ? 5 : 0),(_x,_y,p,i) =>
      style === 'hairShort' || Math.min(p[i],p[i+1],p[i+2]) < 204 || p[i+2]-p[i] > 12);
    return reframe(flat,female);
  }

  await style.paint(flat,female,anatomy);
  const split = [3,4,24].includes(style.layer) && style.base !== 'skirt';
  const target = reframe(flat,female,split ? 'legs' : 'torso');
  if ([5,13,17,19,22].includes(style.layer)) await raiseSleeves(flat,target,style,female);
  return target;
}

export async function paperdoll(body, items, store) {
  const female = [401,606,667].includes(body);
  const silhouette = await posedBody(body);
  // Never cut sleeves against the wings of a gargoyle behind the figure.
  const anatomy = await flatAnatomy(female);
  const meta = (file, dyeMode = 'full') => ({ file, w: 260, h: 237, scale: 4, dyeMode });
  const image = async plate => store('art/characters/plate-HASH.png', await png(plate));
  const index = {
    schemaVersion: 1, format: 'nodeuo.original-paperdoll-fit', wearer: body, registration: 'front', complete: true,
    requireItemBinding: true, ignoreFace: true, dyeMix: 0.82, itemOverrides: {}, layerOverrides: {},
    paperdolls: { [paperdollBodyGump(body)]: meta(await image(silhouette), 'skin') },
  };
  if (!artByStore.has(store)) artByStore.set(store, new Map());
  const artCache = artByStore.get(store);
  const winglessBody = 55999;
  let nextAlternate = 56000;
  const names = new Map();
  for (const [layer, choices] of items) {
    for (const [item, style] of choices) {
      const name = style.base ?? style;
      const key = style.key ?? name;
      if (!names.has(key)) {
        const gumpId = 52001 + names.size;
        names.set(key, gumpId);
        const cache = Number(female) + '-' + key;
        if (!artCache.has(cache)) artCache.set(cache,await image(await paintPlate(style,female,anatomy)));
        // Wing armour is an entire pair of wings behind the arms and torso.
        // Keep the natural pair on the default figure for every other cloak.
        const wingArmor = body >= 666 && layer === 20 && [1056,1058].includes(style.anim);
        if (wingArmor && !index.paperdolls[winglessBody]) {
          index.paperdolls[winglessBody] = meta(await image(await posedBody(body,{ wings:false })), 'skin');
        }
        index.paperdolls[gumpId] = {
          ...meta(artCache.get(cache)),
          ...(wingArmor && { winglessBody }),
          ...(name === 'gloves' && { coversHands: true }),
          ...((style.coversHair ?? helmets.includes(name)) && { coversHair: true }),
          ...((style.coversBeard ?? name === 'fullHelm') && { coversBeard: true }),
          ...((style.coversShirt ?? ['robe','plate','tabard','dress','shortDress','tunic'].includes(name)) && { coversShirt: true }),
        };
        if (style.held) {
          const hand = propHands(style);
          index.paperdolls[gumpId].hand = hand;
          if (hand === 3 || layer === 1) {
            const alternate = hand === 1 ? 2 : 1;
            const id = nextAlternate++;
            const altKey = cache + '-alternate';
            if (!artCache.has(altKey)) artCache.set(altKey,await image(await raisedProp(style,female,alternate)));
            index.paperdolls[id] = meta(artCache.get(altKey));
            index.paperdolls[gumpId].alternateHand = id;
          }
        }
      }
      const gumpId = names.get(key);
      if (!index.itemOverrides[item]) index.itemOverrides[item] = { gumpId };
      else if (index.itemOverrides[item].gumpId !== gumpId) (index.layerOverrides[layer] ??= {})[item] = { gumpId };
    }
  }
  return index;
}
