// @vitest-environment happy-dom
import { Assets, CompressedSource, ImageSource, Texture } from 'pixi.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assets } from '../src/assets/asset-manager.js';
import { trimClassicAtlases } from '../src/assets/classic-atlas-cache.js';
import { SpritePool } from '../src/renderer/sprite-pool.js';

const body = 400, alias = 901, armour = 740, other = 401;
const rect = (u, v, page = 4) => Object.freeze({ page, u, v, w: 17, h: 23, cx: 9, cy: -2 });
let manager, now, pool, pages;

function atlas() {
  return {
    aliases: { [alias]: { trueBody: body } },
    bodies: {
      [body]: { actions: {
        4: { dirs: {
          0: [rect(19, 143), rect(42, 143), rect(64, 143), rect(86, 143)],
          1: [rect(114, 173)],
        } },
        0: { dirs: { 2: [rect(200, 201), rect(222, 201)] } },
        9: { dirs: { 1: [rect(310, 201), rect(17, 319, 5)] } },
      } },
      [armour]: { actions: { 4: { dirs: { 0: [rect(17, 311), rect(36, 311)] } } } },
      [other]: { actions: { 4: { dirs: { 0: [rect(5, 379)] } } } },
    },
  };
}

function page(index = 4, format = 'bc7-rgba-unorm') {
  const key = 'mobiles:' + index;
  const width = 512, height = 512;
  let source;
  if (format === 'png') {
    const canvas = Object.assign(document.createElement('canvas'), { width, height });
    source = new ImageSource({ resource: canvas });
  } else {
    const data = new Uint8Array(width * height / (format === 'bc1-rgba-unorm' ? 2 : 1));
    // Distinct bytes for each block row make a vertical offset error visible.
    for (let i = 0; i < data.length; i++) data[i] = Math.floor(i / (4 * width)) + i % 127;
    source = new CompressedSource({ resource: [data], width, height, format, scaleMode: 'nearest' });
  }
  const texture = new Texture({ source });
  texture._uoAtlasPageKey = key;
  texture._uoAtlasPageKind = 'mobiles';
  texture._uoReferenceUrl = '/assets/mobiles-atlas-page-' + index + '-aaaaaaaaaaaaaaaa.png';
  texture._uoAtlasPageUrl = format === 'png' ? texture._uoReferenceUrl
    : '/assets/mobiles-atlas-page-' + index + '-bbbbbbbbbbbbbbbb.ktx2';
  pages.set(texture._uoAtlasPageUrl, texture);
  manager._atlasPages.set(key, texture);
  manager._atlasPageBytes.set(key, width * height * 4);
  manager._atlasPageTelemetry.set(key, {
    key, kind: 'mobiles', page: index, format: format === 'png' ? 'png' : 'ktx2',
    url: texture._uoAtlasPageUrl, lastUsedAt: Date.now(), loadedAt: Date.now(), touches: 0,
    decodedBytes: width * height * 4, transferredBytes: 0, loads: 1, loadMs: 0,
  });
  return texture;
}

function trim(ms = 5000, inactive = false) {
  now += ms;
  trimClassicAtlases(manager, now, inactive);
}

beforeEach(() => {
  now = 100_000;
  vi.spyOn(Date, 'now').mockImplementation(() => 1_700_000_000_000 + now);
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  pages = new Map();
  vi.spyOn(Assets, 'unload').mockImplementation(async url => pages.get(url)?.destroy(true));
  manager = new assets.constructor();
  manager.graphicsVersion = 'classic';
  manager.runtimeProfile = { ...manager.runtimeProfile, classicAtlasBytes: 512 * 1024 };
  manager.configureMobileAtlas(atlas());
  pool = new SpritePool(0);
});

afterEach(() => {
  pool.destroyAll();
  manager._capCache(manager._mobileTextures, 0);
  for (const texture of manager._atlasPages.values()) texture.destroy(true);
  vi.restoreAllMocks();
});

describe('Classic mobile atlas strips', () => {
  it('keeps an independent block-aligned strip, original PNG registration and exact frame geometry', () => {
    const full = page();
    const pixels = full.source.resource[0];
    const pose = manager.mobileFrameTextureSync(alias, 4, 0, 0);
    expect(pose).toMatchObject({ w: 17, h: 23, cx: 9, cy: -2, frameCount: 4 });
    expect(manager.mobileFrameTextureSync(body, 4, 0, 0)).toBe(pose);
    const { frame, source, _uoAtlasPageKey: key } = pose.texture;
    expect(key).toMatch(/^mobiles:4:/);
    expect(manager._atlasPageTelemetry.get(key)).toMatchObject({ compact: true, kind: 'mobiles', page: 4 });
    expect(manager._atlasPageUseCounts.get('mobiles:4') ?? 0).toBe(0);
    expect(pose.texture._uoAtlasPageUrl).toBe(full._uoReferenceUrl);
    expect(pose.texture._uoAtlasOriginalFrame).toMatchObject({ x: 19, y: 143, width: 17, height: 23 });
    expect(frame).toMatchObject({ x: 19, width: 17, height: 23 });
    expect(source).not.toBe(full.source);
    expect(source.scaleMode).toBe('nearest');
    expect(source.pixelWidth).toBe(512);
    expect(source.pixelHeight % 4).toBe(0);
    expect(source.pixelHeight).toBeLessThanOrEqual(128);
    const [strip] = source.resource;
    const top = 143 - frame.y;
    expect(top % 4).toBe(0);
    expect(strip.buffer).not.toBe(pixels.buffer);
    expect(strip.byteLength).toBe(512 * source.pixelHeight);
    expect(strip.every((byte, i) => byte === pixels[top * 512 + i])).toBe(true);
    trim();
    expect(full.destroyed).toBe(true);
    expect(manager.atlasPageStats.payloadBytes).toBe(strip.byteLength);
    expect(pose.texture.destroyed || source.destroyed).toBe(false);
  });

  it('uses unseen actions and facings after trimming without reloading the full page', async () => {
    page();
    const first = manager.mobileFrameTextureSync(body, 4, 0, 0);
    trim();
    expect(manager._atlasPages.has('mobiles:4')).toBe(false);
    const load = vi.spyOn(manager, '_loadAtlasPageUncached').mockResolvedValue(null);
    await manager.prefetchMobileCycle(alias, 0, 2);
    const walk = await manager.mobileFrameTexture(body, 0, 2, 1);
    const turn = manager.mobileFrameTextureSync(body, 4, 1, 0);
    expect(load).not.toHaveBeenCalled();
    expect(walk.texture.source).toBe(first.texture.source);
    expect(turn.texture.source).toBe(first.texture.source);
    expect(walk.texture._uoAtlasOriginalFrame).toMatchObject({ x: 222, y: 201 });
    expect(turn.texture._uoAtlasOriginalFrame).toMatchObject({ x: 114, y: 173 });
    expect(walk.texture.frame.y - turn.texture.frame.y).toBe(28);
  });

  it('separates wearables on the same page and samples their cycle at the wearer phase', async () => {
    page();
    const wearer = manager.mobileFrameTextureSync(body, 4, 0, 0);
    const first = manager.mobileFrameTextureSync(armour, 4, 0, 0, body, wearer.frameCount);
    expect(first.texture._uoAtlasPageKey).not.toBe(wearer.texture._uoAtlasPageKey);
    expect(first.texture.source).not.toBe(wearer.texture.source);
    trim();
    const load = vi.spyOn(manager, '_loadAtlasPageUncached').mockResolvedValue(null);
    await manager.prefetchMobileCycle(armour, 4, 0, body);
    const frames = [0, 1, 2, 3].map(i => manager.mobileFrameTextureSync(armour, 4, 0, i, body, 4));
    expect(frames.map(f => f.texture._uoAtlasOriginalFrame.x)).toEqual([17, 17, 36, 36]);
    expect(frames[3]).toBe(await manager.mobileFrameTexture(armour, 4, 0, 1, body));
    expect(frames[3].texture.source).toBe(first.texture.source);
    expect(load).not.toHaveBeenCalled();
  });

  it('fetches only a missing cycle page and does not mistake a different body for a resident one', async () => {
    page();
    const first = manager.mobileFrameTextureSync(body, 4, 0, 0);
    trim();
    const load = vi.spyOn(manager, '_loadAtlasPageUncached').mockImplementation(async (_, index) => page(index));
    expect(manager.mobileFrameTextureSync(other, 4, 0, 0)).toBeNull();
    await manager.prefetchMobileCycle(body, 9, 1);
    expect(load.mock.calls.map(([, index]) => index)).toEqual([5]);
    expect(manager.mobileFrameTextureSync(body, 9, 1, 0).texture.source).toBe(first.texture.source);
    expect(manager.mobileFrameTextureSync(body, 9, 1, 1).texture._uoAtlasPageKey).toMatch(/^mobiles:5:/);
    const second = await manager.mobileFrameTexture(other, 4, 0, 0);
    expect(load.mock.calls.map(([, index]) => index)).toEqual([5, 4]);
    expect(second.texture.source).not.toBe(first.texture.source);
    expect(manager.mobileFrameTextureSync(body, 4, 0, 0)).toBe(first);
  });

  it('keeps a sprite alive across a revision but never serves its stale strip to the new atlas', async () => {
    page();
    const old = manager.mobileFrameTextureSync(body, 4, 0, 0).texture;
    const sprite = pool.acquire(old);
    trim();
    const changed = atlas();
    changed.bodies[body].actions = { 4: { dirs: { 0: [rect(41, 410)] } } };
    manager.configureMobileAtlas(changed);
    trim(5000, true);
    expect(sprite.texture).toBe(old);
    expect(old.destroyed).toBe(false);
    expect(manager.mobileFrameTextureSync(body, 4, 0, 0)).toBeNull();
    vi.spyOn(manager, '_loadAtlasPageUncached').mockImplementation(async (_, index) => page(index));
    const fresh = await manager.mobileFrameTexture(body, 4, 0, 0);
    expect(fresh.texture.source).not.toBe(old.source);
    expect(fresh.texture._uoAtlasOriginalFrame).toMatchObject({ x: 41, y: 410 });
    pool.release(sprite);
    expect(old.destroyed).toBe(true);
    expect(fresh.texture.destroyed).toBe(false);
  });

  it('stops copying strips when the next one would exceed half of a full page', () => {
    const full = page();
    // Two 120-pixel strips fit in the 256-pixel allowance, a third does not.
    const sources = [body, armour, other].map((id, i) => {
      const top = 17 + 144 * i;
      manager.mobilesAtlas.bodies[id].actions = { 4: { dirs: { 0: [rect(15, top), rect(25, top + 92)] } } };
      return manager.mobileFrameTextureSync(id, 4, 0, 0).texture.source;
    });
    expect(sources[0]).not.toBe(full.source);
    expect(sources[1]).not.toBe(full.source);
    expect(sources[2]).toBe(full.source);
    expect(manager.atlasPageStats.compactPages).toBe(2);
  });

  it('retires old outfits by page count when their byte cost is small', () => {
    manager.runtimeProfile.atlasPages = 1;
    manager.runtimeProfile.classicAtlasBytes = 8 * 1024 * 1024;
    page();
    const active = manager.mobileFrameTextureSync(body, 4, 0, 0);
    const sprite = pool.acquire(active.texture);
    const idle = manager.mobileFrameTextureSync(armour, 4, 0, 0, body);
    trim();
    expect(manager.atlasPageStats.compactPages).toBe(2);
    trim(61_000);
    expect(manager.atlasPageStats.compactPages).toBe(1);
    expect(idle.texture.destroyed).toBe(true);
    expect(sprite.texture.destroyed).toBe(false);
    pool.release(sprite);
  });

  it('avoids a second allocation if another body still needs the entire atlas', () => {
    const full = page();
    manager.mobilesAtlas.bodies[body].actions[8] = { dirs: { 2: [rect(104, 407)] } };
    const dense = manager.mobileFrameTextureSync(body, 4, 0, 0);
    const sparse = manager.mobileFrameTextureSync(armour, 4, 0, 0, body);
    expect(dense.texture.source).toBe(full.source);
    expect(sparse.texture.source).toBe(full.source);
    expect(manager.atlasPageStats.compactPages).toBe(0);
  });

  it.each(['png', 'originals', 'bc1-rgba-unorm', 'dense'])('keeps the full page for %s', async mode => {
    const full = page(4, mode === 'png' || mode === 'bc1-rgba-unorm' ? mode : undefined);
    if (mode === 'dense') manager.mobilesAtlas.bodies[body].actions[8] = { dirs: { 2: [rect(104, 407)] } };
    if (mode === 'originals') {
      manager.graphicsVersion = 'originals';
      manager._originalsFromClassic = true;
      manager._originalArt = { schemaVersion: 1, replacements: {} };
    }
    const pose = await manager.mobileFrameTexture(body, 4, 0, 0);
    expect(pose.texture.source).toBe(full.source);
    expect(pose.texture.frame).toMatchObject({ x: 19, y: 143, width: 17, height: 23 });
    expect(pose.texture._uoAtlasPageKey).toBe('mobiles:4');
    expect(manager.atlasPageStats.compactPages).toBe(0);
  });
});
