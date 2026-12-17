import { CompressedSource, Rectangle, Texture } from 'pixi.js';
import { packAtlasBlocks } from './atlas-blocks.js';

// A cached frame keeps its atlas alive even when nothing is displaying it.
// Only evict a complete group of frames. A missing owner may still be held
// by a sprite awaiting deferred disposal after its LRU entry disappeared.
function idleFrames(manager, page, cache, cutoff) {
  const refs = manager._atlasPageUseCounts.get(page.key) ?? 0;
  const frames = [];
  if (!refs) return frames;
  for (const [id, value] of cache) {
    const texture = value.texture ?? value;
    if (texture._uoAtlasPageKey !== page.key) continue;
    if (texture._uoLiveSpriteRefs > 0 || texture._uoAtlasReleasedAt > cutoff
      || texture.source !== manager._atlasPages.get(page.key).source) return null;
    frames.push([id, value]);
  }
  return frames.length === refs ? frames : null;
}

// A waterfall or a single rare tree can be the only tile used on a whole
// page. Keep those exact blocks under a separate key so a lookup for an
// unseen ID still fetches a complete atlas with the original coordinates.
function compactPage(manager, page, entries, time) {
  const key = page.key + ':compact';
  if (!entries.length || page.compact || page.kind === 'mobiles' || manager._atlasPages.has(key)) return null;
  const original = manager._atlasPages.get(page.key).source;
  const packed = packAtlasBlocks(original, entries.map(([, tex]) => tex.frame));
  if (!packed) return null;
  const { source } = registerCompactAtlas(manager, page, key, original, packed, time);
  return entries.map(([, tex], i) => {
    const f = packed.frames[i];
    const replacement = new Texture({ source, frame: new Rectangle(f.x, f.y, f.width, f.height) });
    // DOM previews read the full, unmodified companion PNG.
    replacement._uoAtlasOriginalFrame = tex.frame.clone();
    replacement._uoAtlasPageUrl = tex._uoAtlasPageUrl;
    replacement._uoAtlasPageKind = page.kind;
    return manager._registerSubTexture(replacement, key);
  });
}

export function registerCompactAtlas(manager, page, key, original, { width, height, data }, time = Date.now()) {
  const source = new CompressedSource({
    width, height, format: original.format, resource: [data],
    alphaMode: original.alphaMode, scaleMode: original.scaleMode,
  });
  const atlas = new Texture({ source });
  atlas._uoAtlasPageKey = key;
  manager._atlasPages.set(key, atlas);
  manager._atlasPageBytes.set(key, width * height * 4);
  manager._atlasPageTelemetry.set(key, {
    key, kind: page.kind, page: page.page, compact: true, format: page.format,
    decodedBytes: width * height * 4, loads: 0, transferredBytes: 0, loadMs: 0,
    loadedAt: time, lastUsedAt: time, touches: 0,
  });
  return atlas;
}

// A scene's visible set can exceed the low-memory target on its own.
// Preserve the grace period even then to avoid constantly reloading the
// same nearby pages. Previously reloaded pages get the longest reprieve.
function idleWindow(page, refs) {
  if (!refs) return 3000;
  if (page.compact) return 60_000;
  if (page.loads > 1) return 45_000;
  if (refs > 16) return 15_000;
  return refs > 4 ? 10_000 : 6000;
}

export function trimClassicAtlases(manager, now = performance.now(), inactive = false) {
  const target = manager.runtimeProfile?.classicAtlasBytes;
  if (!target || !manager._atlasPages.size || (!inactive && now < manager._nextAtlasTrim)) return;
  manager._nextAtlasTrim = now + 1000;
  const time = Date.now();
  const caches = {
    land: manager._landTextures, static: manager._staticTextures,
    texmap: manager._texmapTextures, mobiles: manager._mobileTextures,
  };
  const bytes = manager._atlasBytesTotal();
  const overCount = manager._atlasPages.size > manager.runtimeProfile.atlasPages;
  const candidates = [];
  for (const key of manager._atlasPages.keys()) {
    const page = manager._atlasPageTelemetry.get(key);
    if (!page || !caches[page.kind] || manager._atlasPageLoads.has(key) || manager._atlasPageUnloads.has(key)) continue;
    const refs = manager._atlasPageUseCounts.get(key) ?? 0;
    const unused = !refs;
    // A town can leave many small outfits below the byte target. Let the
    // page limit retire idle strips as well, without evicting live frames.
    const excessStrip = overCount && page.compact && page.kind === 'mobiles';
    if (!unused && !inactive && !excessStrip && bytes <= target) continue;
    const cutoff = time - (inactive ? 500 : idleWindow(page, refs));
    if (Math.max(page.loadedAt, page.lastUsedAt) > cutoff) continue;
    candidates.push({ page, cutoff, priority: unused ? 0 : page.compact ? 3 : refs <= 16 ? 1 : 2 });
  }
  // Empty warmups first, then sparse pages in order of last use. Gump
  // controls can hold derived frames and are outside this policy.
  candidates.sort((a, b) => a.priority - b.priority || a.page.lastUsedAt - b.page.lastUsedAt);
  for (const { page, cutoff } of candidates) {
    const cache = caches[page.kind];
    const frames = idleFrames(manager, page, cache, cutoff);
    if (!frames) continue;
    const compact = !inactive && compactPage(manager, page, frames, time);
    for (let i = 0; i < frames.length; i++) {
      const [id, value] = frames[i];
      if (compact) cache.set(id, compact[i]);
      else {
        cache.delete(id);
        manager.resourceTelemetry.note(manager._cacheKind(cache), 'evict');
      }
      manager._releaseCachedTexture(value);
    }
    manager._unloadAtlasPage(page.key);
    if (!inactive) {
      manager._nextAtlasTrim = now + 150;
      break;
    }
  }
}
