import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gaitDrawing, prepareGaits } from '../../../tools/content/originals-wardrobe-gait.mjs';
import { wearable } from '../../../tools/content/originals-wardrobe-garments.mjs';
import { canvas } from '../../../tools/content/originals-wardrobe-sheets.mjs';
import { dirs } from '../../../tools/content/originals-wardrobe-motion.mjs';

// The standing robe ends short of the belt when the runner leans forward.
// Use a narrow synthetic profile so this also exercises machines without
// a local installation of the private character sheets.
test('running robes cover the rear waist without closing over the near hand', async () => {
  const sprite = canvas(20,65);
  const points = { belt:[90,100], chest:[75,70], head:[66,35], back:[78,65,-12],
    left:[83,120], right:[60,123] };
  const poses = [];
  for (const d of dirs) {
    const rows = Array.from({ length:38 }, (_,pose) => ({
      sprite, left:80, top:35, rect:{ d, pose, cx:90, cy:200, points },
    }));
    await prepareGaits(rows,d);
    poses.push(rows);
  }
  const builds = new Map([[false,poses],[true,poses]]);
  const cloth = canvas(48,133);
  for (let y=0; y<cloth.height; y++) cloth.data.fill(255,4*(48*y+6),4*(48*y+31));
  const images = [];
  const pack = { place(image,cx,cy,z) {
    return { x:images.push(image)-1, y:0, cx, cy, z, w:image.width, h:image.height };
  } };
  const { clips } = await wearable(pack,'robe',builds,{ sprite:() => cloth });
  for (const group of [2,3]) {
    const frames = clips[group][2];
    assert.equal(frames.length,6);
    for (const [k,frame] of frames.entries()) {
      const { chest,belt,left } = gaitDrawing(poses[2],group,k).rect.points;
      const a = frame.turn*Math.PI/180;
      const alpha = ([x,y]) => {
        const u = x-chest[0], v = y-chest[1];
        const px = Math.floor(frame.cx+u*Math.cos(a)+v*Math.sin(a));
        const py = Math.floor(frame.cy+v*Math.cos(a)-u*Math.sin(a));
        if (px<0 || px>=frame.w || py<0 || py>=frame.h) return 0;
        return images[frame.x].data[4*(frame.w*py+px)+3];
      };
      // On the first stride the forearm crosses the back half of the belt.
      assert.equal(alpha([belt[0]+(k===0 ? 4 : 12),belt[1]]),255,'waist phase '+k);
      assert.equal(alpha(left),0,'grip phase '+k);
    }
  }
  const idle = clips[4][2][0];
  assert.equal(images[idle.x].data[4*(idle.w*34+38)+3],0,'unmodified standing profile');
});
