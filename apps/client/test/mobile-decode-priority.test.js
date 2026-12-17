// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Texture } from 'pixi.js';
import { assets } from '../src/assets/asset-manager.js';
import * as gfx from '../src/assets/gfxv2.js';
import { AsyncWorkPool } from '../src/shared/runtime-governor.js';

afterEach(() => vi.restoreAllMocks());

describe('mobile animation decode priority', () => {
  it('promotes only the opening Classic outfit page, joining the existing load', async () => {
    const manager = new assets.constructor();
    const pool = manager._decodePool = new AsyncWorkPool(1);
    const gate = Promise.withResolvers();
    const active = pool.run('active', () => gate.promise);
    manager.graphicsVersion = 'classic';
    const frames = [8, 9].map(page => ({ page, u: 1, v: 1, w: 12, h: 12 }));
    manager.configureMobileAtlas({ bodies: { 468: { actions: { 4: { dirs: { 1: frames } } } } } });
    const order = [];
    vi.spyOn(manager, '_loadAtlasPageUncached').mockImplementation(async (_, page) => order.push(page));
    const terrain = pool.run('terrain', () => order.push('terrain'), { priority: 1 });
    const queued = manager._loadAtlasPage('mobiles', 8, 3);
    const cycle = manager.prefetchMobileCycle(468, 4, 1, 400);
    await vi.waitFor(() => expect(pool.stats.promoted).toBe(1));
    gate.resolve();
    await Promise.all([active, queued, cycle, terrain]);
    expect(order).toEqual([8, 'terrain', 9]);
    expect(pool.stats.maxActive).toBe(1);
  });

  it('continues past a full page of promoted slots after queue compaction', async () => {
    const pool = new AsyncWorkPool(1);
    const gate = Promise.withResolvers();
    const active = pool.run('active', () => gate.promise);
    const frames = Array.from({ length: 1030 }, (_, i) => pool.run(i, () => i));
    for (let i = 0; i < frames.length; i++) pool.promote(i);
    const last = pool.run('last', () => 'ok');
    gate.resolve();
    await Promise.all([active, ...frames]);
    expect(await last).toBe('ok');
    expect(pool.stats.completed).toBe(1032);
  });

  it('lets a first pose and the displayed frame overtake speculative Originals frames', async () => {
    const manager = new assets.constructor();
    const pool = manager._decodePool = new AsyncWorkPool(1);
    const gate = Promise.withResolvers();
    const active = pool.run('active', () => gate.promise);
    manager.graphicsVersion = 'originals';
    manager._originalsFromClassic = true;
    const frames = Array.from({ length: 5 }, (_, i) => ({ page: 0, u: i, v: 0, w: 1, h: 1, cx: 0, cy: 0 }));
    manager.configureMobileAtlas({ bodies: { 1: { actions: { 2: { dirs: { 0: frames } } } } } });
    const order = [];
    vi.spyOn(gfx, 'loadGfxV2Texture').mockImplementation(async (_, file) => {
      order.push(Number(file.split('/').pop().split('-')[0]));
      return new Texture();
    });
    const cycle = manager.prefetchMobileCycle(1, 2, 0);
    await vi.waitFor(() => expect(pool.stats.queued).toBe(5));
    const terrain = pool.run('terrain', () => order.push('terrain'), { priority: 1 });
    expect(manager.mobileFrameTextureSync(1, 2, 0, 3)).toBeNull();
    expect(manager.mobileFrameTextureSync(1, 2, 0, 3)).toBeNull();
    const display = manager.mobileFrameTexture(1, 2, 0, 3);
    expect(pool.stats).toMatchObject({ queued: 6, active: 1, promoted: 1 });
    gate.resolve();
    const [frame] = await Promise.all([display, active, terrain, cycle]);
    expect(order).toEqual([0, 3, 'terrain', 1, 2, 4]);
    expect(manager.mobileFrameTextureSync(1, 2, 0, 3)).toBe(frame);
    expect(manager._customMobileTextureLoads.size).toBe(0);
    expect(pool.stats).toMatchObject({ queued: 0, completed: 7, promoted: 1, maxActive: 1 });
    for (const { texture } of manager._mobileTextures.values()) texture.destroy(true);
  });

  it('never starts a promoted job twice when a second worker drains its original queue', async () => {
    const pool = new AsyncWorkPool(2);
    const gate = Promise.withResolvers(), visible = Promise.withResolvers();
    const first = pool.run('a', () => gate.promise);
    const second = pool.run('b', () => gate.promise);
    const decode = vi.fn(() => visible.promise);
    const frame = pool.run('frame', decode, { priority: 2 });
    const next = pool.run('next', () => 'ok', { priority: 2 });
    expect(pool.promote('a')).toBe(false);
    expect(pool.promote('frame')).toBe(true);
    expect(pool.promote('frame')).toBe(false);
    expect(pool.run('frame', decode)).toBe(frame);
    gate.resolve();
    expect(await next).toBe('ok');
    expect(decode).toHaveBeenCalledOnce();
    visible.resolve(10);
    expect(await frame).toBe(10);
    await Promise.all([first, second]);
    expect(pool.stats).toMatchObject({ maxActive: 2, completed: 4, promoted: 1 });
  });

  it('can cancel and replace a promoted key before it starts', async () => {
    const pool = new AsyncWorkPool(1);
    const gate = Promise.withResolvers();
    const active = pool.run('active', () => gate.promise);
    const stale = vi.fn();
    const old = pool.run('frame', stale);
    expect(pool.promote('frame')).toBe(true);
    expect(pool.cancel('frame')).toBe(true);
    expect(await old).toBeNull();
    const current = pool.run('frame', () => 1);
    gate.resolve();
    await active;
    expect(await current).toBe(1);
    expect(stale).not.toHaveBeenCalled();
    expect(pool.stats).toMatchObject({ queued: 0, completed: 2, cancelled: 1 });
  });
});
