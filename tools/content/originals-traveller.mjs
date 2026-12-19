// Registration for the first Originals character. Only source art lives in
// the optional local pack. Building this atlas never traverses Classic assets.
import { readFile, mkdir, writeFile, rename } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import sharp from '../../packages/extractor/safe-sharp.js';
import { withImagegenCliLock } from '../../packages/extractor/gfxv2-imagegen-cli-lock.mjs';
import { parseCharacterSet } from '../../apps/client/src/assets/originals-character-set.js';
import { validOriginalsFitItemOverrides } from '../../apps/client/src/assets/originals-fit-item-overrides.js';

const root = resolve(import.meta.dirname, '../..');
const base = join(root, 'apps/client/public/custom/nodeuo-originals');
const workspace = join(root, '.profiles/nodeuo-originals');
const source = join(base, '.sources/characters/traveller-v1/source');
const head = '/custom/nodeuo-originals/';
const hash = data => createHash('sha256').update(data).digest('hex');
const json = data => Buffer.from(JSON.stringify(data) + '\n');
const images = new Map();
const rgba = (width, height) => ({ raw: { width, height, channels: 4 } });

function asset(pattern, bytes) {
  const name = pattern.replace('HASH', hash(bytes));
  images.set(name, bytes);
  return head + name;
}

async function sheet(name, width, height) {
  const image = sharp(join(source, name + '.png'));
  const info = await image.metadata();
  assert(info.hasAlpha && info.width === width && info.height === height, 'Unexpected source ' + name);
  return image;
}

function skin(p, i) {
  const value = p[i] * 0.32 + p[i + 1] * 0.54 + p[i + 2] * 0.14;
  p[i] = p[i + 1] = p[i + 2] = Math.min(255, Math.round(value * 1.14 + 3));
}

// Five facings and five drawings each. Packing seven across lets even a
// four-stripe sheet fit on GPUs with a maximum texture height of 4096.
const W = 200, H = 256, width = W * 7, height = H * 4;
const stride = width * height * 4;
const layout = { 0: {}, 2: {}, 4: {}, 5: {}, 6: {} };
const frame = id => ({ x: id % 7 * W, y: Math.floor(id / 7) * H, w: W, h: H, cx: W / 2, cy: 246 });

for (let d = 0; d < 5; d++) {
  const idle = frame(d * 5);
  const steps = [1, 2, 3, 4].map(phase => frame(d * 5 + phase));
  layout[4][d] = [idle];
  // Hold a consistent standing silhouette during unarmed idle variations.
  layout[5][d] = layout[6][d] = Array(8).fill(idle);
  layout[0][d] = steps.flatMap(step => [step, step]);
  layout[2][d] = steps;
}

// The undershirt sheet has its own painted gutters. Register each pose on
// its belt and supporting foot before extracting the shared colour masks.
const vestRows = [[5, 270], [280, 543], [554, 818], [830, 1096], [1110, 1388]];
const vestX = [
  [107, 324, 540, 757, 974], [105, 325, 542, 765, 977], [107, 325, 541, 759, 973],
  [107, 324, 541, 759, 973], [106, 324, 541, 757, 973],
];

async function cel(sheet, dressed, row, col) {
  if (dressed) {
    return sheet.clone().extract({ left: col * W, top: row * H, width: W, height: H }).raw().toBuffer();
  }
  const [top, bottom] = vestRows[row];
  const tall = col === 0 ? 241 : col % 2 ? 240 : 244;
  const left = vestX[row][col] - 104;
  const { data, info } = await sheet.clone().extract({ left, top, width: 208, height: bottom - top })
    .resize({ height: tall }).raw().toBuffer({ resolveWithObject: true });
  const result = Buffer.alloc(W * H * 4);
  const start = 4 * (W * (248 - tall) + Math.round((W - info.width) / 2));
  for (let y = 0; y < tall; y++) {
    data.copy(result, start + y * W * 4, y * info.width * 4, (y + 1) * info.width * 4);
  }
  return result;
}

async function atlas(dressed) {
  const image = dressed ? await sheet('registered', 1000, 1280) : await sheet('vest', 1108, 1419);
  const stripes = dressed ? 4 : 3;
  const pixels = Buffer.alloc(stripes * stride);
  for (let id = 0; id < 25; id++) {
    const rect = frame(id);
    const p = await cel(image, dressed, Math.floor(id / 5), id % 5);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = 4 * (y * W + x);
      const r = p[i], g = p[i + 1], b = p[i + 2], a = p[i + 3];
      if (a < 18) continue;
      const t = (y - 7) / 241;
      const shirt = dressed && t > 0.12 && t < 0.47 && g >= r && g >= b * 0.84 && b > r;
      const pants = t > 0.37 && t < 0.94 && b > g && b >= r * 0.95 && g < r;
      const shoes = t > 0.62 && r > g && r > b;
      const warm = t < 0.61 && r > g * 1.09 && r > b * 1.16 && g > b * 0.95 && r > 65
        && (t < 0.36 || t > 0.46 || Math.abs(x - W / 2) > 18 || r > 127);
      const plate = shoes ? 2 : pants ? 1 : shirt ? 3 : 0;
      const off = 4 * ((rect.y + y) * width + rect.x + x);
      // The base carries the complete ink silhouette. This prevents holes
      // between masks and lets the ordinary ground shadow use one texture.
      if (plate) p.copy(pixels, off + stride * plate, i, i + 4);
      if (warm && !plate) skin(p, i);
      p.copy(pixels, off, i, i + 4);
    }
  }
  const png = await sharp(pixels, rgba(width, height * stripes)).png().toBuffer();
  return { file: asset('art/characters/market-HASH.png', png), w: width, h: height * stripes, scale: 4 };
}

function part(atlas, z) {
  return { layout: 'market', atlas, dy: z * height, z, dye: z ? 'full' : 'skin', mix: z ? 0.87 : 1 };
}

function look(body, dressed) {
  return {
    body,
    slots: {
      3: [{ part: body + '-boots', items: [5899, 5900, 5903, 5904] }],
      4: [{ part: body + '-trousers', items: [5422, 5423, 5433, 5434] }],
      ...(dressed ? { 5: [{ part: 'shirt', items: [5399, 5400] }] } : {}),
    },
    ignore: [8, 9, 14, 18],
  };
}

async function worldFile() {
  const world = {
    format: 'nodeuo.character-world', schemaVersion: 1, wearer: 400,
    atlases: [await atlas(true), await atlas(false)], layouts: { market: layout },
    parts: {
      traveller: part(0, 0), 'traveller-trousers': part(0, 1), 'traveller-boots': part(0, 2), shirt: part(0, 3),
      linen: part(1, 0), 'linen-trousers': part(1, 1), 'linen-boots': part(1, 2),
    },
    looks: [look('traveller', true), look('linen', false)],
  };
  assert(parseCharacterSet(world, 400));
  return asset('characters/world-400-HASH.json', json(world));
}

// The paperdoll is modular. The top, both cuts of trousers and the boots
// share one permanent face, hands and linen underlayer at gump resolution.
async function paperdollFile() {
  const pw = 1040, ph = 948;
  const plates = Array.from({ length: 5 }, () => Buffer.alloc(pw * ph * 4));
  for (const name of ['linen', 'starter', 'doll']) {
    const source = await sheet(name, 1024, 1536);
    const { data: p, info: { width: w, height: h } } =
      await source.resize({ height: 747 }).raw().toBuffer({ resolveWithObject: true });
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = 4 * (w * y + x);
      const r = p[i], g = p[i + 1], b = p[i + 2], a = p[i + 3];
      if (a < 8) continue;
      const X = x * 1024 / w, Y = y * 1536 / h;
      const dest = ((y + 165) * pw + x + 365 - Math.floor(w / 2)) * 4;
      const warm = r > g * 1.08 && r > b && g > b * 0.96;
      if (name === 'linen') {
        const bare = Y < 245 || (Y < 358 && Math.abs(X - 508) < (358 - Y) * 0.83)
          || X < 387 || X > 631 || Y > 825;
        if (bare && warm && r > 65) skin(p, i);
        p.copy(plates[0], dest, i, i + 4);
        continue;
      }
      const wrist = Y > 500 && (X < 380 || X > 644) && warm;
      const neck = Y < 388 && Math.abs(X - 506) < Math.max(2, 56 - (Y - 227) * 0.32) && warm;
      const belt = Y > 555 && Y < 615 && X > 385 && X < 635 && r > g && r > b;
      const shoe = Y > 1279 || (Y > 1258 && r < 145 && b < r * 0.93);
      if (name === 'starter') {
        if (shoe) p.copy(plates[3], dest, i, i + 4);
        else if (Y > 221 && Y < 575 && !neck && !wrist && !belt && !(Y > 528 && (X < 385 || X > 634))) {
          p.copy(plates[1], dest, i, i + 4);
        }
      }
      if (belt || (!shoe && Y > 592 && X > 330 && X < 690 && !wrist
        && (name === 'starter' || (Y < 982 && !(Y > 960 && warm))))) {
        p.copy(plates[name === 'starter' ? 4 : 2], dest, i, i + 4);
      }
    }
  }
  const doll = {
    schemaVersion: 1, format: 'nodeuo.original-paperdoll-fit', wearer: 400, registration: 'front', complete: true,
    itemOverrides: { 5399: { gumpId: 51001 }, 5422: { gumpId: 51002 }, 5899: { gumpId: 51003 }, 5433: { gumpId: 51004 } },
    dyeMix: 0.87, paperdolls: {},
  };
  for (const [i, id] of [12, 51001, 51002, 51003, 51004].entries()) {
    const png = await sharp(plates[i], rgba(pw, ph)).png().toBuffer();
    const file = asset('art/characters/paper-' + id + '-HASH.png', png);
    doll.paperdolls[id] = { w: 260, h: 237, scale: 4, file, dyeMode: i ? 'full' : 'skin' };
  }
  assert(validOriginalsFitItemOverrides(doll.itemOverrides, {}, doll.paperdolls, 400));
  return asset('fits/paperdoll-400-HASH.json', json(doll));
}

async function publish(entry, expected) {
  const file = join(base, 'index.json');
  const previous = await readFile(file);
  const index = JSON.parse(previous);
  assert.equal(hash(previous), expected, 'Originals index changed, review before publishing');
  assert.equal(index.format, 'nodeuo.original-art');
  assert(!index.wearableFits?.[400] && !index.wearableOutfits?.[400], 'Retire old fits first');
  for (const [name, data] of images) {
    const path = join(base, name);
    await mkdir(dirname(path), { recursive: true });
    try {
      await writeFile(path, data, { flag: 'wx' });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    assert.equal(hash(await readFile(path)), hash(data), name);
  }
  index.characterSets = { ...index.characterSets, 400: entry };
  index.updatedAt = new Date().toISOString();
  const next = file + '.' + randomUUID() + '.tmp';
  await writeFile(next, json(index), { flag: 'wx' });
  assert.equal(hash(await readFile(file)), expected);
  await rename(next, file);
}

const entry = { world: await worldFile(), paperdoll: await paperdollFile() };
const expected = process.argv[3];
if (process.argv[2] === '--publish' && /^[a-f0-9]{64}$/.test(expected)) {
  await withImagegenCliLock({ workspace, command: 'accept', key: base }, () => publish(entry, expected));
} else if (process.argv.length > 2) {
  throw new Error('Use --publish <current sha256 of index.json> or omit both for a dry run');
}
console.log(JSON.stringify({ entry, files: Object.fromEntries([...images].map(([key, data]) => [key, data.length])),
  bytes: [...images.values()].reduce((sum, data) => sum + data.length, 0), index: hash(await readFile(join(base, 'index.json'))) }));
