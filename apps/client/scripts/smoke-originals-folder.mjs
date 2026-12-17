// Exercise a real empty installation, manual drop-in and removal without
// touching the developer's artwork, distribution links or Vite process.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, createServer } from 'vite';

const client = fileURLToPath(new URL('../', import.meta.url));
const parent = resolve(client, '.generated');
await mkdir(parent, { recursive: true });
const root = await mkdtemp(join(parent, 'originals-test-'));
const configFile = join(root, 'vite.config.js');
const originals = 'custom/nodeuo-originals';
const library = join(root, 'public', originals);
const npc = 'custom/npc-dialog';
const artwork = 'custom/ui/arcane-academy.webp';
const out = join(root, 'dist');
const options = { root, configFile, logLevel: 'error' };
let server;
try {
  await copyFile(join(client, 'vite.config.js'), configFile);
  await mkdir(join(root, 'scripts'));
  await copyFile(join(client, 'scripts/originals-index-http.mjs'), join(root, 'scripts/originals-index-http.mjs'));
  await copyFile(join(client, 'package.json'), join(root, 'package.json'));
  const ktx = join(root, 'node_modules/pixi.js/transcoders/ktx');
  await mkdir(ktx, { recursive: true });
  for (const ext of ['wasm', 'js']) await writeFile(join(ktx, 'libktx.' + ext), 'fixture');
  await writeFile(join(root, 'index.html'), '<title>Originals installation test</title>');
  await mkdir(dirname(join(root, 'public', artwork)), { recursive: true });
  await writeFile(join(root, 'public', artwork), 'shared');
  await mkdir(join(root, 'public', npc), { recursive: true });
  for (const ext of ['webp', 'png']) await writeFile(join(root, 'public', npc, 'sample.' + ext), ext);
  server = await createServer({ ...options, server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false },
    optimizeDeps: { noDiscovery: true } });
  await server.listen();
  const base = server.resolvedUrls.local[0];
  const head = () => fetch(base + originals + '/index.json', { method: 'HEAD' });
  assert.equal((await head()).status, 204);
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
  await build(options);
  assert.equal(await readFile(join(out, artwork), 'utf8'), 'shared');
  assert.equal(existsSync(join(out, originals, '.sources')), false);
  assert.equal(existsSync(join(out, npc, 'sample.png')), false);
  assert.equal(await readFile(join(out, originals, 'art/tile.png'), 'utf8'), 'art');

  await rename(library, join(root, 'uninstalled'));
  assert.equal((await head()).status, 204);
  await server.close();
  server = null;
  await build(options);
  assert.equal(await readFile(join(out, artwork), 'utf8'), 'shared');
  assert.equal(existsSync(join(out, originals, 'index.json')), false);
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
