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

export async function sheet(name) {
  if (!sheets.has(name)) {
    const { data, info } = await sharp(resolve(folder, name + '.png')).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    sheets.set(name, { data, width: info.width, height: info.height });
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
    'hairCurls', 'hairKnot', 'horns', 'beard'], [0, 383, 741, 1082, 1448], [0, 325, 728, 1086]],
  ['garments', ['leather', 'plate', 'tabard', 'shirt', 'cape', 'robe', 'apron', 'skirt',
    'plateLegs', 'leatherLegs', 'blouse', 'coat'], [0, 392, 718, 1076, 1448], [0, 309, 703, 1086]],
  ['gear', ['helm', 'fullHelm', 'wizard', 'hat', 'book', 'shield', 'boots', 'shoes',
    'sword', 'axe', 'bow', 'staff', 'gloves', 'belt', 'bandana', 'crown'], [0, 313, 627, 939, 1254], [0, 316, 623, 949, 1254]],
  ['details', ['wings', 'folded', 'ears', 'hornPair', 'ring', 'bracelet', 'neck', 'earring', 'hammer', 'spear', 'torch', 'sash'],
    [0, 367, 710, 1083, 1448], [0, 360, 691, 1086]],
];

const extra = {
  hairBraid: [741, 325, 1082, 754], horns: [738, 754, 1082, 1086],
  hairBuns: [1082, 325, 1448, 705], hairKnot: [389, 727, 724, 1086],
  robe: [392, 309, 718, 703], apron: [748, 311, 1076, 703],
  coat: [1090, 703, 1448, 1086], shirt: [1090, 0, 1448, 310],
};
const alias = { tunic: 'tabard', sandals: 'shoes', dagger: 'sword', sleeves: 'bracelet' };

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
