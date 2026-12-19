// Stage RGB-only corrections from the active Originals pack. Publication is a
// separate nodeuo-originals import so a review never changes the running game.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validOriginalArtShardPath } from '../../apps/client/src/assets/original-art-index.js';
import sharp from '../../packages/extractor/safe-sharp.js';

const publicRoot = resolve(import.meta.dirname, '../../apps/client/public');
const runtime = resolve(publicRoot, 'custom/nodeuo-originals');
const range = (first, last) => Array.from({ length: last - first + 1 }, (_, i) => first + i);
// Only reviewed non-flowering world graphics. In particular do not colour-key
// blossom, fruit, flower or magical effects based on a colour test alone.
export const foliageIds = Object.freeze([
  ...range(0x0c9e, 0x0ca4), ...range(0x0cac, 0x0cb6), 0x0cc5,
  ...range(0x0ccd, 0x0cd7), ...range(0x0cd9, 0x0ce5), 0x0ce7,
  0x0d32, 0x0d3f, 0x0d40,
]);

const luma = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

// Find chroma spill along the contour, in gaps, and in strong magenta pockets
// where the original key failed to open a hole between thin branches.
// The contour is intentionally never eroded, including subpixel grass blades.
export function despillFoliage({ data, info: { width, height, channels } }) {
  const size = width * height;
  if (channels !== 4 || data.length !== size * 4) throw new Error('Expected RGBA foliage');
  const output = Buffer.from(data);
  const mask = new Uint8Array(size);
  const queue = [];
  for (let p = 0; p < size; p++) {
    const i = p * 4;
    const red = data[i] - data[i + 1], blue = data[i + 2] - data[i + 1];
    const spill = Math.min(red, blue);
    if (!data[i + 3] || (spill <= 8 && !(red >= 24 && blue >= -6))) continue;
    const x = p % width, y = Math.floor(p / width);
    const edge = x < 2 || x >= width - 2 || y < 2 || y >= height - 2 || data[i + 3] < 192
      || [4, 8, 4 * width, 8 * width].some(d => data[i + 3 - d] < 64 || data[i + 3 + d] < 64);
    const seed = edge || spill >= 24;
    mask[p] = seed ? 2 : 1;
    if (seed) queue.push(p);
  }
  for (let i = 0; i < queue.length; i++) {
    const p = queue[i], x = p % width, y = Math.floor(p / width);
    for (let v = Math.max(y - 1, 0); v <= Math.min(y + 1, height - 1); v++) {
      for (let u = Math.max(x - 1, 0); u <= Math.min(x + 1, width - 1); u++) {
        const q = v * width + u;
        if (mask[q] !== 1) continue;
        mask[q] = 2;
        queue.push(q);
      }
    }
  }

  for (const p of queue) {
    const x = p % width, y = Math.floor(p / width), i = p * 4;
    let r = 0, g = 0, b = 0, sum = 0;
    // Sample only uncontaminated source pixels. The weighting favours the
    // nearest opaque branch or leaf, without smoothing its brightness detail.
    for (let v = Math.max(y - 5, 0); v <= Math.min(y + 5, height - 1); v++) {
      for (let u = Math.max(x - 5, 0); u <= Math.min(x + 5, width - 1); u++) {
        const j = (v * width + u) * 4;
        const warmth = data[j + 1] - data[j + 2];
        if (data[j + 3] < 128 || warmth < 0 || data[j] - data[j + 1] > 8 + warmth * 1.5) continue;
        const d2 = (u - x) ** 2 + (v - y) ** 2;
        const weight = data[j + 3] / (1 + d2) ** 2;
        r += data[j] * weight;
        g += data[j + 1] * weight;
        b += data[j + 2] * weight;
        sum += weight;
      }
    }
    const light = luma(data[i], data[i + 1], data[i + 2]);
    // Isolated wisps can have no clean donor. Keep their brightness neutral.
    // Floating point averaging of a white neighbourhood can exceed 255
    // by a fraction of an ulp. Never divide by that signed rounding error.
    const ref = sum ? luma(r, g, b) / sum : 0;
    const saturation = ref > 0 && ref < 255 ? Math.min(1, light / ref, (255 - light) / (255 - ref)) : 0;
    for (const [channel, value] of [r, g, b].entries()) {
      output[i + channel] = Math.round(light + saturation * (value / (sum || 1) - ref));
    }
  }
  return { data: output, changed: queue.length };
}

const json = async path => JSON.parse(await readFile(path, 'utf8'));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
export async function stageFoliage() {
  const output = resolve(runtime, '.sources/britain-foliage-v1');
  const { shards } = await json(resolve(runtime, 'index.json'));
  const tiles = [], sources = [], groups = new Map(), pages = new Map();
  for (const id of foliageIds) {
    const key = (id + 0x4000).toString(16);
    const shard = 'static/' + key.slice(0, 2);
    if (!pages.has(shard)) {
      const file = shards[shard]?.file;
      if (!validOriginalArtShardPath(file, shard)) throw new Error('Invalid shard ' + shard);
      pages.set(shard, (await json(resolve(publicRoot, file.slice(1)))).replacements);
    }
    const row = pages.get(shard)['gfxv2/ai4x/hd/static/' + key + '.png'];
    if (!/^\/custom\/nodeuo-originals\/art\/statics\/[0-9a-f]{2}\/[0-9a-f]{64}\.png$/.test(row?.file)
      || row.scale !== 4) throw new Error('Invalid Originals foliage ' + key);
    if (!groups.has(row.file)) groups.set(row.file, { row, ids: [] });
    const group = groups.get(row.file);
    if (row.w !== group.row.w || row.h !== group.row.h) throw new Error('Inconsistent dimensions ' + key);
    group.ids.push(id);
  }
  await mkdir(output, { recursive: true });
  for (const { row, ids } of groups.values()) {
    const bytes = await readFile(resolve(publicRoot, row.file.slice(1)));
    if (!row.file.endsWith('/' + sha(bytes) + '.png')) throw new Error('Unexpected image content ' + row.file);
    const input = await sharp(bytes).raw().toBuffer({ resolveWithObject: true });
    const { width, height } = input.info;
    if (width !== row.w * 4 || height !== row.h * 4) throw new Error('Invalid geometry ' + row.file);
    const { data, changed } = despillFoliage(input);
    if (!changed) continue;
    const png = await sharp(data, { raw: input.info }).png().toBuffer();
    const decoded = await sharp(png).raw().toBuffer();
    if (!decoded.equals(data)) throw new Error('PNG round trip failed');
    for (let i = 3; i < data.length; i += 4) {
      if (decoded[i] !== input.data[i]) throw new Error('Alpha changed');
    }
    const image = ids[0].toString(16).padStart(4, '0') + '-' + sha(png).slice(0, 16) + '.png';
    await writeFile(resolve(output, image), png);
    for (const id of ids) {
      tiles.push({ image, exactPng: true, expectedFile: row.file, targets: [{ kind: 'static', id: id + 0x4000 }] });
    }
    sources.push({ ids, source: row.file, image, width, height, changed });
  }
  if (tiles.length) {
    await writeFile(resolve(output, 'sources.json'), JSON.stringify(sources, null, 2) + '\n');
    await writeFile(resolve(output, 'recipe.json'), JSON.stringify({ tiles }, null, 2) + '\n');
  }
  return { output, files: sources.length, targets: tiles.length };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(await stageFoliage());
}
