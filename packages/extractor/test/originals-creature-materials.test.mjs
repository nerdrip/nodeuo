import test from 'node:test';
import assert from 'node:assert/strict';
import { materialFor, paintSurface, surfaceOf } from '../../../tools/content/originals-creature-materials.mjs';

const samples = [{ q: [35, 57, 78, 118, 148] }];
function swatch(id, rgb) {
  const data = Buffer.alloc(15 * 15 * 4);
  data.fill(Buffer.from([...rgb, 255]));
  return paintSurface(data, 15, 15, materialFor(id, samples)).subarray(112 * 4, 112 * 4 + 3);
}

test('coat colour isolates feathers from russet leather on all three ostards', () => {
  const [sand, red, green] = [210, 218, 219].map(id => swatch(id, [145,128,100]));
  assert(sand[0] > sand[1] && sand[1] > sand[2]);
  assert(red[0] > red[1] + 45);
  assert(green[1] > green[0] && green[1] > green[2]);
  const saddles = [210, 218, 219].map(id => swatch(id, [111,91,81]));
  assert.deepEqual(saddles[0], saddles[1]);
  assert.deepEqual(saddles[1], saddles[2]);
});

test('lighting preserves coverage, ignores the hidden matte and leaves the input intact', () => {
  const material = materialFor(214, samples);
  const a = Buffer.alloc(4 * 13 * 16);
  const b = Buffer.alloc(a.length).fill(Buffer.from([255,0,255,0]));
  for (let i = 0; i < 13 * 16; i += 3) {
    for (const data of [a, b]) data.set([63,61,65, 1 + i % 255], i * 4);
  }
  const original = Buffer.from(a);
  const one = paintSurface(a, 13, 16, material);
  const two = paintSurface(b, 13, 16, material);
  assert.deepEqual(a, original);
  assert.notDeepEqual(one, a);
  for (let k = 0; k < a.length; k += 4) {
    assert.equal(one[k+3], a[k+3]);
    assert.deepEqual(two.subarray(k,k+4), (a[k+3] ? one : b).subarray(k,k+4));
  }
  assert.throws(() => paintSurface(a, 12, 16, material), /RGBA/);
});

test('exposure is stable across frame bounds and the material response varies by surface', () => {
  assert.equal(surfaceOf(214), 'fur');
  assert.equal(surfaceOf(737), 'chitin');
  assert.equal(surfaceOf(13), 'spirit');
  const centre = swatch(737, [106, 87, 67]);
  const data = Buffer.alloc(21 * 23 * 4).fill(Buffer.from([106,87,67,255]));
  const output = paintSurface(data, 21, 23, materialFor(737, samples));
  assert.deepEqual(output.subarray(4*220, 4*220+3), centre);
  assert.notDeepEqual(swatch(13, [106,87,67]), centre);
  assert.notDeepEqual(swatch(23, [65,65,65]), swatch(25, [65,65,65]));
});
