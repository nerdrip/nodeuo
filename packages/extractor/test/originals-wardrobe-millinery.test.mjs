import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { wearable } from '../../../tools/content/originals-wardrobe-garments.mjs';
import { millinery } from '../../../tools/content/originals-wardrobe-millinery.mjs';
import { canvas } from '../../../tools/content/originals-wardrobe-sheets.mjs';
import { reframe } from '../../../tools/content/originals-wardrobe-stance.mjs';

const source = new URL('../../../apps/client/public/custom/nodeuo-originals/.sources/characters/wardrobe-v2/source/',
  import.meta.url);
const local = (...names) => ({
  skip: names.some(name => !existsSync(new URL('millinery-' + name + '.png',source))) && 'Requires the private Originals sheets',
});

test('cloth hats meet the forehead and leave both eyes clear on each portrait build', local('cloth'), async () => {
  const hats = [492,419,404,405,406,407,408,409,410,411,412,413,740,516,1269,1412,1430,1500,1681];
  for (const female of [false,true]) for (const anim of hats) {
    const style = millinery(6,anim);
    const flat = canvas(1040,948);
    await style.paint(flat,female);
    const { data,width } = reframe(flat,female);
    const alpha = (dx,y) => data[(y*width+365+dx)*4+3];
    const label = [anim,female ? 'female' : 'male'].join('/');
    // Sample the lining to either side of the centre. A hanging bell
    // or tassel alone can reach the brow while the cap still floats.
    const brow = (female ? 7 : 0) + (anim === 413 ? 235 : anim === 516 ? 246 : 250);
    for (const sign of [-1,1]) {
      assert.ok(alpha(sign*14,brow)>127, 'high band '+label);
      const eyes = female ? 276 : 269;
      for (let y=eyes; y<eyes+6; y++) for (let x=13; x<=21; x++) {
        assert.ok(alpha(sign*x,y)<128, 'covered eye '+label);
      }
    }
    if (anim === 409) {
      const y = female ? 260 : 253;
      assert.ok(alpha(0,y)>127 && alpha(0,y+6)<128, 'wizard brim above the eyebrows '+label);
    }
    if (anim === 411) {
      const y = female ? 257 : 250;
      for (const side of [-1,1]) {
        assert.ok(alpha(side*56,y)>128,'lost curled brim '+label);
        assert.ok(alpha(side*68,y)<64,'feathered hat extends beyond its fit '+label);
      }
    }
  }
});

test('wizard brim follows the facing and clears the upturned face in a backwards fall',
  local('cloth','cloth-profile','cloth-back'), async () => {
    const style = millinery(6,409);
    const images = [];
    const pack = { place(image,cx,cy) {
      return { index: images.push(image)-1, cx: Math.round(cx), cy: Math.round(cy) };
    } };
    const { clips } = await wearable(pack,style.base,new Map(),style);
    for (const d of [0,1,2,3,4]) {
      const { index,cx,cy } = clips['*'][d][0];
      const fall = clips[22][d];
      assert.equal(fall[0].cy,cy);
      assert.equal(fall.at(-1).cy-cy,[4,3,2,0,0][d]);
      if (d>=3) continue;
      const { data,width } = images[index];
      const x = cx-[0,5,8][d];
      const alpha = y => data[((cy+y)*width+x)*4+3] ?? 0;
      assert.ok(alpha(9)>127 && alpha(17)<128,'forehead and eye for facing '+d);
    }
  });
