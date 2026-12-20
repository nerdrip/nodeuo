import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import sharp from '../safe-sharp.js';
import { wardrobeDesigns } from '../../../tools/content/originals-wardrobe-designs.mjs';
import { paperdollBodyGump } from '../../../apps/client/src/shared/bodies.js';
import { paperdoll } from '../../../tools/content/originals-wardrobe-portraits.mjs';
import { facingPiece, piece } from '../../../tools/content/originals-wardrobe-sheets.mjs';

const source = new URL('../../../apps/client/public/custom/nodeuo-originals/.sources/characters/wardrobe-v2/source/',
  import.meta.url);
const local = { skip: !existsSync(new URL('stance-arms.png', source)) && 'Requires the private Wardrobe sheets' };

// Use production cuts and slot bindings without needing a published pack.
async function render(body) {
  const data = [], variants = new Map(), tiles = {};
  const samples = [
    [1,0xf47,615,'axe'], [22,0x1f03,469,'robe'], [5,0x1517,434,'shirt'], [1,0xe3b,880,'book'],
    [6,0x4b9e,1249,'hood'], [6,0x1408,928,'fullHelm'], [18,0x45b1,1063,'glasses'], [2,0xa15,500,'lantern'],
  ];
  for (const [layer,item,animId,name] of samples) {
    if (!variants.has(layer)) variants.set(layer,new Map());
    variants.get(layer).set(item,name);
    tiles[item] = { layer,animId };
  }
  const fit = await paperdoll(body,wardrobeDesigns(variants,tiles),(_,bytes) => data.push(bytes)-1);
  const plates = {};
  const parts = samples.map(([,item,,name]) => [fit.itemOverrides[item].gumpId,name]);
  for (const name of ['book','axe']) {
    const [id] = parts.find(([,label]) => label === name);
    const { hand,alternateHand } = fit.paperdolls[id];
    assert.equal(hand,1);
    assert.ok(fit.paperdolls[alternateHand],name);
    parts.push([alternateHand,name+'Left']);
  }
  for (const [id,name] of [[paperdollBodyGump(body),'skin'],...parts]) {
    const meta = fit.paperdolls[id];
    const { data:pixels,info } = await sharp(data[meta.file]).raw().toBuffer({ resolveWithObject:true });
    assert.deepEqual([info.width,info.height,info.channels],[1040,948,4]);
    plates[name] = { meta,pixels,alpha:(x,y) => pixels[4*(1040*y+x)+3] };
  }
  assert.equal(fit.requireItemBinding,true);
  return plates;
}

test('the raised fists, elbows, and upright axe share one registration with the robes', local, async () => {
  for (const body of [400,401]) {
    const plates = await render(body);
    for (const [x,y] of [[190,452],[532,498],[260,466],[468,439]]) {
      assert.ok(plates.skin.alpha(x,y) > 160,'arm '+[body,x,y]);
    }
    for (const [x,y] of [[190,452],[532,498]]) {
      assert.ok(plates.robe.alpha(x,y) < 70,'hand outside the falling sleeve');
      assert.ok(plates.shirt.alpha(x,y) < 70,'hand outside the cuff');
    }
    assert.ok(plates.axe.alpha(190,414) > 160, 'handle above the grip');
    assert.ok(plates.axe.alpha(191,501) > 160, 'handle below the grip');
    assert.ok(plates.axe.alpha(190,452) < 70, 'fingers overlap the handle');
    assert.ok(plates.skin.alpha(246,570) < 70 && plates.skin.alpha(484,570) < 70,'no hanging arms');
    assert.equal(plates.hood.meta.coversHair,true);
    assert.equal(plates.glasses.meta.coversHair,undefined);
    assert.equal(plates.fullHelm.meta.coversBeard,true);
    assert.equal(plates.robe.meta.coversShirt,true);
    assert.equal(plates.hood.alpha(365,276),0);
    assert.equal(plates.book.alpha(190,452),0);
    for (const plate of [plates.bookLeft, plates.axeLeft]) {
      assert.equal(plate.alpha(190,420),0,'right fist free for the staff');
      assert.equal(plate.alpha(532,498),0,'fingers in front of the item');
      assert.ok(plate.alpha(532,466)>80,'item follows left fist');
    }
  }
});

test('both hands keep identical cutouts across wings, publication order and destination', local, async () => {
  const human = await render(400);
  const gargoyle = await render(666);
  for (const key of ['book','lantern','shirt','robe']) {
    assert.ok(human[key].pixels.equals(gargoyle[key].pixels),key);
  }
});

test('profile and rear clothing, hair and helmets have separate registered drawings', local, async () => {
  for (const name of ['hairPony', 'hairBraid', 'helm', 'leatherCap', 'hood', 'dress', 'shortDress', 'quiver', 'coat']) {
    const front = await piece(name), profile = await facingPiece(name, 2), rear = await facingPiece(name, 4);
    assert.notEqual(front, profile, name);
    assert.notEqual(profile, rear, name);
    assert.notEqual(front, rear, name);
  }
});
