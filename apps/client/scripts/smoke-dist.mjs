import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { verifyClassicPoseFiles } from '../../../packages/extractor/classic-poses.js';

const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, '..', 'dist');
const indexPath = join(dist, 'index.html');
const COMPRESS_EXT = /\.(?:html|css|js|mjs|json|svg|wasm|txt)$/i;

function fail(message) {
  console.error(`[smoke:dist] ${message}`);
  process.exitCode = 1;
}

function requireFile(path, label) {
  if (!existsSync(path)) {
    fail(`missing ${label}: ${path}`);
    return false;
  }
  const size = statSync(path).size;
  if (size <= 0) {
    fail(`empty ${label}: ${path}`);
    return false;
  }
  return true;
}

function verifyCompression(full, label) {
  const original = readFileSync(full);
  for (const [suffix, decompress] of [['br', brotliDecompressSync], ['gz', gunzipSync]]) {
    const encoded = `${full}.${suffix}`;
    if (!requireFile(encoded, `${suffix} asset ${label}`)) continue;
    try {
      const decoded = decompress(readFileSync(encoded), { maxOutputLength: original.length + 1 });
      if (!decoded.equals(original)) fail(`stale compressed asset ${label}.${suffix}`);
    } catch (error) { fail(`invalid compressed asset ${label}.${suffix}: ${error.message}`); }
  }
}

if (requireFile(indexPath, 'index.html')) {
  const html = readFileSync(indexPath, 'utf8');
  const marker = join(here, '..', 'public/assets/classic-poses/current.json');
  if (existsSync(marker)) {
    const poses = JSON.parse(readFileSync(marker, 'utf8'));
    if (!html.includes(`name="nodeuo-classic-poses" content="${poses.sha256}:${poses.bytes}"`))
      fail('index.html does not reference the published Classic pose index');
    if (!await verifyClassicPoseFiles(join(dist, 'assets/classic-poses'), poses))
      fail('Classic pose files in dist are missing or inconsistent with the extraction');
  }
  const assetRefs = [...html.matchAll(/(?:src|href)="\/assets\/([^"#?]+)(?:[?#][^"]*)?"/g)]
    .map((m) => m[1]);
  const uniqueRefs = [...new Set(assetRefs)];

  if (!uniqueRefs.some((name) => /^index-.*\.js$/.test(name))) {
    fail('index.html does not reference a hashed index module');
  }
  if (!uniqueRefs.some((name) => /^pixi-.*\.js$/.test(name))) {
    fail('index.html does not preload the Pixi vendor chunk');
  }

  for (const name of uniqueRefs) {
    const full = join(dist, 'assets', name);
    if (!requireFile(full, `asset ${name}`)) continue;
    if (COMPRESS_EXT.test(name) && statSync(full).size >= 1024) {
      verifyCompression(full, name);
    }
  }
}

for (const name of ['hues.json', 'tiledata.json']) {
  const full = join(dist, 'assets', name);
  if (!requireFile(full, name)) continue;
  if (statSync(full).size >= 1024) {
    verifyCompression(full, name);
  }
}

const bundleManifest = join(dist, '.nodeuo-bundle-files.json');
const publicManifest = join(dist, '.nodeuo-public-assets.json');
if (requireFile(bundleManifest, 'bundle manifest') && requireFile(publicManifest, 'public manifest')) {
  const activeBundles = new Set(JSON.parse(readFileSync(bundleManifest, 'utf8')).files);
  const publicFiles = JSON.parse(readFileSync(publicManifest, 'utf8')).files;
  for (const file of activeBundles) requireFile(join(dist, file), `manifest bundle ${file}`);
  for (const entry of readdirSync(join(dist, 'assets'), { withFileTypes: true })) {
    if (!entry.isFile() || !/^.+-[\w-]{6,}\.(?:js|css)$/.test(entry.name)) continue;
    const relative = `assets/${entry.name}`;
    if (!activeBundles.has(relative) && !publicFiles[relative]) fail(`obsolete bundle in release: ${relative}`);
  }
}

if (process.exitCode) process.exit();
console.log('[smoke:dist] ok');
