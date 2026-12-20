import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import sharp from '../safe-sharp.js';
import { cycles, dirs, flight, lift, mounted, track } from '../../../tools/content/originals-wardrobe-motion.mjs';
import { actionRegistration } from '../../../tools/content/originals-wardrobe-actions.mjs';
import { gestureRegistration } from '../../../tools/content/originals-wardrobe-gestures.mjs';

test('registered combat and mount cycles preserve contact points in all five banks', () => {
  for (const [group, ns] of Object.entries({ ...cycles, ...flight })) {
    const ride = mounted(+group);
    for (const n of ns) {
      assert.equal(n >= 15 && n <= 19, ride);
      if (n < 10) continue;
      for (const d of dirs) for (const female of [false, true]) {
        const { bounds: [left, top, right, bottom], anchors } = (n >= 20 ? gestureRegistration : actionRegistration)(female, d, n);
        const coords = n >= 20 ? 10 : ride ? 12 : 8;
        assert.ok(anchors.length === coords || n >= 30 && anchors.length === coords+1);
        for (let i = 0; i < coords; i += 2) {
          assert.ok(anchors[i] >= left && anchors[i] < right);
          assert.ok(anchors[i + 1] >= top && anchors[i + 1] < bottom);
        }
      }
    }
  }
  for (const poses of Object.values(flight)) assert.ok(new Set(poses).size >= 2);
  assert.notDeepEqual(cycles[23], cycles[24]);
  assert.ok(new Set(cycles[26]).size >= 4);
  assert.notDeepEqual(cycles[9], cycles[14]);
});

test('gesture groups follow server actions and vertical motion has no jump at takeoff or landing', () => {
  for (const [group,pose] of [[32,25],[33,26],[16,28],[20,29]]) assert.ok(cycles[group].includes(pose));
  assert.equal(cycles[21].at(-1),32);
  assert.equal(cycles[22].at(-1),34);
  assert.ok(cycles[2].some(n => !cycles[0].includes(n)));
  assert.equal(lift(75,0,2),0);
  assert.equal(lift(72,flight[72].length-1,2),0);
  for (const [group, ns] of Object.entries(flight)) ns.forEach((_,i) => {
    assert.ok(Number.isInteger(lift(+group,i,2)) && lift(+group,i,2) >= 0);
  });
});

test('static gear can share one crop but a changing grip retains every clock tick', () => {
  const clips = track(mounted, (d, n, group, k) => ({ d, n, turn: group === 23 ? k : 0 }));
  for (const d of dirs) {
    assert.equal(clips[24][d].length, 1);
    assert.deepEqual(clips[23][d].map(f => f.turn), cycles[23].map((_, k) => k));
    assert.deepEqual(clips[26][d].map(f => f.n), cycles[26]);
  }
});

const root = resolve(import.meta.dirname, '../../../apps/client/public');
const indexFile = join(root, 'custom/nodeuo-originals/index.json');
const sets = existsSync(indexFile) && JSON.parse(readFileSync(indexFile)).characterSets;

// The private pack is optional on CI. Check actual ink, including transparent
// cutouts around the fingers, when testing a locally installed wardrobe.
test('held gear clears the eyes and nose during combat and riding', { skip: !sets?.[400] }, async () => {
  for (const id of [400, 401]) {
    const { layouts, parts, atlases } = JSON.parse(readFileSync(join(root, sets[id].world)));
    const held = Object.values(parts).filter(p => ['right', 'left', 'bow'].includes(p.attach));
    assert.ok(held.length);
    const images = new Map();
    for (const { atlas } of held) if (!images.has(atlas)) {
      const file = join(root, atlases[atlas].file);
      images.set(atlas, await sharp(file).extractChannel(3).raw().toBuffer());
    }
    for (const [group, banks] of Object.entries(layouts.body)) {
      for (const d of [0, 1, 2]) for (const [i, pose] of banks[d].entries()) {
        const { head } = pose.points;
        // Front, three-quarter, profile. The diagonal bow uses the profile.
        const source = pose.d ?? Math.floor(pose.y / pose.h);
        const [hx, hy] = pose.points.eyes ?? [head[0]-[0,5,8][source], head[1]+17];
        for (const part of held) {
          const layout = layouts[part.layout], rows = (layout[group] ?? layout['*'])[d];
          const entry = rows[Math.floor(i * rows.length / banks[d].length)];
          const row = part.frames ? part.frames[entry] : entry;
          const [px, py, z] = pose.points[part.attach];
          if ((row.z ?? z) < 0) continue;
          const angle = (row.turn ?? 0) * Math.PI / 180;
          const c = Math.cos(angle), s = Math.sin(angle);
          for (let j = -6; j <= 6; j++) for (let k = -6; k <= 6; k++) {
            if (j*j + k*k > 36) continue;
            const x = hx + j - px, y = hy + k - py;
            const u = Math.floor((x*c + y*s) / (row.sx ?? 1) + row.cx);
            const v = Math.floor((y*c - x*s) / (row.sy ?? 1) + row.cy);
            if (u < 0 || u >= row.w || v < 0 || v >= row.h) continue;
            const alpha = images.get(part.atlas)[(row.y + v) * atlases[part.atlas].w + row.x + u];
            assert.ok(alpha < 128, [id, group, d, i, part.layout].join('/'));
          }
        }
      }
    }
  }
});

test('drawn bow and crossbow meet the string hand on foot, on a mount and in flight', { skip: !sets?.[400] }, () => {
  for (const id of [400,401,666,667]) {
    const { layouts, parts } = JSON.parse(readFileSync(join(root, sets[id].world)));
    const bows = Object.values(parts).filter(p => p.attach === 'bow');
    assert.ok(bows.length);
    for (const g of [18,19,27,28,...(id >= 666 ? [67,68] : [])]) for (const d of dirs) {
      let measured = 0;
      for (const [k,frame] of layouts.body[g][d].entries()) {
        if (frame.pose !== 14 && frame.pose !== 18) continue;
        const { bow, right, left } = frame.points;
        const [tx,ty] = frame.pose === 14 ? right : left;
        for (const part of bows) {
          const entry = layouts[part.layout][g][d][k];
          const row = part.frames ? part.frames[entry] : entry;
          const distance = row.w - row.cx - 12;
          const a = row.turn * Math.PI / 180;
          const error = Math.hypot(bow[0]+Math.cos(a)*distance-tx, bow[1]+Math.sin(a)*distance-ty);
          assert.ok(error < 1.25, [id,g,d,k,error].join('/'));
          measured++;
        }
      }
      assert.ok(measured);
    }
  }
});
