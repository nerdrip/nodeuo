// Exercise a real empty installation, manual drop-in and removal without
// touching the developer's artwork, distribution links or Vite process.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, createServer, preview } from 'vite';
import { originalArtShardKey, originalArtShardPath } from '../src/assets/original-art-index.js';

const client = fileURLToPath(new URL('../', import.meta.url));
const parent = resolve(client, '.generated');
await mkdir(parent, { recursive: true });
const root = await mkdtemp(join(parent, 'originals-test-'));
const configFile = join(root, 'vite.config.js');
const originals = 'custom/nodeuo-originals';
const catalog = originals + '/runtime/catalog.json';
const meta = /<meta name="nodeuo-originals" content="creatures-v1"/;
const library = join(root, 'public', originals);
const npc = 'custom/npc-dialog';
const artwork = 'custom/ui/arcane-academy.webp';
const out = join(root, 'dist');
const options = { root, configFile, logLevel: 'error' };
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

async function mobileManifests(entries) {
  const grouped = {}, shards = {};
  for (const [source, replacement] of Object.entries(entries)) {
    const key = originalArtShardKey(source);
    assert.ok(key);
    (grouped[key] ??= {})[source] = replacement;
  }
  await mkdir(join(library, 'manifests'), { recursive: true });
  for (const [key, replacements] of Object.entries(grouped)) {
    const json = JSON.stringify({ format: 'nodeuo.original-art-shard', schemaVersion: 1, key, replacements });
    const file = originalArtShardPath(key, sha256(json));
    shards[key] = { file, count: Object.keys(replacements).length };
    await writeFile(join(root, 'public', file.slice(1)), json);
  }
  return shards;
}

async function checkRest(base, boot, expected) {
  const { file, bytes, sha256: hash } = boot.mobileRestShards[8];
  assert.match(hash, /^[a-f0-9]{64}$/);
  assert.equal(file, '/' + originals + '/runtime/rest-8-' + hash + '.json');
  const response = await fetch(new URL(file, base));
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control'), /immutable/);
  const data = Buffer.from(await response.arrayBuffer());
  assert.equal(data.length, bytes);
  assert.equal(sha256(data), hash);
  assert.deepEqual(JSON.parse(data.toString('utf8')), {
    format: 'nodeuo.original-art-shard', schemaVersion: 1, key: 'rest/8', replacements: expected,
  });
  return file.slice(1);
}

let server;
try {
  await copyFile(join(client, 'vite.config.js'), configFile);
  for (const file of [
    'scripts/originals-index-http.mjs', 'scripts/originals-runtime.mjs', 'scripts/originals-runtime-worker.mjs',
    'scripts/originals-creature-catalog.mjs', 'scripts/originals-rest-catalog.mjs', 'src/assets/original-art-index.js',
    'src/assets/originals-creature-animations.js', 'src/assets/gfxv2-imagegen-index.js', 'src/shared/bodies.js',
  ]) {
    await mkdir(dirname(join(root, file)), { recursive: true });
    await copyFile(join(client, file), join(root, file));
  }
  await copyFile(join(client, 'package.json'), join(root, 'package.json'));
  const ktx = join(root, 'node_modules/pixi.js/transcoders/ktx');
  await mkdir(ktx, { recursive: true });
  for (const ext of ['wasm', 'js']) await writeFile(join(ktx, 'libktx.' + ext), 'fixture');
  await writeFile(join(root, 'index.html'), '<html><head><title>Originals installation test</title></head></html>');
  await mkdir(dirname(join(root, 'public', artwork)), { recursive: true });
  await writeFile(join(root, 'public', artwork), 'shared');
  await mkdir(join(root, 'public', npc), { recursive: true });
  for (const ext of ['webp', 'png']) await writeFile(join(root, 'public', npc, 'sample.' + ext), ext);
  server = await createServer({ ...options, server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false },
    optimizeDeps: { noDiscovery: true } });
  await server.listen();
  const base = server.resolvedUrls.local[0];
  const head = () => fetch(base + originals + '/index.json', { method: 'HEAD' });
  assert.match(await (await fetch(base)).text(), meta);
  assert.equal((await head()).status, 204);
  assert.equal((await fetch(base + catalog)).status, 204);
  assert.equal(await (await fetch(base + npc + '/sample.webp')).text(), 'webp');
  assert.equal(await (await fetch(base + artwork)).text(), 'shared');
  assert.equal((await fetch(base + npc + '/sample.png')).status, 404);

  await mkdir(join(library, 'art'), { recursive: true });
  await mkdir(join(library, '.sources'));
  await writeFile(join(library, '.sources', 'private.txt'), 'private');
  await writeFile(join(library, 'art', 'tile.png'), 'art');
  await writeFile(join(library, 'index.json'), '{"format":"nodeuo.original-art"}');
  const present = await head();
  assert.equal(present.status, 200);
  assert.match(present.headers.get('content-type'), /json/);
  assert.equal(await present.text(), '');
  assert.equal((await fetch(base + originals + '/.sources/private.txt')).status, 404);
  assert.equal((await fetch(base + 'public/' + originals + '/%2Esources/private.txt')).status, 404);
  const generated = join(root, '.generated/originals-runtime');
  assert.equal(existsSync(generated), false, 'HEAD should not generate derived catalogues');
  assert.equal((await fetch(base + catalog)).status, 204, 'unsupported packs fall back to index.json');
  const frame = { file: '/custom/nodeuo-originals/art/tile.png', scale: 4, w: 17, h: 12, cx: 8, cy: -2 };
  const dirs = Object.fromEntries([0, 1, 2, 3, 4].map(d => [d, [frame, frame, frame]]));
  const source = x => `gfxv2/ai4x/hd/mobiles/071/${x}-30-15-20.png`;
  const pose = (bank, group, dir, dyeMode) => ({
    file: `/${originals}/art/mobiles/${bank}/group-${group}/dir-${dir}/${sha256(bank + group + dir)}.png`,
    w: 17, h: 22, scale: 4, cx: 8, cy: -2, dyeMode,
  });
  const rest = { [source(12)]: pose('player/0400-human', '04', 0, 'skin') };
  for (let dir = 0; dir < 5; dir++) rest[source(40 + dir * 20)] = pose('equipment/0490-body-sash', '25', dir, 'partial');
  const moving = { [source(180)]: pose('player/0400-human', '00', 0, 'skin') };
  const pack = {
    format: 'nodeuo.original-art', schemaVersion: 2, note: 'ż'.repeat(800),
    shards: await mobileManifests({ ...rest, ...moving }),
    creatureAnimations: { 6: { type: 'MONSTER', name: 'Crow', actions: { 1: { dirs } } } },
  };
  const index = JSON.stringify(pack);
  await writeFile(join(library, 'index.json'), index);
  const [a, b] = await Promise.all([fetch(base + catalog), fetch(base + catalog)]);
  assert.equal(a.headers.get('content-encoding'), 'gzip');
  const boot = await a.json();
  assert.deepEqual(await b.json(), boot);
  assert.equal(boot.sourceBytes, Buffer.byteLength(index));
  assert.equal(boot.creatureAnimations, undefined);
  const restShard = await checkRest(base, boot, rest);
  const shard = boot.creatureAnimationShards[6].file.slice(1);
  const body = await fetch(base + shard);
  assert.match(body.headers.get('cache-control'), /immutable/);
  assert.equal((await body.json()).animation.name, 'Crow');
  assert.equal(await (await fetch(base + originals + '/index.json')).text(), index);
  assert.equal((await fetch(base + originals + '/runtime/other.json')).status, 404);
  assert.equal(existsSync(join(library, 'runtime')), false);
  await build(options);
  assert.match(await readFile(join(out, 'index.html'), 'utf8'), meta);
  assert.equal(await readFile(join(out, originals, 'index.json'), 'utf8'), index);
  for (const file of [catalog, shard, restShard]) {
    for (const ext of ['', '.gz', '.br']) assert.ok(existsSync(join(out, file + ext)), file + ext);
  }
  const built = await preview({ ...options, preview: { host: '127.0.0.1', port: 0, strictPort: false } });
  try {
    const url = built.resolvedUrls.local[0];
    const response = await fetch(url + catalog, { headers: { 'accept-encoding': 'br, gzip' } });
    assert.equal(response.headers.get('content-encoding'), 'br');
    assert.deepEqual(await response.json(), boot);
    assert.equal((await (await fetch(url + shard)).json()).body, 6);
    await checkRest(url, boot, rest);
  } finally { await built.close(); }
  assert.equal(await readFile(join(out, artwork), 'utf8'), 'shared');
  assert.equal(existsSync(join(out, originals, '.sources')), false);
  assert.equal(existsSync(join(out, npc, 'sample.png')), false);
  assert.equal(await readFile(join(out, originals, 'art/tile.png'), 'utf8'), 'art');

  const firstBuild = await stat(join(out, catalog));
  await build(options);
  assert.equal((await stat(join(out, catalog))).mtimeMs, firstBuild.mtimeMs, 'unchanged build should reuse output');
  await rm(join(out, restShard));
  await build(options);
  assert.ok(existsSync(join(out, restShard)), 'repair missing rest shards on incremental builds');
  await rm(join(out, shard));
  await build(options);
  assert.ok(existsSync(join(out, shard)), 'repair missing shards on incremental builds');

  // Same byte count, different creature and player anchor. Dev and build must see both revisions.
  const revised = { ...rest, [source(12)]: { ...rest[source(12)], cy: -3 } };
  const shards = await mobileManifests({ ...revised, ...moving });
  const updated = JSON.stringify({ ...pack, shards }).replace('Crow', 'Rook');
  assert.equal(Buffer.byteLength(updated), Buffer.byteLength(index));
  await writeFile(join(library, 'index.json'), updated);
  const replacement = await (await fetch(base + catalog)).json();
  const changedRest = await checkRest(base, replacement, revised);
  assert.notEqual(changedRest, restShard);
  assert.equal((await fetch(base + restShard)).status, 404);
  const changedShard = replacement.creatureAnimationShards[6].file.slice(1);
  assert.notEqual(changedShard, shard);
  assert.equal((await (await fetch(base + changedShard)).json()).animation.name, 'Rook');
  assert.equal((await fetch(base + shard)).status, 404);
  await build(options);
  assert.ok(existsSync(join(out, changedShard)));
  assert.ok(existsSync(join(out, changedRest)));
  for (const ext of ['', '.gz', '.br']) assert.equal(existsSync(join(out, restShard + ext)), false);
  assert.equal(existsSync(join(out, shard)), false);
  assert.equal(existsSync(join(out, shard + '.br')), false);
  await rename(library, join(root, 'uninstalled'));
  assert.equal((await head()).status, 204);
  assert.equal((await fetch(base + catalog)).status, 204);
  assert.equal((await fetch(base + changedRest)).status, 404);
  await server.close();
  server = null;
  await build(options);
  assert.equal(await readFile(join(out, artwork), 'utf8'), 'shared');
  assert.equal(existsSync(join(out, originals, 'index.json')), false);
  for (const file of [catalog, shard, changedShard, restShard, changedRest]) {
    for (const ext of ['', '.gz', '.br']) assert.equal(existsSync(join(out, file + ext)), false);
  }
  assert.equal(existsSync(join(out, originals, 'art/tile.png')), false);
  assert.equal(await readFile(join(out, npc, 'sample.webp'), 'utf8'), 'webp');
  assert.equal(await readFile(join(root, 'uninstalled/.sources/private.txt'), 'utf8'), 'private');
  console.log('[smoke:originals-folder] passed');
} finally {
  await server?.close();
  if (dirname(root) === parent && root.startsWith(join(parent, 'originals-test-'))) {
    await rm(root, { force: true, recursive: true });
  }
}
