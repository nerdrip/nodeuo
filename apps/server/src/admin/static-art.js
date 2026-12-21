import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from './safe-sharp.js';
import { staticArtEntry } from '../../../client/src/shared/tiledata.js';

const ASSETS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../client/public/assets');
let manifest = null;
const cache = new Map();
const CACHE_LIMIT = 256;

function customStatic(local) {
  try {
    const manifestFile = path.join(ASSETS, 'asset-overrides.json');
    const value = JSON.parse(fs.readFileSync(manifestFile, 'utf8'))?.static?.[String(local)];
    const relative = typeof value === 'string' ? value : value?.file;
    if (!relative || relative.includes('..')) return null;
    const file = path.resolve(ASSETS, relative);
    if (!file.startsWith(`${ASSETS}${path.sep}`) || !fs.existsSync(file)) return null;
    return { file, value, mtime: Math.trunc(fs.statSync(file).mtimeMs) };
  } catch { return null; }
}

function data() {
  manifest ??= JSON.parse(fs.readFileSync(path.join(ASSETS, 'static-atlas.json'), 'utf8'));
  return manifest;
}

/** Extract one LOCAL static-art tile (0..0xffff) from the browser atlas. */
export async function staticArtPng(itemId, { maxWidth = 160, maxHeight = 160, original = false } = {}) {
  const local = Number(itemId) & 0xffff;
  const custom = customStatic(local);
  const key = `${local}:${original ? 'full' : maxWidth + 'x' + maxHeight}:${custom?.mtime ?? 'native'}`;
  if (cache.has(key)) return cache.get(key);
  let image;
  if (custom) {
    image = sharp(custom.file);
  } else {
    const tile = staticArtEntry(data(), local);
    if (!tile || tile.w < 1 || tile.h < 1) return null;
    const page = path.join(ASSETS, `static-atlas-${String(tile.page).padStart(3, '0')}.png`);
    if (!fs.existsSync(page)) return null;
    image = sharp(page).extract({ left: tile.u, top: tile.v, width: tile.w, height: tile.h });
  }
  if (!original) image.resize({ width: maxWidth, height: maxHeight, fit: 'inside', withoutEnlargement: true });
  const promise = image.png().toBuffer();
  cache.set(key, promise);
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
  try { return await promise; }
  catch (error) { cache.delete(key); throw error; }
}

export function staticArtStatus(itemId) {
  const local = Number(itemId) & 0xffff;
  const custom = customStatic(local);
  if (custom) return { ok: true, itemId: local, source: 'custom', ...(typeof custom.value === 'object' ? custom.value : {}) };
  const tile = staticArtEntry(data(), local);
  return tile ? { ok: true, itemId: local, ...tile } : { ok: false, itemId: local };
}
