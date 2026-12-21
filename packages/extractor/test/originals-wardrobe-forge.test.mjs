import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { forge } from '../../../tools/content/originals-wardrobe-forge.mjs';
import { canvas, clip, resize, sheet, stamp } from '../../../tools/content/originals-wardrobe-sheets.mjs';
import { reframe } from '../../../tools/content/originals-wardrobe-stance.mjs';

const source = new URL('../../../apps/client/public/custom/nodeuo-originals/.sources/characters/wardrobe-v2/source/',
  import.meta.url);
const local = { skip: !existsSync(new URL('forge-legs.png', source)) && 'Requires the private Originals sheets' };

test('kilts, sleeves, gloves and articles with no animation keep their own cuts', () => {
  for (const id of [595, 596, 603, 604, 658, 659, 663, 664, 1590]) assert.equal(forge(7, id).base, 'skirt');
  for (const id of [448, 926, 996, 1299, 1300]) assert.equal(forge(4, id).base, 'skirt');
  assert.equal(forge(3, -1).base, 'sandals');
  assert.equal(forge(3, -2).base, 'boots');
  assert.equal(forge(4, -1).base, 'pants');
  assert.equal(forge(4, -2).base, 'plateLegs');
  assert.equal(forge(7, 0).base, 'gloves');
  assert.equal(forge(19, 0).base, 'sleeves');
  assert.equal(forge(24, 543), forge(4, 543));
  assert.equal(forge(19, 465), undefined); // vendor apron
  assert.equal(forge(7, 543), undefined);
});

async function body(female) {
  const dst = canvas(1040, 948);
  const src = clip(await sheet('bases'), female ? [592, 0, 1152, 864] : [0, 0, 592, 864]);
  const figure = await resize(src, undefined, 730);
  stamp(dst, figure, Math.round(365 - figure.width / 2), 168);
  return dst;
}

test('portrait shoes follow each ankle and high boots cover the trouser cuffs', local, async () => {
  for (const female of [false,true]) {
    const figure = await body(female);
    const render = async (layer,anim) => {
      const plate = canvas(1040,948);
      await forge(layer,anim).paint(plate,female,figure);
      return reframe(plate,female,'legs');
    };
    const pants = await render(4,431);
    const shoes = await render(3,480);
    const alpha = ({data,width},x,y) => data[(y*width+x)*4+3];
    for (const [x,y] of [[241,880],[405,870]]) {
      assert.ok(alpha(shoes,x-24,y)>150 && alpha(shoes,x+24,y)>150,'toe crosses the foot');
      assert.ok(alpha(shoes,x-36,y)<64 && alpha(shoes,x+36,y)<64,'overwide toe');
    }
    for (const [x,y] of [[262,840],[397,830]]) {
      assert.ok(alpha(pants,x,y)>160 && alpha(shoes,x,y)<64,'hem sits in the shoe opening');
    }
    for (const anim of [476,477,762,941]) {
      const boots=await render(3,anim);
      let exposed=0;
      for (let y=765;y<=850;y++) for (let x=200;x<=450;x++) {
        if (alpha(pants,x,y)>170 && alpha(boots,x,y)<100) exposed++;
      }
      assert.ok(exposed<15,'trousers outside boots '+[anim,female,exposed]);
    }
  }
});

test('each map cut is distinct and fits both portrait silhouettes at the joints', local, async () => {
  const images = new Set();
  const bodies = [await body(false), await body(true)];
  const plate = canvas(1040, 948);
  for (const layer of [3, 4, 7, 19, 23]) {
    for (let anim = -2; anim <= 1679; anim++) {
      const style = forge(layer, anim);
      if (!style) continue;
      const label = layer + ':' + anim + ' ' + style.base;
      const cut = await style.sprite(0);
      assert.equal(cut.data.length, cut.width * cut.height * 4, label);
      const hash = createHash('sha256').update(cut.data).digest('hex');
      assert.ok(!images.has(hash), label + ' reuses a different item');
      images.add(hash);
      for (const [index, anatomy] of bodies.entries()) {
        const female = index === 1;
        plate.data.fill(0);
        await style.paint(plate, female, anatomy);
        for (const sign of [-1, 1]) {
          const alpha = (r, y) => plate.data[4 * (1040 * y + 365 + sign * r) + 3];
          const palm = female ? 101 : 116;
          if (layer === 3) {
            assert.ok(alpha(female ? 52 : 68, 879) > 160, label + ' foot');
            assert.equal(alpha(0, 880), 0, label + ' space between shoes');
          } else if (style.base === 'gloves') {
            assert.ok(alpha(palm, 562) > 160, label + ' palm');
            assert.equal(alpha(0, 535), 0, label + ' torso');
          } else if (layer === 19) {
            assert.ok(alpha(female ? 72 : 93, 396) > 160, label + ' elbow');
            assert.ok(alpha(female ? 98 : 118, 520) > 160, label + ' cuff');
            assert.equal(alpha(palm, 562), 0, label + ' exposed hand');
          } else {
            assert.ok(alpha(36, 504) > 160, label + ' hip');
            assert.equal(alpha(palm, 562), 0, label + ' hand in front');
            const long = style.base === 'skirt' ? [448, 449, 518, 1299].includes(anim) : style.base !== 'shorts';
            assert.equal(alpha(female ? 46 : 58, 732) > 160, long, label + ' hem');
          }
        }
      }
    }
  }
  assert.equal(images.size, 131);
});
