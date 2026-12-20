import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gaitDrawing, gaitFrame, prepareGaits, stepPose } from '../../../tools/content/originals-wardrobe-gait.mjs';
import { cycles, dirs, flight } from '../../../tools/content/originals-wardrobe-motion.mjs';
import { canvas, stamp } from '../../../tools/content/originals-wardrobe-sheets.mjs';

test('a half-stride exchanges the supporting leg and the opposite arm in all five banks', () => {
  for (const [fast, count] of [[false, 8], [true, 6]]) {
    for (const d of dirs) for (let k = 0; k < count/2; k++) {
      const a = stepPose(d,fast,k), b = stepPose(d,fast,k+count/2);
      assert.equal(a.height, b.height);
      assert.equal(a.left.reach, b.right.reach);
      assert.equal(b.left.reach, a.right.reach);
      if (d === 2) {
        for (const joint of ['ankle','knee','joint','hand']) {
          assert.ok(a.left[joint][0] === b.right[joint][0]);
          assert.ok(b.left[joint][0] === a.right[joint][0]);
        }
        if (k === 0) {
          assert.ok(a.left.ankle[0] < a.right.ankle[0]);
          assert.ok(a.left.hand[0] > a.right.hand[0]);
        }
      }
    }
  }
});

test('walking keeps a foot planted through each pass and running has a flight phase', () => {
  for (const [fast, planted] of [[false, 4], [true, 2]]) {
    const stride = cycles[fast ? 2 : 0].map((_,k) => stepPose(2,fast,k));
    const left = stride.map(({ height, left }) => height + 2 - left.ankle[1]);
    const right = stride.map(({ height, right }) => height - 2 - right.ankle[1]);
    assert.deepEqual(left.slice(0,planted), Array(planted).fill(11));
    for (let k = 1; k < planted; k++) {
      const travel = stride[k].left.ankle[0] - stride[k-1].left.ankle[0];
      assert.ok(Math.abs(travel - (fast ? 33 : 15)) <= 1);
    }
    const airborne = left.filter((lift,k) => Math.min(lift,right[k]) > 11).length;
    assert.equal(airborne, fast ? 2 : 0);
  }
});

// Use a stand-in torso so the full atlas preparation path also runs on CI
// without an installed Originals pack.
test('each phase paints its own legs, carries the grips and leaves other actions intact', async () => {
  const sprite = canvas(20,65);
  sprite.data.fill(255);
  const points = { belt: [90,100], chest: [87,70], head: [86,35], back: [91,65,-12] };
  for (const d of dirs) {
    const drawings = Array.from({ length: 38 }, (_,pose) => ({
      sprite, left: 80, top: 35, rect: { pose, cx: 90, cy: 200, points },
    }));
    const original = drawings.slice();
    await prepareGaits(drawings,d);
    for (const [group, count] of [[0,8],[2,6]]) {
      assert.equal(cycles[group].length, count);
      const legs = new Set();
      for (let k = 0; k < count; k++) {
        const row = gaitDrawing(drawings,group,k);
        const frame = gaitFrame(drawings,group,k);
        assert.equal(row.rect, frame);
        assert.equal(frame, gaitFrame(drawings,group+1,k));
        if (!group && !(k % 2)) assert.equal(frame, gaitFrame(drawings,15,k/2));
        assert.equal(frame.pose, cycles[group][k]);
        assert.equal(frame.points.head.length, 2);
        assert.equal(frame.points.back[2], -12);
        assert.equal(frame.points.bow, frame.points.left);
        const { data, width } = row.sprite;
        const [cx,cy] = frame.points.belt;
        const alpha = (x,y) => data[((y-row.top)*width+x-row.left)*4+3];
        for (const key of ['left','right','back']) assert.ok(alpha(...frame.points[key]) >= 128);
        const pose = stepPose(d,group === 2,k);
        assert.deepEqual(row.nearArm, [pose.left.shoulder,pose.left.joint]);
        assert.deepEqual(row.otherArm, [pose.right.shoulder,pose.right.joint]);
        if (d === 1) {
          assert.ok(frame.points.right[2] > 0);
          assert.ok(pose.left.hand[0] - pose.right.hand[0] >= 12);
          assert.ok(pose.right.hand[0] < -20);
        }
        for (const { ankle: [x,y] } of [pose.left, pose.right]) assert.ok(alpha(cx+x,cy+y) >= 128);
        // Register on the belt and compare below the reach of either hand.
        // A different arm swing can change the crop width by itself.
        const aligned = canvas(180,240);
        stamp(aligned, row.sprite, 90 + row.left - cx, 90 + row.top - cy);
        legs.add(aligned.data.toString('base64', 126*aligned.width*4));
      }
      assert.equal(legs.size, count);
    }
    for (const [group, poses] of Object.entries({ ...cycles, ...flight })) {
      if ([0,1,2,3,15].includes(+group)) continue;
      assert.equal(gaitFrame(drawings,+group,0), undefined);
      for (const pose of poses) assert.equal(drawings[pose], original[pose]);
    }
  }
});
