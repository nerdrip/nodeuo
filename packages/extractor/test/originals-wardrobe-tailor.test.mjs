import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { canvas, clip, resize, sheet, stamp } from '../../../tools/content/originals-wardrobe-sheets.mjs';
import { tailor } from '../../../tools/content/originals-wardrobe-tailor.mjs';

const source = new URL('../../../apps/client/public/custom/nodeuo-originals/.sources/characters/wardrobe-v2/source/',
  import.meta.url);
const local = { skip: !existsSync(new URL('tailor-cuirass.png', source)) && 'Requires the private Wardrobe sheets' };

// IDs expected in these slots, excluding aprons which are fitted by accessory().
// The two legacy kimonos have no animation in tiledata and receive distinct
// negative IDs after their item numbers have been resolved.
const layers = new Map([
  [5, [434, 435, 684, 685, 686, 691, 733, 734, 735, 736, 907, 908, 911, 913, 914, 915, 921,
    922, 1413]],
  [13, [426, 457, 458, 459, 521, 527, 538, 542, 548, 554, 571, 587, 588, 593, 594, 601, 602,
    656, 657, 675, 680, 695, 871, 921, 922, 923, 924, 925, 942, 948, 968, 977, 978, 997,
    1295, 1296, 1303, 1304, 1559, 1560, 1581, 1588, 1676]],
  [17, [486, 490, 568, 909, 910, 912, 913, 1065, 1066, 1533, 1534, 1535, 1536]],
  [22, [-2, -1, 341, 342, 447, 448, 469, 517, 553, 558, 559, 690, 731, 732, 761, 898, 899,
    970, 987, 990, 991, 994, 1249, 1257, 1259, 1261, 1278, 1284, 1411, 1435, 1437, 1439, 1443, 1445,
    1506, 1522, 1671, 1672, 1673, 1674]],
]);

test('tailored styles resolve by slot as well as animation', () => {
  for (const [layer, ids] of layers) for (const anim of ids) {
    const item = tailor(layer, anim);
    assert.ok(item?.base && item.paint && item.sprite, [layer, anim].toString());
  }
  assert.equal(tailor(5, 922).base, 'leather');
  assert.equal(tailor(13, 922).base, 'plate');
  assert.equal(tailor(5, 913).coversShirt, false);
  assert.equal(tailor(17, 913).coversShirt, true);
  assert.equal(tailor(17, 490).coversShirt, false);
  assert.equal(tailor(22, 1259).coversShirt, false);
  assert.equal(tailor(22, 1522).coversShirt, false);
  assert.equal(tailor(22, -1).coversShirt, true);
  assert.equal(tailor(22, 465), undefined);
  assert.equal(tailor(1, 913), undefined);
});

async function pose(female) {
  const anatomy = canvas(1040, 948);
  const figure = clip(await sheet('bases'), female ? [592, 0, 1152, 864] : [0, 0, 592, 864]);
  const fit = await resize(figure, undefined, 730);
  stamp(anatomy, fit, Math.round(365 - fit.width / 2), 168);
  return anatomy;
}

test('every tailored front is distinct and fits both body poses without obscuring the hands', local, async () => {
  const hashes = new Set();
  const poses = await Promise.all([pose(false), pose(true)]);
  for (const [layer, ids] of layers) for (const anim of ids) {
    const item = tailor(layer, anim);
    const src = await item.sprite(0);
    const hash = createHash('sha256').update(src.data).digest('hex');
    assert.ok(!hashes.has(hash), 'Duplicate drawing ' + [layer, anim]);
    hashes.add(hash);
    for (const [female, anatomy] of poses.entries()) {
      const target = canvas(1040, 948);
      await item.paint(target, Boolean(female), anatomy);
      const alpha = (dx, y) => target.data[4 * (1040 * y + 365 + dx) + 3];
      const label = [layer, anim, female ? 'F' : 'M'].join('/');
      assert.equal(alpha(0, 246), 0, label + ' face');
      for (const side of [-1, 1]) {
        assert.equal(alpha(side * (female ? 101 : 119), 550), 0, label + ' hand');
        if (item.base === 'epaulet') {
          assert.ok(alpha(side * (female ? 73 : 91), 315) > 100, label + ' epaulet');
        } else if (item.base !== 'upperSash') {
          for (const y of [350, 394, 440]) {
            assert.ok(alpha(side * 28, y) > 100, label + ' torso at ' + y);
          }
          if (layer === 22 && item.coversShirt) {
            assert.ok(alpha(side * (female ? 72 : 93), 386) > 100, label + ' sleeve');
          }
        }
      }
    }
  }
  assert.equal(hashes.size, 115);
});
