import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { shields } from '../../../tools/content/originals-wardrobe-shields.mjs';
import { resize } from '../../../tools/content/originals-wardrobe-sheets.mjs';

// One row per equipped design. Ground orientations in the same row must
// agree, including when unrelated designs have the same animation number.
const catalogue = [
  [2, 'buckler', [339, 0x4202, 0x420a], [579, 0x1b73]],
  [2, 'kiteShield', [335, 0x4201, 0x4206], [580, 0x1b78, 0x1b79], [581, 0x1b74, 0x1b75],
    [1586, 0xaea6], [1601, 0xaeb5], [1616, 0xaec4], [1631, 0xaed3]],
  [2, 'shield', [0, 0x1bc6, 0x1bc7], [336, 0x4200, 0x4207], [337, 0x4204, 0x4208],
    [338, 0x4203, 0x4209], [340, 0x4205, 0x420b], [343, 0x4228, 0x4229], [344, 0x422a, 0x422c],
    [576, 0x1b7b], [577, 0x1b72], [578, 0x1b7a], [582, 0x1b76, 0x1b77], [582, 0xb1df, 0xb1e0],
    [605, 0x256a], [888, 0x2b01], [992, 0x1bc4, 0x1bc5], [993, 0x1bc3],
    [1263, 0x7817], [1265, 0x7818], [1529, 0xa649, 0xa64a], [1571, 0xa831, 0xa832]],
  [1, 'shield', [433, 0x19bc, 0x19bd]],
  [2, 'club', [583, 0x27a6, 0x27f1], [589, 0x2559], [592, 0x255c], [601, 0x2566]],
  [1, 'club', [620, 0x13b3, 0x13b4], [620, 0xb4c1, 0xb4c2]],
  [1, 'mace', [587, 0x2557], [631, 0xf5c, 0xf5d], [642, 0x1406, 0x1407], [667, 0x257f],
    [674, 0x903, 0x406e], [744, 0x2563], [956, 0x2d24, 0x2d30]],
  [2, 'hammer', [536, 0x27ae, 0x27f9], [585, 0x2555], [600, 0x2565]],
  [1, 'hammer', [625, 0x143c, 0x143d], [633, 0x143a, 0x143b], [640, 0xfb4, 0xfb5],
    [640, 0x13e3, 0x13e4], [646, 0x1438, 0x1439], [646, 0xaea4], [646, 0xaeb3], [646, 0xaec2],
    [646, 0xaed1], [674, 0xb4cb, 0xb4cc], [745, 0x256f], [1037, 0x48c2, 0x48c3], [1046, 0x48c0, 0x48c1]],
];

test('shields, mask and blunt weapons resolve all static orientations and both scripted hand slots', () => {
  const styles = new Set();
  for (const [layer, art, ...rows] of catalogue) {
    for (const [anim, ...ids] of rows) {
      const design = shields({ layer, art, anim, itemId: ids[0] });
      assert.equal(design?.base, art, [layer, art, anim].join('/'));
      assert.ok(!styles.has(design.id), design.id);
      styles.add(design.id);
      if (['shield', 'kiteShield', 'buckler'].includes(art)) {
        assert.equal(design.attach, layer === 1 ? 'right' : 'left');
        assert.equal(design.sideGrip.length, 2);
      }
      for (const itemId of ids) {
        assert.equal(shields({ layer, art, anim, itemId }).id, design.id);
        if (itemId === 0x143d || itemId === 0x1439)
          assert.equal(shields({ layer: 2, art, anim, itemId }).id, design.id);
      }
    }
  }
  assert.equal(styles.size, 59);
  assert.equal(shields({ layer: 1, art: 'sword', anim: 646 }), undefined);
  assert.equal(shields({ layer: 7, art: 'hammer', anim: 646 }), undefined);
  assert.equal(shields({ layer: 1, art: 'mace', anim: 433 }), undefined);
  assert.equal(shields({ layer: 2, art: 'shield', anim: 0, itemId: 0x257a }), undefined);
  assert.equal(shields({ layer: 2, art: 'shield', anim: 65535 }), undefined);
});

const source = new URL('../../../apps/client/public/custom/nodeuo-originals/.sources/characters/wardrobe-v2/source/',
  import.meta.url);
test('fronts, profiles, backs and weapon shafts register on opaque ink before and after scaling', {
  skip: !existsSync(new URL('shields-brass.png', source)) && 'Requires the private Originals sheets',
}, async () => {
  const artHashes = new Set();
  for (const [layer, art, ...rows] of catalogue) {
    for (const [anim, itemId] of rows) {
      const { id, sprite, grip: [w, h, dx, dy], sideGrip } = shields({ layer, art, anim, itemId });
      for (const d of sideGrip ? [0, 2, 4] : [0]) {
        const label = id + '/' + d;
        const cut = await sprite(d);
        const hash = createHash('sha256').update(cut.data).digest('hex');
        assert.ok(!artHashes.has(hash), label + ' reuses a different view');
        artHashes.add(hash);
        const [u, v] = d === 2 ? sideGrip : [dx, dy];
        for (const image of [cut, await resize(cut, w, h), await resize(cut, 4 * w, 4 * h)]) {
          const x = Math.round(image.width * u), y = Math.round(image.height * v);
          assert.ok(image.data[4 * (y * image.width + x) + 3] >= 200, label + ' grip at width ' + image.width);
        }
      }
    }
  }
  assert.equal(artHashes.size, 119);
});
