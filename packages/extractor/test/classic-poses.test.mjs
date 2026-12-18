import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import test from 'node:test';
import { buildAnimationShards, validateAnimationShardIndex } from '../anim.js';
import { publishClassicPoses } from '../classic-poses.js';
import sharp from '../safe-sharp.js';

const digest = data => createHash('sha256').update(data).digest('hex');
const indexFile = 'mobiles-atlas-index.json';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'nodeuo-classic-poses-'));
  t.after(() => {
    assert.match(basename(root), /^nodeuo-classic-poses-/);
    return rm(root, { recursive: true, force: true });
  });
  return { root, folder: join(root, 'classic-poses') };
}

async function atlas(root, background) {
  const png = await sharp({ create: { width: 16, height: 16, channels: 4, background } }).png().toBuffer();
  const sha256 = digest(png), file = `mobiles-atlas-page-000-${sha256.slice(0, 16)}.png`;
  const frame = { page: 0, u: 3, v: 5, w: 4, h: 6, cx: 2, cy: -1 };
  const { index, payloads } = buildAnimationShards({
    animationLayout: 2, pageCount: 1, atlasW: 16, atlasH: 16, directions: 5, actions: [4], uopActions: [4],
    bodies: { 400: { actions: { 4: { dirs: { 0: [frame] } } } } },
  }, 64, { 0: { file, sha256, bytes: png.length } });
  validateAnimationShardIndex(index, payloads);
  for (const [name, data] of payloads) await writeFile(join(root, name), data);
  await writeFile(join(root, file), png);
  await writeFile(join(root, indexFile), JSON.stringify(index));
  return index;
}

test('Classic poses are optional, reusable, repairable and only retire owned files', async t => {
  const { root, folder } = await fixture(t);
  assert.equal(await publishClassicPoses(root), null);
  assert.deepEqual(await readdir(root), []);
  const index = await atlas(root, '#123456');
  const first = await publishClassicPoses(root);
  assert.equal(first.source, index.revision);
  const catalog = join(folder, `index-${first.sha256}.json`);
  const bytes = await readFile(catalog);
  assert.equal(digest(bytes), first.sha256);
  const { pages, sources } = JSON.parse(bytes);
  assert.equal(sources[0].file, index.pages[0].file);
  const [, , w, h, page, left, top] = sources[0].frames[0];
  const image = join(folder, pages[page].file);
  const png = await readFile(image);
  assert.equal(pages[page].file, `poses-${digest(png)}.png`);
  const pixels = await sharp(png).extract({ left, top, width: w, height: h }).raw().toBuffer();
  assert.deepEqual(pixels, Buffer.alloc(4 * 6 * 4, Buffer.from([0x12, 0x34, 0x56, 255])));
  await utimes(image, 1, 1);
  assert.equal((await publishClassicPoses(root)).reused, true);
  assert.equal((await stat(image)).mtimeMs, 1000);
  await writeFile(image, Buffer.alloc(png.length));
  await publishClassicPoses(root);
  assert.deepEqual(await readFile(image), png);
  await rm(catalog);
  await publishClassicPoses(root);
  assert.deepEqual(await readFile(catalog), bytes);
  assert.equal(await readFile(join(root, indexFile), 'utf8'), JSON.stringify(index));
  assert.equal(digest(await readFile(join(root, index.pages[0].file))), index.pages[0].sha256);

  const unrelated = join(folder, `poses-${'a'.repeat(64)}.png`);
  await writeFile(unrelated, 'private');
  await atlas(root, '#bbccdd');
  const next = await publishClassicPoses(root);
  assert.notEqual(next.sha256, first.sha256);
  await assert.rejects(stat(catalog), { code: 'ENOENT' });
  await assert.rejects(stat(image), { code: 'ENOENT' });
  assert.equal(await readFile(unrelated, 'utf8'), 'private');
});

test('upgrades an idle-only marker, ignores KTX2-only changes and repairs a truncated inventory', async t => {
  const { root, folder } = await fixture(t);
  const index = await atlas(root, '#768593');
  const first = await publishClassicPoses(root);
  const marker = join(folder, 'current.json');
  await writeFile(marker, JSON.stringify({ ...first, schemaVersion: 1 }));
  assert.deepEqual(await publishClassicPoses(root), first);
  index.pages[0].ktx2 = { file: 'encoded.ktx2' };
  delete index.revision;
  index.revision = digest(JSON.stringify(index));
  await writeFile(join(root, indexFile), JSON.stringify(index));
  assert.equal((await publishClassicPoses(root)).reused, true);
  const broken = structuredClone(first);
  delete broken.files[Object.keys(first.files).find(file => file.endsWith('.png'))];
  await writeFile(marker, JSON.stringify(broken));
  assert.deepEqual(await publishClassicPoses(root), first);
});

test('invalid input digests and paths cannot replace the last Classic poses', async t => {
  const { root, folder } = await fixture(t);
  const initial = await atlas(root, '#123456');
  const first = await publishClassicPoses(root);
  initial.atlasW++;
  await writeFile(join(root, indexFile), JSON.stringify(initial));
  await assert.rejects(publishClassicPoses(root), /revision/);
  const index = await atlas(root, '#667788');
  await writeFile(join(root, index.pages[0].file), Buffer.alloc(index.pages[0].bytes));
  await assert.rejects(publishClassicPoses(root), /digest/);
  index.shards[6].file = '../' + index.shards[6].file;
  delete index.revision;
  index.revision = digest(JSON.stringify(index));
  await writeFile(join(root, indexFile), JSON.stringify(index));
  await assert.rejects(publishClassicPoses(root), /filename/);
  assert.deepEqual(JSON.parse(await readFile(join(folder, 'current.json'))), first);
  for (const file of Object.keys(first.files)) assert.ok(file.includes(digest(await readFile(join(folder, file)))));
});
