import assert from 'node:assert/strict';
import { test } from 'node:test';
import { despillFoliage, foliageIds } from '../../../tools/content/originals-foliage.mjs';

function raster(width, height, paint) {
  const data = Buffer.alloc(width * height * 4);
  for (let p = 0; p < width * height; p++) {
    data.set(paint(p % width, Math.floor(p / width)), p * 4);
  }
  return { data, info: { width, height, channels: 4 } };
}
const luma = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

test('preserves fine leaf brightness, partially transparent tips, bark and hidden RGB', () => {
  const source = raster(9, 8, (x, y) => {
    if (x === 0) return [255, 0, 255, 0];
    if (x === 1) return [160 + y * 4, 28 + y * 8, 154, y * 35 + 1];
    return x === 8 ? [117, 77, 42, 255] : [72, 94, 31, 255];
  });
  const before = Buffer.from(source.data);
  const result = despillFoliage(source);
  assert.equal(result.changed, 8);
  assert.deepEqual(source.data, before);
  for (let i = 0; i < before.length; i += 4) {
    const a = before.subarray(i, i + 4), b = result.data.subarray(i, i + 4);
    if (i / 4 % 9 !== 1) assert.deepEqual(b, a);
    else {
      assert.equal(a[3], b[3]);
      assert.ok(Math.abs(luma(a) - luma(b)) <= 0.51);
      assert.ok(b[1] > b[0] && b[1] > b[2]);
    }
  }
  assert.equal(despillFoliage({ ...source, data: result.data }).changed, 0);
});

test('a weak tint is corrected when connected to spill but kept in an isolated interior', () => {
  const image = raster(17, 15, (x, y) => {
    if (x === 3 && y === 7) return [212, 41, 101, 255];
    if (x === 4 && y === 7 || x === 13 && y === 7) return [99, 86, 97, 255];
    return [61, 71, 34, 255];
  });
  const { data, changed } = despillFoliage(image);
  assert.equal(changed, 2);
  const at = x => 4 * (7 * 17 + x);
  assert.ok(data[at(4) + 1] > data[at(4) + 2]);
  assert.deepEqual(data.subarray(at(13), at(14)), image.data.subarray(at(13), at(14)));
});

test('a strand without a clean colour sample keeps its alpha and highlights', () => {
  const input = raster(1, 2, (_, y) => [255, y ? 112 : 4, 221, y ? 253 : 16]);
  const { data } = despillFoliage(input);
  assert.equal(data[0], data[2]);
  assert.equal(data[4], data[6]);
  assert.ok(data[4] > data[0]);
  assert.equal(data[3], 16);
  assert.equal(data[7], 253);
  assert.throws(() => despillFoliage({ ...input, info: { ...input.info, channels: 3 } }), /RGBA/);
});

test('a pure white neighbourhood does not turn a grass tip into a white fleck', () => {
  const tip = [255, 72, 156, 168];
  const image = raster(2, 2, (x, y) => x === 1 && y === 0 ? tip : [255, 255, 255, 255]);
  const { data } = despillFoliage(image);
  assert.ok(Math.abs(luma(data.subarray(4, 8)) - luma(tip)) <= 0.51);
  assert.equal(data[7], tip[3]);
});

test('the batch only includes reviewed woodland targets, excluding flowers and orchard trees', () => {
  assert.equal(new Set(foliageIds).size, foliageIds.length);
  for (const id of [0x0caf, 0x0cd7, 0x0cdd, 0x0ce0, 0x0ce7, 0x0d3f]) assert.ok(foliageIds.includes(id));
  for (const id of [0x0d29, 0x0d2d, 0x0d94, 0x0d96, 0x0d9a]) assert.ok(!foliageIds.includes(id));
});
