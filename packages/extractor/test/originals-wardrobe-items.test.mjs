import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { wardrobeItems } from '../../../tools/content/originals-wardrobe-items.mjs';
import { FLAG_WEARABLE } from '../../../apps/client/src/shared/tiledata-flags.js';
import { creationHairStyles, creationBeardStyles } from '../../../apps/client/src/scenes/login-character-creation.js';
import { CREATOR_PRESETS } from '../../../apps/server/src/net/handlers/character-creation.js';
import { groomingStyles } from '../../../apps/scripts/src/_grooming.js';
import { CLOTHING_PRESETS } from '../../../apps/scripts/src/items/behaviors/clothing-presets.js';
import { applyNpcOutfit } from '../../../apps/scripts/src/npcs/vendors/_spawn.js';
import { World } from '../../../apps/server/src/world/world.js';
import { createScriptGameApi } from '../../../apps/server/src/script-game-api.js';

const arts = new Set([
  'hairShort', 'hairPart', 'hairBob', 'hairSpike', 'hairWaves', 'hairPony', 'hairBraid', 'hairBuns', 'hairCurls',
  'hairKnot', 'horns', 'beard', 'shirt', 'blouse', 'tunic', 'tabard', 'leather', 'plate', 'coat', 'cape', 'robe',
  'apron', 'skirt', 'shorts', 'pants', 'leatherLegs', 'plateLegs', 'boots', 'shoes', 'sandals', 'belt', 'sash',
  'gloves', 'sleeves', 'neck', 'ring', 'bracelet', 'earring', 'helm', 'fullHelm', 'wizard', 'hat', 'bandana', 'crown',
  'book', 'sword', 'axe', 'bow', 'staff', 'shield', 'dagger', 'hammer', 'spear', 'torch', 'travelPack',
]);
const tile = (layer, animId, name = '') => ({ layer, animId, name, flags: FLAG_WEARABLE });

test('only wearable graphics enter the map, including unnamed armour and hand-specific animations', () => {
  const map = wardrobeItems({
    1: tile(1, 668, 'Bloodblade'), 2: tile(2, 668, 'magic staff'),
    3: tile(1, 953, 'Assassin Spike'), 4: tile(2, 934, 'Pike'),
    5: tile(2, 888), 6: tile(4, 874), 7: tile(13, 871),
    8: tile(7, 596, 'Gargoyle Armor Plate'), 9: tile(1, 616, 'Heavy Crossbow'),
    10: tile(20, 1639, 'backpack'), 11: tile(21, 422), 12: tile(25, 1),
    13: tile(15, 1000), 14: tile(29, 1), 15: tile(0, 0),
    16: { ...tile(1, 500, 'hanging lantern'), flags: 0 },
    17: { ...tile(12, 419, 'ship'), flags: 0 }, 65536: tile(3, 480),
  });
  assert.deepEqual([...map.get(1)], [[1, 'sword'], [3, 'dagger'], [9, 'bow']]);
  assert.deepEqual([...map.get(2)], [[2, 'staff'], [4, 'spear'], [5, 'shield']]);
  assert.equal(map.get(4).get(6), 'plateLegs');
  assert.equal(map.get(13).get(7), 'plate');
  assert.equal(map.get(7).get(8), 'skirt');
  assert.equal(map.get(20).get(10), 'travelPack');
  assert.equal(map.size, 6);
});

test('a vendor override preserves the same graphic on its ordinary layer', () => {
  const map = wardrobeItems({
    0x1539: tile(4, 431, 'Long Pants'), 0x153d: tile(17, 465, 'full apron'),
    0x1f00: tile(22, 448, 'Fancy Dress'), 0x42b0: tile(11, 647),
    0x152c: { layer: 0, flags: 0 }, 0x0e3c: { layer: 0, flags: 0, name: 'crate' },
  });
  for (const [layer, id, art] of [
    [4, 0x1539, 'pants'], [12, 0x1539, 'apron'], [17, 0x153d, 'apron'], [22, 0x153d, 'apron'],
    [4, 0x1f00, 'skirt'], [22, 0x1f00, 'robe'], [11, 0x42b0, 'horns'], [16, 0x42b0, 'beard'],
    [20, 0x152c, 'cape'], [2, 0x0e3c, 'book'],
  ]) assert.equal(map.get(layer)?.get(id), art);
});

// Standard extractions are optional on clean checkouts. When present, check
// the actual installed data against the client and server catalogues.
const path = new URL('../../../apps/client/public/assets/tiledata.json', import.meta.url);
const local = { skip: !existsSync(path) && 'Requires the local tiledata extraction' };
const statics = !local.skip && JSON.parse(readFileSync(path, 'utf8')).statics;
const wardrobe = statics && wardrobeItems(statics);
const definitions = JSON.parse(readFileSync(new URL('../../../apps/scripts/src/data/config/items.json', import.meta.url), 'utf8'));

function check(layer, id, expected) {
  const key = `${layer}:0x${id.toString(16)}`;
  const actual = wardrobe.get(layer)?.get(id);
  assert.ok(arts.has(actual), `Missing artwork for ${key}`);
  if (expected) assert.equal(actual, expected, key);
}

test('all supported local wearables and configured equipment use registered artwork', local, () => {
  for (const [id, row] of statics.entries()) {
    if (row?.flags & FLAG_WEARABLE && row.layer > 0 && row.layer < 25
        && row.layer !== 15 && row.layer !== 21) check(row.layer, id);
  }
  for (const { equipLayer, artId } of definitions) {
    if (equipLayer && equipLayer !== 21 && equipLayer !== 25) check(equipLayer, artId);
  }
  for (const [layer, items] of wardrobe) {
    assert.ok(layer > 0 && layer < 25 && layer !== 15 && layer !== 21);
    for (const [id, art] of items) {
      assert.ok(arts.has(art));
      assert.ok((statics[id].flags & FLAG_WEARABLE) || id === 0x152c || id === 0x0e3c);
    }
  }
});

test('creation and barber styles cover both sexes of human, elf and gargoyle', local, () => {
  for (const [body, race, sex] of [[400, 0, 0], [401, 0, 1], [605, 1, 0], [606, 1, 1], [666, 2, 0], [667, 2, 1]]) {
    for (const [layer, styles] of [[11, creationHairStyles], [16, creationBeardStyles]]) {
      const ids = new Set([...styles(race, sex).map(row => row.id), ...groomingStyles(body, layer).map(row => row[0])]);
      for (const id of ids) if (id) check(layer, id, layer === 16 ? 'beard' : race === 2 ? 'horns' : undefined);
    }
  }
  check(11, 0x203b, 'hairShort');
  check(11, 0x2047, 'hairCurls');
  check(11, 0x2fcf, 'hairBraid');
  check(11, 0x2fd1, 'hairSpike');
});

test('actual starter, NPC and command templates preserve their network layers', local, () => {
  const byName = new Map(definitions.map(def => [def.definitionId, def.artId]));
  for (const registry of [CREATOR_PRESETS, CLOTHING_PRESETS]) {
    for (const parts of Object.values(registry)) for (const { template, layer } of parts) {
      assert.ok(byName.has(template), template);
      check(layer, byName.get(template));
    }
  }
  // NPCs and the outfit command now share presets. Verify the actual
  // equipped layers too, including the race-specific gargish replacements.
  const world = new World();
  const api = { world, game: createScriptGameApi({ world }) };
  for (const body of [400, 401, 605, 606, 666, 667]) {
    for (const name of Object.keys(CLOTHING_PRESETS)) {
      const npc = world.createMobile({ body });
      applyNpcOutfit(api, npc, name);
      const worn = [...api.game.inventory.equipped(npc)];
      assert.ok(worn.length, `Missing ${name} outfit for body ${body}`);
      for (const item of worn) check(item.layer, item.itemId);
    }
  }
  check(24, 0x13cb, 'leatherLegs');
  check(12, 0x1541, 'sash');
  check(5, 0x1f7b, 'tunic');
  check(1, 0x27a8, 'sword');
});

test('vendor, journal, traveller and returning player equipment resolves on the sent slots', local, () => {
  // Distinct pairs from the vendor table, including the apron and cloak exceptions.
  for (const [layer, id, art] of [
    [5, 0x1517, 'shirt'], [4, 0x152e, 'shorts'], [3, 0x170b, 'boots'], [3, 0x170d, 'sandals'],
    [22, 0x1f03, 'robe'], [6, 0x1716, 'hat'], [6, 0x1718, 'wizard'], [20, 0x152c, 'cape'],
    [22, 0x153b, 'apron'], [12, 0x1539, 'apron'], [4, 0x1f00, 'skirt'],
    [1, 0x0efa, 'book'], [7, 0x13d5, 'gloves'], [20, 0x1515, 'cape'],
    [6, 0x140a, 'helm'], [2, 0x0e3c, 'book'], [23, 0x1516, 'skirt'],
  ]) check(layer, id, art);
  assert.equal(wardrobe.has(21), false);
  assert.equal(wardrobe.has(25), false);
});
