import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { blades } from '../../../tools/content/originals-wardrobe-blades.mjs';
import { resize } from '../../../tools/content/originals-wardrobe-sheets.mjs';

// Each [animation, ...items] represents one drawing, even when the
// animation or a localized item name cannot distinguish two weapons.
const catalogue = [
  [1, 'sword', [0, 0x257d], [464, 0x27a4, 0x27ef], [467, 0x27a8, 0x27f3], [519, 0xb4bf, 0xb4c0],
    [594, 0x255e], [618, 0xf5e, 0xf5f], [618, 0xf60, 0xf61], [618, 0x13b7, 0x13b8], [618, 0xa341, 0xa342],
    [619, 0xec2, 0xec3], [623, 0x1440, 0x1441], [630, 0x1400, 0x1401], [643, 0x13b9, 0x13ba],
    [655, 0x2573], [656, 0x2574], [657, 0x2575], [658, 0x2576], [664, 0x257c], [666, 0x257e],
    [668, 0x8fe, 0x4072], [670, 0x900, 0x4071], [671, 0x90b, 0x4074], [672, 0x901, 0x406c],
    [691, 0x90c, 0x4073], [691, 0xa345, 0xa346], [940, 0x26ce, 0x26cf], [954, 0x2d22, 0x2d2e],
    [955, 0x2d23, 0x2d2f], [961, 0x20e, 0x2d29, 0x2d35], [1032, 0x48ae, 0x48af], [1034, 0xb4cd, 0xb4ce],
    [1486, 0xa289, 0xa291], [1486, 0xa28a, 0xa292], [1486, 0xa28b, 0xa293]],
  [1, 'scimitar', [596, 0x2560], [637, 0x13b5, 0x13b6], [959, 0x2d27, 0x2d33]],
  [1, 'katana', [627, 0x13fe, 0x13ff], [1034, 0x48ba, 0x48bb]],
  [1, 'dagger', [622, 0xf51, 0xf52], [629, 0x13f6, 0x13f7], [638, 0xec4, 0xec5], [669, 0x8ff, 0x4067],
    [673, 0x902, 0x406a], [673, 0xb4c9, 0xb4ca], [678, 0x907, 0x4076], [953, 0x2d21, 0x2d2d],
    [954, 0xb4c7, 0xb4c8], [1030, 0x48b6, 0x48b7], [1035, 0x48bc, 0x48bd]],
  [2, 'sword', [470, 0x27a9, 0x27f4], [519, 0x27a2, 0x27ed], [584, 0x2554], [660, 0x2578],
    [690, 0x908, 0x4075], [937, 0x26c1, 0x26cb], [952, 0x2d20, 0x2d2c], [958, 0x2d26, 0x2d32],
    [1033, 0x48d0, 0x48d1]],
  [2, 'dagger', [520, 0x27a3, 0x27ee], [533, 0x27ab, 0x27f6], [537, 0x27af, 0x27fa], [1043, 0x48ce, 0x48cf],
    [1044, 0x48cc, 0x48cd]],
];

test('blade orientations share a drawing while distinct blades with the same animation stay separate', () => {
  const designs = new Set(), items = new Set();
  for (const [layer, base, ...rows] of catalogue) {
    for (const [anim, ...ids] of rows) {
      let key;
      for (const itemId of ids) {
        const art = itemId === 0x48ae ? 'axe' : base;
        const style = blades({ layer, art, itemId, anim });
        assert.equal(style?.base, base, [layer, anim, itemId].join('/'));
        key ??= style.id;
        assert.equal(style.id, key);
        items.add(itemId);
      }
      assert.ok(!designs.has(key), key);
      designs.add(key);
    }
  }
  assert.equal(items.size, 118);
  assert.equal(designs.size, 64);
  assert.equal(blades({ layer: 1, art: 'shield', anim: 0 }), undefined);
  assert.equal(blades({ layer: 2, art: 'sword', anim: 0, itemId: 0x257a }), undefined);
  assert.equal(blades({ layer: 6, art: 'dagger', anim: 622 }), undefined);
});

const source = new URL('../../../apps/client/public/custom/nodeuo-originals/.sources/characters/wardrobe-v2/source/',
  import.meta.url);

test('every blade has unique ink and a solid grip before and after scaling for map and portrait', {
  skip: !existsSync(new URL('blades-knight.png', source)) && 'Requires the private Originals sheets',
}, async () => {
  const hashes = new Set();
  for (const [layer, art, ...rows] of catalogue) {
    for (const [anim, itemId] of rows) {
      const { id, sprite, grip: [w, h, u, v] } = blades({ layer, art, itemId, anim });
      const cut = await sprite();
      const hash = createHash('sha256').update(cut.data).digest('hex');
      assert.ok(!hashes.has(hash), id);
      hashes.add(hash);
      for (const image of [cut, await resize(cut, w, h), await resize(cut, 4 * w, 4 * h)]) {
        const x = Math.round(image.width * u), y = Math.round(image.height * v);
        for (let dy = -3; dy <= 3; dy++) {
          const row = Math.round(y + dy * image.height / h);
          assert.ok(image.data[4 * (row * image.width + x) + 3] >= 200,
            id + ' grip at width ' + image.width + ', offset ' + dy);
        }
      }
    }
  }
  assert.equal(hashes.size, 64);
});
