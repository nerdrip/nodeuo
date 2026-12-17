// Exercise a real empty installation, manual drop-in and removal without
// touching the developer's artwork, distribution links or Vite process.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, createServer, preview } from 'vite';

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
let server;
try {
  await copyFile(join(client, 'vite.config.js'), configFile);
  for (const file of [
    'scripts/originals-index-http.mjs', 'scripts/originals-runtime.mjs', 'scripts/originals-runtime-worker.mjs',
    'scripts/originals-creature-catalog.mjs', 'src/assets/original-art-index.js',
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
  const index = JSON.stringify({
    format: 'nodeuo.original-art', schemaVersion: 2, note: 'ż'.repeat(800),
    shards: { 'land/00': '/custom/nodeuo-originals/manifests/land-00-0123456789abcdef.json' },
    creatureAnimations: { 6: { type: 'MONSTER', name: 'Crow', actions: { 1: { dirs } } } },
  });
  await writeFile(join(library, 'index.json'), index);
  const [a, b] = await Promise.all([fetch(base + catalog), fetch(base + catalog)]);
  assert.equal(a.headers.get('content-encoding'), 'gzip');
  const boot = await a.json();
  assert.deepEqual(await b.json(), boot);
  assert.equal(boot.sourceBytes, Buffer.byteLength(index));
  assert.equal(boot.creatureAnimations, undefined);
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
  for (const file of [catalog, shard]) {
    for (const ext of ['', '.gz', '.br']) assert.ok(existsSync(join(out, file + ext)), file + ext);
  }
  const built = await preview({ ...options, preview: { host: '127.0.0.1', port: 0, strictPort: false } });
  try {
    const url = built.resolvedUrls.local[0];
    const response = await fetch(url + catalog, { headers: { 'accept-encoding': 'br, gzip' } });
    assert.equal(response.headers.get('content-encoding'), 'br');
    assert.deepEqual(await response.json(), boot);
    assert.equal((await (await fetch(url + shard)).json()).body, 6);
  } finally { await built.close(); }
  assert.equal(await readFile(join(out, artwork), 'utf8'), 'shared');
  assert.equal(existsSync(join(out, originals, '.sources')), false);
  assert.equal(existsSync(join(out, npc, 'sample.png')), false);
  assert.equal(await readFile(join(out, originals, 'art/tile.png'), 'utf8'), 'art');

  const firstBuild = await stat(join(out, catalog));
  await build(options);
  assert.equal((await stat(join(out, catalog))).mtimeMs, firstBuild.mtimeMs, 'unchanged build should reuse output');
  await rm(join(out, shard));
  await build(options);
  assert.ok(existsSync(join(out, shard)), 'repair missing shards on incremental builds');

  // Same byte count, different body. Both dev and build must see the revision.
  await writeFile(join(library, 'index.json'), index.replace('Crow', 'Rook'));
  const replacement = await (await fetch(base + catalog)).json();
  const changedShard = replacement.creatureAnimationShards[6].file.slice(1);
  assert.notEqual(changedShard, shard);
  assert.equal((await (await fetch(base + changedShard)).json()).animation.name, 'Rook');
  assert.equal((await fetch(base + shard)).status, 404);
  await build(options);
  assert.ok(existsSync(join(out, changedShard)));
  assert.equal(existsSync(join(out, shard)), false);
  assert.equal(existsSync(join(out, shard + '.br')), false);
  await rename(library, join(root, 'uninstalled'));
  assert.equal((await head()).status, 204);
  assert.equal((await fetch(base + catalog)).status, 204);
  await server.close();
  server = null;
  await build(options);
  assert.equal(await readFile(join(out, artwork), 'utf8'), 'shared');
  assert.equal(existsSync(join(out, originals, 'index.json')), false);
  for (const file of [catalog, shard, changedShard]) {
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
