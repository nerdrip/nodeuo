import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import sharp from '../safe-sharp.js';
import { paperdollBodyGump } from '../../../apps/client/src/shared/bodies.js';
import { wardrobeDesigns } from '../../../tools/content/originals-wardrobe-designs.mjs';
import { paperdoll } from '../../../tools/content/originals-wardrobe-portraits.mjs';

const source = new URL('../../../apps/client/public/custom/nodeuo-originals/.sources/characters/wardrobe-v2/source/',
  import.meta.url);
const local = { skip: !existsSync(new URL('stance-arms.png',source)) && 'Requires the private Originals sheets' };

test('only wing armour on gargoyles requests an alternate body without the natural wings',local,async () => {
  const tiles = {}, choices = new Map(), images = [];
  for (const [id,animId] of [[0x457e,1058],[0x457f,1058],[0x45a4,1056],[0x45a5,1056],[0x1515,468]]) {
    tiles[id] = { layer:20,animId };
    choices.set(id,'cape');
  }
  const styles = wardrobeDesigns(new Map([[20,choices]]),tiles);
  const store = (_,data) => images.push(data)-1;
  for (const body of [400,401,605,606,666,667]) {
    const fit = await paperdoll(body,styles,store);
    const alternate = item => fit.paperdolls[fit.itemOverrides[item].gumpId].winglessBody;
    assert.equal(alternate(0x1515),undefined);
    const wingless = alternate(0x457e);
    for (const id of [0x457f,0x45a4,0x45a5]) assert.equal(alternate(id),wingless);
    if (body<666) {
      assert.equal(wingless,undefined);
      continue;
    }
    const original = fit.paperdolls[paperdollBodyGump(body)];
    const replacement = fit.paperdolls[wingless];
    assert.equal(replacement.dyeMode,'skin');
    const before = await sharp(images[original.file]).raw().toBuffer();
    const after = await sharp(images[replacement.file]).raw().toBuffer();
    let removed = 0;
    for (let i=3;i<before.length;i+=4) if (before[i]>=128 && after[i]===0) removed++;
    assert.ok(removed>25000,'natural wings still visible on '+body);
    for (const [x,y] of [[365,270],[365,475],[190,452],[532,498],[350,725]]) {
      const i = 4*(y*1040+x);
      // The wrist is antialiased. The wing underneath fills the last few
      // percent of coverage by source-over, without changing opaque skin.
      const label=[body,x,y].join('/');
      if (x!==190 && x!==532) {
        assert.deepEqual(after.subarray(i,i+4),before.subarray(i,i+4),label);
        continue;
      }
      assert.ok(after[i+3]>=253,label);
      assert.equal(before[i+3],255,label);
      for (let c=0;c<3;c++) assert.ok(Math.abs(after[i+c]-before[i+c])<=255-after[i+3],label);
    }
  }
});
