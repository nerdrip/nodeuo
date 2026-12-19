import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import test from 'node:test';
import { parseOriginalCreatureAnimation, parseOriginalEquipmentAnimation } from '../../../apps/client/src/assets/originals-creature-animations.js';
import { holdOriginalsTargets, importOriginals, migrateOriginalsIndex, organizeOriginalsArt, publishOriginalsCreatureAnimation,
  publishOriginalsEquipmentAnimation, publishOriginalsWearableFits, readOriginalsIndex } from '../nodeuo-originals.mjs';
import { originalsPublishedArtPath } from '../nodeuo-originals-art-path.mjs';
import { fitLocalPath } from '../nodeuo-originals-fits.mjs';
import sharp from '../safe-sharp.js';

const landKey = 'gfxv2/ai4x/hd/land/0000.png';
const mobileKey = 'gfxv2/ai4x/hd/mobiles/000/11-0-7-9.png';
const mobile = { kind: 'mobiles', body: 1, action: 0, direction: 0, frame: 0 };
const digest = value => createHash('sha256').update(value).digest('hex');

test('partitions PNG basenames and refuses relative or unsafe paths', () => {
  const hash = 'D0' + 'a'.repeat(62);
  assert.equal(originalsPublishedArtPath(`${hash}.png`), `/custom/nodeuo-originals/art/catalog/d0/${hash}.png`);
  const named = 'Painted-fit-Native.png';
  assert.equal(originalsPublishedArtPath(named), `/custom/nodeuo-originals/art/authored/${digest(named).slice(0, 2)}/${named}`);
  for (const invalid of ['../test.png', 'art/test.png', 'art\\test.png', 'art.png?other', '.png', 'art.jpg', 'art.png\n']) {
    assert.throws(() => originalsPublishedArtPath(invalid), /PNG basename/);
  }
});

async function fixture(t) {
  const folder = await mkdtemp(join(tmpdir(), 'nodeuo-originals-test-'));
  t.after(() => {
    assert.match(basename(folder), /^nodeuo-originals-test-/);
    return rm(folder, { recursive: true, force: true });
  });
  const assets = join(folder, 'assets');
  const runtime = join(folder, 'runtime');
  const workspace = join(folder, 'locks');
  const support = join(assets, 'nodeuo-originals-support');
  const metadata = join(support, 'metadata');
  await Promise.all([
    mkdir(metadata, { recursive: true }),
    mkdir(join(support, 'original'), { recursive: true }),
  ]);
  const catalog = (file, entry) => writeFile(join(support, file), JSON.stringify(entry));
  await Promise.all([
    catalog('index.json', { complete: true, scale: 4, metadata: { land: 'nodeuo-originals-support/metadata/land.json' },
      mobileIndex: 'nodeuo-originals-support/metadata/mobile.json' }),
    catalog('metadata/land.json', { tiles: { 0: { file: landKey, w: 8, h: 8 } } }),
    catalog('metadata/mobile.json', { shardSize: 64, shards: { 0: { file: 'nodeuo-originals-support/metadata/mobile-0.json' } } }),
    catalog('metadata/mobile-0.json', { bodies: { 1: { actions: { 0: { dirs: { 0: [{ customFile: mobileKey, w: 7, h: 9 }] } } } } } }),
  ]);
  const recipe = async (name, tiles) => {
    const path = join(folder, name);
    await writeFile(path, JSON.stringify({ tiles }));
    return importOriginals(path, { assets, runtime, workspace });
  };
  const rawIndex = () => readFile(join(runtime, 'index.json'), 'utf8');
  const row = async key => (await readOriginalsIndex(runtime)).replacements[key];
  const art = async key => sharp(fitLocalPath(runtime, (await row(key)).file));
  return { folder, assets, metadata, runtime, workspace, recipe, rawIndex, row, art };
}

test('preserves the missing first Colossus phase without adding a frame asset', async t => {
  const { folder, runtime, workspace, rawIndex } = await fixture(t);
  await mkdir(runtime, { recursive: true });
  await writeFile(join(runtime, 'index.json'), JSON.stringify({ schemaVersion: 2, format: 'nodeuo.original-art', shards: {} }));
  await sharp({ create: { width: 8, height: 8, channels: 4, background: '#c7956c' } }).png().toFile(join(folder, 'frame.png'));
  const body = 829;
  const action = 23;
  const slots = Array.from({ length: 5 }, (_, direction) => Array.from({ length: 22 }, (_, index) => ({
    body, action, direction, frame: index + 1, w: 2, h: 2, cx: 1, cy: 0,
  }))).flat();
  const geometry = { body, type: 'MONSTER', flags: 0x10000, emptyLeadingFrameAction: action, slotCount: slots.length, slots };
  const recipe = { tiles: slots.map(slot => ({ image: 'frame.png', targets: [{ kind: 'mobiles', ...slot }] })) };
  const descriptor = { schemaVersion: 1, body, type: 'MONSTER', name: 'Colossus', recipe: 'recipe.json', geometry: 'geometry.json' };
  const descriptorPath = join(folder, 'colossus.json');
  await Promise.all([
    writeFile(join(folder, 'geometry.json'), JSON.stringify(geometry)),
    writeFile(join(folder, 'recipe.json'), JSON.stringify(recipe)),
    writeFile(descriptorPath, JSON.stringify(descriptor)),
  ]);

  const result = await publishOriginalsCreatureAnimation(descriptorPath, { runtime, workspace });
  assert.equal(result.frameCount, 110);
  assert.equal(result.outputFiles, 1);
  const animation = JSON.parse(await rawIndex()).creatureAnimations[body];
  const scopedHash = digest(await readFile(join(folder, 'frame.png')));
  const scopedFile = `/custom/nodeuo-originals/art/catalog/${scopedHash.slice(0, 2)}/${scopedHash}.png`;
  assert.deepEqual(await readFile(fitLocalPath(runtime, scopedFile)), await readFile(join(folder, 'frame.png')));
  for (const clip of Object.values(animation.actions[action].dirs)) {
    assert.equal(clip.length, 23);
    assert.equal(clip[0], null);
    assert.ok(clip.slice(1).every(frame => frame.file === scopedFile));
  }
  const parsed = parseOriginalCreatureAnimation(body, animation);
  assert.equal(parsed.actions[action].dirs[4][0], null);
  assert.equal(parsed.actions[action].dirs[4][22].customFile, animation.actions[action].dirs[4][22].file);
  assert.equal(parseOriginalCreatureAnimation(830, animation), null);
  assert.equal(parseOriginalCreatureAnimation(body, { ...animation, emptyLeadingFrameAction: undefined }), null);
  animation.actions[action].dirs[0][2] = null;
  assert.equal(parseOriginalCreatureAnimation(body, animation), null);
});

for (const { body, type, nativeFlags, name, flags = 0x10000, archive } of [
  { body: 1548, type: 'ANIMAL', nativeFlags: 12000, name: 'Great Dane' },
  { body: 197, type: 'MONSTER', nativeFlags: 0, name: 'Crimson Dragon', archive: { fileIndex: 4, indexInFile: 197 } },
  { body: 1422, type: 'ANIMAL', nativeFlags: 10008, flags: 0x10008, name: 'Stygian Drake' },
]) test(`only restores a shorter ${name} clip when every native phase is present`, async t => {
  const { folder, assets, metadata, runtime, workspace, rawIndex } = await fixture(t);
  const action = 10;
  const shard = Math.floor(body / 64);
  const source = `nodeuo-originals-support/metadata/mobile-${shard}.json`;
  const shape = { w: 2, h: 2, cx: 1, cy: 0 };
  const groups = flags === 0x10008 ? [action, 19, 22] : [action, 22];
  const slots = groups.flatMap(group => Array.from({ length: 5 }, (_, direction) =>
    ({ body, action: group, direction, frame: 0, ...shape })));
  const nativeActions = Object.fromEntries(groups.map(group => [group, { dirs:
    Object.fromEntries(slots.filter(slot => slot.action === group).map(slot => [slot.direction, [shape]])),
  }]));
  const bundlePath = join(folder, 'bundle.json');
  await mkdir(runtime, { recursive: true });
  await Promise.all([
    writeFile(join(runtime, 'index.json'), JSON.stringify({ schemaVersion: 2, format: 'nodeuo.original-art', shards: {} })),
    writeFile(join(metadata, 'mobile.json'), JSON.stringify({ shardSize: 64, shards: { [shard]: { file: source } },
      mobTypes: { [body]: { type, flags: nativeFlags } }, bodyConv: { [body]: archive } })),
    writeFile(join(metadata, `mobile-${shard}.json`), JSON.stringify({ bodies: { [body]: { actions: nativeActions } } })),
    writeFile(bundlePath, JSON.stringify({ schemaVersion: 1, body, type, name,
      recipe: 'recipe.json', geometry: 'geometry.json' })),
    sharp({ create: { width: 8, height: 8, channels: 4, background: '#c7956c' } }).png().toFile(join(folder, 'frame.png')),
  ]);
  async function publish(drawable, sourceArchive = archive) {
    await Promise.all([
      writeFile(join(folder, 'geometry.json'), JSON.stringify({ body, type, flags,
        nativeFlags, sourceBody: body, source, archive: sourceArchive, slotCount: drawable.length, slots: drawable })),
      writeFile(join(folder, 'recipe.json'), JSON.stringify({ tiles: drawable.map(slot =>
        ({ image: 'frame.png', targets: [{ kind: 'mobiles', ...slot }] })) })),
    ]);
    return publishOriginalsCreatureAnimation(bundlePath, { assets, runtime, workspace });
  }
  const legacy = [...slots, ...slots.filter(slot => slot.action === action).map(slot => ({ ...slot, frame: 1 }))];
  assert.equal((await publish(legacy)).frameCount, slots.length + 5);
  const previous = await rawIndex();
  await assert.rejects(publish(slots.filter(slot => slot.action !== 22)), /Incorrect exact native timing/);
  await assert.rejects(publish(slots.map((slot, index) => index ? slot : { ...slot, cx: 0 })), /Incorrect exact native timing/);
  if (archive) await assert.rejects(publish(slots, { ...archive, indexInFile: body + 1 }), /Incorrect exact native timing/);
  assert.equal(await rawIndex(), previous);
  assert.equal((await publish(slots)).frameCount, slots.length);
  assert.equal(JSON.parse(await rawIndex()).creatureAnimations[body].actions[action].dirs[4].length, 1);
});

test('publishes an elf body scope only with complete exact installed archive groups', async t => {
  const { folder, assets, metadata, runtime, workspace, rawIndex } = await fixture(t);
  await mkdir(runtime, { recursive: true });
  await writeFile(join(runtime, 'index.json'), JSON.stringify({ schemaVersion: 1, format: 'nodeuo.original-art', replacements: {} }));
  const body = 605, action = 4, archive = { fileIndex: 4, indexInFile: 522 };
  const slots = Array.from({ length: 5 }, (_, direction) => ({ body, action, direction, frame: 0,
    source: `gfxv2/ai4x/hd/mobiles/077/${direction}-0-7-9.png`, w: 7, h: 9, cx: 3, cy: -1 }));
  const dirs = Object.fromEntries(slots.map(row => [row.direction, [{ ...row, customFile: row.source }]]));
  await Promise.all([
    writeFile(join(metadata, 'mobile.json'), JSON.stringify({ shardSize: 64, bodyConv: { [body]: archive },
      mobTypes: { [body]: { type: 'HUMAN' } }, shards: { 9: { file: 'nodeuo-originals-support/metadata/mobile-9.json' } } })),
    writeFile(join(metadata, 'mobile-9.json'), JSON.stringify({ bodies: { [body]: { actions: { [action]: { dirs } } } } })),
    sharp({ create: { width: 28, height: 36, channels: 4, background: '#c7956c' } }).png().toFile(join(folder, 'elf.png')),
  ]);
  const descriptor = { schemaVersion: 1, body, type: 'HUMAN', name: 'Elf', recipe: 'recipe.json', geometry: 'geometry.json' };
  const descriptorPath = join(folder, 'elf.json');
  await writeFile(descriptorPath, JSON.stringify(descriptor));
  const writeBundle = (geometrySlots, recordedArchive = archive, targets = geometrySlots) => Promise.all([
    writeFile(join(folder, 'geometry.json'), JSON.stringify({ body, type: 'HUMAN', archive: recordedArchive,
      slotCount: geometrySlots.length, slots: geometrySlots })),
    writeFile(join(folder, 'recipe.json'), JSON.stringify({ tiles: targets.map(slot => ({ image: 'elf.png',
      targets: [{ ...slot, kind: 'mobiles' }] })) })),
  ]);
  const publish = () => publishOriginalsCreatureAnimation(descriptorPath, { assets, runtime, workspace });
  await writeBundle(slots, { ...archive, indexInFile: 523 });
  await assert.rejects(publish, /Incorrect native elf archive/);
  await writeBundle(slots.slice(1));
  await assert.rejects(publish, /Incomplete native elf action/);
  await writeBundle([{ ...slots[0], cx: 11 }, ...slots.slice(1)]);
  await assert.rejects(publish, /Incorrect native elf frame/);
  await writeBundle(slots, archive, [{ ...slots[0], cy: 0 }, ...slots.slice(1)]);
  await assert.rejects(publish, /Unexpected animation target/);
  await writeBundle(slots);
  assert.equal((await publish()).frameCount, 5);
  const index = JSON.parse(await rawIndex());
  assert.equal(index.creatureAnimations[body].actions[action].dirs[0][0].cx, 3);
  assert.deepEqual((await readOriginalsIndex(runtime)).replacements, {});
});

test('publishes authored player ghosts at the canonical living floor origin', async t => {
  const { folder, assets, metadata, runtime, workspace, rawIndex } = await fixture(t);
  await mkdir(runtime, { recursive: true });
  await writeFile(join(runtime, 'index.json'), JSON.stringify({ schemaVersion: 1, format: 'nodeuo.original-art', replacements: {} }));
  const body = 402, referenceBody = 400;
  const dirs = Object.fromEntries(Array.from({ length: 5 }, (_, dir) => [dir, [{
    customFile: `gfxv2/ai4x/hd/mobiles/068/${dir}-0-24-60.png`, w: 24, h: 60, cx: 12, cy: -5,
  }]]));
  const slots = [0, 2, 4].flatMap(action => Object.entries(dirs).flatMap(([direction, [reference]]) =>
    Array.from({ length: 10 }, (_, frame) => ({ body, action, direction: Number(direction), frame,
      source: reference.customFile, w: 40, h: 62, cx: 20, cy: -4 }))));
  const descriptor = { schemaVersion: 1, body, type: 'HUMAN', name: 'Ash shroud', recipe: 'recipe.json', geometry: 'geometry.json' };
  const descriptorPath = join(folder, 'ghost.json');
  await Promise.all([
    writeFile(join(metadata, 'mobile.json'), JSON.stringify({ shardSize: 64,
      shards: { 6: { file: 'nodeuo-originals-support/metadata/mobile-6.json' } } })),
    writeFile(join(metadata, 'mobile-6.json'), JSON.stringify({ bodies: { [referenceBody]: { actions: { 4: { dirs } } } } })),
    writeFile(descriptorPath, JSON.stringify(descriptor)),
    sharp({ create: { width: 160, height: 248, channels: 4, background: '#c8cbcbef' } }).png().toFile(join(folder, 'ghost.png')),
  ]);
  const writeBundle = (data, sourceBody = referenceBody) => Promise.all([
    writeFile(join(folder, 'geometry.json'), JSON.stringify({ body, type: 'HUMAN', referenceBody: sourceBody,
      slotCount: data.length, slots: data })),
    writeFile(join(folder, 'recipe.json'), JSON.stringify({ tiles: data.map(row => ({ image: 'ghost.png', targets: [{ ...row, kind: 'mobiles' }] })) })),
  ]);
  const publish = () => publishOriginalsCreatureAnimation(descriptorPath, { assets, runtime, workspace });
  await writeBundle(slots, 401);
  await assert.rejects(publish, /Incorrect player ghost anchor reference/);
  await writeBundle([{ ...slots[0], cy: 0 }, ...slots.slice(1)]);
  await assert.rejects(publish, /Incorrect player ghost frame/);
  await writeBundle(slots.filter(row => row.action !== 2));
  await assert.rejects(publish, /Incomplete scoped animation/);
  await writeBundle(slots);
  assert.equal((await publish()).frameCount, 150);
  const index = JSON.parse(await rawIndex());
  assert.equal(index.creatureAnimations[body].actions[4].dirs[4][9].cy, -4);
  assert.deepEqual((await readOriginalsIndex(runtime)).replacements, {});
});

test('merges concurrent imports and republishes an anchor edit without duplicating art', async t => {
  const { folder, recipe, rawIndex, row, art } = await fixture(t);
  await sharp({ create: { width: 8, height: 8, channels: 4, background: '#719345' } }).png().toFile(join(folder, 'terrain.png'));
  await sharp({ create: { width: 8, height: 12, channels: 4, background: '#c7956c' } }).png().toFile(join(folder, 'body.png'));
  const terrain = [{ image: 'terrain.png', shape: 'diamond', seamless: true, targets: [{ kind: 'land', id: 0 }] }];
  const animation = (cx, cy) => [{ image: 'body.png', targets: [{ ...mobile, w: 8, h: 12, cx, cy }] }];

  const imports = await Promise.all([recipe('terrain.json', terrain), recipe('mobile.json', animation(4, -1))]);
  assert.deepEqual(imports.map(result => result.addedTargets), [1, 1]);
  const saved = await rawIndex();
  const index = JSON.parse(saved);
  assert.equal(index.schemaVersion, 2);
  assert.equal(index.replacements, undefined);
  assert.deepEqual(index.counts, { sourceCells: 2, outputFiles: 2, replacementTargets: 2 });
  const before = await row(mobileKey);
  assert.deepEqual([before.w, before.h, before.cx, before.cy], [8, 12, 4, -1]);
  const body = await (await art(mobileKey)).metadata();
  assert.deepEqual([body.width, body.height], [32, 48]);

  const retry = await recipe('terrain.json', terrain);
  assert.equal(retry.addedTargets, 0);
  assert.equal(await rawIndex(), saved);
  await recipe('mobile.json', animation(3, -2));
  assert.deepEqual(await row(mobileKey), { ...before, cx: 3, cy: -2 });
  assert.deepEqual(JSON.parse(await rawIndex()).shards['land/00'], index.shards['land/00']);
  await assert.rejects(recipe('invalid.json', animation(3.5, -2)), /Invalid original mobile geometry/);

  const diamond = await (await art(landKey)).raw().toBuffer();
  assert.equal(diamond[3], 0);
  assert.equal(diamond[(16 * 32 + 16) * 4 + 3], 255);
});

for (const [schema, dyeMode] of [[1, 'full'], [2, 'partial']]) {
  test(`keeps ${dyeMode} dye on a guarded repaint in schema ${schema}`, async t => {
    const { folder, runtime, workspace, recipe, row } = await fixture(t);
    const key = 'gfxv2/ai4x/hd/static/43ff.png';
    const previous = { file: '/custom/nodeuo-originals/art/canvas.png', source: 'canvas', w: 8, h: 8, scale: 4, dyeMode };
    await mkdir(runtime, { recursive: true });
    await writeFile(join(runtime, 'index.json'), JSON.stringify({
      schemaVersion: 1, format: 'nodeuo.original-art', replacements: { [key]: previous },
    }));
    if (schema === 2) await migrateOriginalsIndex({ runtime, workspace });
    await sharp({ create: { width: 32, height: 32, channels: 4, background: '#999999' } })
      .png().toFile(join(folder, 'repaint.png'));
    await recipe('swap.json', [{
      image: 'repaint.png', exactPng: true, expectedFile: previous.file, targets: [{ key, w: 8, h: 8 }],
    }]);
    const updated = await row(key);
    assert.notEqual(updated.file, previous.file);
    assert.equal(updated.dyeMode, dyeMode);
  });
}

test('keeps verified registered PNG bytes and rejects changes to their geometry', async t => {
  const { folder, recipe, row, runtime } = await fixture(t);
  const pixels = Buffer.alloc(28 * 36 * 4);
  pixels.set([162, 129, 47, 251], (13 * 28 + 9) * 4);
  const png = await sharp(pixels, { raw: { width: 28, height: 36, channels: 4 } })
    .png({ compressionLevel: 1 }).toBuffer();
  await writeFile(join(folder, 'exact.png'), png);
  const target = { ...mobile, cx: 3, cy: -2 };
  const tile = { image: 'exact.png', exactPng: true, targets: [target] };
  await recipe('register.json', [tile]);
  const registered = await row(mobileKey);
  const pngHash = digest(png);
  assert.equal(registered.file, `/custom/nodeuo-originals/art/catalog/${pngHash.slice(0, 2)}/${pngHash}.png`);
  const storage = fitLocalPath(runtime, registered.file);
  assert.deepEqual(await readFile(storage), png);
  await assert.rejects(readFile(join(runtime, 'art', `${pngHash}.png`)), { code: 'ENOENT' });
  assert.deepEqual([registered.w, registered.h, registered.cx, registered.cy], [7, 9, 3, -2]);
  await assert.rejects(recipe('flip.json', [{ ...tile, flip: true }]), /registered geometry/);
  await assert.rejects(recipe('wrong-size.json', [{ ...tile, targets: [{ ...target, w: 6, h: 9 }] }]), /registered geometry/);
  await assert.rejects(recipe('crop.json', [{ ...tile, crop: [0, 0, 24, 32] }]), /image transformations/);
  await assert.rejects(recipe('stale.json', [{ ...tile, expectedFile: '/custom/nodeuo-originals/art/old.png' }]),
    /Unexpected current Originals file/);
  assert.deepEqual(await row(mobileKey), registered);
  await utimes(storage, 1_700_000_000, 1_700_000_000);
  const before = await stat(storage);
  await recipe('reuse.json', [{ ...tile, image: storage, expectedFile: registered.file, targets: [{ ...target, cx: 4 }] }]);
  assert.equal((await stat(storage)).mtimeMs, before.mtimeMs);
  assert.equal((await row(mobileKey)).cx, 4);
});

test('permits a transparent replacement only for a verified transparent catalog slot', async t => {
  const { folder, assets, metadata, recipe, row, runtime } = await fixture(t);
  const original = 'nodeuo-originals-support/original/transparent-native.png';
  const target = { kind: 'land', id: 0 };
  const file = 'blank.png';
  await writeFile(join(metadata, 'land.json'), JSON.stringify({
    tiles: { 0: { file: landKey, w: 8, h: 8, originalFile: original } },
  }));
  const blank = size => sharp({ create: { width: size, height: size, channels: 4,
    background: '#00000000' } }).png();
  await blank(32).toFile(join(folder, file));
  const tile = { image: file, exactPng: true, targets: [target] };
  await assert.rejects(recipe('unknown-blank.json', [tile]), /visible pixels/);
  await blank(8).toFile(join(assets, original));
  await recipe('verified-blank.json', [{ ...tile, nativeEmpty: true }]);
  const registered = await row(landKey);
  assert.deepEqual(await readFile(fitLocalPath(runtime, registered.file)), await readFile(join(folder, file)));
  await sharp({ create: { width: 8, height: 8, channels: 4, background: '#719345' } }).png()
    .toFile(join(assets, original));
  await assert.rejects(recipe('visible-slot.json', [{ ...tile, nativeEmpty: true }]), /Catalog source is visible/);
  await assert.rejects(recipe('explicit-blank.json', [{ ...tile, nativeEmpty: true,
    targets: [{ key: landKey, w: 8, h: 8 }] }]), /no catalog source/);
  assert.deepEqual(await row(landKey), registered);
});

test('publishes a legacy wearable stage under bucketed names and rehashes its fit', async t => {
  const { folder, runtime, workspace, rawIndex } = await fixture(t);
  const stage = join(folder, 'custom', 'nodeuo-originals');
  const wearer = 400;
  await Promise.all(['art', 'fits'].map(part => mkdir(join(stage, part), { recursive: true })));
  const png = (width, height) => sharp({ create: { width, height, channels: 4, background: '#836269' } }).png().toBuffer();
  const bodyBytes = await png(8, 8);
  const dollBytes = await png(1040, 948);
  const bodyName = `painted-fit-${wearer}-body-${digest(bodyBytes).slice(0, 16)}.png`;
  const dollName = `painted-fit-${wearer}-doll-${digest(dollBytes).slice(0, 16)}.png`;
  const stagedFile = name => `/custom/nodeuo-originals/art/${name}`;
  const fit = { schemaVersion: 1, format: 'nodeuo.original-wearable-fit', complete: true, wearer,
    frames: { [wearer]: { 0: { 0: [{ file: stagedFile(bodyName), scale: 4, w: 2, h: 2, cx: 1, cy: 0 }] } } },
    paperdolls: { 1: { file: stagedFile(dollName), scale: 4, w: 260, h: 237 } } };
  const bytes = JSON.stringify(fit) + '\n';
  const file = `/custom/nodeuo-originals/fits/fit-${wearer}-${digest(bytes)}.json`;
  const bundle = join(folder, 'bundle.json');
  await Promise.all([
    writeFile(fitLocalPath(stage, stagedFile(bodyName)), bodyBytes),
    writeFile(fitLocalPath(stage, stagedFile(dollName)), dollBytes),
    writeFile(fitLocalPath(stage, file), bytes),
    writeFile(bundle, JSON.stringify({ schemaVersion: 1, staged: true, wearableFits: { [wearer]: { file } } })),
  ]);
  await publishOriginalsWearableFits(bundle, { runtime, workspace });
  const liveFit = JSON.parse(await rawIndex()).wearableFits[wearer].file;
  const liveBytes = await readFile(fitLocalPath(runtime, liveFit));
  assert.equal(liveFit, `/custom/nodeuo-originals/fits/fit-${wearer}-${digest(liveBytes)}.json`);
  const published = JSON.parse(liveBytes);
  assert.equal(published.frames[wearer][0][0][0].file, originalsPublishedArtPath(bodyName));
  assert.equal(published.paperdolls[1].file, originalsPublishedArtPath(dollName));
  assert.deepEqual(await readFile(fitLocalPath(runtime, originalsPublishedArtPath(bodyName))), bodyBytes);
  assert.deepEqual(await readFile(fitLocalPath(runtime, originalsPublishedArtPath(dollName))), dollBytes);
  await assert.rejects(readFile(fitLocalPath(runtime, stagedFile(bodyName))), { code: 'ENOENT' });
  assert.equal(await readFile(fitLocalPath(stage, file), 'utf8'), bytes);
  await publishOriginalsWearableFits(bundle, { runtime, workspace });
  assert.equal(JSON.parse(await rawIndex()).wearableFits[wearer].file, liveFit);
});

test('publishes the shared headwear ID independently and preserves its exact placement', async t => {
  const { folder, assets, runtime, workspace, rawIndex, recipe:importFlat } = await fixture(t);
  await mkdir(runtime, { recursive:true });
  const body = 713, items = [0x26a1,0x26a2];
  const creature = { type:'MONSTER',name:'Existing Infernal' };
  await writeFile(join(runtime,'index.json'),JSON.stringify({ schemaVersion:2,format:'nodeuo.original-art',
    shards:{},creatureAnimations:{ [body]:creature } }));
  const slots = Array.from({ length:35 },(_,action) => Array.from({ length:5 },(_,direction) => ({
    body,action,direction,frame:0,w:2,h:2,cx:1,cy:-1,
  }))).flat();
  const geometry = { body,type:'EQUIPMENT',slotCount:slots.length,slots,items };
  const tiles = slots.map(slot => ({ image:'headwear.png',targets:[{ kind:'mobiles',...slot }] }));
  const descriptor = { schemaVersion:1,body,type:'EQUIPMENT',name:'Feathered Mask',
    recipe:'recipe.json',geometry:'geometry.json' };
  const path = join(folder,'headwear.json');
  await sharp({ create:{ width:8,height:8,channels:4,background:'#8a553b' } }).png().toFile(join(folder,'headwear.png'));
  await Promise.all([
    writeFile(join(assets,'tiledata.json'),JSON.stringify({ statics:Object.fromEntries(items.map(id => [id,{ animId:body,layer:6 }])) })),
    writeFile(join(folder,'geometry.json'),JSON.stringify(geometry)),
    writeFile(join(folder,'recipe.json'),JSON.stringify({ tiles })),
    writeFile(path,JSON.stringify(descriptor)),
  ]);

  const output = await publishOriginalsEquipmentAnimation(path,{ assets,runtime,workspace });
  assert.equal(output.frameCount,175);
  const index = JSON.parse(await rawIndex());
  assert.deepEqual(index.creatureAnimations[body],creature);
  const equipment = index.equipmentAnimations[body];
  assert.equal(parseOriginalEquipmentAnimation(body,equipment).actions[34].dirs[4][0].cy,-1);
  assert.equal(parseOriginalEquipmentAnimation(body,{ ...equipment,items:[items[0]] }),null);
  assert.equal(parseOriginalEquipmentAnimation(740,equipment),null);
  await importFlat('later-flat.json',[{ image:'headwear.png',targets:[{ kind:'land',id:0 }] }]);
  assert.deepEqual(JSON.parse(await rawIndex()).equipmentAnimations[body],equipment);
  tiles[0].targets[0].cx = 0;
  await writeFile(join(folder,'recipe.json'),JSON.stringify({ tiles }));
  await assert.rejects(publishOriginalsEquipmentAnimation(path,{ assets,runtime,workspace }),/Unexpected animation target/);
});

test('keys a closed magenta gap and shares matching PNGs across recipe rows', async t => {
  const { folder, recipe, row, art } = await fixture(t);
  const size = 12;
  const pixels = Buffer.alloc(size * size * 4);
  for (let y = 1; y < size - 1; y++) for (let x = 1; x < size - 1; x++) {
    const pixel = x === 3 && y === 5 ? [255, 0, 255, 255] : [130, 78, 30, 255];
    pixels.set(pixel, (y * size + x) * 4);
  }
  await sharp(pixels, { raw: { width: size, height: size, channels: 4 } }).png().toFile(join(folder, 'prop.png'));
  const key = id => `gfxv2/ai4x/hd/static/${id}.png`;
  const tile = targets => ({ image: 'prop.png', keyColor: 'magenta', targets });
  const result = await recipe('prop.json', [tile([
    { key: key('4000'), w: 3, h: 3 }, { key: key('4101'), w: 3, h: 3, flip: true },
  ]), tile([{ key: key('4102'), w: 3, h: 3 }])]);
  assert.equal(result.sourceCells, 1);
  assert.equal(result.outputFiles, 2);
  assert.equal(result.replacementTargets, 3);
  assert.deepEqual(await row(key('4000')), await row(key('4102')));
  const [normal, flipped] = await Promise.all(['4000', '4101'].map(async id => (await art(key(id))).raw().toBuffer()));
  const alpha = (image, x, y) => image[(y * size + x) * 4 + 3];
  assert.equal(alpha(normal, 3, 5), 0);
  assert.equal(alpha(normal, 4, 5), 255);
  assert.equal(alpha(flipped, size - 4, 5), 0);
  assert.equal(alpha(flipped, size - 5, 5), 255);
});

test('migrates a legacy catalog without changing rows and detects published shard corruption', async t => {
  const { runtime, workspace } = await fixture(t);
  await mkdir(runtime, { recursive: true });
  const legacy = { schemaVersion: 1, format: 'nodeuo.original-art', replacements: {
    [landKey]: { file: '/custom/nodeuo-originals/art/grass.png', source: 'same-atlas-cell', w: 8, h: 8, scale: 4 },
    [mobileKey]: { file: '/custom/nodeuo-originals/art/elk.png', source: 'same-atlas-cell', w: 7, h: 9, scale: 4, cx: 4, cy: 0 },
  } };
  await writeFile(join(runtime, 'index.json'), JSON.stringify(legacy));
  const original = await readOriginalsIndex(runtime);
  assert.equal(original.schemaVersion, 1);
  const reported = await migrateOriginalsIndex({ runtime, workspace });
  assert.deepEqual(reported, { migrated: true, sourceCells: 1, outputFiles: 2, replacementTargets: 2, shards: 2 });
  assert.equal((await migrateOriginalsIndex({ runtime, workspace })).migrated, false);
  const upgraded = await readOriginalsIndex(runtime);
  assert.deepEqual(upgraded.replacements, original.replacements);
  assert.deepEqual(upgraded.counts, original.counts);
  const file = join(runtime, 'manifests', basename(upgraded.shards['land/00'].file));
  await writeFile(file, '{}');
  await assert.rejects(readOriginalsIndex(runtime), /shard contents changed/);
});

test('organizes live art by role while retaining the old asset bytes and supporting future imports', async t => {
  const { folder, assets, runtime, workspace, recipe, rawIndex, row } = await fixture(t);
  const archive = join(folder, 'archive');
  const image = join(folder, 'art.png');
  const pixels = await sharp({ create: { width: 32, height: 32, channels: 4, background: '#657841ff' } }).png().toBuffer();
  await writeFile(image, pixels);
  const staticKey = 'gfxv2/ai4x/hd/static/4000.png';
  await recipe('initial.json', [{ image, exactPng: true, targets: [landKey, staticKey].map(key => ({ key, w: 8, h: 8 })) }]);
  const old = await row(landKey);
  const originalIndex = await rawIndex();
  assert.equal((await row(staticKey)).file, old.file);
  const options = { assets, runtime, workspace, archive };
  assert.equal((await organizeOriginalsArt({ ...options, planOnly: true })).planned, 2);
  assert.equal(await rawIndex(), originalIndex);
  const moved = await organizeOriginalsArt(options);
  assert.deepEqual(moved.archived, ['catalog']);
  const active = await row(landKey);
  assert.match(active.file, /\/lands\/00\//);
  assert.match((await row(staticKey)).file, /\/statics\/40\//);
  assert.deepEqual(await readFile(fitLocalPath(runtime, active.file)), pixels);
  assert.deepEqual(await readFile(join(archive, 'catalog', basename(old.file).slice(0, 2), basename(old.file))), pixels);
  assert.equal(await readFile(join(archive, 'index.json'), 'utf8'), originalIndex);
  assert.equal((await readOriginalsIndex(runtime)).counts.outputFiles, 2);
  assert.equal((await organizeOriginalsArt(options)).linked, 0);
  await recipe('add.json', [{ image, exactPng: true, targets: [{ key: 'gfxv2/ai4x/hd/gump/000c.png', w: 8, h: 8 }] }]);
  assert.match((await row('gfxv2/ai4x/hd/gump/000c.png')).file, /\/gumps\/00\//);
  await assert.rejects(stat(join(runtime, 'art', 'catalog')), { code: 'ENOENT' });
});

test('rebuilds private reference counts from the published pointer after interrupted publication', async t => {
  const { folder, runtime, recipe, rawIndex } = await fixture(t);
  await Promise.all([['first.png', '#406040'], ['second.png', '#a07040']].map(([file, background]) =>
    sharp({ create: { width: 12, height: 12, channels: 4, background } }).png().toFile(join(folder, file))));
  const firstKey = 'gfxv2/ai4x/hd/static/4000.png', secondKey = 'gfxv2/ai4x/hd/static/4100.png';
  const tile = (image, key) => ({ image, targets: [{ key, w: 3, h: 3 }] });
  await recipe('initial.json', [tile('first.png', firstKey)]);
  const originalPointer = await rawIndex();
  await recipe('change.json', [tile('second.png', firstKey)]);
  await writeFile(join(runtime, 'index.json'), originalPointer);
  const imported = await recipe('extend.json', [tile('first.png', secondKey)]);
  assert.deepEqual([imported.sourceCells, imported.outputFiles, imported.replacementTargets], [1, 1, 2]);
  const index = await readOriginalsIndex(runtime);
  assert.deepEqual(index.replacements[firstKey], index.replacements[secondKey]);
});

test('holds matching sources while preserving a newer replacement and its refcounts', async t => {
  const { folder, assets, runtime, workspace, recipe, rawIndex, row } = await fixture(t);
  const targets = ['4000', '4100'].map(id => ({ key: `gfxv2/ai4x/hd/static/${id}.png`, w: 3, h: 3 }));
  await Promise.all([['past.png', '#406040'], ['current.png', '#a07040']].map(([file, background]) =>
    sharp({ create: { width: 12, height: 12, channels: 4, background } }).png().toFile(join(folder, file))));
  await recipe('past.json', [{ image: 'past.png', targets }]);
  const previous = await row(targets[0].key);
  await recipe('current.json', [{ image: 'current.png', targets: [targets[1]] }]);
  const replacement = await row(targets[1].key);
  const hold = () => holdOriginalsTargets([join(folder, 'past.json')], { assets, runtime, workspace });
  const result = await hold();
  assert.deepEqual([result.heldTargets, result.skipped, result.sourceCells, result.outputFiles, result.replacementTargets],
    [1, 1, 1, 1, 1]);
  assert.deepEqual(JSON.parse(await readFile(result.archive, 'utf8')).replacements, { [targets[0].key]: previous });
  assert.equal(await row(targets[0].key), undefined);
  assert.deepEqual(await row(targets[1].key), replacement);
  const index = await rawIndex();
  assert.deepEqual(await hold(), { heldTargets: 0, skipped: 1 });
  assert.equal(await rawIndex(), index);
});
