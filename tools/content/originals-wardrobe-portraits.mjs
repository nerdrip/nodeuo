// Assembly coordinates for the shared 260 × 237 paperdoll canvas at 4x.
// Plates carry their own alpha for hit testing, including gaps for fingers.
import { paperdollBodyGump } from '../../apps/client/src/shared/bodies.js';
import { canvas, clip, half, neutral, piece, png, resize, sheet, stamp } from './originals-wardrobe-sheets.mjs';

const empty = () => canvas(1040, 948);
const center = 365;
const portraitTop = 168;
const bareHeight = 730;
const helmets = ['helm', 'fullHelm', 'hat', 'wizard', 'bandana'];
const weapon = ['axe', 'sword', 'dagger', 'hammer', 'spear', 'staff', 'bow', 'torch', 'book', 'shield'];
const shoulders = ['shirt', 'blouse', 'robe', 'tabard', 'coat', 'tunic', 'plate', 'leather'];
const hair = {
  hairShort: [126, 144, 118], hairPart: [119, 145, 118], hairBob: [125, 149, 115], hairSpike: [124, 132, 117],
  hairWaves: [170, 147, 195], hairPony: [151, 123, 212, 19], hairBraid: [151, 147, 215, -10],
  hairBuns: [158, 132, 134], hairCurls: [163, 128, 141], hairKnot: [128, 118, 126],
  horns: [159, 142, 128], beard: [80, 227, 58],
};
const artCache = new Map();

// Register paired contours against the source poses. Each control point is
// [canvas row, horizontal scale, outward shift per side]. Keep the source alpha
// at the cuffs, knee folds and seams instead of stretching the entire garment.
function fitRows(part, top, stops) {
  const mid = Math.floor(part.width / 2);
  const out = canvas(part.width + 2 * Math.ceil(mid * 0.25), part.height);
  const origin = Math.floor(out.width / 2);
  for (let y = 0, k = 1; y < part.height; y++) {
    while (k < stops.length - 1 && stops[k][0] < y + top) k++;
    const [y0, a, p = 0] = stops[k - 1], [y1, b, q = 0] = stops[k];
    const t = Math.max(0, Math.min(1, (y + top - y0) / (y1 - y0)));
    const scale = a + t * (b - a), shift = p + t * (q - p);
    for (let x = 0; x < out.width; x++) {
      const d = x - origin + 0.5;
      const sx = Math.floor(mid + (d - Math.sign(d) * shift) / scale);
      if (sx < 0 || sx >= part.width) continue;
      const i = 4 * (y * part.width + sx);
      part.data.copy(out.data, 4 * (y * out.width + x), i, i + 4);
    }
  }
  return out;
}

async function paint(dst, sprite, x, top, w, h, visible, stops) {
  let part = await resize(sprite, w, h);
  if (stops) part = fitRows(part, top, stops);
  stamp(dst, part, Math.round(x - part.width / 2), top, visible);
}

async function bodyLayer(female, body) {
  const target = empty();
  const figure = clip(await sheet('bases'), female ? [691, 0, 1351, 1164] : [0, 0, 691, 1164]);
  if (body >= 666) await paint(target, await piece('wings'), center, 244, 496, 396);
  if (body >= 605) {
    const ears = await piece('ears');
    for (const sign of [-1, 1]) {
      await paint(target, half(ears, sign > 0), center + sign * 54, 199, 48, 47, (x, y, p, i) => {
        if (p[i] > 48) neutral(p, i);
        return true;
      });
    }
  }
  await paint(target, figure, center, portraitTop, undefined, bareHeight, (x, y, p, i) => {
    const bare = y < 298 || Math.abs(x - center) > (female ? 48 : 56) || y > 556 || y < 338 && Math.abs(x - center) < 344 - y;
    if (bare && p[i] > p[i + 1] * 1.075 && p[i] > p[i + 2] * 1.1 && p[i] > 48) neutral(p, i);
    return true;
  });
  return target;
}

// Two of the paintings use a longer and a shorter cut of the same breeches.
async function trousers(target, name, female) {
  const short = name === 'shorts';
  const src = await sheet(short ? 'doll' : 'starter');
  const legs = clip(src, [335, 563, 685, short ? 983 : 1280], 95);
  const waist = female ? 466 : 469;
  // Isolate the garment before downsampling so the donor's hands don't bleed into the edges.
  for (let y = 0; y < legs.height; y++) for (let x = 0; x < legs.width; x++) {
    const sy = legs.top + y, dx = Math.abs(x + legs.left - 509);
    const i = (y * legs.width + x) * 4;
    if (sy < 654 && dx > 131 || sy < 870 && dx > (short && sy > 750 ? 166 : 151)
      || sy < 572 && legs.data[i] < legs.data[i + 1]) legs.data[i + 3] = 0;
  }
  const stops = female
    ? [[475, 1.15], [504, 1.1], [541, 0.99], [580, 0.92], [656, 0.88, -3],
      [708, 0.93, -7], [736, 0.94, -10], [776, 0.86, -4], [850, 0.83, -5]]
    : [[475, 1.12], [504, 1.09], [549, 1], [645, 0.95], [700, 1, -3],
      [730, 1.05, -7], [770, 0.99, -4], [850, 0.93, -2]];
  await paint(target, legs, center + 1, waist, short ? 214 : 218, short ? 239 : 396, undefined, stops);
}

async function makeLayer(name, female, offhand, silhouette) {
  const target = empty();
  const wrist = female ? 98 : 118;
  const handY = female ? 556 : 561;
  const hand = (x, y) => y > handY - 38 && y < handY + 53
    && Math.abs(x - center) > wrist - 23 && silhouette.data[4 * (1040 * y + x) + 3] > 120;
  if (name === 'pants' || name === 'shorts') {
    await trousers(target, name, female);
    return target;
  }
  const src = await piece(name);
  if (hair[name]) {
    const [w, y, h, dx = 0] = hair[name];
    await paint(target, src, center + dx, y, w, h);
  } else if (['boots', 'shoes', 'sandals', 'gloves', 'sleeves', 'earring'].includes(name)) {
    const pair = {
      boots: female ? [54, 751, 76, 155] : [66, 742, 86, 164],
      shoes: female ? [54, 827, 76, 79] : [68, 827, 86, 79],
      sandals: female ? [54, 844, 76, 62] : [68, 844, 86, 62],
      gloves: [wrist - 5, handY - 75, female ? 53 : 59, 126], sleeves: [wrist - 7, 412, 47, 105], earring: [40, 235, 13, 30],
    }[name];
    const [spread, y, w, h] = pair;
    for (const s of [-1, 1]) {
      const foot = center + s * spread;
      const opening = (x, row) => {
        const u = (x - foot) / w + s * 0.07, v = (row - y) / h;
        if (name === 'shoes' || name === 'sandals') return u * u / 0.076 + (v - 0.10) ** 2 / 0.077 > 1;
        if (name === 'boots') return u * u / 0.1 + (v - 0.02) ** 2 / 0.003 > 1;
        return true;
      };
      await paint(target, name === 'sleeves' ? src : half(src, s > 0), foot, y, w, h, opening);
    }
  } else if (weapon.includes(name)) {
    const side = offhand ? 1 : -1;
    const grip = center + side * (female ? 94 : 107);
    const sizes = {
      book: [97, 112, -5, 39], shield: [182, 191, 95, 10], sword: [98, 342, 40, -2],
      dagger: [73, 208, 35, 0], bow: [70, 386, 191, 13], spear: [67, 530, 340, 0],
      hammer: [134, 284, 165, 0], torch: [85, 270, 178, 0], axe: [129, 300, 184, 20],
      staff: [71, 623, 328, 0],
    };
    const [w, h, lift, offset] = sizes[name];
    const fingers = (x, y) => {
      if (name === 'shield') return true;
      if (name === 'book') return !hand(x, y) && !hand(x - side * 5, y);
      const crease = -7 + 0.024 * (y - handY - 9) ** 2;
      return !hand(x, y) || (x - grip) * side < crease;
    };
    await paint(target, src, grip + side * offset, handY - lift, w, h, fingers);
  } else {
    const placement = {
      shirt: [326, 257, 251], blouse: [319, 263, 270], leather: [212, 260, 265], plate: [264, 260, 284],
      tunic: [287, 261, 307], tabard: [289, 261, 340], robe: [389, 254, 585], coat: [279, 261, 519],
      cape: [409, 249, 581], apron: [193, 296, 410], skirt: [308, 469, 387],
      leatherLegs: [191, 463, 377], plateLegs: [204, 462, 410],
      helm: [132, 125, 132], fullHelm: [128, 139, 158], wizard: [203, 75, 130],
      hat: [187, 83, 135], bandana: [129, 154, 105, 9], crown: [119, 151, 61],
      neck: [89, 271, 88], ring: [17, handY + 11, 12, wrist + 8], bracelet: [43, handY - 63, 49, -wrist],
      sash: [165, 459, 127], belt: [155, 463, 36],
    }[name];
    const [w, top, h, dx = 0] = placement;
    const fittedWidth = female && shoulders.includes(name) ? Math.round(w * 0.88) : w;
    const stops = {
      robe: [[261, 1], [309, female ? 1.14 : 1.22], [334, female ? 1.12 : 1.20], [390, 1.08], [463, 1]],
      leatherLegs: female
        ? [[475, 1.19], [519, 1.06], [563, 0.94, -3], [642, 0.91, -11], [747, 0.91, -11], [839, 0.82, -4]]
        : [[475, 1.14], [550, 1.07], [602, 1.08, -6], [725, 1.04, -5], [839, 0.95, -2]],
      plateLegs: female
        ? [[475, 1.07], [560, 0.93, -4], [646, 0.88, -9], [739, 0.89, -8], [860, 0.80, -2]]
        : [[475, 1], [560, 1, -6], [646, 1, -5], [739, 1, -3], [860, 1]],
    }[name];
    await paint(target, src, center + dx, top, fittedWidth, h, (x, y, p, i) => {
      const gap = Math.abs(x - center), dy = y - top;
      if (name === 'shirt' && gap < Math.min(fittedWidth * 0.077, (59 - dy) * 1.12) && p[i] < p[i + 1] * 1.12) return false;
      if (name === 'helm' && dy > 59 + gap * gap * 0.004 && gap < 27 && dy < 97) return false;
      if (['belt', 'sash', 'apron', 'robe', 'skirt', 'coat', 'tabard', 'tunic'].includes(name) && hand(x, y)) return false;
      return true;
    }, stops);
  }
  return target;
}

export async function paperdoll(body, items, store) {
  const female = body === 401 || body === 606 || body === 667;
  const silhouette = await bodyLayer(female, body);
  const meta = (file, dyeMode = 'full') => ({ file, w: 260, h: 237, scale: 4, dyeMode });
  const image = async plate => store('art/characters/plate-HASH.png', await png(plate));
  const index = {
    schemaVersion: 1, format: 'nodeuo.original-paperdoll-fit', wearer: body, registration: 'front', complete: true,
    ignoreFace: true, dyeMix: 0.82, itemOverrides: {}, layerOverrides: {},
    paperdolls: { [paperdollBodyGump(body)]: meta(await image(silhouette), 'skin') },
  };
  const names = new Map();
  for (const [layer, choices] of items) {
    for (const [item, name] of choices) {
      const offhand = layer === 2;
      const key = name + (offhand ? '-left' : '');
      if (!names.has(key)) {
        const gumpId = 52001 + names.size;
        names.set(key, gumpId);
        const cache = Number(female) + '-' + key;
        if (!artCache.has(cache)) artCache.set(cache, await image(await makeLayer(name, female, offhand, silhouette)));
        index.paperdolls[gumpId] = {
          ...meta(artCache.get(cache)),
          ...(helmets.includes(name) && { coversHair: true }),
          ...(name === 'fullHelm' && { coversBeard: true }),
          ...(['robe', 'plate', 'tabard', 'coat', 'leather', 'tunic'].includes(name) && { coversShirt: true }),
        };
      }
      const gumpId = names.get(key);
      if (!index.itemOverrides[item]) index.itemOverrides[item] = { gumpId };
      else if (index.itemOverrides[item].gumpId !== gumpId) (index.layerOverrides[layer] ??= {})[item] = { gumpId };
    }
  }
  return index;
}
