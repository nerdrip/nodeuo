// @vitest-environment happy-dom
import { createHash, webcrypto } from 'node:crypto';
import { ImageSource, Texture } from 'pixi.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assets } from '../src/assets/asset-manager.js';
import { classicPoseIndex, prepareClassicPoses } from '../src/assets/classic-poses.js';
import { fetchJsonVerified } from '../src/assets/asset-fetch.js';
import { AsyncWorkPool } from '../src/shared/runtime-governor.js';
import { SpritePool } from '../src/renderer/sprite-pool.js';
import { trimClassicAtlases } from '../src/assets/classic-atlas-cache.js';

vi.mock('../src/assets/asset-fetch.js', async importOriginal => ({
  ...await importOriginal(), fetchJsonVerified: vi.fn(),
}));
const sourceFile = 'mobiles-atlas-page-004-1234567890abcdef.png';
const png = 'pose';
const file = 'poses-' + createHash('sha256').update(png).digest('hex') + '.png';
const meta = { page: 4, u: 10, v: 51, w: 17, h: 23, cx: 9, cy: -2 };
const idle = { dirs: { 0: [meta] } };
const native = {
  atlasW: 128, atlasH: 128, pages: { 4: { file: sourceFile } },
  aliases: { 901: { trueBody: 400 } },
  bodies: {
    400: { actions: { 4: idle, 0: { dirs: { 0: [meta, { ...meta, u: 32 }] } } } },
    529: { actions: { 25: { dirs: { 0: [{ ...meta, u: 35, cy: -6 }] } } } },
  },
};
const poses = {
  format: 'nodeuo.classic-poses', schemaVersion: 1, pages: [{ file, w: 64, h: 32, bytes: png.length }],
  sources: { 4: { file: sourceFile, frames: [[10, 51, 17, 23, 0, 1, 2], [35, 51, 17, 23, 0, 24, 3]] } },
};
let manager, bitmap, request, tag;
function canvas(width, height) {
  return Object.assign(document.createElement('canvas'), { width, height, close: vi.fn() });
}
function nativePage() {
  const page = new Texture({ source: new ImageSource({ resource: canvas(128, 128) }) });
  page._uoAtlasPageKey = 'mobiles:4';
  manager._atlasPages.set(page._uoAtlasPageKey, page);
  return page;
}

beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto);
  request = vi.fn(async () => new Response(png));
  vi.stubGlobal('fetch', request);
  bitmap = canvas(64, 32);
  vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap));
  manager = new assets.constructor();
  manager.graphicsVersion = 'classic';
  manager._decodePool = new AsyncWorkPool(1);
  manager.configureMobileAtlas(native);
  manager._classicPoses = classicPoseIndex(manager.mobilesAtlas, poses);
});
afterEach(() => {
  tag?.remove();
  manager._capCache(manager._mobileTextures, 0);
  for (const key of manager._atlasPages.keys()) manager._unloadAtlasPage(key);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  fetchJsonVerified.mockReset();
});

describe('compact Classic first poses', () => {
  it('shares one page across aliases, cycle warming and worn layers with native anchors', async () => {
    expect(manager.mobileFrameTextureSync(901, 4, 0, 0)).toBeNull();
    const [, body, gear] = await Promise.all([
      manager.prefetchMobileCycle(901, 4, 0), manager.mobileFrameTexture(400, 4, 0, 0),
      manager.mobileFrameTexture(529, 25, 0, 0, 400), manager.prefetchMobileCycle(529, 25, 0, 400),
    ]);
    expect(request).toHaveBeenCalledOnce();
    expect(request.mock.calls[0][0]).toBe('/assets/classic-poses/' + file);
    expect(body).toMatchObject({ w: 17, h: 23, cx: 9, cy: -2, frameCount: 1 });
    expect(gear.cy).toBe(-6);
    expect(body.texture.frame).toMatchObject({ x: 1, y: 2, width: 17, height: 23 });
    expect(gear.texture.frame).toMatchObject({ x: 24, y: 3 });
    expect(body.texture.source).toBe(gear.texture.source);
    expect(manager.mobileFrameTextureSync(901, 4, 0, 0)).toBe(body);
    expect(manager.mobileFrameTextureSync(529, 25, 0, 4, 400, 6)).toBe(gear);
    expect(manager.atlasPageStats).toMatchObject({ pages: 1, loads: 1, payloadBytes: 64 * 32 * 4 });
    expect(manager._decodePool.stats.maxActive).toBe(1);
  });

  it('keeps a displayed pose alive and closes the bitmap after the last wearer leaves', async () => {
    const body = await manager.mobileFrameTexture(400, 4, 0, 0);
    const pool = new SpritePool(0);
    const sprite = pool.acquire(body.texture);
    const time = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(time + 10000);
    trimClassicAtlases(manager, 10000, true);
    expect(bitmap.close).not.toHaveBeenCalled();
    pool.release(sprite);
    pool.destroyAll();
    Date.now.mockReturnValue(time + 20000);
    trimClassicAtlases(manager, 20000, true);
    expect(bitmap.close).toHaveBeenCalledOnce();
    expect(manager.atlasPageStats).toMatchObject({ pages: 0, compactPages: 0, loads: 1, payloadBytes: 0 });
    expect(manager.mobileFrameTextureSync(400, 4, 0, 0)).toBeNull();
    bitmap = canvas(64, 32);
    await manager.mobileFrameTexture(400, 4, 0, 0);
    expect(manager.atlasPageStats).toMatchObject({ pages: 1, compactPages: 1, loads: 2 });
  });

  it.each(['404', 'hash', 'dimensions'])('uses the native page after %s without retrying per sprite', async failure => {
    if (failure === '404') request.mockResolvedValue(new Response(null, { status: 404 }));
    if (failure === 'hash') request.mockResolvedValue(new Response('oops'));
    if (failure === 'dimensions') bitmap.width = 100;
    const load = manager._loadAtlasPageUncached.bind(manager);
    vi.spyOn(manager, '_loadAtlasPageUncached').mockImplementation((kind, ...args) =>
      kind === 'mobiles' ? nativePage() : load(kind, ...args));
    const body = await manager.mobileFrameTexture(400, 4, 0, 0);
    expect(body.texture.frame).toMatchObject({ x: 10, y: 51 });
    if (failure === 'dimensions') expect(bitmap.close).toHaveBeenCalledOnce();
    manager._capCache(manager._mobileTextures, 0);
    manager._unloadAtlasPage('mobiles:4');
    await manager.prefetchMobileCycle(529, 25, 0, 400);
    expect(manager.mobileFrameTextureSync(529, 25, 0, 0, 400).texture.frame.x).toBe(35);
    expect(request).toHaveBeenCalledOnce();
  });

  it('does not fetch an extra image for a resident full page, a different source or a walking cycle', async () => {
    const page = nativePage();
    expect((await manager.mobileFrameTexture(400, 4, 0, 0)).texture.source).toBe(page.source);
    expect((await manager.mobileFrameTexture(400, 0, 0, 0)).texture.frame.x).toBe(10);
    expect(request).not.toHaveBeenCalled();
    const other = { ...native, pages: { 4: { file: 'new.png' } } };
    expect(classicPoseIndex(other, poses).size).toBe(0);
    const bad = structuredClone(poses);
    bad.sources[4].frames[0][5] = 50;
    expect(classicPoseIndex(native, bad).get(4).size).toBe(1);
    bad.pages[0].file = '../wrong.png';
    expect(classicPoseIndex(native, bad).size).toBe(0);
  });

  it('discards a decoded bitmap when the atlas changes during the load', async () => {
    const gate = Promise.withResolvers();
    globalThis.createImageBitmap.mockReturnValueOnce(gate.promise);
    const pending = manager.mobileFrameTexture(400, 4, 0, 0);
    await vi.waitFor(() => expect(globalThis.createImageBitmap).toHaveBeenCalledOnce());
    manager.configureMobileAtlas(native);
    gate.resolve(bitmap);
    expect(await pending).toBeNull();
    expect(bitmap.close).toHaveBeenCalledOnce();
    expect(manager.atlasPageStats.pages).toBe(0);
    expect(request).toHaveBeenCalledOnce();
  });

  it('does not install a late index on another atlas or request one for Originals', async () => {
    tag = document.createElement('meta');
    tag.name = 'nodeuo-classic-poses';
    tag.content = 'a'.repeat(64) + ':321';
    document.head.appendChild(tag);
    const gate = Promise.withResolvers();
    fetchJsonVerified.mockReturnValue(gate.promise);
    const pending = prepareClassicPoses(manager, manager.mobilesAtlas);
    manager.graphicsVersion = 'originals';
    manager.configureMobileAtlas(native);
    gate.resolve(poses);
    await pending;
    expect(fetchJsonVerified).toHaveBeenCalledOnce();
    expect(manager._classicPoses).toBeNull();
  });
});
