import { Rectangle, Texture } from 'pixi.js';
import { deferGfxRetry, disposeGfxV2Texture, loadGfxV2Texture, trackGfxV2Texture } from './gfxv2.js';
import { ORIGINALS_FILE, ORIGINALS_ROOT } from './original-art-index.js';

const CHARACTER_ROOT = ORIGINALS_ROOT + 'art/characters/';
const MAX_EDGE = 8192;

function atlasPath(atlas) {
  const file = atlas?.file;
  if (typeof file !== 'string' || !positiveInt(atlas.scale, 8)
      || !positiveInt(atlas.w, MAX_EDGE) || !positiveInt(atlas.h, MAX_EDGE)) return null;
  const path = file.startsWith('art/') ? ORIGINALS_ROOT + file : file;
  return path.startsWith(CHARACTER_ROOT) && ORIGINALS_FILE.test(path) ? path : null;
}

function positiveInt(value, limit) {
  return Number.isInteger(value) && value > 0 && value <= limit;
}

export function validCharacterAtlas(atlas) {
  return !!atlasPath(atlas);
}

function inside(atlas, frame) {
  return Number.isInteger(frame?.x) && frame.x >= 0
    && Number.isInteger(frame.y) && frame.y >= 0
    && positiveInt(frame.w, atlas.w - frame.x) && positiveInt(frame.h, atlas.h - frame.y);
}

export function validCharacterFrame(atlas, frame) {
  return validCharacterAtlas(atlas) && inside(atlas, frame);
}

function cacheFrame(manager, image, file, key, { x, y, w, h }) {
  const scale = image.source.resolution;
  const frame = new Rectangle(x / scale, y / scale, w / scale, h / scale);
  const texture = new Texture({ source: image.source, frame });
  // Each rectangle owns one reference, like the independently positioned
  // wrappers in gfxv2. Only the last release closes the shared bitmap.
  image.refs++;
  manager.gfxV2Stats.liveTextures++;
  texture._uoGfxV2 = true;
  texture._uoGfxV2Image = image;
  texture._uoGfxV2Bytes = image.bytes;
  texture._uoGfxV2File = file;
  const cache = manager._mobileTextures;
  cache.set(key, { texture, w: frame.width, h: frame.height });
  trackGfxV2Texture(manager, texture, cache, key);
  manager._capCache(cache, manager._cacheLimit('mobile', 8192));
  return texture;
}

function requestSheet(manager, sheetKey, key, file, { w, h, scale }, frame) {
  const pending = manager._customMobileTextureLoads;
  if (pending.has(sheetKey) || manager._gfxV2RetryAt.get(sheetKey) > Date.now()) return;
  const revision = manager.mobileRevision, pack = manager._gfxV2Revision;
  const current = () => manager.graphicsVersion === 'originals'
    && revision === manager.mobileRevision && pack === manager._gfxV2Revision;
  const first = { x: frame.x, y: frame.y, w: frame.w, h: frame.h };
  const load = manager._decodePool.run(sheetKey, async () => {
    if (!current()) return;
    // Validate the PNG in physical pixels first. Dividing then multiplying
    // by a non-power-of-two scale can fail the loader's exact size check.
    const sheet = await loadGfxV2Texture(manager, file, { width: w, height: h, scale: 1, mobile: true });
    if (!sheet) throw new Error('Missing character atlas');
    try {
      if (!current()) return;
      const image = sheet._uoGfxV2Image;
      image.source.resolution = scale;
      // Character sheets are outside gfxv2's auto-shared filename patterns.
      // Register them for travel trimming and reuse while any frame survives.
      image.key = sheetKey;
      (manager._originalWorldImages ??= new Map()).set(sheetKey, image);
      cacheFrame(manager, image, file, key, first);
      manager._gfxV2RetryAt.delete(sheetKey);
    } finally {
      disposeGfxV2Texture(manager, sheet);
    }
  }, { priority: 0 }).catch(() => {
    if (!current()) return;
    manager.gfxV2Stats.failures++;
    deferGfxRetry(manager, sheetKey);
  }).finally(() => {
    if (pending.get(sheetKey) === load) pending.delete(sheetKey);
  });
  pending.set(sheetKey, load);
}

/** Synchronous draw lookup. A miss schedules one decode for the whole PNG. */
export function originalCharacterFrame(manager, atlas, frame) {
  if (manager?.graphicsVersion !== 'originals') return null;
  const file = atlasPath(atlas);
  if (!file || !inside(atlas, frame)) return null;
  // Body anchors, depth and dye vary by pose. Only the sampled pixels
  // belong in the cache key, so all those poses can share one Texture.
  const sheetKey = `character:${manager.mobileRevision}:${manager._gfxV2Revision ?? ''}:${atlas.scale}:${atlas.w}:${atlas.h}:${file}`;
  const key = `${sheetKey}:${frame.x}:${frame.y}:${frame.w}:${frame.h}`;
  const cache = manager._mobileTextures;
  const cached = cache.get(key);
  if (cached) return manager._touchCache(cache, key, cached).texture;
  const image = manager._originalWorldImages?.get(sheetKey);
  if (image) return cacheFrame(manager, image, file, key, frame);
  requestSheet(manager, sheetKey, key, file, atlas, frame);
  return null;
}
