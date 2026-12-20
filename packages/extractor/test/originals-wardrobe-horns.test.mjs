import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { creationBeardStyles, creationHairStyles } from '../../../apps/client/src/scenes/login-character-creation.js';
import { wearable } from '../../../tools/content/originals-wardrobe-garments.mjs';
import { horns } from '../../../tools/content/originals-wardrobe-horns.mjs';
import { canvas } from '../../../tools/content/originals-wardrobe-sheets.mjs';
import { reframe } from '../../../tools/content/originals-wardrobe-stance.mjs';

const source = new URL('../../../apps/client/public/custom/nodeuo-originals/.sources/characters/wardrobe-v2/source/',
  import.meta.url);
const local = { skip: !existsSync(new URL('gargoyle-horns.png',source)) && 'Requires the private Originals sheets' };
const options = [
  ...[0,1].flatMap(sex => creationHairStyles(2,sex).filter(row => row.id).map(({id}) => [11,id,!!sex])),
  ...creationBeardStyles(2,0).filter(row => row.id).map(({id}) => [16,id,false]),
  ...Array.from({ length:12 },(_,i) => [i>=4 && i<8 ? 16 : 11,0xa1b8+i,i>=8]),
];

test('the creator binds gargoyle crowns and jaw horns by both slot and item', () => {
  const keys = new Set();
  for (const [layer,id] of options) {
    const style = horns(layer,id);
    assert.equal(style.base,layer===11 ? 'horns' : 'jawHorns');
    assert.match(style.key,/^[a-z0-9]+$/);
    assert.ok(!keys.has(style.key),style.key);
    keys.add(style.key);
  }
  assert.equal(keys.size,33);
  for (const id of [0x42ad,0x42ae,0x42af]) assert.equal(horns(11,id).key,horns(16,id).key);
  assert.notEqual(horns(11,0x42b0).key,horns(16,0x42b0).key);
  assert.equal(horns(11,0x203b),null);
  assert.equal(horns(6,0x4258),null);
});

test('each horn cut is distinct in both portraits and the map, leaving the eyes free',local,async () => {
  const fronts = new Set(), sprites = new Set();
  const hash = data => createHash('sha256').update(data).digest('hex');
  for (const [layer,id,female] of options) {
    const style = horns(layer,id);
    const flat = canvas(1040,948);
    await style.paint(flat,female);
    const target = reframe(flat,female);
    const key = hash(target.data);
    assert.ok(!fronts.has(key),style.key);
    fronts.add(key);
    const alpha = (x,y) => target.data[(y*target.width+x)*4+3];
    for (const sign of [-1,1]) {
      assert.ok(alpha(365+sign*17,female ? 273 : 271)<120,style.key);
      const contact = layer===11 ? 231 : 297;
      // Count a strip across the root so antialiasing between the
      // temple and an individual spike cannot mask the contact.
      let solid = 0;
      for (let y=contact-7; y<=contact+7; y++) if (alpha(365+sign*32,y)>128) solid++;
      assert.ok(solid>=7,style.key);
    }
    const pack = { place(image,x,y) { return { image, x:Math.round(x), y:Math.round(y) }; } };
    const { attach,clips } = await wearable(pack,style.base,new Map(),style);
    assert.equal(attach,'head');
    for (const d of [0,1,2,3,4]) {
      const { image,x,y } = clips['*'][d][0];
      const index = ((y+17)*image.width+x-[0,5,8,0,0][d])*4+3;
      if (d<3) assert.ok((image.data[index]??0)<128,style.key+'/'+d);
      const visible = image.data.some((value,i) => i%4===3 && value>=128);
      assert.equal(visible,layer===11 || d<3,style.key+'/'+d);
      if (d!==0) continue;
      const front = hash(image.data);
      assert.ok(!sprites.has(front),style.key);
      sprites.add(front);
    }
  }
});
