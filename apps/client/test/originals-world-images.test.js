// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { assets } from '../src/assets/asset-manager.js';
import { loadGfxV2Texture, disposeGfxV2Texture, trackGfxV2Texture } from '../src/assets/gfxv2.js';
import { SpritePool } from '../src/renderer/sprite-pool.js';
import { AsyncWorkPool } from '../src/shared/runtime-governor.js';
import { prepareVisibleArt } from '../src/renderer/terrain-prefetch.js';

const file = '/custom/nodeuo-originals/art/lands/02/' + 'a'.repeat(64) + '.png';
const size = { scale: 4, width: 2, height: 3 };
function fixture() {
  const manager = new assets.constructor();
  manager.graphicsVersion = 'originals';
  vi.stubGlobal('fetch', vi.fn(async () => new Response(new Blob(['image']), {
    headers: { 'content-type': 'image/png' },
  })));
  vi.stubGlobal('createImageBitmap', vi.fn(async () => Object.assign(document.createElement('canvas'), {
    width: 8, height: 12, close: vi.fn(),
  })));
  return manager;
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Originals shared world images', () => {
  it('only prepares requested Originals and promotes a live lookup without duplicate decoding', async () => {
    const m = fixture();
    const pool = m._decodePool = new AsyncWorkPool(1);
    const gate = Promise.withResolvers();
    const running = pool.run('active', () => gate.promise);
    m._assetOverrides.static.set(3, { ...size, file, gfxV2: true });
    m._assetOverrides.static.set(4, { ...size, file, gfxV2: false });
    expect(m.prepareOriginalStatic(4)).toBeNull();
    expect(m.prepareOriginalStatic(5)).toBeNull();
    const ahead = m.prepareOriginalStatic(3);
    expect(m.prepareOriginalStatic(3)).toBeNull();
    const requested = m.staticTexture(3);
    expect(pool.stats).toMatchObject({ queued: 1, promoted: 1 });
    gate.resolve();
    await running;
    expect(await ahead).toBe(await requested);
    expect(m.prepareOriginalStatic(3)).toBeNull();
    expect(globalThis.createImageBitmap).toHaveBeenCalledOnce();
    m._releaseCachedTexture(await ahead);
  });

  it('skips stale rows and bounds overlapping work to one decode window', async () => {
    const gate = Promise.withResolvers();
    const renderer = { _visibleChunkStamp: 4 };
    const visible = { cx: 3, cy: 5, _visibleStamp: 4, _populateQueued: true, _populateTier: 0 };
    const prepare = vi.spyOn(assets, 'prepareOriginalStatic').mockReturnValue(gate.promise);
    const rows = vi.spyOn(assets, 'staticsAt').mockReturnValue(
      Array.from({ length: 20 }, (_, i) => ({ id: 100 + i })));
    prepareVisibleArt(renderer, [{ ...visible, _visibleStamp: 3 }, { ...visible, _destroyed: true }]);
    expect(rows).not.toHaveBeenCalled();
    prepareVisibleArt(renderer, [visible]);
    prepareVisibleArt(renderer, [visible]);
    expect(rows).toHaveBeenCalledOnce();
    expect(prepare).toHaveBeenCalledTimes(assets._decodePool.limit);
    gate.resolve();
    await renderer._visibleArtBusy;
    expect(renderer._visibleArtBusy).toBeNull();
  });

  it('shares in-flight and resident pixels but keeps independent wrappers and dyes', async () => {
    const m = fixture();
    const [a, b] = await Promise.all(['partial', 'full'].map(dyeMode =>
      loadGfxV2Texture(m, file, { ...size, dyeMode })));
    const c = await loadGfxV2Texture(m, file, size);
    expect(a).not.toBe(b);
    expect([a._uoDyeMode, b._uoDyeMode, c._uoDyeMode]).toEqual(['partial', 'full', undefined]);
    expect(a.source).toBe(b.source);
    expect(b.source).toBe(c.source);
    expect(fetch).toHaveBeenCalledOnce();
    expect(globalThis.createImageBitmap).toHaveBeenCalledOnce();
    expect(m.gfxV2Stats).toMatchObject({ decoded: 1, shared: 2, liveTextures: 3, liveBytes: 384 });
    const canvas = a.source.resource;
    const pool = new SpritePool();
    const sprite = pool.acquire(b);
    for (const texture of [a, b, c]) m._releaseCachedTexture(texture);
    expect(m.gfxV2Stats.liveTextures).toBe(1);
    expect(sprite.texture.source.resource).toBe(canvas);
    expect(canvas.close).not.toHaveBeenCalled();
    pool.release(sprite);
    disposeGfxV2Texture(m, b);
    expect(canvas.close).toHaveBeenCalledOnce();
    expect(m.gfxV2Stats).toMatchObject({ liveTextures: 0, liveBytes: 0 });
    expect(m._originalWorldImages.size).toBe(0);
    pool.destroyAll();
  });

  it('holds a new lease across eviction and counts the allocation once against the budget', async () => {
    const m = fixture();
    m.runtimeProfile = { atlasBytes: 384 };
    const a = await loadGfxV2Texture(m, file, size);
    const source = a.source;
    const next = loadGfxV2Texture(m, file, size);
    disposeGfxV2Texture(m, a);
    const b = await next;
    expect(b.source).toBe(source);
    const c = await loadGfxV2Texture(m, file, size);
    const cache = new Map([[1, b], [2, c]]);
    for (const [id, texture] of cache) trackGfxV2Texture(m, texture, cache, id);
    expect(cache.size).toBe(2);
    const d = await loadGfxV2Texture(m, file.replace('lands', 'statics'), size);
    cache.set(3, d);
    trackGfxV2Texture(m, d, cache, 3);
    expect([...cache.keys()]).toEqual([3]);
    expect(source.destroyed).toBe(true);
    expect(m.gfxV2Stats.liveBytes).toBe(384);
    disposeGfxV2Texture(m, d);
  });

  it('retries a failed shared read and rejects conflicting dimensions without poisoning valid art', async () => {
    const m = fixture();
    fetch.mockResolvedValueOnce(new Response(null, { status: 404 }));
    const failed = await Promise.allSettled([loadGfxV2Texture(m, file, size), loadGfxV2Texture(m, file, size)]);
    expect(failed.every(r => r.status === 'rejected')).toBe(true);
    expect(m._originalWorldImages.size).toBe(0);
    const valid = await loadGfxV2Texture(m, file, size);
    await expect(loadGfxV2Texture(m, file, { ...size, width: 9 })).rejects.toThrow('dimensions');
    expect(valid.source.resource.close).not.toHaveBeenCalled();
    disposeGfxV2Texture(m, valid);
    expect(m._originalWorldImages.size).toBe(0);
  });
});
