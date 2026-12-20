import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { FLAG_WEARABLE } from '../../../apps/client/src/shared/tiledata-flags.js';
import { wardrobeVariants, wardrobeItems } from '../../../tools/content/originals-wardrobe-items.mjs';
import { grip, held } from '../../../tools/content/originals-wardrobe-motion.mjs';

const tile = (layer, animId, name = '') => ({ layer, animId, name, flags: FLAG_WEARABLE });

test('only an explicit wearable matching the actual tile slot can supplement missing flags', () => {
  const statics = { 1: { ...tile(2, 505, 'candle'), flags: 0 } };
  assert.equal(wardrobeItems(statics).size, 0);
  assert.equal(wardrobeItems(statics, { light: { artId: 1, equipLayer: 2 } }).size, 0);
  assert.equal(wardrobeItems(statics, { light: { artId: 1, equipLayer: 1, clothing: true } }).size, 0);
  const supplemented = wardrobeItems(statics, { light: { artId: 1, equipLayer: 2, clothing: true } });
  assert.equal(wardrobeVariants(supplemented, statics).get(2).get(1), 'candle');
});

test('frontal variants keep every world mapping intact, including unnamed and flipped equipment', () => {
  const examples = [
    [1, 0x0df2, 980, '', 'wand'], [1, 0x0e85, 635, '', 'pickaxe'],
    [1, 0x0f5c, 631, 'mace', 'mace'], [1, 0x13b3, 620, 'club', 'club'],
    [1, 0x13b5, 637, '', 'scimitar'], [1, 0x13fe, 627, '', 'katana'],
    [1, 0x13fd, 616, 'heavy crossbow', 'crossbow'], [2, 0x143e, 624, '', 'halberd'],
    [2, 0x0a0f, 502, '', 'candle'], [2, 0x0a15, 500, '', 'lantern'],
    [2, 0x0dbf, 972, 'fishing pole', 'fishingRod'], [2, 0xa772, 1550, 'Orb', 'orb'],
    [2, 0x1b73, 579, '', 'buckler'], [2, 0x1b78, 580, '', 'kiteShield'],
    [6, 0x1715, 406, '', 'cap'], [6, 0x1db9, 560, '', 'leatherCap'],
    [6, 0xa411, 1520, 'Hood_Mage', 'hood'], [6, 0x2fb8, 897, '', 'glasses'],
    [8, 0x108a, 498, 'ring', 'ring'], [9, 0x1096, 1234, 'Talisman', 'talisman'],
    [12, 0xa1f6, 514, 'First Aid Belt', 'pouchBelt'], [12, 0x153b, 466, '', 'halfApron'],
    [14, 0x1086, 497, 'bracelet', 'bracelet'], [16, 0x203e, 801, '', 'longBeard'],
    [16, 0x2040, 800, '', 'goatee'], [16, 0x2041, 803, '', 'moustache'],
    [16, 0xa1bc, 1471, '', 'jawHorns'], [18, 0x45b1, 1063, '', 'glasses'],
    [18, 0x1087, 496, 'earrings', 'earring'], [20, 0x2fb7, 896, '', 'quiver'],
    [22, 0x1eff, 448, 'fancy dress', 'dress'], [22, 0x1f01, 447, 'plain dress', 'shortDress'],
  ];
  const statics = Object.fromEntries(examples.map(([layer, id, anim, name]) => [id, tile(layer, anim, name)]));
  const world = wardrobeItems(statics);
  const before = structuredClone(world);
  const plates = wardrobeVariants(world, statics);
  for (const [layer, id, , , name] of examples) assert.equal(plates.get(layer)?.get(id), name, id.toString(16));
  assert.equal(plates.get(2).get(0x13fd), 'crossbow');
  assert.equal(plates.get(22).get(0x153b), 'halfApron');
  for (const [layer, items] of before) {
    assert.deepEqual([...plates.get(layer).keys()], [...items.keys()]);
    assert.notEqual(plates.get(layer), world.get(layer));
  }
  assert.deepEqual(world, before);
});

test('the equipped layer distinguishes vendor aprons, trousers, dresses, jewelry and jaw horns', () => {
  const statics = {
    0x1539: tile(4, 431, 'long pants'), 0x153d: tile(17, 465, 'full apron'),
    0x1f00: tile(22, 448, 'fancy dress'), 0x42ad: tile(11, 665, 'Horns Facial Gargoyl'),
    0x1f08: tile(10, 510, 'necklace'),
  };
  const plates = wardrobeVariants(wardrobeItems(statics), statics);
  for (const [layer, id, name] of [
    [4, 0x1539, 'pants'], [12, 0x1539, 'halfApron'], [17, 0x153d, 'apron'], [22, 0x153d, 'apron'],
    [4, 0x1f00, 'skirt'], [22, 0x1f00, 'dress'], [11, 0x42ad, 'horns'], [16, 0x42ad, 'jawHorns'],
    [10, 0x1f08, 'neck'], [18, 0x1f08, 'earring'],
  ]) assert.equal(plates.get(layer)?.get(id), name);
});

const tileFile = new URL('../../../apps/client/public/assets/tiledata.json', import.meta.url);
const typeFile = new URL('../../../apps/scripts/src/data/config/item-types.json', import.meta.url);
const rewards = new URL('../../../apps/scripts/src/data/world/quest-reward-items.json', import.meta.url);
test('all configured wearable types resolve, and both hands have registered grips', {
  skip: !existsSync(tileFile) && 'Requires the local TileData extraction',
}, () => {
  const { statics } = JSON.parse(readFileSync(tileFile));
  const types = JSON.parse(readFileSync(typeFile));
  const variants = wardrobeVariants(wardrobeItems(statics, types), statics);
  for (const { tag, itemId, equipLayer } of JSON.parse(readFileSync(rewards))) {
    if (equipLayer) assert.ok(variants.get(equipLayer)?.has(itemId), tag);
  }
  assert.equal(variants.get(20).get(0x230e), 'cape');
  for (const { definitionId, artId, equipLayer } of Object.values(types)) {
    if (equipLayer > 0 && equipLayer < 25 && ![15, 21].includes(equipLayer)) {
      assert.ok(variants.get(equipLayer)?.has(artId), definitionId);
    }
  }
  for (const layer of [1, 2]) {
    for (const name of variants.get(layer).values()) assert.ok(grip[name], name);
  }
});

const armory = new URL('../../../apps/client/public/custom/nodeuo-originals/.sources/characters/wardrobe-v2/source/armory.png',
  import.meta.url);
test('world props meet the hand on real ink, including the lantern loop and crossbow stock', {
  skip: !existsSync(armory) && 'Requires the local Originals source sheets',
}, async () => {
  for (const name of Object.keys(grip)) {
    const alphas = [];
    const pack = { place({ width, height, data }, cx, cy) {
      alphas.push(data[(cy * width + cx) * 4 + 3]);
      return { w: width, h: height, cx, cy };
    } };
    const { attach } = await held(pack, name, true);
    assert.ok(alphas[0] >= 128, name);
    if (name === 'crossbow' || name === 'bow') assert.equal(attach, 'bow');
    if (['shield', 'kiteShield', 'buckler'].includes(name)) {
      assert.equal(attach, 'left');
      assert.equal(alphas.length, 1);
    } else assert.equal(alphas[1], 0, 'Missing finger opening in ' + name);
  }
});
