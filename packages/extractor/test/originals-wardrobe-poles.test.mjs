import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { poles } from '../../../tools/content/originals-wardrobe-poles.mjs';
import { resize } from '../../../tools/content/originals-wardrobe-sheets.mjs';

// Each group has a layer, original art family, motion family and one
// [animation, ...static orientations] tuple per distinct illustration.
const catalogue = [
  [1, 'spear', 'spear', [693, 0x090a, 0x406b], [645, 0x1404, 0x1405], [936, 0x26c0, 0x26ca],
    [1045, 0x48be, 0x48bf], [1036, 0x48ca, 0x48cb], [645, 0xaea5], [645, 0xaeb4], [645, 0xaec3],
    [645, 0xaed2]],
  [1, 'pickaxe', 'pickaxe', [635, 0x0e85, 0x0e86], [662, 0x2579]],
  [1, 'axe', 'axe', [615, 0x0f47, 0x0f48], [644, 0x13af, 0x13b0], [593, 0x255d], [595, 0x255f],
    [931, 0x26bb, 0x26c5], [1029, 0x48c6, 0x48c7]],
  [1, 'staff', 'staff', [932, 0x26bc, 0x26c6], [957, 0x2d25, 0x2d31]],
  [2, 'axe', 'axe', [662, 0x08fd, 0x4068], [615, 0x0f43, 0x0f44], [613, 0x0f45, 0x0f46],
    [653, 0x0f49, 0x0f4a], [634, 0x0f4b, 0x0f4c], [611, 0x13fa, 0x13fb], [612, 0x1442, 0x1443],
    [599, 0x2564], [602, 0x2567], [654, 0x2570], [535, 0x27ad, 0x27f8], [960, 0x2d28, 0x2d34],
    [1028, 0x48b0, 0x48b1], [1047, 0x48b2, 0x48b3]],
  [2, 'spear', 'spear', [675, 0x0904, 0x406d], [636, 0x0e87, 0x0e88], [641, 0x0f62, 0x0f63],
    [639, 0x1402, 0x1403], [588, 0x2558], [598, 0x2562], [626, 0x2572], [659, 0x2577], [0, 0x257a],
    [663, 0x257b], [934, 0x26be, 0x26c8], [526, 0x27a7, 0x27f2], [1040, 0x48c8, 0x48c9],
    [641, 0xb4c5, 0xb4c6]],
  [2, 'staff', 'staff', [676, 0x0905, 0x4070], [677, 0x0906, 0x406f], [617, 0x0df0, 0x0df1],
    [621, 0x0e81, 0x0e82], [648, 0x0e89, 0x0e8a], [621, 0x13f4, 0x13f5], [628, 0x13f8, 0x13f9],
    [586, 0x2556], [590, 0x255a], [597, 0x2561], [603, 0x2568], [604, 0x2569], [668, 0x256b], [669, 0x256c],
    [670, 0x256d], [671, 0x256e], [933, 0x26bd, 0x26c7], [935, 0x26bf, 0x26c9], [1042, 0x48b8, 0x48b9],
    [628, 0xa343, 0xa344], [676, 0xa347, 0xa348], [1554, 0xa7c3], [1555, 0xa7c4], [628, 0xb4c3]],
  [2, 'fishingRod', 'fishingRod', [972, 0x0dbf, 0x0dc0]],
  [2, 'halberd', 'poleaxe', [614, 0x0f4d, 0x0f4e], [624, 0x143e, 0x143f], [591, 0x255b],
    [1027, 0x48b4, 0x48b5]],
  [2, 'axe', 'poleaxe', [930, 0x26ba, 0x26c4], [1041, 0x48c4, 0x48c5]],
];

test('polearms, axes, staves and tools distinguish shared animations but preserve orientations', () => {
  const designs = new Set();
  for (const [layer, art, base, ...rows] of catalogue) {
    for (const [anim, ...ids] of rows) {
      const first = poles({ layer, art, anim, itemId: ids[0] });
      assert.equal(first?.base, base);
      assert.ok(!designs.has(first.id), first.id);
      designs.add(first.id);
      for (const itemId of ids) {
        assert.equal(poles({ layer, art, anim, itemId }).id, first.id);
        // NPCs can use the other layer, with a different old silhouette.
        if (itemId === 0x1403 || itemId === 0x26bc) {
          const scripted = poles({ layer: 3 - layer, art: 'spear', anim, itemId });
          assert.equal(scripted.id, first.id);
          assert.equal(scripted.base, base);
        }
        if (itemId === 0xb4c3) assert.equal(poles({ layer, art, anim: 648, itemId: 0xb4c4 }).id, first.id);
      }
    }
  }
  assert.equal(designs.size, 78);
  assert.equal(poles({ layer: 2, art: 'spear', anim: 0, itemId: 1 }), undefined);
  assert.equal(poles({ layer: 1, art: 'axe', anim: 1032, itemId: 0x48ae }), undefined);
  assert.equal(poles({ layer: 1, art: 'sword', anim: 668 }), undefined);
  assert.equal(poles({ layer: 8, art: 'staff', anim: 617 }), undefined);
});

const source = new URL('../../../apps/client/public/custom/nodeuo-originals/.sources/characters/wardrobe-v2/source/',
  import.meta.url);

test('every shaft is distinct and crosses the grip on the source, map and paperdoll', {
  skip: !existsSync(new URL('poles-spears.png', source)) && 'Requires the private Originals sheets',
}, async () => {
  const seen = new Set();
  for (const [layer, art, , ...rows] of catalogue) {
    for (const [anim, itemId] of rows) {
      const { id, sprite, grip: [w, h, dx, dy] } = poles({ layer, art, anim, itemId });
      const image = await sprite();
      const hash = createHash('sha256').update(image.data).digest('hex');
      assert.ok(!seen.has(hash), id);
      seen.add(hash);
      for (const cut of [image, await resize(image, w, h), await resize(image, 4 * w, 4 * h)]) {
        const x = Math.round(dx * cut.width), y = Math.round(dy * cut.height);
        const alpha = (i, j) => cut.data[4 * ((y + j) * cut.width + x + i) + 3];
        let count = 0, sum = 0;
        for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) {
          if (i * i + j * j > 9) continue;
          count++;
          sum += alpha(i, j);
        }
        assert.ok(alpha(0, 0) >= 200 && sum >= count * 190, id + ' grip at width ' + cut.width);
      }
    }
  }
});
