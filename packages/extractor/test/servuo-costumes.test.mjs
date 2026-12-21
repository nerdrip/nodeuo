import assert from 'node:assert/strict';
import test from 'node:test';
import { catalogueAppearance } from '../servuo-catalogue-art.js';

const costume = body => catalogueAppearance({
  className: 'SampleCostume', baseName: 'BaseCostume', body,
}, 0x19bc, new Map());

test('distinguishes the blank base from concrete body replacements', () => {
  assert.deepEqual(catalogueAppearance({ className: 'BaseCostume', baseName: 'BaseShield' }, 0x19bc),
    { costumeBody: 0, costumeHue: -1 });
  assert.deepEqual(costume('this.CostumeBody = 3;'), { inheritedArt: true, costumeBody: 3, costumeHue: -1 });
  assert.deepEqual(costume('CostumeBody = 0x588; CostumeHue = 0;'),
    { inheritedArt: true, costumeBody: 1416, costumeHue: 0 });
});

test('fails an import if ServUO changes a concrete costume to an unresolved shape', () => {
  for (const body of ['CostumeBody = SomeType.Value;', 'CostumeBody = 0;', 'CostumeBody = 0x10000;',
    'CostumeBody = 3; CostumeHue = -2;', 'CostumeBody = 3; CostumeHue = SelectHue();']) {
    assert.throws(() => costume(body), /costume transformation/);
  }
});

test('reads the two artifact forms without using the reset from OnRemoved', () => {
  const ring = catalogueAppearance({
    className: 'BarreraaksRing', baseName: 'GoldRing',
    body: '((Mobile)parent).BodyMod = 334; ((Mobile)parent).BodyMod = 0;',
  }, 0x108a);
  assert.deepEqual(ring, { inheritedArt: true, costumeBody: 334, costumeHue: -1 });
  const pole = catalogueAppearance({
    className: 'XenrrFishingPole', baseName: 'FishingPole',
    body: 'from.BodyMod = 723; from.HueMod = 0; m.BodyMod = 0; m.HueMod = -1;',
  }, 0xdc0);
  assert.deepEqual(pole, { inheritedArt: true, costumeBody: 723, costumeHue: 0 });
});
