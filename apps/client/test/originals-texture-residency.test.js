// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CanvasTextMetrics } from 'pixi.js';
import { assets } from '../src/assets/asset-manager.js';
import { loadGfxV2Texture, trackGfxV2Texture, trimOriginalTextures } from '../src/assets/gfxv2.js';
import { SpritePool } from '../src/renderer/sprite-pool.js';
import { ArcaneRehearsal } from '../src/ui/controls/arcane-rehearsal.js';

const KiB = 1024, MiB = KiB * KiB;
const staticRoot = '/custom/nodeuo-originals/art/statics/af/';
const mobileRoot = '/custom/nodeuo-originals/art/mobs/0001-ogre/group-10/dir-0/';

function fixture({ edge = 512, png = 128 * KiB, mobile = false, immutable = true } = {}) {
  const manager = new assets.constructor();
  manager.graphicsVersion = 'originals';
  manager.runtimeProfile = { atlasBytes: 32 * MiB, originalsBytes: 2 * MiB, originalsPngBytes: 512 * KiB };
  const cache = mobile ? manager._mobileTextures : manager._staticTextures;
  let now = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.stubGlobal('fetch', vi.fn(async () => new Response(new Blob([new Uint8Array(png)]), {
    headers: { 'content-type': 'image/png' },
  })));
  vi.stubGlobal('createImageBitmap', vi.fn(async () => Object.assign(document.createElement('canvas'), {
    width: edge, height: edge, close: vi.fn(),
  })));

  async function load(key, id = key) {
    const name = immutable ? id.toString(16).padStart(64, '0') : 'draft-' + id;
    const file = (mobile ? mobileRoot : staticRoot) + name + '.png';
    const texture = await loadGfxV2Texture(manager, file, { scale: 4, width: edge / 4, height: edge / 4, mobile });
    cache.set(key, mobile ? { texture } : texture);
    trackGfxV2Texture(manager, texture, cache, key);
    return texture;
  }
  return {
    manager, cache, load, stats: manager.gfxV2Stats,
    advance(ms) { now += ms; },
    trim(inactive = false) { trimOriginalTextures(manager, now, inactive); },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Originals texture residency', () => {
  it('counts PNGs and pixels together and only evicts a cold image above the target', async () => {
    // Each image occupies 784 KiB of decoded pixels and 240 KiB of PNG.
    const { load, advance, trim, stats } = fixture({ edge: 448, png: 240 * KiB });
    await load(1);
    await load(2);
    advance(30_000);
    trim();
    expect(stats.liveBytes + stats.pngBytes).toBe(2 * MiB);
    expect(stats.evicted).toBe(0);
    const recent = await load(3);
    advance(2000);
    trim();
    expect(stats.liveBytes + stats.pngBytes).toBe(2 * MiB);
    expect(stats.evicted).toBe(1);
    expect(recent.destroyed).toBe(false);
  });

  it('keeps visible images and starts the idle window on the final sprite release', async () => {
    const { load, advance, trim, cache, stats } = fixture();
    const pool = new SpritePool();
    const image = await load(1), bitmap = image.source.resource;
    const first = pool.acquire(image), second = pool.acquire(image);
    const others = [pool.acquire(await load(2)), pool.acquire(await load(3))];
    pool.release(first);
    advance(20_000);
    trim();
    expect(cache.size).toBe(3);
    expect(second.texture.source.resource).toBe(bitmap);
    pool.release(second);
    advance(2999);
    trim();
    expect(bitmap.close).not.toHaveBeenCalled();
    expect(cache.get(1)).toBe(image);
    advance(2000);
    trim();
    expect(cache.has(1)).toBe(false);
    expect(bitmap.close).toHaveBeenCalledOnce();
    expect(stats).toMatchObject({ liveBytes: 2 * MiB, evicted: 1 });
    const restored = await load(1);
    expect(restored).not.toBe(image);
    expect(restored.source.resource).not.toBe(bitmap);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(stats).toMatchObject({ requests: 3, decoded: 4, restored: 1, liveBytes: 3 * MiB });
    for (const sprite of others) pool.release(sprite);
    pool.destroyAll();
  });

  it.each([false, true])('refreshes the idle window on a real cache hit (mobile=%s)', async mobile => {
    const { manager, cache, load, advance, trim, stats } = fixture({ mobile });
    const old = await load(1);
    advance(10_000);
    if (mobile) expect((await manager._loadCustomMobileFrame({}, 1)).texture).toBe(old);
    else manager._touchCache(cache, 1, cache.get(1));
    advance(2500);
    await load(2);
    await load(3);
    trim();
    expect(cache.size).toBe(3);
    expect(old.destroyed).toBe(false);
    advance(1500); // Only the touched image has passed the three-second window.
    trim();
    expect(old.destroyed).toBe(true);
    expect([...cache.keys()]).toEqual([2, 3]);
    expect(stats.liveBytes).toBe(2 * MiB);
  });

  it('protects the entire shared image, then closes it once and restores both poses with one decode', async () => {
    const { cache, load, advance, trim, stats } = fixture({ mobile: true });
    const a = await load(1), b = await load(2, 1);
    const pool = new SpritePool();
    const pinned = pool.acquire(b);
    const bitmap = a.source.resource;
    expect(a.source).toBe(b.source);
    expect(stats.liveBytes).toBe(MiB);
    advance(15_000);
    const others = [pool.acquire(await load(3)), pool.acquire(await load(4))];
    trim();
    expect(cache.size).toBe(4);
    expect(bitmap.close).not.toHaveBeenCalled();
    pool.release(pinned);
    advance(2500);
    trim();
    expect(cache.size).toBe(4);
    advance(9000);
    trim();
    expect([...cache.keys()]).toEqual([3, 4]);
    expect(bitmap.close).toHaveBeenCalledOnce();
    const [first, second] = await Promise.all([load(1), load(2, 1)]);
    expect(first.source).toBe(second.source);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(stats).toMatchObject({ decoded: 4, restored: 1, liveTextures: 4, liveBytes: 3 * MiB });
    for (const sprite of others) pool.release(sprite);
    pool.destroyAll();
  });

  it('retains the still spell preview until its UI sprites are released', async () => {
    const { load, advance, trim } = fixture();
    const spark = await load(1);
    vi.spyOn(CanvasTextMetrics, 'measureText').mockReturnValue({ width: 60, height: 12 });
    vi.spyOn(assets, 'staticTextureSync').mockReturnValue(spark);
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const preview = new ArcaneRehearsal({ forms: { aura: [[1, 0], [0, 1]] } },
      { graphic: 0x36bd, hue: 0 }, () => {});
    await load(2);
    await load(3);
    advance(61_000);
    trim(true);
    expect(spark.destroyed).toBe(false);
    expect(spark._uoLiveSpriteRefs).toBe(2);
    preview.spatial = true;
    preview.refresh();
    expect(spark._uoLiveSpriteRefs).toBe(0);
    preview.spatial = false;
    preview.refresh();
    expect(spark._uoLiveSpriteRefs).toBe(2);
    preview.dispose();
    expect(spark._uoLiveSpriteRefs).toBe(0);
  });

  it('keeps an image reserved while a new wrapper is still awaiting publication', async () => {
    const { load, advance, trim, stats } = fixture();
    const first = await load(1);
    advance(14_000);
    await load(2);
    await load(3);
    const pending = load(4, 1);
    trim();
    const next = await pending;
    expect(first.destroyed).toBe(false);
    expect(next.source).toBe(first.source);
    expect(stats).toMatchObject({ requests: 3, evicted: 0, shared: 1 });
  });

  it('drops compressed copies on inactivity but preserves every wrapper of a pinned image', async () => {
    const { cache, load, trim, stats } = fixture();
    const pool = new SpritePool();
    const sprite = pool.acquire(await load(1));
    const alias = await load(2, 1);
    await load(3);
    await load(4);
    expect(stats.pngBytes).toBe(3 * 128 * KiB);
    trim(true);
    expect([...cache.keys()]).toEqual([1, 2]);
    expect(alias.source).toBe(sprite.texture.source);
    expect(stats).toMatchObject({ pngBytes: 0, liveTextures: 2, liveBytes: MiB });
    await load(3);
    expect(fetch).toHaveBeenCalledTimes(4);
    expect(stats.restored).toBe(0);
    pool.release(sprite);
    pool.destroyAll();
  });

  it('keeps PNG storage bounded across repeated changes of scenery', async () => {
    const { manager, load, advance, trim, stats } = fixture({ png: 192 * KiB });
    const limit = manager.runtimeProfile.originalsPngBytes;
    for (let id = 1; id <= 9; id++) {
      await load(id);
      expect(stats.pngBytes).toBeLessThanOrEqual(limit);
      advance(14_000);
      trim();
      expect(stats.pngBytes).toBeLessThanOrEqual(limit);
      expect(stats.liveBytes).toBeLessThanOrEqual(manager.runtimeProfile.originalsBytes);
    }
    expect(stats.pngBytes).toBeGreaterThan(0);
    expect(stats.evicted).toBeGreaterThanOrEqual(7);
  });

  it('prefers a locally recoverable tile and bounds the work done per pass', async () => {
    const { manager, cache, load, advance, trim, stats } = fixture({ edge: 176, png: 8 * KiB });
    manager.runtimeProfile.originalsPngBytes = 47 * 8 * KiB;
    for (let id = 1; id <= 48; id++) await load(id);
    advance(61_000);
    trim();
    expect(stats.evicted).toBe(24);
    expect(cache.has(1)).toBe(true); // The only tile without a compressed copy.
    expect(cache.has(2)).toBe(false);
    advance(149);
    trim();
    expect(stats.evicted).toBe(24);
    advance(1);
    trim();
    expect(stats.liveBytes + stats.pngBytes).toBeLessThanOrEqual(2 * MiB);
    await load(2);
    expect(stats.restored).toBe(1);
    expect(fetch).toHaveBeenCalledTimes(48);
  });

  it.each([[2.75, 60_000], [2, 12_000]])('delays network-backed eviction with a %s MiB budget', async (budget, grace) => {
    const { manager, load, advance, trim, stats } = fixture({ png: 400 * KiB });
    manager.runtimeProfile.originalsBytes = budget * MiB;
    await load(1);
    await load(2);
    await load(3);
    advance(grace - 1);
    trim();
    expect(stats.evicted).toBe(0);
    advance(1000);
    trim();
    expect(stats.evicted).toBe(1);
    await load(1);
    expect(fetch).toHaveBeenCalledTimes(4);
    expect(stats.restored).toBe(0);
  });

  it.each([
    ['mutable files', { immutable: false }],
    ['small decoded images', { edge: 88, png: 4 * KiB }],
    ['poor compression', { png: Math.floor(MiB / 3) + 1 }],
  ])('does not retain compressed data for %s', async (_, options) => {
    const { load, advance, trim, stats } = fixture(options);
    const count = Math.floor(2 * MiB / (4 * (options.edge ?? 512) ** 2)) + 1;
    for (let id = 1; id <= count; id++) await load(id);
    advance(14_000);
    trim();
    expect(stats.pngBytes).toBe(0);
  });
});
