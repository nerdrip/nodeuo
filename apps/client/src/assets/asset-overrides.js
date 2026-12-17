// Runtime application and loading of shard-authored visual overrides.

import { Assets } from 'pixi.js';
import { canPrepareGfxV2Image, deferGfxRetry, loadGfxV2Texture, trackGfxV2Texture } from './gfxv2.js';

const BASE = '/assets';

/** Install same-id PNG replacements, multi definitions and custom animations. */
export function applyAssetOverrideManifest(manager, manifest) {
  if (!manifest || typeof manifest !== 'object') return;
  // Restore extracted TileData before replacing the custom layer. Baselines
  // belong to a specific loaded collection and must never leak across reloads.
  for (const kind of ['land', 'static']) {
    const collection = manager.tiledata?.[kind === 'land' ? 'land' : 'statics'];
    if (collection && manager._assetOverrideTiledataOwner[kind] === collection) {
      for (const [id, base] of manager._assetOverrideTiledataBase[kind]) {
        if (base.exists) collection[id] = base.value;
        else delete collection[id];
      }
    }
    manager._assetOverrideTiledataBase[kind].clear();
    manager._assetOverrideTiledataOwner[kind] = null;
  }

  const multis = manager.multis?.multis;
  if (multis && manager._assetOverrideMultiOwner === multis) {
    for (const [id, base] of manager._assetOverrideMultiBase) {
      if (base.exists) multis[id] = base.value;
      else delete multis[id];
    }
  }
  manager._assetOverrideMultiBase.clear();
  manager._assetOverrideMultiOwner = null;

  const cacheByKind = {
    land: manager._landTextures,
    static: manager._staticTextures,
    gump: manager._gumpTextures,
    texmap: manager._texmapTextures,
  };
  for (const kind of ['land', 'static', 'gump', 'texmap']) {
    const target = manager._assetOverrides[kind];
    const changedIds = new Set(target.keys());
    target.clear();
    const source = manifest[kind];
    for (const [rawId, rawValue] of Object.entries(source && typeof source === 'object' ? source : {})) {
      const id = Number(rawId);
      const file = typeof rawValue === 'string' ? rawValue : rawValue?.file;
      if (!Number.isInteger(id) || id < 0 || typeof file !== 'string' || !file || file.includes('..')) continue;
      changedIds.add(id);
      target.set(id, {
        file: file.replace(/^\/+/, ''),
        width: Number(rawValue?.width) || 0,
        height: Number(rawValue?.height) || 0,
        revision: Number(rawValue?.updatedAt) || 0,
        metadata: rawValue?.metadata && typeof rawValue.metadata === 'object'
          ? { ...rawValue.metadata } : {},
      });
      if ((kind === 'land' || kind === 'static') && rawValue?.metadata && typeof rawValue.metadata === 'object') {
        const collection = manager.tiledata?.[kind === 'land' ? 'land' : 'statics'];
        if (collection) {
          manager._assetOverrideTiledataOwner[kind] = collection;
          manager._assetOverrideTiledataBase[kind].set(id, {
            exists: Object.prototype.hasOwnProperty.call(collection, id),
            value: collection[id],
          });
          collection[id] = { ...(collection[id] ?? {}), ...rawValue.metadata };
        }
      }
    }
    for (const id of changedIds) {
      manager._releaseCachedTexture(cacheByKind[kind].get(id));
      cacheByKind[kind].delete(id);
      manager._overrideTextureLoads.delete(`${kind}:${id}`);
    }
  }

  if (multis) {
    for (const [rawId, rawValue] of Object.entries(manifest.multi && typeof manifest.multi === 'object'
      ? manifest.multi : {})) {
      const id = Number(rawId);
      if (!Number.isInteger(id) || id < 0 || id > 0xffff || !Array.isArray(rawValue?.components)) continue;
      manager._assetOverrideMultiOwner = multis;
      manager._assetOverrideMultiBase.set(id, {
        exists: Object.prototype.hasOwnProperty.call(multis, id),
        value: multis[id],
      });
      multis[id] = rawValue.components.map((part) => ({
        id: Number(part?.id) || 0,
        x: Number(part?.x) || 0,
        y: Number(part?.y) || 0,
        z: Number(part?.z) || 0,
        visible: part?.visible !== false,
      }));
    }
    manager.multis.count = Object.keys(multis).length;
  }

  manager._customMobileBodies.clear();
  for (const [rawBody, rawValue] of Object.entries(manifest.animation && typeof manifest.animation === 'object'
    ? manifest.animation : {})) {
    const body = Number(rawBody);
    if (!Number.isInteger(body) || body < 0 || body > 0xffff || !rawValue || typeof rawValue !== 'object') continue;
    const actions = {};
    for (const [rawAction, rawActionValue] of Object.entries(rawValue.actions ?? {})) {
      const action = Number(rawAction);
      if (!Number.isInteger(action) || action < 0 || action > 255) continue;
      const dirs = {};
      for (const [rawDirection, rawFrames] of Object.entries(rawActionValue?.dirs ?? {})) {
        const direction = Number(rawDirection);
        if (!Number.isInteger(direction) || direction < 0 || direction > 7 || !Array.isArray(rawFrames)) continue;
        const frames = rawFrames
          .filter((frame) => frame?.file && !String(frame.file).includes('..'))
          .map((frame) => ({
            customFile: String(frame.file).replace(/^\/+/, ''),
            customRevision: Number(rawValue.updatedAt) || 0,
            w: Number(frame.w ?? frame.width) || 0,
            h: Number(frame.h ?? frame.height) || 0,
            cx: Number(frame.cx) || 0,
            cy: Number(frame.cy) || 0,
          }))
          .filter((frame) => frame.w > 0 && frame.h > 0);
        if (frames.length) dirs[direction] = frames;
      }
      if (Object.keys(dirs).length) actions[action] = { dirs };
    }
    if (Object.keys(actions).length) manager._customMobileBodies.set(body, {
      name: String(rawValue.name ?? `Custom mobile ${body}`),
      type: String(rawValue.type ?? 'MONSTER').toUpperCase(),
      actions,
    });
  }
  manager._gfxV2RetryAt?.clear();
}

export async function loadGraphicOverride(manager, kind, id, cache, limit, placement, priority = 0) {
  const record = placement ?? manager._assetOverrides?.[kind]?.get(id | 0);
  if (!record) return null;
  const cacheKey = placement ? record.file : id | 0;
  const cached = cache.get(cacheKey);
  if (cached) return manager._touchCache(cache, cacheKey, cached);
  const key = `${kind}:${cacheKey}`;
  if (record.gfxV2 && manager._gfxV2RetryAt?.get(key) > Date.now()) return null;
  const pending = manager._overrideTextureLoads.get(key);
  if (pending) {
    if (!priority) manager._decodePool.promote(`override:${key}`);
    return pending;
  }
  const load = manager._decodePool.run(`override:${key}`, async () => {
    try {
      const url = placement ? record.file
        : `${BASE}/${record.file}${record.revision ? `?v=${record.revision}` : ''}`;
      const texture = record.gfxV2
        ? await loadGfxV2Texture(manager, record.file, record)
        : await Assets.load(url);
      if (!texture?.source) return null;
      // Publishing a manifest can retire a pending request. Never let the
      // old result overwrite a replacement after the world has remounted.
      if (!placement && manager._assetOverrides[kind].get(id | 0) !== record) {
        if (record.gfxV2) manager._releaseCachedTexture(texture);
        return null;
      }
      texture.source.scaleMode = record.gfxV2 ? 'linear' : 'nearest';
      texture._uoAssetOverride = true;
      texture._uoAssetOverrideUrl = url;
      cache.set(cacheKey, texture);
      manager._gfxV2RetryAt?.delete(key);
      trackGfxV2Texture(manager, texture, cache, cacheKey);
      manager._capCache(cache, limit);
      return texture;
    } catch (error) {
      if (record.gfxV2) { manager.gfxV2Stats.failures++; deferGfxRetry(manager, key); }
      console.warn(`[assets] override load failed ${key}:`, error?.message ?? error);
      return null;
    }
  }, { priority });
  manager._overrideTextureLoads.set(key, load);
  try {
    return await load;
  } finally {
    if (manager._overrideTextureLoads.get(key) === load) manager._overrideTextureLoads.delete(key);
  }
}

export async function loadCustomMobileFrame(manager, info, key, mobileFrameCacheMax, priority = 0, current) {
  const existing = manager._mobileTextures.get(key);
  // Only an actual draw should refresh the idle window and LRU position.
  if (existing) return priority === 0 ? manager._touchCache(manager._mobileTextures, key, existing) : existing;
  const retryKey = `mobile:${key}`;
  const { meta } = info;
  const scale = meta.customFile ? meta.customScale : 4;
  if (scale && manager._gfxV2RetryAt?.get(retryKey) > Date.now()) return null;
  const revision = manager.mobileRevision, pack = manager.graphicsVersion;
  const stale = () => revision !== manager.mobileRevision || pack !== manager.graphicsVersion;
  let pending = manager._customMobileTextureLoads.get(key);
  const jobKey = `custom-animation:${revision}:${pack}:${key}`;
  if (pending) {
    // The animation clock may have reached a frame still waiting in a
    // speculative cycle. Use its existing decode, including atlas fallback.
    if (priority === 0) manager._decodePool.promote(jobKey);
  } else {
    // Derive only requested frame keys. A full mobile atlas has over 860k
    // frames, and the same verified metadata also serves Classic.
    let file = meta.customFile ?? `gfxv2/ai4x/hd/mobiles/${String(meta.page).padStart(3, '0')}/${meta.u}-${meta.v}-${meta.w}-${meta.h}.png`;
    const atlasFallback = scale === 4 && file.startsWith('gfxv2/ai4x/hd/mobiles/')
      && Number.isInteger(meta.page) && Number.isInteger(meta.u) && Number.isInteger(meta.v);
    pending = manager._decodePool.run(jobKey, async () => {
      if (stale() || (current && (!current() || !canPrepareGfxV2Image(manager)))) return null;
      if (atlasFallback && !meta.customFile && manager._originalMobileKey) {
        file = await manager._originalMobileKey(info);
        if (!file) return null;
      }
      const root = file.startsWith('/custom/') ? file : `${BASE}/${file}`;
      const url = `${root}${info.meta.customRevision ? `?v=${info.meta.customRevision}` : ''}`;
      const texture = scale
        ? await loadGfxV2Texture(manager, file, {
          scale, width: meta.w, height: meta.h,
          mobile: true, originalFile: meta.originalFile, atlasFallback, action: info.action,
        })
        : await Assets.load(url);
      if (!texture?.source) return null;
      if (stale()) {
        if (texture._uoGfxV2) manager._releaseCachedTexture(texture);
        return null;
      }
      texture.source.scaleMode = scale ? 'linear' : 'nearest';
      texture._uoCustomAnimation = true;
      texture._uoAssetOverrideUrl = url;
      const { cx, cy, w, h } = texture._uoOriginalMobileGeometry ?? info.meta;
      const wrapped = {
        texture, cx, cy, w, h,
        frameCount: info.frameCount,
      };
      manager._mobileTextures.set(key, wrapped);
      manager._gfxV2RetryAt?.delete(retryKey);
      trackGfxV2Texture(manager, texture, manager._mobileTextures, key);
      manager._capCache(manager._mobileTextures, manager._cacheLimit('mobile', mobileFrameCacheMax));
      return wrapped;
    }, { priority }).then(async frame => {
      if (stale()) return null;
      if (frame || !atlasFallback) return frame;
      // Atlas loads use the same bounded decode pool. Wait until the custom
      // job has released its slot, including on single-worker devices.
      const page = await manager._loadAtlasPage('mobiles', meta.page);
      if (stale()) return null;
      if (!page?.source) {
        manager.gfxV2Stats.failures++;
        deferGfxRetry(manager, retryKey);
        return null;
      }
      manager._gfxV2RetryAt?.delete(retryKey);
      return manager._cacheMobileAtlasFrame(info, key, page);
    }).catch((error) => {
      if (stale()) return null;
      if (scale) { manager.gfxV2Stats.failures++; deferGfxRetry(manager, retryKey); }
      console.warn(`[assets] custom animation frame failed ${key}:`, error?.message ?? error);
      return null;
    }).finally(() => {
      if (manager._customMobileTextureLoads.get(key) === pending) manager._customMobileTextureLoads.delete(key);
    });
    manager._customMobileTextureLoads.set(key, pending);
  }
  return pending;
}
