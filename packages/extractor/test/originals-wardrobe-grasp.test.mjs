import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import sharp from '../safe-sharp.js';
import { paperdollBodyGump } from '../../../apps/client/src/shared/bodies.js';
import { wardrobeDesigns } from '../../../tools/content/originals-wardrobe-designs.mjs';
import { paperdoll } from '../../../tools/content/originals-wardrobe-portraits.mjs';
import { wardrobeItems, wardrobeVariants } from '../../../tools/content/originals-wardrobe-items.mjs';
import { resize } from '../../../tools/content/originals-wardrobe-sheets.mjs';

const root = new URL('../../../apps/client/public/',import.meta.url);
const local = existsSync(new URL('custom/nodeuo-originals/.sources/characters/wardrobe-v2/source/stance-arms.png', root));
const tiles = new URL('assets/tiledata.json',root);

function resolve(slots) {
  const statics = {}, items = new Map();
  for (const [layer,id,animId,art] of slots) {
    statics[id] = { layer,animId };
    if (!items.has(layer)) items.set(layer,new Map());
    items.get(layer).set(id,art);
  }
  return wardrobeDesigns(items, statics);
}

test('weapon grips follow the drawing, including server overrides and reused animations', () => {
  const items = resolve([[1,0x13b2,649,'bow'],[2,0x13b2,649,'bow'],
    [2,0x2d1f,951,'bow'],[2,0xa915,951,'bow'],[2,0x905,676,'staff'],[2,0xa15,500,'lantern']]);
  assert.equal(items.get(1).get(0x13b2).id, items.get(2).get(0x13b2).id);
  assert.notEqual(items.get(1).get(0x13b2).key, items.get(2).get(0x13b2).key);
  assert.notEqual(items.get(2).get(0x2d1f).id, items.get(2).get(0xa915).id);
  assert.equal(items.get(2).get(0x905).attach,'right');
  assert.equal(items.get(2).get(0xa15).attach,'left');
  assert.throws(() => resolve([[1,123,9999,'torch']]),/Missing Originals prop/);
});

test('each local held item has an opaque socket at map scale before cutting out the fingers',
  { skip: !local || !existsSync(tiles) }, async () => {
    const { statics } = JSON.parse(readFileSync(tiles));
    const types = JSON.parse(readFileSync(new URL('../../scripts/src/data/config/item-types.json',root)));
    const items = wardrobeDesigns(wardrobeVariants(wardrobeItems(statics,types),statics),statics);
    for (const layer of [1,2]) for (const style of new Set(items.get(layer).values())) {
      const [w,h,x,y] = style.grip;
      const image = await resize(await style.sprite(0),w,h);
      const offset = w*Math.round(h*y) + Math.round(w*x);
      assert.ok(image.data[4*offset+3] >= 128,style.key);
    }
  });

test('the innkeeper holds the lantern loop in front of the apron on all six bodies', { skip: !local }, async () => {
  const items = resolve([[2,0xa15,500,'lantern'],[7,0x13c6,545,'gloves'],[12,0x153b,466,'halfApron']]);
  const files = [];
  const save = (_,bytes) => String(files.push(bytes)-1);
  for (const body of [400,401,605,606,666,667]) {
    const { paperdolls, itemOverrides } = await paperdoll(body,items,save);
    const [x,y] = [532,498];
    const hand = paperdolls[paperdollBodyGump(body)];
    const get = id => paperdolls[itemOverrides[id].gumpId];
    const lamp = get(0xa15), gloves = get(0x13c6);
    const alpha = async plate => sharp(files[plate.file]).extractChannel(3).raw().toBuffer();
    const palm = await alpha(hand);
    const glove = await alpha(gloves);
    const light = await alpha(lamp);
    const apron = get(0x153b);
    const cloth = await alpha(apron);
    const i = 1040*y+x;
    assert.ok(palm[i] >= 200 && glove[i] >= 160 && light[i] === 0 && cloth[i] === 0, 'visible palm '+body);
    // Both sides of the hoop must leave the hand before the lamp begins.
    for (const sign of [-1,1]) {
      let touches = false;
      for (let j=0; j<29; j++) for (let k=5; k<=24; k++) {
        const pos = i + j*1040 + k*sign;
        if (light[pos] > 80 && palm[pos-1040] > 80) touches = true;
      }
      assert.ok(touches, 'floating lantern '+body+'/'+sign);
    }
  }
});
