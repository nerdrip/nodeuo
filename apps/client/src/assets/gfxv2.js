import { Texture, ImageSource } from 'pixi.js';
import { LAND_COUNT } from '../shared/tiledata.js';
import { fetchJson, fetchJsonVerified } from './asset-fetch.js';
import { ORIGINALS_ROOT, ORIGINALS_FORMAT, ORIGINALS_SHARD_FORMAT, ORIGINALS_FILE,
  isOriginalsRecordMap, originalArtShardKey, restBucket, validOriginalArtShardPath } from './original-art-index.js';
import { originalCreatureDefinitionKey, parseOriginalEquipmentAnimation } from './originals-creature-animations.js';
import { originalCreatureMap, validCreatureCatalog } from './originals-creature-stream.js';
import { rememberOriginalPng } from './originals-texture-cache.js';
import { overlapTentBitmap, tentOverlap } from './originals-tent-edges.js';
export { disposeGfxV2Texture, trackGfxV2Texture, trimOriginalTextures } from './originals-texture-cache.js';

const STORAGE_KEY = 'uo.graphicsVersion';
const ORIGINALS_SUPPORT = 'nodeuo-originals-support';
const NATIVE_MOBILE_FILE = /^(?:nodeuo-originals-support|gfxv2)\/(original\/mobiles\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.png)$/i;
const GFX_IMAGE_REQUEST_TIMEOUT_MS = 6000;
const GFX_BACKGROUND_RETRY_TIMEOUT_MS = 18000;
const GFX_PARALLEL_IMAGE_REQUESTS = 6;
const GFX_FOREGROUND_BURST = 4;
const GFX_RETRY_DELAY_MS = 5000;

export class GfxV2TransportTimeoutError extends Error {
  constructor(file, cause) {
    super(`Sprite image request timed out: ${file}`, { cause });
    this.name = 'GfxV2TransportTimeoutError';
  }
}

export function deferGfxRetry(manager, key) {
  manager._gfxV2RetryAt ??= new Map();
  manager._gfxV2RetryAt.set(key, Date.now() + GFX_RETRY_DELAY_MS);
  if (manager._gfxV2RetryAt.size > 256) manager._gfxV2RetryAt.delete(manager._gfxV2RetryAt.keys().next().value);
}

export function usesGfxV2(version) { return version === 'originals'; }

export function graphicsVersion() {
  try {
    const query = new URL(globalThis.location?.href ?? 'http://localhost').searchParams.get('graphicsVersion');
    const saved = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (saved === 'gfxv2') saveGraphicsVersion('classic');
    const version = query ?? saved;
    return usesGfxV2(version) ? version : 'classic';
  } catch { return 'classic'; }
}
export function saveGraphicsVersion(version) {
  try { globalThis.localStorage?.setItem(STORAGE_KEY, usesGfxV2(version) ? version : 'classic'); } catch { /* Storage unavailable. */ }
}
async function fetchCatalog(path, accepts, cache = 'no-cache') {
  try {
    const response = await fetch(path, { cache });
    if (!response.ok || !response.headers.get('content-type')?.includes('json')) return null;
    const index = await response.json();
    return accepts(index) ? index : null;
  } catch { return null; }
}

export async function gfxV2Catalog() {
  const support = await fetchCatalog(`/assets/${ORIGINALS_SUPPORT}/index.json`, () => true);
  if (support != null) {
    // An explicitly incomplete publication must stay unavailable.
    return support.schemaVersion === 1 && support.format === 'nodeuo.gfxv2' && support.complete === true
      ? support : null;
  }
  // A standalone Originals folder uses the geometry of the standard UO
  // extraction. The manifest keys are derived locally, never fetched as PNGs.
  const atlas = await fetchCatalog('/assets/mobiles-atlas-index.json', index =>
    index?.format === 'nodeuo.mobile-atlas-shards' && index.schemaVersion >= 4
    && Number.isInteger(index.shardSize) && index.shardSize > 0
    && Object.keys(index.shards ?? {}).length > 0 && Object.keys(index.pages ?? {}).length > 0);
  return atlas && { scale: 4, useClassicAtlas: true, finishedAt: `atlas-${atlas.revision ?? 'local'}` };
}

function validArtIndex(index) {
  if (index?.format !== ORIGINALS_FORMAT || ![1, 2].includes(index.schemaVersion)) return false;
  const records = index.schemaVersion === 1 ? index.replacements : index.shards;
  return isOriginalsRecordMap(records) && Object.keys(records).length > 0;
}

export async function originalArtCatalog(sourceBytes) {
  if (globalThis.crypto?.subtle && globalThis.document?.querySelector?.('meta[name="nodeuo-originals"][content="creatures-v1"]')) {
    const compact = await fetchCatalog(`${ORIGINALS_ROOT}runtime/catalog.json`, index =>
      validArtIndex(index) && validCreatureCatalog(index, sourceBytes));
    if (compact) return compact;
  }
  return fetchCatalog(`${ORIGINALS_ROOT}index.json`, validArtIndex);
}

export async function initializeGfxV2(manager, kinds = ['land', 'static', 'gump', 'texmap']) {
  if (!usesGfxV2(manager.graphicsVersion)) return null;
  manager._gfxV2IndexPromise ??= gfxV2Catalog();
  const index = await manager._gfxV2IndexPromise;
  if (index?.scale === 4) {
    manager._originalArtPromise ??= originalArtCatalog();
    manager._originalArt = await manager._originalArtPromise;
  }
  if (index?.scale !== 4 || !manager._originalArt) {
    manager.graphicsVersion = 'classic';
    saveGraphicsVersion('classic');
    return null;
  }
  if (manager._animationCatalog !== manager._originalArt) {
    manager._animationCatalog = manager._originalArt;
    manager._originalCreatureAnimations = originalCreatureMap(manager._originalArt);
    const byDefinition = new Map();
    for (const [body, { variantOf }] of manager._originalCreatureAnimations) {
      if (!variantOf) continue;
      const key = originalCreatureDefinitionKey(variantOf.body, variantOf.definitionId);
      byDefinition.set(key, byDefinition.has(key) ? null : body);
    }
    manager._originalCreatureDefinitions = byDefinition;
    manager._originalEquipmentAnimations = new Map(Object.entries(manager._originalArt.equipmentAnimations ?? {})
      .map(([id, value]) => [Number(id), parseOriginalEquipmentAnimation(Number(id), value)])
      .filter(([, value]) => value));
  }
  manager._gfxV2Revision = index.finishedAt ?? index.startedAt ?? '';
  const nativeTiles = index.useClassicAtlas === true;
  // Hot reloading a static override must keep mobile lookups on the
  // rebuilt atlas, even when legacy support data supplies tile geometry.
  manager._originalsFromClassic = nativeTiles || manager.mobilesAtlas?.animationLayout === 2;
  manager._gfxV2KindLoads ??= new Map();
  await Promise.all(kinds.map(async (kind) => {
    let manifest = manager[`${kind}Atlas`];
    if (!nativeTiles) {
      if (!manager._gfxV2KindLoads.has(kind)) manager._gfxV2KindLoads.set(kind,
        fetchJson(`/assets/${index.metadata[kind]}?v=${encodeURIComponent(manager._gfxV2Revision)}`));
      manifest = await manager._gfxV2KindLoads.get(kind);
    }
    if (!manifest?.tiles) return;
    // Maps, multis and network items supply local static IDs. An extracted
    // key k >= LAND_COUNT belongs to local ID k - LAND_COUNT, even when k
    // is also a valid local ID. Keep any low keys from older compact packs.
    const overrides = manager._assetOverrides[kind];
    for (const [key, tile] of Object.entries(manifest.tiles)) {
      const sourceId = Number(key);
      const id = kind === 'static' && sourceId >= LAND_COUNT ? sourceId - LAND_COUNT : sourceId;
      if (kind === 'static' && sourceId < LAND_COUNT && Object.hasOwn(manifest.tiles, sourceId + LAND_COUNT)) continue;
      // Explicit shard custom art keeps precedence over Originals.
      if (overrides.has(id) && !overrides.get(id).gfxV2) continue;
      const file = nativeTiles
        ? `gfxv2/ai4x/hd/${kind}/${sourceId.toString(16).padStart(4, '0')}.png` : tile.file;
      overrides.set(id, { file, width: tile.w || manifest.tileW, height: tile.h || manifest.tileH,
        scale: nativeTiles ? 4 : tile.scale, gfxV2: true, sampling: 'linear', metadata: {} });
    }
  }));
  return index;
}

async function findShardReplacement(key, file, path, cache, pending, verified = null) {
  if (cache.has(path)) {
    const shard = cache.get(path); cache.delete(path); cache.set(path, shard);
    return shard?.replacements?.[file];
  }
  if (!pending.has(path)) {
    const valid = shard => shard?.schemaVersion === 1 && shard.format === ORIGINALS_SHARD_FORMAT
      && shard.key === key && isOriginalsRecordMap(shard.replacements);
    const load = verified
      ? fetchJsonVerified(path, verified).then(data => valid(data) ? data : null).catch(() => null)
      : fetchCatalog(path, valid, 'force-cache');
    const request = load.then(shard => {
      cache.set(path, shard);
      while (cache.size > 32) cache.delete(cache.keys().next().value);
      return shard;
    }).finally(() => pending.delete(path));
    pending.set(path, request);
  }
  const shard = await pending.get(path);
  return shard?.replacements?.[file];
}

export async function originalArtReplacement(manager, file, action) {
  const index = manager._originalArt;
  if (index?.schemaVersion !== 2) return index?.replacements?.[file];
  const key = originalArtShardKey(file), path = index.shards?.[key]?.file;
  if (!key || !validOriginalArtShardPath(path, key)) return null;
  const cache = manager._originalArtShards ??= new Map();
  const pending = manager._originalArtShardLoads ??= new Map();
  if ((action === 4 || action === 25) && index.mobileRestShards && key.startsWith('mobiles/')) {
    // A successful ordinary manifest already contains all its idle poses.
    // A cached transport failure must not mask a valid compact copy.
    if (pending.has(path)) await pending.get(path);
    if (cache.get(path)) return findShardReplacement(key, file, path, cache, pending);
    const bucket = restBucket(key);
    const row = index.mobileRestShards[bucket];
    if (Number.isSafeInteger(row?.bytes) && row.bytes > 0 && row.bytes <= 8 * 1024 * 1024
        && /^[a-f0-9]{64}$/.test(row.sha256)
        && row.file === `${ORIGINALS_ROOT}runtime/rest-${bucket}-${row.sha256}.json`) {
      const entry = await findShardReplacement('rest/' + bucket, file, row.file, cache, pending, row);
      if (entry) return entry;
    }
  }
  return findShardReplacement(key, file, path, cache, pending);
}

export function canPrepareGfxV2Image(manager) {
  const queue = manager._gfxV2Transport;
  return !queue || (queue.active <= GFX_PARALLEL_IMAGE_REQUESTS - 2
    && !queue.foreground.length && !queue.background.length);
}

async function takeImageRequestSlot(manager, foreground) {
  const queue = manager._gfxV2Transport ??= { active: 0, foreground: [], background: [], foregroundCount: 0 };
  if (queue.active < GFX_PARALLEL_IMAGE_REQUESTS) {
    queue.active++;
  } else {
    await new Promise(resolve => (foreground ? queue.foreground : queue.background).push(resolve));
  }
  return () => {
    const next = queue.foreground.length && (!queue.background.length || queue.foregroundCount < GFX_FOREGROUND_BURST)
      ? queue.foreground : queue.background;
    queue.foregroundCount = next === queue.foreground ? queue.foregroundCount + 1 : 0;
    const resume = next.shift();
    if (resume) resume();
    else queue.active--;
  };
}

async function fetchGfxImage(manager, file, foreground, reload = false) {
  // The timeout is for transport. A sprite waiting behind the current terrain
  // requests has no socket yet and must not time out before it is sent.
  const release = await takeImageRequestSlot(manager, foreground);
  manager.gfxV2Stats.requests++;
  const path = file.startsWith('/custom/') ? file : `/assets/${file}`;
  const url = `${path}${path.includes('?') ? '&' : '?'}v=${encodeURIComponent(manager._gfxV2Revision ?? '')}`;
  const controller = new AbortController();
  const timeout = reload && !foreground ? GFX_BACKGROUND_RETRY_TIMEOUT_MS : GFX_IMAGE_REQUEST_TIMEOUT_MS;
  const deadline = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(url, { signal: controller.signal, ...(reload ? { cache: 'reload' } : {}) });
    if (!response.ok) throw new Error(`Sprite image ${response.status}: ${file}`);
    if (!response.headers.get('content-type')?.startsWith('image/'))
      throw new Error(`Sprite image missing or invalid content type: ${file}`);
    return await response.blob();
  } catch (error) {
    if (controller.signal.aborted) throw new GfxV2TransportTimeoutError(file, error);
    throw error;
  } finally {
    clearTimeout(deadline);
    release();
  }
}

async function requestGfxImage(manager, file, foreground) {
  const attempts = foreground ? 2 : 3;
  for (let attempt = 1; ; attempt++) {
    try {
      return await fetchGfxImage(manager, file, foreground, attempt > 1);
    } catch (error) {
      if (!(error instanceof GfxV2TransportTimeoutError) || attempt === attempts) throw error;
    }
  }
}

async function decodeGfxV2Bitmap(manager, file, scale, width, height, foreground, key) {
  const pending = manager._gfxV2ImageLoads ??= new Map();
  const local = key && manager._originalPngs?.get(key);
  if (!local && !pending.has(file)) {
    const request = requestGfxImage(manager, file, foreground).finally(() => pending.delete(file));
    pending.set(file, request);
  }
  const blob = local || await pending.get(file);
  const bitmap = await globalThis.createImageBitmap(blob, { premultiplyAlpha: 'premultiply' });
  if (bitmap.width !== width * scale || bitmap.height !== height * scale) {
    bitmap.close(); throw new Error(`Sprite dimensions do not match metadata: ${file}`);
  }
  if (local) manager.gfxV2Stats.restored = (manager.gfxV2Stats.restored ?? 0) + 1;
  rememberOriginalPng(manager, key, blob, bitmap.width * bitmap.height * 4);
  return bitmap;
}

// Adjacent world IDs and repeated animation poses can name the same PNG.
// Share only content-addressed art, keeping dye, placement and sprite
// lifetimes on individual wrappers. Reserve a reference before awaiting
// so a cache eviction cannot close a source about to be used.
const WORLD_PNG = /^\/custom\/nodeuo-originals\/art\/(?:lands|texmaps|statics)\/[a-f0-9]{2,6}\/[a-f0-9]{64}\.png$/;
const ANIMATION_PNG = /^\/custom\/nodeuo-originals\/art\/(?:mobs|mobiles)\/(?:[a-z0-9_-]+\/)+[a-f0-9]{64}\.png$/;
function acquireImage(manager, file, scale, width, height, foreground, tentBand) {
  const shared = foreground ? ANIMATION_PNG.test(file) : WORLD_PNG.test(file);
  const images = shared ? (manager._originalWorldImages ??= new Map()) : null;
  const key = shared ? `${tentBand ? 'tent-' + tentBand.join('-') + ':' : ''}${scale}:${width}:${height}:${file}` : null;
  const previous = images?.get(key);
  if (previous) {
    previous.refs++;
    manager.gfxV2Stats.shared = (manager.gfxV2Stats.shared ?? 0) + 1;
    return previous.ready ?? Promise.resolve(previous);
  }
  const image = { refs: 1, key };
  image.ready = decodeGfxV2Bitmap(manager, file, scale, width, height, foreground, key).then(bitmap => {
    try {
      if (tentBand) bitmap = overlapTentBitmap(bitmap, tentBand);
      image.source = new ImageSource({ resource: bitmap, resolution: scale, scaleMode: 'linear',
        alphaMode: 'premultiplied-alpha', autoGenerateMipmaps: false });
    } catch (error) {
      bitmap.close?.();
      throw error;
    }
    image.ready = null;
    image.bytes = bitmap.width * bitmap.height * 4;
    const stats = manager.gfxV2Stats;
    stats.decoded++;
    stats.liveBytes += image.bytes;
    stats.peakBytes = Math.max(stats.peakBytes, stats.liveBytes);
    return image;
  }).catch(error => {
    images?.delete(key);
    throw error;
  });
  images?.set(key, image);
  return image.ready;
}

export async function loadGfxV2Texture(manager, file, { scale = 4, width, height, mobile = false, originalFile, atlasFallback = false, dyeMode, action } = {}) {
  if (!usesGfxV2(manager.graphicsVersion)) return null;
  const foreground = mobile || /(?:^|\/)gumps?\//.test(file);
  let image;
  let mobileGeometry;
  if (ORIGINALS_FILE.test(file)) {
    image = await acquireImage(manager, file, scale, width, height, foreground);
  } else {
    // Older serialized frame metadata can still carry the previous native path.
    const nativeFallback = mobile ? NATIVE_MOBILE_FILE.exec(originalFile)?.[1] : null;
    const original = await originalArtReplacement(manager, file, action);
    const hasMobileGeometry = mobile && Number.isSafeInteger(original?.cx) && Number.isSafeInteger(original?.cy)
      && Number.isSafeInteger(original.w) && original.w > 0 && Number.isSafeInteger(original.h) && original.h > 0;
    if (original?.scale === scale && ORIGINALS_FILE.test(original.file)
      && (hasMobileGeometry || (original.w === width && original.h === height))) {
      const tentBand = !mobile && tentOverlap(file, scale, width, height);
      image = await acquireImage(manager, original.file, scale, original.w, original.h, foreground, tentBand).catch(error => {
        // Keep timeout recovery on the caller's retry path.
        if ((!nativeFallback && !atlasFallback) || error instanceof GfxV2TransportTimeoutError) throw error;
        return null;
      });
      if (image) {
        file = original.file;
        dyeMode = original.dyeMode;
        if (hasMobileGeometry) mobileGeometry = { w: original.w, h: original.h, cx: original.cx, cy: original.cy };
      }
    }
    if (!image && nativeFallback && !atlasFallback) {
      file = `${ORIGINALS_SUPPORT}/${nativeFallback}`;
      scale = 1;
      image = await acquireImage(manager, file, scale, width, height, foreground);
    }
  }
  if (!image) return null;
  const texture = new Texture({ source: image.source });
  texture._uoGfxV2 = true;
  texture._uoGfxV2Image = image;
  texture._uoGfxV2Bytes = image.bytes;
  texture._uoGfxV2File = file;
  if (dyeMode === 'skin' || dyeMode === 'partial' || dyeMode === 'full') texture._uoDyeMode = dyeMode;
  if (mobileGeometry) texture._uoOriginalMobileGeometry = mobileGeometry;
  manager.gfxV2Stats.liveTextures++;
  return texture;
}
