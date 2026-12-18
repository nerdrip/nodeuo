import assert from 'node:assert/strict';
import test from 'node:test';
import { packClassicCombat, packClassicMovement, packClassicPoses, packClassicPoseSet } from '../classic-pose-pack.js';
import sharp from '../safe-sharp.js';

const frame = (page, u, v, w = 5, h = 7) => ({ page, u, v, w, h });
const pose = (...frames) => ({ dirs: frames.map(f => [f]) });
const body = (stand, ride) => ({ actions: { 4: stand, 25: ride } });

async function fixture(bodies, width = 64, height = 32) {
  const raw = { width, height, channels: 4 };
  const pixels = [], png = [];
  for (const id of [0, 1]) {
    const data = Buffer.alloc(width * height * 4);
    for (let i = 0; i < data.length; i += 4) {
      data[i] = i / 4;
      data[i + 1] = Math.floor(i / (width * 4));
      data[i + 2] = 37 + id;
      data[i + 3] = [0, 91, 255][(i / 4) % 3];
    }
    pixels.push(data);
    png.push(await sharp(data, { raw }).png().toBuffer());
  }
  const index = {
    atlasW: width, atlasH: height,
    pages: [{ file: 'a.png' }, { file: 'b.png' }],
    shards: [{ bodyIds: Object.keys(bodies).map(Number) }],
    mobTypes: { 320: { type: 'EQUIPMENT' }, 400: { type: 'HUMAN' }, 777: { type: 'MONSTER' } },
  };
  const reads = [];
  const pack = (encode = packClassicPoses) => encode(index, {
    readShard: async shard => {
      assert.equal(shard, index.shards[0]);
      return { bodies };
    },
    readPage: async page => {
      reads.push(page.file);
      return png[index.pages.indexOf(page)];
    },
  });
  return { pack, reads, pixels, index };
}

test('one shard and page pass preserves all three independent layouts, including split cycles', async () => {
  const { pack, reads } = await fixture({
    400: { actions: {
      4: pose(frame(0, 0, 0), frame(1, 0, 0)),
      1: { dirs: [[frame(1, 10, 4), frame(0, 59, 25)]] },
      9: { dirs: [[frame(0, 0, 10), frame(1, 59, 25)]] },
    } },
    520: { actions: { 25: pose(frame(1, 40, 4)), 16: pose(frame(0, 30, 20)) } },
  });
  let shards = 0;
  const combined = await pack((index, inputs) => packClassicPoseSet(index, {
    ...inputs, readShard: row => { shards++; return inputs.readShard(row); },
  }));
  assert.equal(shards, 1);
  assert.deepEqual(reads, ['a.png', 'b.png']);
  assert.deepEqual(combined, {
    idle: await pack(), movement: await pack(packClassicMovement), combat: await pack(packClassicCombat),
  });
  assert.equal(reads.length, 8);
});

test('streams completed sheets before the next page and checks repeated input metadata', async () => {
  const { pack, reads, index } = await fixture({
    400: { actions: { 4: pose(frame(0, 1, 0)), 1: pose(frame(1, 0, 0)), 9: pose(frame(2, 1, 0)) } },
  });
  index.pages.push({ ...index.pages[0] });
  const order = [];
  const result = await pack((atlas, inputs) => packClassicPoseSet(atlas, {
    ...inputs,
    writePage: async png => {
      order.push(reads.length);
      return { file: order.length + '.png', bytes: png.length };
    },
  }));
  assert.deepEqual(reads, ['a.png', 'b.png']);
  assert.deepEqual(order, [1, 1, 2]);
  for (const { pages: [page] } of Object.values(result)) {
    assert.ok(page.bytes > 0);
    assert.equal('raw' in page || 'png' in page || 'remaining' in page, false);
  }
  index.pages[2].sha256 = 'different';
  await assert.rejects(pack(packClassicPoseSet), /Conflicting atlas page metadata/);
});

test('shares source reads across poses and copies exact RGBA with transparent margins', async () => {
  const shared = frame(0, 13, 17);
  const { pack, reads, pixels, index } = await fixture({
    400: body(pose(shared, frame(1, 0, 0, 12, 9), shared), pose(frame(0, 55, 24, 9, 8))),
    401: body(pose(frame(0, 24, 2, 10, 4), frame(1, 12, 0, 4, 9))),
  });
  const { pages, sources } = await pack();
  assert.deepEqual(reads, ['a.png', 'b.png']);
  assert.equal(pages.length, 2);
  assert.equal(sources[0].frames.length, 3);
  assert.equal(sources[1].frames.length, 2);
  const expected = pages.map(({ w, h }) => Buffer.alloc(w * h * 4));
  const occupied = pages.map(({ w, h }) => Buffer.alloc(w * h));
  for (const [id, source] of Object.entries(sources)) {
    assert.equal(source.file, index.pages[id].file);
    for (const [u, v, w, h, page, x, y] of source.frames) {
      const target = pages[page];
      assert.ok(x > 0 && y > 0 && x + w < target.w && y + h < target.h);
      for (let dy = -1; dy <= h; dy++) {
        for (let dx = -1; dx <= w; dx++) {
          const dest = (y + dy) * target.w + x + dx;
          assert.equal(occupied[page][dest]++, 0, 'frames and margins must not overlap');
          if (dx < 0 || dy < 0 || dx === w || dy === h) continue;
          const start = ((v + dy) * index.atlasW + u + dx) * 4;
          pixels[id].copy(expected[page], dest * 4, start, start + 4);
        }
      }
    }
  }
  for (const [i, { w, h, png }] of pages.entries()) {
    const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
    assert.deepEqual([info.width, info.height, info.channels], [w, h, 4]);
    assert.deepEqual(data, expected[i]);
  }
  assert.deepEqual(await pack(), { pages, sources });
});

test('partitions single-pose banks by action and population including missing mobTypes', async () => {
  const bodies = {};
  for (const [i, id] of [400, 511, 512, 1023, 1024, 320].entries()) {
    bodies[id] = body(pose(frame(0, i * 6, 0)), pose(frame(0, i * 6, 8)));
  }
  const { pack } = await fixture(bodies);
  const { pages, sources } = await pack();
  assert.equal(pages.length, 6);
  const owners = sources[0].frames.sort(([x, y], [a, b]) => y - b || x - a).map(row => row[4]);
  assert.deepEqual(owners, [0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
});

test('leaves other banks, animated cycles, missing and custom frames on the native path', async () => {
  const unused = frame(1, 0, 0);
  const { pack, reads } = await fixture({
    100: body(pose(unused)),
    400: { actions: { 0: pose(unused), 4: { dirs: [[unused], [unused, null]] } } },
    401: body(pose(null, { ...unused, customFile: 'custom.png' }, frame(0, 5, 5))),
    402: body(pose(frame(1, -1, 0), frame(1, 0, 0, 0), frame(1, 63, 31), frame(2, 5, 7))),
    777: body(pose(unused)),
    990: { ...body(undefined, pose(unused)), actionAliases: { 25: 4 } },
  });
  const { pages, sources } = await pack();
  assert.deepEqual(reads, ['a.png']);
  assert.deepEqual(sources, { 0: { file: 'a.png', frames: [[5, 5, 5, 7, 0, 1, 1]] } });
  assert.equal(pages.length, 1);
});

test('spills to another page without exceeding 1024 pixels including borders', async () => {
  const { pack, reads } = await fixture({
    512: body(pose(frame(0, 0, 0, 510, 511), frame(0, 510, 0, 510, 511), frame(0, 1020, 0, 510, 511))),
    513: body(pose(frame(1, 0, 0, 1023, 3))),
  }, 1530, 511);
  const { pages, sources } = await pack();
  assert.deepEqual(reads, ['a.png']);
  assert.deepEqual(pages.map(({ w, h }) => [w, h]), [[1024, 513], [512, 513]]);
  assert.deepEqual(sources[0].frames.map(row => row.slice(4)), [[0, 1, 1], [0, 513, 1], [1, 1, 1]]);
});

test('packs all facings and nearby clothing together per gait without enlarging the idle atlas', async () => {
  const actions = [0, 1, 2, 3, 15, 23, 24];
  const moving = offset => Object.fromEntries(actions.map((action, i) => {
    const x = i * 12;
    return [action, { dirs: [
      [frame(0, x, offset), frame(1, x + 6, offset)],
      [frame(0, x, offset + 8), frame(0, x + 6, offset + 8)],
    ] }];
  }));
  const idle = pose(frame(0, 100, 0));
  const { pack, reads, pixels, index } = await fixture({
    400: { actions: { ...moving(0), 4: idle } },
    401: { actions: moving(16) },
  }, 128);
  index.mobTypes[401] = { type: 'EQUIPMENT' };
  const { pages, sources } = await pack(packClassicMovement);
  assert.deepEqual(reads, ['a.png', 'b.png']);
  assert.equal(pages.length, actions.length);
  const rows = Object.values(sources).flatMap(source => source.frames);
  assert.equal(rows.length, actions.length * 8);
  for (const [i] of actions.entries()) {
    const owners = rows.filter(([u]) => Math.floor(u / 12) === i).map(row => row[4]);
    assert.equal(owners.length, 8);
    assert.equal(new Set(owners).size, 1);
  }
  // The second frame came from another native page with different RGB.
  const [u, v, w, h, sheet, x, y] = sources[1].frames[0];
  const region = await sharp(pages[sheet].png).extract({ left: x, top: y, width: w, height: h }).raw().toBuffer();
  for (let dy = 0; dy < h; dy++) {
    const start = ((v + dy) * index.atlasW + u) * 4;
    assert.deepEqual(region.subarray(dy * w * 4, (dy + 1) * w * 4), pixels[1].subarray(start, start + w * 4));
  }
  const restOnly = await fixture({ 400: body(idle) }, 128);
  assert.deepEqual(await pack(), await restOnly.pack());
  assert.deepEqual(await pack(packClassicMovement), { pages, sources });
});

test('keeps damaged directions and unrelated actions native, including aliased and custom clips', async () => {
  const unused = frame(1, 0, 0);
  const a = frame(0, 12, 0), b = frame(0, 18, 0);
  const { pack, reads } = await fixture({
    320: { actions: { 0: { dirs: [[unused, null], [a, b, a], [unused, { ...a, customFile: 'art.png' }]] } } },
    777: { actions: { 1: pose(unused) } },
    970: { actions: { 2: { dirs: [[unused, frame(1, 64, 0)], [frame(0, 24, 0)]] } } },
    990: { actions: { 3: pose(unused), 7: pose(unused), 9: pose(unused) }, actionAliases: { 3: 7 } },
  });
  const { pages, sources } = await pack(packClassicMovement);
  assert.deepEqual(reads, ['a.png']);
  assert.equal(pages.length, 2);
  assert.deepEqual(sources[0].frames.map(([u]) => u), [12, 18, 24]);
});

test('never splits a cycle even when the directions together exceed the sheet limit', async () => {
  const large = (page, column) => frame(page, column * 510, 0, 510, 511);
  const { pack, reads } = await fixture({
    400: { actions: {
      0: { dirs: [[large(0, 0), large(0, 1)], [large(0, 2)]] },
      1: { dirs: [[large(1, 0), large(1, 1), large(1, 2)]] },
    } },
  }, 1530, 511);
  const { pages, sources } = await pack(packClassicMovement);
  assert.deepEqual(reads, ['a.png']);
  assert.deepEqual(pages.map(({ w, h }) => [w, h]), [[1024, 513], [512, 513]]);
  assert.deepEqual(sources[0].frames.map(row => row[4]), [0, 0, 1]);
});

test('limits unrelated downloads even when more garments would physically fit', async () => {
  const gear = u => ({ actions: { 1: { dirs: [[frame(0, u, 0, 180, 300), frame(0, u + 180, 0, 180, 300)]] } } });
  const { pack } = await fixture({ 520: gear(0), 521: gear(360) }, 720, 300);
  const { pages, sources } = await pack(packClassicMovement);
  assert.equal(pages.length, 2);
  assert.deepEqual(sources[0].frames.map(row => row[4]), [0, 0, 1, 1]);
});

test('packs People stances, attacks, spells, recoil, mounted and flying combat separately from travel', async () => {
  const combat = [7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 18, 19, 20, 26, 27, 28, 29, 64, 71, 76, 77];
  const actions = (offset) => Object.fromEntries(combat.map((group, i) => {
    const u = i * 12;
    return [group, { dirs: [
      [frame(0, u, offset), frame(1, u + 6, offset)],
      [frame(0, u, offset + 8), frame(0, u + 6, offset + 8)],
    ] }];
  }));
  const other = Object.fromEntries([4, 5, 6, 15, 21, 22, 23, 24, 25, 30, 62].map((id, i) =>
    [id, pose(frame(0, 252 + i * 6, 0))]));
  const { pack, reads, index } = await fixture({
    400: { actions: { ...actions(0), ...other } },
    409: { actions: actions(16) },
    777: { actions: { 9: pose(frame(0, 252, 8)), 64: pose(frame(0, 252, 16)) } },
  }, 320);
  index.mobTypes[409] = { type: 'EQUIPMENT' };
  const { pages, sources } = await pack(packClassicCombat);
  assert.deepEqual(reads, ['a.png', 'b.png']);
  const rows = Object.values(sources).flatMap(source => source.frames);
  assert.equal(rows.length, combat.length * 8);
  assert.equal(pages.length, combat.length);
  for (const [i, group] of combat.entries()) {
    const owners = rows.filter(([u]) => Math.floor(u / 12) === i).map(row => row[4]);
    assert.deepEqual(owners, Array(8).fill(i), 'body, gear and turns for group ' + group);
  }
  const withoutCombat = await fixture({ 400: { actions: other } }, 320);
  assert.deepEqual(await pack(packClassicMovement), await withoutCombat.pack(packClassicMovement));
  assert.deepEqual(await pack(), await withoutCombat.pack());
});

test('combat uses smaller downloads than sustained locomotion without splitting a swing', async () => {
  const gear = u => {
    const cycle = { dirs: [[frame(0, u, 0, 180, 210), frame(0, u + 180, 0, 180, 210)]] };
    return { actions: { 1: cycle, 9: cycle } };
  };
  const { pack } = await fixture({ 527: gear(0), 528: gear(360) }, 720, 210);
  const movement = await pack(packClassicMovement);
  const combat = await pack(packClassicCombat);
  assert.deepEqual(movement.pages.map(p => p.w), [728]);
  assert.deepEqual(combat.pages.map(p => p.w), [364, 364]);
  assert.deepEqual(combat.sources[0].frames.map(row => row[4]), [0, 0, 1, 1]);
});

test('widens large combat sheets before splitting and skips invalid or aliased clips', async () => {
  const unused = frame(1, 0, 0);
  const { pack, reads } = await fixture({
    400: { actions: {
      12: { dirs: [[0, 330, 660].map(u => frame(0, u, 0, 330, 345)), [unused, null]] },
      16: { dirs: [[unused, { ...unused, customFile: 'spell.png' }]] },
      20: pose(unused),
    }, actionAliases: { 20: 4 } },
  }, 990, 345);
  const { pages, sources } = await pack(packClassicCombat);
  assert.deepEqual(reads, ['a.png']);
  assert.deepEqual(pages.map(({ w, h }) => [w, h]), [[996, 347]]);
  assert.deepEqual(sources[0].frames.map(row => row[4]), [0, 0, 0]);
});
