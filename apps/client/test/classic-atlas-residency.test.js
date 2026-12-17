// @vitest-environment happy-dom
import { Assets, CompressedSource, ImageSource, Texture } from 'pixi.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assets } from '../src/assets/asset-manager.js';
import { trimClassicAtlases } from '../src/assets/classic-atlas-cache.js';
import { SpritePool } from '../src/renderer/sprite-pool.js';
import { cursorArt } from '../src/managers/cursor-art.js';

const MiB = 1024 ** 2;
const rect = (page, u = 0) => ({ page, u, v: 0, w: 12, h: 16 });
let manager, now, pool;

// Keep Pixi's real source/subtexture relationship, but simulate large pages
// through the same accounting used for decoded PNG and compressed atlases.
function page(kind, index, size = 24 * MiB) {
  const key = manager._atlasPageKey(kind, index);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const texture = new Texture({ source: new ImageSource({ resource: canvas }) });
  texture._uoAtlasPageKey = key;
  texture._uoAtlasPageKind = kind;
  manager._atlasPages.set(key, texture);
  manager._atlasPageBytes.set(key, size);
  manager._atlasPageTelemetry.set(key, {
    key, kind, page: index, lastUsedAt: Date.now(), loadedAt: Date.now(), touches: 0,
  });
  return texture;
}

function trimAfter(ms = 60_000, inactive = false) {
  now += ms;
  trimClassicAtlases(manager, now, inactive);
}

beforeEach(() => {
  now = 100_000;
  vi.spyOn(Date, 'now').mockImplementation(() => 1_700_000_000_000 + now);
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  manager = new assets.constructor();
  manager.runtimeProfile = { ...manager.runtimeProfile, classicAtlasBytes: 16 * MiB };
  manager.graphicsVersion = 'classic';
  manager.staticAtlas = { tiles: { 0x400a: rect(1), 0x400b: rect(1, 12), 0x400c: rect(2), 0x400d: rect(3) } };
  pool = new SpritePool(0);
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const cache of [manager._staticTextures, manager._mobileTextures, manager._gumpTextures,
    manager._landTextures, manager._texmapTextures]) manager._capCache(cache, 0);
  for (const texture of manager._atlasPages.values()) texture.destroy(true);
});

describe('Classic atlas residency', () => {
  it('unloads an unused warmup below the budget without disturbing fresh pages', () => {
    const warmup = page('mobiles', 1, MiB);
    now += 5000;
    const fresh = page('mobiles', 2, MiB);
    manager.trimTravelTextures(now);
    expect(warmup.destroyed).toBe(true);
    expect(fresh.destroyed).toBe(false);
    trimAfter(100, true);
    expect(fresh.destroyed).toBe(false);
  });

  it('protects a page that was reloaded even when the visible scene exceeds the travel target', () => {
    const old = page('static', 1);
    manager._atlasPageTelemetry.get('static:1').loads = 2;
    manager.staticTextureSync(10);
    const visible = page('static', 2);
    const sprite = pool.acquire(manager.staticTextureSync(12));
    trimAfter(30_000);
    expect(old.destroyed).toBe(false);
    trimAfter(16_000);
    expect(old.destroyed).toBe(true);
    expect(visible.destroyed).toBe(false);
    pool.release(sprite);
  });

  it('keeps exact crops on a smaller compressed page without hiding a new ID from the full atlas', async () => {
    const key = 'static:1';
    const old = page('static', 1);
    old.destroy(true);
    const pixels = new Uint8Array(2048 * 2048);
    const atlas = new Texture({ source: new CompressedSource({
      resource: [pixels], width: 2048, height: 2048, format: 'bc7-rgba-unorm', scaleMode: 'nearest',
    }) });
    atlas._uoAtlasPageKey = key;
    manager._atlasPages.set(key, atlas);
    manager._atlasPageBytes.set(key, 16 * MiB);
    manager.runtimeProfile.classicAtlasBytes = 8 * MiB;
    manager.staticAtlas.tiles[0x400a] = { page: 1, u: 777, v: 143, w: 70, h: 87 };
    manager.staticAtlas.tiles[0x400f] = rect(1, 50);
    const a = manager.staticTextureSync(10), b = manager.staticTextureSync(11);
    a._uoAtlasPageUrl = '/assets/static-atlas-001.ktx2';
    trimAfter();
    expect(atlas.destroyed && a.destroyed && b.destroyed).toBe(true);
    const small = manager.staticTextureSync(10);
    expect(small.source).toBe(manager.staticTextureSync(11).source);
    expect(small.source.resource[0].buffer).not.toBe(pixels.buffer);
    expect(small.source.scaleMode).toBe('nearest');
    expect(small.frame).toMatchObject({ width: 70, height: 87 });
    expect(cursorArt(small)).toMatchObject({ frame: { x: 777, y: 143, width: 70, height: 87 },
      page: '/assets/static-atlas-001.ktx2' });
    expect(manager.atlasPageStats.compactPages).toBe(1);
    expect(manager.atlasPageStats.payloadBytes).toBe(small.source.resource[0].byteLength);
    expect(manager._atlasBytesTotal()).toBeLessThan(MiB);
    expect(manager.staticTextureSync(15)).toBeNull();
    const sprite = pool.acquire(small);
    const reload = vi.spyOn(manager, '_loadAtlasPageUncached').mockImplementation(async () => page('static', 1));
    const fresh = await manager.staticTexture(15);
    expect(reload).toHaveBeenCalledOnce();
    expect(fresh.source).not.toBe(small.source);
    expect(manager.staticTextureSync(10)).toBe(small);
    trimAfter(60_000, true);
    expect(fresh.destroyed).toBe(true);
    expect(small.destroyed).toBe(false);
    pool.release(sprite);
    trimAfter(60_000, true);
    expect(small.destroyed).toBe(true);
    expect(manager.atlasPageStats.compactPages).toBe(0);
    expect(manager._atlasBytesTotal()).toBe(0);
  });

  it('evicts the oldest page and all its static crops, at most one page per normal pass', () => {
    const old = page('static', 1);
    const a = manager.staticTextureSync(10), b = manager.staticTextureSync(11);
    now += 10_000;
    page('static', 2);
    page('static', 3);
    const c = manager.staticTextureSync(12), d = manager.staticTextureSync(13);
    trimAfter();
    expect([a.destroyed, b.destroyed, old.destroyed]).toEqual([true, true, true]);
    expect(manager._atlasPageUseCounts.has('static:1')).toBe(false);
    expect(manager._atlasPageBytes.has('static:1')).toBe(false);
    expect(manager._atlasBytesTotal()).toBe(48 * MiB);
    expect([...manager._staticTextures.values()]).toEqual([c, d]);
    expect(c.destroyed || d.destroyed).toBe(false);
  });

  it('protects the entire mobile page while one frame is displayed and just after its release', () => {
    const source = page('mobiles', 4);
    manager.configureMobileAtlas({ bodies: { 6: { actions: { 1: { dirs: { 0: [rect(4), rect(4, 12)] } } } } } });
    const a = manager.mobileFrameTextureSync(6, 1, 0, 0);
    const b = manager.mobileFrameTextureSync(6, 1, 0, 1);
    const sprite = pool.acquire(a.texture);
    trimAfter();
    expect(manager._mobileTextures.size).toBe(2);
    expect(sprite.texture.destroyed || b.texture.destroyed).toBe(false);
    now += 5_000; // Let the periodic trim throttle expire before releasing the sprite.
    pool.release(sprite);
    trimAfter(500);
    expect(source.destroyed).toBe(false);
    trimAfter();
    expect(manager._mobileTextures.size).toBe(0);
    expect([a.texture.destroyed, b.texture.destroyed, source.destroyed]).toEqual([true, true, true]);
    expect(manager._atlasPageUseCounts.has('mobiles:4')).toBe(false);
  });

  it('counts an evicted but still drawn crop even after the same ID is cached again', () => {
    const source = page('static', 1);
    const first = manager.staticTextureSync(10);
    const sprite = pool.acquire(first);
    manager._capCache(manager._staticTextures, 0);
    const replacement = manager.staticTextureSync(10);
    expect(replacement).not.toBe(first);
    expect(manager._atlasPageUseCounts.get('static:1')).toBe(2);
    trimAfter(60_000, true);
    expect(first.destroyed || replacement.destroyed || source.destroyed).toBe(false);
    expect(manager._staticTextures.get(10)).toBe(replacement);
    pool.release(sprite);
    expect(first.destroyed).toBe(true);
    expect(replacement.destroyed).toBe(false);
    expect(manager._atlasPageUseCounts.get('static:1')).toBe(1);
    trimAfter();
    expect(replacement.destroyed && source.destroyed).toBe(true);
  });

  it('renews a page on a cached lookup without a new decode', () => {
    const source = page('static', 1);
    const tex = manager.staticTextureSync(10);
    now += 60_000;
    expect(manager.staticTextureSync(10)).toBe(tex);
    trimAfter(500);
    expect(source.destroyed || tex.destroyed).toBe(false);
    trimAfter();
    expect(source.destroyed && tex.destroyed).toBe(true);
  });

  it('skips UI pages and pending world loads or unloads even on inactivity', async () => {
    const ui = page('gump', 7);
    manager.gumpAtlas = { tiles: { 42: rect(7) } };
    const button = await manager.gumpTexture(42);
    const loading = page('static', 1), unloading = page('static', 2);
    const a = manager.staticTextureSync(10), b = manager.staticTextureSync(12);
    manager._atlasPageLoads.set('static:1', Promise.resolve(loading));
    manager._atlasPageUnloads.set('static:2', Promise.resolve());
    trimAfter(60_000, true);
    expect(manager._atlasPages.size).toBe(3);
    for (const texture of [ui, button, loading, unloading, a, b]) expect(texture.destroyed).toBe(false);
  });

  it.each(['land', 'texmap'])('keeps %s below budget until the client becomes inactive', async kind => {
    const source = page(kind, 2, 8 * MiB);
    manager.landAtlas = { tileW: 12, tileH: 16, tiles: { 9: rect(2) } };
    manager.texmapAtlas = { tiles: { 9: rect(2) } };
    const crop = kind === 'land' ? manager.landTextureSync(9) : await manager.texmapTexture(9);
    trimAfter();
    expect(crop.destroyed || source.destroyed).toBe(false);
    trimAfter(60_000, true);
    expect(crop.destroyed && source.destroyed).toBe(true);
    expect(manager._atlasPageUseCounts.size).toBe(0);
    expect(manager._atlasBytesTotal()).toBe(0);
  });

  it('waits for an old URL to unload before reloading the same page and art ID', async () => {
    const old = page('static', 1);
    old._uoAtlasPageUrl = '/assets/static-atlas-001.png';
    const original = manager.staticTextureSync(10);
    const gate = Promise.withResolvers();
    const unload = vi.spyOn(Assets, 'unload').mockImplementation(async () => {
      await gate.promise;
      old.destroy(true);
    });
    const reload = vi.spyOn(manager, '_loadAtlasPageUncached').mockImplementation(async () => page('static', 1));
    trimAfter();
    expect(unload).toHaveBeenCalledWith(old._uoAtlasPageUrl);
    expect(original.destroyed).toBe(true);
    expect(manager.staticTextureSync(10)).toBeNull();
    const read = manager._loadAtlasPage('static', 1);
    expect(reload).not.toHaveBeenCalled();
    gate.resolve();
    const fresh = await read;
    const replacement = manager.staticTextureSync(10);
    trimAfter(500);
    expect(reload).toHaveBeenCalledOnce();
    expect(manager._atlasPageUnloads.size).toBe(0);
    expect(replacement.source).toBe(fresh.source);
    expect(fresh.destroyed || replacement.destroyed).toBe(false);
    expect(manager._atlasPageUseCounts.get('static:1')).toBe(1);
  });
});
