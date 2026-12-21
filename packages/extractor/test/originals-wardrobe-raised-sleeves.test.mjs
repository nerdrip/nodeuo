import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { forge } from '../../../tools/content/originals-wardrobe-forge.mjs';
import { flatAnatomy, raisedArms } from '../../../tools/content/originals-wardrobe-posed-body.mjs';
import { raiseSleeves } from '../../../tools/content/originals-wardrobe-raised-sleeves.mjs';
import { canvas } from '../../../tools/content/originals-wardrobe-sheets.mjs';
import { reframe, stance } from '../../../tools/content/originals-wardrobe-stance.mjs';
import { tailor } from '../../../tools/content/originals-wardrobe-tailor.mjs';

const source = new URL('../../../apps/client/public/custom/nodeuo-originals/.sources/characters/wardrobe-v2/source/',
  import.meta.url);
const local = { skip: !existsSync(new URL('stance-arms.png',source)) && 'Requires the private Originals sheets' };

test('sleeveless plates retain the ordinary torso projection', async () => {
  const target = canvas(1040,948);
  target.data.fill(84);
  const original = Buffer.from(target.data);
  for (const [layer,anim] of [[5,913],[13,922],[17,490],[22,1259]]) {
    await raiseSleeves(canvas(1040,948),target,{ layer,anim,...tailor(layer,anim) },false);
    assert.ok(original.equals(target.data),[layer,anim].join('/'));
  }
});

test('short cuffs cover the shoulder and end above the bent elbow on both builds',local,async () => {
  for (const female of [false,true]) {
    const arms=await raisedArms(female);
    const anatomy=await flatAnatomy(female);
    for (const [layer,anim] of [[5,735],[17,909],[17,910],[17,912],[17,913]]) {
      const style=tailor(layer,anim);
      const flat=canvas(1040,948);
      await style.paint(flat,female,anatomy);
      const front=reframe(flat,female);
      await raiseSleeves(flat,front,{ ...style,layer,anim },female);
      const alpha=(x,y)=>front.data[4*(front.width*y+x)+3];
      const label=[layer,anim,female].join('/');
      for (let y=340;y<=400;y++) for (let x=235;x<=485;x++) {
        if (arms.data[4*(arms.width*y+x)+3]>152) {
          assert.ok(alpha(x,y)>120,'exposed upper arm '+[label,x,y]);
        }
      }
      assert.ok(alpha(273,414)>160 && alpha(455,405)>160,'missing cuff '+label);
      assert.ok(alpha(260,466)<60,'right elbow hidden '+label);
      // The jester's bell hangs over the opposite elbow.
      if (anim!==912) assert.ok(alpha(468,439)<60,'left elbow hidden '+label);
    }
  }
});

// Check the entire painted arm through the bend and stop just before the
// wrist. The cuff may overlap the wrist but must leave the grip exposed.
function armMask(arms,{sign,elbow:[ex,ey],wrist:[wx,wy]}) {
  const length = Math.hypot(wx-ex,wy-ey);
  const mask = [];
  for (let y=330; y<526; y++) for (let x=sign<0 ? 166 : 398; x<(sign<0 ? 327 : 556); x++) {
    const i = 4*(y*arms.width+x)+3;
    if (arms.data[i]<130) continue;
    if ((x-ex)*(wx-ex)+(y-ey)*(wy-ey) <= length*(length-9)) mask.push(i);
  }
  assert.ok(mask.length>1500);
  return mask;
}

test('shirts, gowns and separate armour sleeves cover both bent arms and leave both fists free',local,async () => {
  const styles = [
    [5,[434,435,691,733,734,736,907,908,911,914,915,1413]],
    [17,[486]],
    [19,[0,473,474,478,523,528,544,550,556,585,586,591,592,599,600,654,655,676,679,695,
      872,947,975,989,1307,1557,1564,1579,1591,1677]],
    [22,[-2,-1,341,342,447,448,469,517,553,558,559,690,731,732,761,898,899,970,987,990,991,
      994,1249,1261,1278,1284,1411,1435,1437,1439,1443,1445,1671,1672,1673,1674]],
  ];
  for (const female of [true,false]) {
    const anatomy = await flatAnatomy(female), arms = await raisedArms(female);
    const masks = stance(female).arms.map(arm => ({ ...arm, pixels: armMask(arms,arm) }));
    for (const [layer,ids] of styles) for (const anim of ids) {
      const style = layer===19 ? forge(layer,anim) : tailor(layer,anim);
      const flat = canvas(1040,948);
      await style.paint(flat,female,anatomy);
      const target = reframe(flat,female);
      await raiseSleeves(flat,target,{ ...style,layer,anim },female);
      for (const { sign,pixels,hand:[x,y] } of masks) {
        const key = [layer,anim,female,sign].join('/');
        assert.ok(pixels.every(i => target.data[i]>=110),'exposed arm '+key);
        assert.equal(target.data[4*(y*target.width+x)+3],0,'covered fist '+key);
        if (layer===19) assert.equal(target.data[4*(550*target.width+365+sign*112)+3],0,'old cuff '+key);
      }
    }
  }
});
