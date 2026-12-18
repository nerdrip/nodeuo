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
function nativePage(id = 4) {
  const page = new Texture({ source: new ImageSource({ resource: canvas(128, 128) }) });
  page._uoAtlasPageKey = 'mobiles:' + id;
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

describe('compact Classic cycles', () => {
  const secondFile = 'mobiles-atlas-page-005-1234567890abcdef.png';
  const stride = [meta, { ...meta, u: 32, cx: 11, cy: -5 }, { ...meta, page: 5, u: 10 }];
  const action = { dirs: { 0: stride, 1: [...stride].reverse() } };
  const combat = Object.fromEntries([7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 18, 19, 20, 26, 27, 28, 29, 64, 71, 76, 77]
    .map(group => [group, action]));
  const mobile = {
    ...native, pages: { ...native.pages, 5: { file: secondFile } },
    bodies: {
      400: { actions: { 0: action, 2: action, 15: action, 23: action, 24: action, ...combat },
        actionAliases: { 1: 0, 3: 2, 60: 16 } },
      529: { actions: { 0: { dirs: { 0: stride.slice(0, 2) } }, ...combat } },
      211: { actions: { 9: action } },
    },
  };
  const index = { ...poses, pages: [], sources: {}, movement: {
    4: { file: sourceFile, sha256: 'b'.repeat(64), bytes: 201 },
    5: { file: secondFile, sha256: 'c'.repeat(64), bytes: 180 },
  } };
  function banks(prefix) {
    return Object.fromEntries([7, 9, 12, 16, 18, 20, 26, 64].map(bank =>
      [bank, { sha256: prefix.repeat(62) + bank.toString().padStart(2, '0'), bytes: 190 }]));
  }
  index.combat = {
    4: { file: sourceFile, banks: banks('d') },
    5: { file: secondFile, banks: banks('e') },
  };
  const shard4 = { ...poses, sources: { 4: { file: sourceFile, frames: [
    [10, 51, 17, 23, 0, 1, 2], [32, 51, 17, 23, 0, 21, 2],
  ] } } };
  const shard5 = { ...poses, sources: { 5: { file: secondFile, frames: [[10, 51, 17, 23, 0, 41, 2]] } } };

  function install(part = async () => shard4) {
    tag = document.createElement('meta');
    tag.name = 'nodeuo-classic-poses';
    tag.content = 'a'.repeat(64) + ':321';
    document.head.appendChild(tag);
    fetchJsonVerified.mockImplementation(async url => {
      if (url.includes('/index-')) return index;
      return /\/(movement-b|combat-d)/.test(url) ? part() : shard5;
    });
    manager.configureMobileAtlas(mobile);
    const load = manager._loadAtlasPageUncached.bind(manager);
    const nativeLoad = vi.fn(nativePage);
    vi.spyOn(manager, '_loadAtlasPageUncached').mockImplementation((kind, id, ...args) =>
      kind === 'mobiles' ? nativeLoad(id) : load(kind, id, ...args));
    return nativeLoad;
  }

  it('keeps combat lookups off the walking path and shares identical PNGs across groups and outfits', async () => {
    const nativeLoad = install();
    await manager.prefetchMobileCycle(400, 0, 0);
    const combatFetches = () => fetchJsonVerified.mock.calls.filter(([url]) => url.includes('/combat-'));
    expect(combatFetches()).toHaveLength(0);
    await Promise.all([
      manager.mobileFrameTexture(901, 60, 0, 1),
      manager.prefetchMobileCycle(400, 16, 0),
      manager.prefetchMobileCycle(529, 9, 1, 400),
    ]);
    expect(combatFetches()).toHaveLength(4);
    expect(combatFetches().map(([url]) => url.slice(-7))).toEqual(['16.json', '16.json', '09.json', '09.json']);
    for (const id of Object.keys(combat).map(Number)) {
      await manager.prefetchMobileCycle(400, id, 1);
      expect(manager.mobileFrameTextureSync(400, id, 1, 0).texture.frame.x).toBe(41);
      expect(manager.mobileFrameTextureSync(529, id, 0, 1, 400)).toMatchObject({ cx: 11, cy: -5, frameCount: 3 });
    }
    expect(combatFetches()).toHaveLength(16);
    expect(request).toHaveBeenCalledOnce();
    expect(nativeLoad).not.toHaveBeenCalled();
  });

  it('uses native data for overlapping creature groups and never probes combat shards for them', async () => {
    const nativeLoad = install();
    await manager.prefetchMobileCycle(211, 9, 0);
    expect(fetchJsonVerified).toHaveBeenCalledOnce();
    expect(request).not.toHaveBeenCalled();
    expect(nativeLoad).toHaveBeenCalledTimes(2);
  });

  it('prepares just the opening frame, sharing one low-priority combat sheet across actors and layers', async () => {
    const nativeLoad = install();
    const run = vi.spyOn(manager._decodePool, 'run');
    expect(await Promise.all([
      manager.prepareClassicCombat(901, 60, 0), manager.prepareClassicCombat(400, 16, 0),
      manager.prepareClassicCombat(529, 17, 1, 400),
    ])).toEqual([true, true, true]);
    expect(fetchJsonVerified.mock.calls.slice(1).map(([url]) => url.slice(-7))).toEqual(['16.json', '16.json']);
    expect(request).toHaveBeenCalledOnce();
    expect(run).toHaveBeenCalledOnce();
    expect(run).toHaveBeenCalledWith('atlas:mobiles:' + file, expect.any(Function), { priority: 3 });
    expect(manager._mobileTextures.size).toBe(2);
    expect(manager.mobileFrameStats.created).toBe(2);
    const touch = vi.spyOn(manager, '_touchCache');
    expect(await manager.prepareClassicCombat(400, 16, 0)).toBe(true);
    expect(touch).not.toHaveBeenCalled();
    expect(manager.mobileFrameTextureSync(400, 16, 0, 0)).toMatchObject({ cx: 9, cy: -2, frameCount: 3 });
    expect(manager.mobileFrameTextureSync(529, 17, 1, 0, 400).texture.frame.x).toBe(41);
    expect(manager.mobileFrameTextureSync(901, 60, 0, 2).texture.frame.x).toBe(41);
    expect(nativeLoad).not.toHaveBeenCalled();
  });

  it('joins a pending weapon metadata request without fetching a second copy', async () => {
    const nativeLoad = install();
    await manager._classicPoseReady;
    const atlas = manager.mobilesAtlas;
    atlas.shardSize = 64;
    atlas.shards = { 8: { file: 'weapon.json' } };
    const pending = Promise.withResolvers();
    manager._mobileShardLoads.set('weapon.json', pending.promise);
    const preparation = manager.prepareClassicCombat(529, 9, 0, 400);
    expect(fetchJsonVerified).toHaveBeenCalledOnce();
    expect(request).not.toHaveBeenCalled();
    manager._mobileLoadedShards.add('weapon.json');
    pending.resolve(true);
    expect(await preparation).toBe(true);
    expect(request).toHaveBeenCalledOnce();
    expect(fetchJsonVerified.mock.calls.some(([url]) => url.includes('weapon.json'))).toBe(false);
    expect(nativeLoad).not.toHaveBeenCalled();
  });

  it('never guesses the body, action or direction or requests cold native metadata', async () => {
    const nativeLoad = install();
    await manager._classicPoseReady;
    const atlas = manager.mobilesAtlas;
    atlas.bodies[400] = {
      ...mobile.bodies[400],
      actions: { ...mobile.bodies[400].actions, 9: { dirs: {
        0: [meta, null], 1: [meta, { ...meta, customFile: '/custom/armour.png' }],
      } } },
      actionAliases: { 10: 0 },
    };
    for (const [body, group, direction] of [
      [211, 9, 0], [400, 0, 0], [400, 9, 0], [400, 9, 1], [400, 10, 0], [400, 16, 2],
      [400, 16, 5], [400, 16, -1], [999, 9, 0],
    ]) expect(await manager.prepareClassicCombat(body, group, direction)).toBe(false);
    manager._customMobileBodies.set(901, mobile.bodies[400]);
    expect(await manager.prepareClassicCombat(901, 16, 0)).toBe(false);
    manager._customMobileBodies.clear();
    nativePage();
    expect(await manager.prepareClassicCombat(400, 16, 0)).toBe(false);
    manager._unloadAtlasPage('mobiles:4');
    atlas.shardSize = 64;
    atlas.shards = { 6: { file: 'cold.json' } };
    expect(await manager.prepareClassicCombat(400, 16, 0)).toBe(false);
    delete atlas.shards;
    manager.graphicsVersion = 'originals';
    expect(await manager.prepareClassicCombat(400, 16, 0)).toBe(false);
    expect(fetchJsonVerified).toHaveBeenCalledOnce();
    expect(request).not.toHaveBeenCalled();
    expect(nativeLoad).not.toHaveBeenCalled();
  });

  it.each(['missing', 'digest', 'partial', 'split', 'png'])('does not fall back while predicting a %s combat sheet', async failure => {
    const nativeLoad = install(async () => {
      if (failure === 'digest') throw Error('digest mismatch');
      const partial = structuredClone(shard4);
      if (failure === 'partial') partial.sources[4].frames.pop();
      if (failure === 'split') partial.pages[0].file = 'poses-' + 'f'.repeat(64) + '.png';
      return partial;
    });
    await manager._classicPoseReady;
    if (failure === 'missing') manager._classicCombat.get(9).shards.delete(5);
    if (failure === 'png') request.mockRejectedValue(new Error('offline'));
    expect(await manager.prepareClassicCombat(400, 9, 0)).toBe(false);
    expect(await manager.prepareClassicCombat(529, 10, 0, 400)).toBe(false);
    expect(fetchJsonVerified).toHaveBeenCalledTimes(failure === 'missing' ? 1 : 3);
    expect(request).toHaveBeenCalledTimes(failure === 'png' ? 1 : 0);
    expect(nativeLoad).not.toHaveBeenCalled();
    expect(manager._mobileTextures.size).toBe(0);
  });

  it.each(['cancelled', 'revision', 'atlas'])('stops a %s prediction after combat metadata and before the PNG', async reason => {
    const gate = Promise.withResolvers();
    const nativeLoad = install(() => gate.promise);
    let active = false;
    await manager._classicPoseReady;
    const prepare = () => manager.prepareClassicCombat(400, 9, 0, false, () => active);
    expect(await prepare()).toBe(false);
    expect(fetchJsonVerified).toHaveBeenCalledOnce();
    active = true;
    const pending = prepare();
    await vi.waitFor(() => expect(fetchJsonVerified).toHaveBeenCalledTimes(3));
    if (reason === 'cancelled') active = false;
    if (reason === 'revision') manager._invalidateMobileArt();
    if (reason === 'atlas') manager.configureMobileAtlas(native);
    gate.resolve(shard4);
    expect(await pending).toBe(false);
    expect(request).not.toHaveBeenCalled();
    expect(nativeLoad).not.toHaveBeenCalled();
    expect(manager._mobileTextures.size).toBe(0);
  });

  it('lets a foreground cycle promote and use a queued prediction after its first caller leaves', async () => {
    const nativeLoad = install();
    const gate = Promise.withResolvers();
    const busy = manager._decodePool.run('busy', () => gate.promise);
    let active = true;
    const pending = manager.prepareClassicCombat(529, 9, 0, 400, () => active);
    await vi.waitFor(() => expect(manager._decodePool.stats.queued).toBe(1));
    const visible = manager.prefetchMobileCycle(400, 9, 0);
    await vi.waitFor(() => expect(manager._decodePool.stats.promoted).toBe(1));
    active = false;
    gate.resolve();
    await Promise.all([visible, busy]);
    expect(await pending).toBe(false);
    expect(manager._mobileTextures.size).toBe(0);
    expect(manager.mobileFrameTextureSync(400, 9, 0, 2).texture.frame.x).toBe(41);
    expect(request).toHaveBeenCalledOnce();
    expect(nativeLoad).not.toHaveBeenCalled();
  });

  it.each(['index', 'image'])('falls back after a broken combat %s and does not retry each frame', async failure => {
    const nativeLoad = install(async () => {
      if (failure === 'index') throw Error('digest mismatch');
      return shard4;
    });
    if (failure === 'image') request.mockResolvedValue(new Response('bad!'));
    await manager.prefetchMobileCycle(901, 9, 0);
    expect(nativeLoad).toHaveBeenCalledWith(4);
    expect(nativeLoad).toHaveBeenCalledTimes(failure === 'index' ? 1 : 2);
    manager._unloadAtlasPage('mobiles:4');
    expect((await manager.mobileFrameTexture(400, 10, 0, 1)).texture.frame.x).toBe(32);
    expect(fetchJsonVerified).toHaveBeenCalledTimes(3);
    expect(request).toHaveBeenCalledOnce();
  });

  it('only reads moving shards on demand, sharing a sheet across a page boundary, turns and wearers', async () => {
    const nativeLoad = install();
    await manager._classicPoseReady;
    expect(fetchJsonVerified).toHaveBeenCalledOnce();
    expect(request).not.toHaveBeenCalled();
    await Promise.all([
      manager.prefetchMobileCycle(901, 1, 0), manager.prefetchMobileCycle(529, 0, 0, 400),
      manager.mobileFrameTexture(400, 0, 0, 2),
    ]);
    expect(fetchJsonVerified).toHaveBeenCalledTimes(3);
    expect(fetchJsonVerified).toHaveBeenCalledWith('/assets/classic-poses/movement-' + 'b'.repeat(64) + '.json',
      expect.objectContaining({ sha256: 'b'.repeat(64), bytes: 201 }));
    for (const group of [0, 1, 2, 3, 15, 23, 24]) {
      await manager.prefetchMobileCycle(400, group, 1);
      for (const frame of [0, 1, 2]) {
        const pose = manager.mobileFrameTextureSync(400, group, 1, frame);
        expect(pose.frameCount).toBe(3);
        expect(pose.texture.frame.x).toBe(41 - frame * 20);
      }
    }
    const gear = manager.mobileFrameTextureSync(529, 0, 0, 2, 400, 3);
    expect(gear).toMatchObject({ cx: 11, cy: -5, frameCount: 2 });
    expect(gear.texture.frame.x).toBe(21);
    expect(request).toHaveBeenCalledOnce();
    expect(nativeLoad).not.toHaveBeenCalled();
  });

  it.each(['missing', 'incomplete', 'stale'])('keeps only the affected native page for a %s shard', async failure => {
    const nativeLoad = install(async () => {
      if (failure === 'missing') throw Error('404');
      const partial = structuredClone(shard4);
      if (failure === 'incomplete') partial.sources[4].frames.pop();
      else partial.sources[4].file = 'other.png';
      return partial;
    });
    await manager.prefetchMobileCycle(400, 0, 0);
    expect(nativeLoad).toHaveBeenCalledOnce();
    expect(nativeLoad).toHaveBeenCalledWith(4);
    expect(manager.mobileFrameTextureSync(400, 0, 0, 1).texture.frame.x).toBe(32);
    expect(manager.mobileFrameTextureSync(400, 0, 0, 2).texture.frame.x).toBe(41);
    await manager.prefetchMobileCycle(400, 0, 1);
    expect(fetchJsonVerified).toHaveBeenCalledTimes(3);
  });

  it('falls back for every source of one failed sheet without retrying its download', async () => {
    const nativeLoad = install();
    request.mockRejectedValue(new Error('offline'));
    await manager.prefetchMobileCycle(400, 2, 0);
    expect(nativeLoad).toHaveBeenCalledTimes(2);
    expect(request).toHaveBeenCalledOnce();
    manager._unloadAtlasPage('mobiles:4');
    expect((await manager.mobileFrameTexture(400, 2, 0, 1)).texture.frame.x).toBe(32);
    expect(request).toHaveBeenCalledOnce();
  });

  it('ignores a late movement index without starting an obsolete native fallback', async () => {
    const gate = Promise.withResolvers();
    const nativeLoad = install(() => gate.promise);
    const p = manager.prefetchMobileCycle(529, 0, 0, 400);
    await vi.waitFor(() => expect(fetchJsonVerified).toHaveBeenCalledTimes(2));
    manager.configureMobileAtlas(native);
    gate.resolve(shard4);
    await p;
    expect(request).not.toHaveBeenCalled();
    expect(nativeLoad).not.toHaveBeenCalled();
  });

  it('only speculates on compact sheets and never pulls full pages during a failed warmup', async () => {
    const nativeLoad = install();
    await manager._classicPoseReady;
    request.mockRejectedValue(new Error('offline'));
    await manager.prepareClassicStride(400, 0, 0);
    await manager.prepareClassicStride(529, 0, 0, 400);
    expect(request).toHaveBeenCalledOnce();
    expect(nativeLoad).not.toHaveBeenCalled();
    const visible = await manager.mobileFrameTexture(400, 0, 0, 0);
    expect(visible.texture.frame.x).toBe(10);
    expect(nativeLoad).toHaveBeenCalledOnce();
  });

  it('skips movement probes for a resident page or strip and retains prepared equipment across a stop', async () => {
    const nativeLoad = install();
    await manager._classicPoseReady;
    nativePage();
    await manager.prepareClassicStride(400, 0, 0);
    expect(fetchJsonVerified).toHaveBeenCalledOnce();
    expect(request).not.toHaveBeenCalled();
    manager._unloadAtlasPage('mobiles:4');
    await manager.prepareClassicStride(529, 0, 0, 400);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5000);
    trimClassicAtlases(manager, 9000);
    expect(manager.mobileFrameTextureSync(529, 0, 0, 1, 400).texture.frame.x).toBe(21);
    expect(nativeLoad).not.toHaveBeenCalled();
  });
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
