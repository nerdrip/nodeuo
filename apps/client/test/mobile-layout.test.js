// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { assets } from '../src/assets/asset-manager.js';
import { animationBank, idleAction } from '../src/assets/mobile-atlas.js';
import { configureOriginalMobiles, unpackMobileKey } from '../src/assets/original-mobile-keys.js';
import * as assetFetch from '../src/assets/asset-fetch.js';
import { initializeGfxV2 } from '../src/assets/gfxv2.js';
import { MobileAnimation, resolveRenderableGroup } from '../src/renderer/mobile-animation.js';

const actionMap = (...ids) => Object.fromEntries(ids.map(i => [i, { dirs: { 0: [{ w: 17, h: 22 }] } }]));
const old = assets.mobilesAtlas;
afterEach(() => {
  assets.mobilesAtlas = old;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('retail animation layout', () => {
  it('uses the high bank for a bird including stand and flight, and the low bank for redirected monsters', () => {
    assets.mobilesAtlas = {
      animationLayout: 2,
      mobTypes: {
        6: { type: 'ANIMAL', flags: 0x28 },
        52: { type: 'ANIMAL', flags: 0x20 },
        206: { type: 'MONSTER', flags: 0x40 },
        831: { type: 'ANIMAL', flags: 0x10008 },
      },
      bodies: {
        6: { actions: actionMap(0, 1, 2, 4, 17, 19) },
        52: { actions: actionMap(0, 1, 2, 4) },
        206: { actions: actionMap(0, 1, 2, 5) },
        831: { actions: actionMap(0, 1, 2, 3, 22, 24, 25) },
      },
    };
    expect(resolveRenderableGroup(6, 'idle', {}, 0)).toBe(1);
    expect(resolveRenderableGroup(6, 'run', {}, 0)).toBe(19);
    expect(resolveRenderableGroup(6, 'walk', {}, 0)).toBe(0);
    expect(resolveRenderableGroup(52, 'idle', {}, 0)).toBe(1);
    expect(resolveRenderableGroup(52, 'run', {}, 0)).toBe(0);
    expect(resolveRenderableGroup(206, 'idle', {}, 0)).toBe(2);
    expect(resolveRenderableGroup(831, 'idle', {}, 0)).toBe(25);
    expect(assets._tryMobileFrame(6, 31, 0, 0).action).toBe(1);
    expect(assets._tryMobileFrame(831, 31, 0, 0).action).toBe(25);
    expect(animationBank(315, { type: 'MONSTER', flags: 0x400 })).toBe('people');
    expect(idleAction(400)).toBe(4);
  });

  it('does not show a placeholder monster on a cold Classic shard', () => {
    const m = new assets.constructor();
    m.graphicsVersion = 'classic';
    m.configureMobileAtlas({ shardSize: 64, shards: { 11: { file: 'cold' } }, bodies: {
      28: { actions: actionMap(0, 1) },
    } });
    vi.spyOn(m, 'ensureMobileBody').mockResolvedValue(false);
    m._mobileShardLoads.set('cold', Promise.resolve(false));
    expect(m._mobileFrameMeta(717, 0, 0, 0)).toBeNull();
    m._mobileFailedShards.add('cold');
    expect(m._mobileFrameMeta(717, 0, 0, 0)?.realBody).toBe(28);
  });

  it('resolves Classic UOP equipment for the Gargoyle separately, including sparse strips', () => {
    const m = new assets.constructor();
    m.graphicsVersion = 'classic';
    const pose = { w: 10, h: 12, page: 27 };
    const actions = { ...actionMap(1, 3, 8), 37: { dirs: { 0: [null, pose, null] } } };
    m.configureMobileAtlas({ animationLayout: 2, mobTypes: {
      668: { type: 'EQUIPMENT', flags: 0x10000 }, 669: { type: 'EQUIPMENT', flags: 0 },
    }, bodies: { 668: { actions }, 669: { actions } } });
    const read = (group, wearer = 666, facing = 0) => m._tryMobileFrame(668, group, facing, 0, wearer);
    expect(m.mobileActionExists(668, 4, 0, 666)).toBe(true);
    expect(read(4)).toMatchObject({ action: 37, frameCount: 3, meta: pose });
    expect(m._tryMobileFrame(668, 4, 0, 2, 667).meta).toBe(pose);
    expect([0, 2, 7].map(g => read(g).action)).toEqual([1, 3, 8]);
    expect(read(4, 400)).toBeNull();
    expect(read(4, 666, 4)).toBeNull();
    expect(read(25)).toBeNull();
    expect(m.mobileActionExists(668, 4)).toBe(false);
    expect(m.mobileActionExists(669, 4, 0, 666)).toBe(false);
    Object.assign(actions, actionMap(4, 24));
    expect(read(4, 667).action).toBe(37);
    expect(read(4, 400).action).toBe(4);
    expect(read(2).action).toBe(24);
    m._customMobileBodies.set(668, { actions });
    expect(read(4).action).toBe(4);
    m._customMobileBodies.clear();
    m.graphicsVersion = 'originals';
    expect(read(4).action).toBe(4);
  });

  it('does not animate a book walking when its reverse idle facing is concealed', () => {
    const previous = assets.graphicsVersion;
    try {
      assets.graphicsVersion = 'classic';
      assets.mobilesAtlas = { animationLayout: 2, mobTypes: { 329: { type: 'EQUIPMENT', flags: 0x10000 } },
        bodies: { 329: { actions: { ...actionMap(37), 1: { dirs: { 4: [{ w: 1, h: 2 }] } } } } } };
      expect(assets.mobileActionExists(329, 0, 4, 666)).toBe(true);
      const group = resolveRenderableGroup(329, 'idle', {}, 4, 666);
      expect(group).toBe(4);
      expect(assets._tryMobileFrame(329, group, 4, 0, 666)).toBeNull();
    } finally { assets.graphicsVersion = previous; }
  });

  it('does not turn a missing equipment frame or a missing facing into a creature or a walk', () => {
    const m = new assets.constructor();
    m.configureMobileAtlas({ bodies: {
      28: { actions: actionMap(0) }, 401: { actions: actionMap(0, 4) },
    } });
    expect(m._mobileFrameMeta(717, 0, 0, 0, true)).toBeNull();
    expect(m._mobileFrameMeta(401, 4, 3, 0, 400)).toBeNull();
    expect(m._mobileFrameMeta(401, 14, 0, 0, 400)).toBeNull();
    expect(m.mobileActionExists(401, 4, 3, 400)).toBe(false);
  });

  it('does not apply an old body when an asynchronous load finishes after a transformation', async () => {
    const animation = new MobileAnimation();
    animation.body = 400;
    vi.spyOn(assets, 'mobileFrameTexture').mockResolvedValue({ texture: {}, frameCount: 1 });
    vi.spyOn(assets, 'prefetchMobileCycle').mockResolvedValue();
    const pending = animation.resolveTexture();
    animation.setBody(6);
    expect(await pending).toBeNull();
    expect(animation._currentTex).toBeNull();
  });

  it('keeps old painted keys when the same frame moves to a different atlas page', () => {
    const key = (((257 * 4096 + 3401) * 4096 + 2301) * 1024 + 88) * 1024 + 121;
    expect(unpackMobileKey(key, { w: 88, h: 121 })).toBe('gfxv2/ai4x/hd/mobiles/257/3401-2301-88-121.png');
    expect(unpackMobileKey(key, { w: 14, h: 20 })).toBeNull();
    expect(unpackMobileKey(undefined, {})).toBeNull();
  });

  it('uses the verified portable key table without replacing native geometry or reloading a shard', async () => {
    const native = { animationLayout: 2, bodies: {} };
    const manager = { mobilesAtlas: native, _originalArt: { updatedAt: 'newer' } };
    const index = { version: 1, revision: 'a'.repeat(64), art: 'older',
      shards: { 6: { sha256: 'b'.repeat(64), bytes: 42 } } };
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(index)));
    const shard = vi.spyOn(assetFetch, 'fetchJsonVerified').mockResolvedValue({
      '400/4/0': [(26 * 1024) + 60],
    });
    await configureOriginalMobiles(manager, native, { bodies: {} });
    const info = { realBody: 400, action: 4, direction: 0, frame: 0, meta: { page: 45, w: 26, h: 60 } };
    expect(await manager._originalMobileKey(info)).toBe('gfxv2/ai4x/hd/mobiles/000/0-0-26-60.png');
    expect(await manager._originalMobileKey({ ...info, frame: 1 })).toBeNull();
    expect(shard).toHaveBeenCalledTimes(1);
    expect(manager.mobilesAtlas).toBe(native);
  });

  it('keeps new mobile geometry when a tile hot reload still uses a private support manifest', async () => {
    const m = new assets.constructor();
    m.graphicsVersion = 'originals';
    m.configureMobileAtlas({ animationLayout: 2, bodies: {} });
    m._gfxV2IndexPromise = Promise.resolve({ scale: 4, metadata: { static: 'private.json' } });
    m._originalArtPromise = Promise.resolve({ schemaVersion: 1, replacements: {} });
    vi.spyOn(assetFetch, 'fetchJson').mockResolvedValue({ tiles: { 0x4010: { file: 'tile.png', scale: 4 } } });
    await initializeGfxV2(m, ['static']);
    expect(m._originalsFromClassic).toBe(true);
    expect(m._assetOverrides.static.get(16)?.file).toBe('tile.png');
  });

  it('preloads an alternate pose and inherits flight only for painted birds with flight frames', async () => {
    const m = new assets.constructor();
    m.configureMobileAtlas({ animationLayout: 2, mobTypes: { 6: { type: 'ANIMAL', flags: 0x28 } },
      bodies: { 6: { actions: actionMap(0, 1, 19) } } });
    const load = vi.spyOn(m, 'mobileFrameTexture').mockResolvedValue(null);
    await m.prefetchMobileCycle(6, 12, 0);
    expect(load).toHaveBeenCalledWith(6, 12, 0, 0);
    m._customMobileBodies.set(6, { type: 'MONSTER', actions: actionMap(0, 1, 19) });
    expect(m.mobileBodyInfo(6).flags).toBe(8);
    delete m._customMobileBodies.get(6).actions[19];
    expect(m.mobileBodyInfo(6).flags).toBeUndefined();
  });
});
