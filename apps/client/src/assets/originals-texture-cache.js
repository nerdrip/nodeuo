// One decoded image can back several independently positioned or dyed
// textures. Count and retire its pixels once, never one copy per wrapper.
const MIB = 1024 ** 2;
const LOCAL_GRACE_MS = 3000;
const NETWORK_GRACE_MS = 60_000;
const MAX_IMAGES_PER_PASS = 24;
const MAX_PNGS = 2048;

export function rememberOriginalPng(manager, key, blob, decodedBytes) {
  const budget = manager.runtimeProfile?.originalsPngBytes;
  // A 44×44 tile at 4× is only 121 KiB decoded. Keeping its small PNG
  // avoids a burst of separate network requests on a return to town.
  if (!key || !budget || decodedBytes < 32 * 1024 || !(blob.size > 0)
    || blob.size > decodedBytes / 3 || blob.size > budget) return;
  const cache = manager._originalPngs ??= new Map();
  const stats = manager.gfxV2Stats;
  if (cache.has(key)) {
    stats.pngBytes -= cache.get(key).size;
    cache.delete(key);
  }
  cache.set(key, blob);
  stats.pngBytes = (stats.pngBytes ?? 0) + blob.size;
  while (stats.pngBytes > budget || cache.size > MAX_PNGS) {
    const oldest = cache.keys().next().value;
    stats.pngBytes -= cache.get(oldest).size;
    cache.delete(oldest);
  }
}

export function disposeGfxV2Texture(manager, texture) {
  if (!texture?._uoGfxV2 || texture.destroyed) return;
  const image = texture._uoGfxV2Image;
  image?.textures?.delete(texture);
  const last = !image || --image.refs === 0;
  const resource = texture.source?.resource;
  texture._uoGfxV2Image = null;
  texture.destroy(last);
  if (last) {
    if (image?.key) manager._originalWorldImages.delete(image.key);
    resource?.close?.();
    manager.gfxV2Stats.liveBytes -= texture._uoGfxV2Bytes;
  }
  manager.gfxV2Stats.liveTextures--;
  manager._gfxV2Owners?.delete(texture);
}

function evict(manager, texture) {
  const { cache, key } = manager._gfxV2Owners.get(texture);
  const value = cache.get(key);
  if ((value?.texture ?? value) === texture) cache.delete(key);
  disposeGfxV2Texture(manager, texture);
  manager.gfxV2Stats.evicted = (manager.gfxV2Stats.evicted ?? 0) + 1;
}

export function trackGfxV2Texture(manager, texture, cache, key) {
  if (!texture?._uoGfxV2) return;
  manager._gfxV2Owners ??= new Map();
  manager._gfxV2Owners.set(texture, { cache, key });
  const image = texture._uoGfxV2Image;
  if (image?.key) {
    (image.textures ??= new Set()).add(texture);
    image.usedAt = performance.now();
  }
  // Keep the existing safety limit for all art, including legacy packs.
  const limit = manager.runtimeProfile?.atlasBytes ?? 768 * MIB;
  if (manager.gfxV2Stats.liveBytes <= limit) return;
  for (const candidate of manager._gfxV2Owners.keys()) {
    if (manager.gfxV2Stats.liveBytes <= limit) break;
    if (candidate === texture || candidate._uoLiveSpriteRefs > 0) continue;
    evict(manager, candidate);
  }
}

function available(image) {
  // refs also counts in-flight acquisitions that have not yet published
  // their wrapper to a cache. Leave those, and every live sprite, intact.
  if (image.refs !== image.textures?.size) return false;
  for (const texture of image.textures) if (texture._uoLiveSpriteRefs > 0) return false;
  return true;
}

// Keep the nearby working set even when it exceeds the travel target.
// Prefer large cold images with a local PNG over a network round trip.
export function trimOriginalTextures(manager, now, inactive = false) {
  const stats = manager.gfxV2Stats;
  const budget = manager.runtimeProfile?.originalsBytes;
  if (inactive) {
    manager._originalPngs?.clear();
    stats.pngBytes = 0;
  }
  if (!budget || !manager._originalWorldImages?.size) return;
  const target = (inactive ? budget / 2 : budget) - (stats.pngBytes ?? 0);
  if (stats.liveBytes <= target || (!inactive && now < manager._nextOriginalTrim)) return;
  const cutoff = now - (inactive ? 0 : LOCAL_GRACE_MS);
  // Under sustained pressure allow a shorter grace period even for images
  // that need another request. A quick turn back should still be free.
  const remoteCutoff = now - (stats.liveBytes > target + budget / 4 ? 12_000 : NETWORK_GRACE_MS);
  const pngs = manager._originalPngs;
  const local = [], remote = [];
  for (const image of manager._originalWorldImages.values()) {
    if (!(image.usedAt <= cutoff) || !available(image)) continue;
    if (pngs?.has(image.key)) local.push(image);
    else if (inactive || image.usedAt <= remoteCutoff) remote.push(image);
  }
  let count = 0;
  for (const candidates of [local, remote]) {
    if (stats.liveBytes <= target || (!inactive && count >= MAX_IMAGES_PER_PASS)) break;
    candidates.sort((a, b) => b.bytes - a.bytes || a.usedAt - b.usedAt);
    for (const image of candidates) {
      if (stats.liveBytes <= target || (!inactive && count >= MAX_IMAGES_PER_PASS)) break;
      for (const texture of image.textures) evict(manager, texture);
      count++;
    }
  }
  manager._nextOriginalTrim = now + (count === MAX_IMAGES_PER_PASS ? 150 : 1000);
}
