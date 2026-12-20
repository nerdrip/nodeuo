// Fixed registration of the wardrobe-v2 source sheets in the local Originals pack.
// Coordinates are physical pixels. Trim transparent gutters before registering each piece.
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import sharp from '../../packages/extractor/safe-sharp.js';

const folder = resolve(import.meta.dirname, '../../apps/client/public/custom/nodeuo-originals/.sources/characters/wardrobe-v2/source');
const sheets = new Map();
const cuts = new Map();
export const raw = (width, height) => ({ raw: { width, height, channels: 4 } });
export const canvas = (width, height) => ({ width, height, data: Buffer.alloc(width * height * 4) });
export const png = ({ width, height, data }) => sharp(data, raw(width, height)).png().toBuffer();

// On the white-backed originals, background removal also keyed out the
// polished metal. Register only the opaque inlays from the matching colour
// separation. The face opening, crown, gaps and outer contours retain alpha.
const reflections = {
  gear: [[101, 55, 119, 76], [101, 97, 128, 117], [352, 49, 389, 233],
    [364, 350, 396, 385], [119, 616, 135, 713], [326, 570, 351, 594]],
  garments: [[358, 60, 386, 83], [406, 85, 439, 123], [479, 59, 494, 72],
    [102, 685, 112, 701], [162, 670, 174, 700], [97, 730, 107, 758], [172, 730, 183, 753]],
  details: [[128, 359, 146, 372]],
};

async function registerHighlights(name, image) {
  const { data: color, info } = await sharp(resolve(folder, name + '-color.jpg')).ensureAlpha().raw()
    .toBuffer({ resolveWithObject: true });
  assert(info.width === image.width && info.height === image.height, 'Mismatched colour separation ' + name);
  for (const [left, top, right, bottom] of reflections[name]) {
    for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
      const i = 4 * (y * image.width + x);
      if (image.data[i + 3] < 240) color.copy(image.data, i, i, i + 4);
    }
  }
}

export async function sheet(name) {
  if (!sheets.has(name)) {
    const { data, info } = await sharp(resolve(folder, name + '.png')).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const image = { data, width: info.width, height: info.height };
    if (reflections[name]) await registerHighlights(name, image);
    sheets.set(name, image);
  }
  return sheets.get(name);
}

export function clip(image, [left, top, right, bottom], threshold = 64) {
  const { width, height, data } = image;
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = top; y < Math.min(height, bottom); y++) for (let x = left; x < Math.min(width, right); x++) {
    if (data[(y * width + x) * 4 + 3] < threshold) continue;
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  assert(x1 >= x0 && y1 >= y0, 'Empty cell ' + [left, top, right, bottom]);
  const out = canvas(x1 - x0 + 1, y1 - y0 + 1);
  out.left = x0;
  out.top = y0;
  for (let y = y0; y <= y1; y++) {
    const offset = (y * width + x0) * 4;
    data.copy(out.data, (y - y0) * out.width * 4, offset, offset + out.width * 4);
  }
  for (let i = 3; i < out.data.length; i += 4) {
    if (out.data[i] < threshold / 2 || (threshold > 150 && out.data[i] < 175)) out.data[i] = 0;
  }
  return out;
}

const rows = [
  ['heads', ['hairShort', 'hairPart', 'hairBob', 'hairSpike', 'hairWaves', 'hairPony', 'hairBraid', 'hairBuns',
    'hairCurls', 'hairKnot', 'horns', 'beard'], [0, 316, 586, 866, 1152], [0, 260, 584, 864]],
  ['garments', ['leather', 'plate', 'tabard', 'shirt', 'cape', 'robe', 'apron', 'skirt',
    'plateLegs', 'leatherLegs', 'blouse', 'coat'], [0, 292, 568, 867, 1152], [0, 286, 579, 864]],
  ['gear', ['helm', 'fullHelm', 'wizard', 'hat', 'book', 'shield', 'boots', 'shoes',
    'sword', 'axe', 'bow', 'staff', 'gloves', 'belt', 'bandana', 'crown'], [0, 249, 510, 768, 1024], [0, 261, 507, 777, 1024]],
  ['details', ['wings', 'folded', 'ears', 'hornPair', 'ring', 'bracelet', 'neck', 'earring', 'hammer', 'spear', 'torch', 'sash'],
    [0, 309, 561, 863, 1152], [0, 287, 548, 864]],
  ['attire', ['dress', 'shortDress', 'halfApron', 'quiver', 'cap', 'hood', 'leatherCap', 'glasses',
    'moustache', 'goatee', 'longBeard', 'jawHorns', 'sandalsPair', 'linenTunic', 'sleevePair', 'pouchBelt'],
    [0, 313, 627, 940, 1254], [0, 316, 627, 930, 1254]],
  ['armory', ['shortBlade', 'crossbow', 'lantern', 'candle', 'kiteShield', 'buckler', 'wand', 'fishingRod',
    'pickaxe', 'mace', 'katana', 'scimitar', 'halberd', 'longBow', 'club', 'orb'],
    [0, 313, 627, 940, 1254], [0, 313, 627, 932, 1254]],
];

// The end of the braid is below its neighbours. A shared cut would put
// the tassel on the horns in the next row.
const extra = { hairBraid: [586, 260, 866, 601], horns: [586, 601, 866, 864] };
const alias = { tunic: 'tabard', sandals: 'shoes', dagger: 'sword', sleeves: 'bracelet' };

const facingNames = [
  'hairShort', 'hairPart', 'hairBob', 'hairSpike', 'hairWaves', 'hairPony', 'hairBraid', 'hairBuns',
  'hairCurls', 'hairKnot', 'horns', 'helm', 'fullHelm', 'hat', 'wizard', 'bandana',
];
const outerwear = ['leather', 'plate', 'tunic', 'tabard', 'robe', 'coat', 'apron', 'skirt'];
const attireAngles = {
  dress: [0, 2], shortDress: [1, 3], cap: [4, 8], leatherCap: [5, 9], hood: [6, 10], quiver: [7, 11],
  goatee: [12], longBeard: [13], moustache: [14], beard: [15],
};

export async function facingPiece(name, d) {
  const torso = outerwear.indexOf(name);
  const extra = attireAngles[name]?.[d === 2 ? 0 : 1];
  const index = extra ?? (torso < 0 ? facingNames.indexOf(name) : torso + (d === 2 ? 0 : 8));
  if (d < 2 || index < 0) return piece(name);
  const file = extra != null ? 'attire-facing' : torso >= 0 ? 'outer-facing' : d === 2 ? 'head-profile' : 'head-back';
  const key = file + '/' + index;
  if (!cuts.has(key)) {
    const xs = [0, 315, 626, 944, 1254];
    const ys = extra != null ? [0, 317, 622, 930, 1254]
      : torso >= 0 ? [0, 311, 633, 933, 1254] : [0, 299, 637, 933, 1254];
    const x = index % 4, y = Math.floor(index / 4);
    cuts.set(key, clip(await sheet(file), [xs[x], ys[y], xs[x + 1], ys[y + 1]], 96));
  }
  return cuts.get(key);
}

export async function piece(key) {
  const name = alias[key] ?? key;
  if (!cuts.has(name)) {
    const [file, names, xs, ys] = rows.find(([, names]) => names.includes(name)) ?? [];
    assert(file, 'Unknown layer ' + name);
    const index = names.indexOf(name), col = index % 4, row = Math.floor(index / 4);
    cuts.set(name, clip(await sheet(file), extra[name] ?? [xs[col], ys[row], xs[col + 1], ys[row + 1]], 88));
  }
  return cuts.get(name);
}

export function half(src, right) {
  const mid = Math.floor(src.width / 2);
  return clip(src, [right ? mid : 0, 0, right ? src.width : mid, src.height]);
}

export async function resize(src, width, height) {
  width ??= Math.round(src.width * height / src.height);
  height ??= Math.round(src.height * width / src.width);
  const pipeline = sharp(src.data, raw(src.width, src.height)).resize({ width, height, fit: 'fill' });
  const { data, info } = await pipeline.raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

// Keep the ink outline intact. The client's partial hue shader dyes neutral pixels.
export function neutral(p, i) {
  const v = Math.min(255, Math.round((p[i] * 0.32 + p[i + 1] * 0.54 + p[i + 2] * 0.14) * 1.14 + 3));
  p[i] = p[i + 1] = p[i + 2] = v;
}

export function stamp(dst, src, left, top, visible) {
  assert(left >= 0 && top >= 0 && left + src.width <= dst.width && top + src.height <= dst.height,
    'Out of bounds ' + [left, top, src.width, src.height, dst.width, dst.height]);
  const p = src.data;
  for (let y = 0; y < src.height; y++) for (let x = 0; x < src.width; x++) {
    const i = (y * src.width + x) * 4, X = x + left, Y = y + top;
    if (p[i + 3] < 12 || (visible && !visible(X, Y, p, i))) continue;
    p.copy(dst.data, (Y * dst.width + X) * 4, i, i + 4);
  }
}
