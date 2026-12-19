// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Texture } from 'pixi.js';
import { assets } from '../src/assets/asset-manager.js';
import { originalCharacterFrame, validCharacterAtlas, validCharacterFrame } from '../src/assets/originals-character-atlas.js';
import { characterPose, warmCharacterSet } from '../src/assets/originals-character-set.js';
import { acquireSprite, releaseSprite } from '../src/renderer/sprite-pool.js';
import { LAYER_HAIR } from '../src/shared/layers.js';

const atlas = { file: 'art/characters/elf/walk.png', w: 29, h: 64, scale: 7 };
const first = { x: 1, y: 3, w: 11, h: 21 };
const next = { x: 15, y: 12, w: 14, h: 52 };
const bytes = atlas.w * atlas.h * 4;

function bitmap(width = atlas.w, height = atlas.h) {
  return Object.assign(document.createElement('canvas'), { width, height, close: vi.fn() });
}

function fixture() {
  const manager = new assets.constructor();
  manager.graphicsVersion = 'originals';
  manager._gfxV2Revision = 'test';
  vi.stubGlobal('fetch', vi.fn(async () => new Response(new Blob(['PNG']), {
    headers: { 'content-type': 'image/png' },
  })));
  vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap()));
  return {
    manager,
    frame: (rect = first, sheet = atlas) => originalCharacterFrame(manager, sheet, rect),
    settle: () => Promise.all(manager._customMobileTextureLoads.values()),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Originals character sheets', () => {
  it('accepts only local character PNGs, integer sizes and rectangles inside the sheet', () => {
    expect(validCharacterAtlas(atlas)).toBe(true);
    expect(validCharacterFrame(atlas, next)).toBe(true);
    expect(validCharacterFrame(atlas, { x: 0, y: 0, w: 29, h: 64 })).toBe(true);
    expect(validCharacterAtlas({ ...atlas, w: 8192, scale: 8 })).toBe(true);
    expect(validCharacterFrame(null, first)).toBe(false);
    expect(validCharacterFrame(atlas, null)).toBe(false);
    for (const file of ['art/mobiles/walk.png', 'art/characters/../walk.png', 'https://other/art/characters/foo.png',
      'art/characters/foo.png?x=1', '/custom/other/art/characters/walk.png', 'art/characters/%2e%2e/foo.png', null]) {
      expect(validCharacterAtlas({ ...atlas, file })).toBe(false);
    }
    for (const patch of [{ scale: 0 }, { scale: 9 }, { scale: 2.5 }, { h: 0 }, { w: 8193 }, { w: '29' }]) {
      expect(validCharacterAtlas({ ...atlas, ...patch })).toBe(false);
    }
    for (const patch of [{ x: -1 }, { y: 0.5 }, { w: '5' }, { h: 0 }, { w: 15 }, { h: 53 }, { x: NaN }]) {
      expect(validCharacterFrame(atlas, { ...next, ...patch })).toBe(false);
    }
  });

  it('leaves Classic and invalid input untouched', async () => {
    const { manager, frame, settle } = fixture();
    expect(frame({ ...first, x: -1 })).toBeNull();
    manager.graphicsVersion = 'classic';
    expect(frame()).toBeNull();
    await settle();
    expect(fetch).not.toHaveBeenCalled();
    expect(manager._mobileTextures.size).toBe(0);
  });

  it('decodes once, uses exact physical bounds and exposes logical sizes and UVs', async () => {
    const { manager, frame, settle } = fixture();
    expect(frame()).toBeNull();
    expect(frame(next)).toBeNull();
    await settle();
    const a = frame(), b = frame(next);
    expect(a).toBeInstanceOf(Texture);
    expect(a.width).toBe(11 / 7);
    expect(a.height).toBe(3);
    expect(a.frame.x).toBe(1 / 7);
    expect(a.frame.y).toBe(3 / 7);
    expect(a.source.resolution).toBe(7);
    expect(a.source.pixelWidth).toBe(29);
    expect(b.source).toBe(a.source);
    expect(b.uvs.x0).toBeCloseTo(15 / 29);
    expect(b.uvs.y0).toBeCloseTo(12 / 64);
    expect(b.uvs.x2).toBeCloseTo(1);
    expect(b.uvs.y2).toBeCloseTo(1);
    expect(frame({ ...first }, { ...atlas, file: '/custom/nodeuo-originals/' + atlas.file })).toBe(a);
    expect(fetch).toHaveBeenCalledExactlyOnceWith('/custom/nodeuo-originals/art/characters/elf/walk.png?v=test',
      expect.any(Object));
    expect(globalThis.createImageBitmap).toHaveBeenCalledOnce();
    expect(manager.gfxV2Stats).toMatchObject({ decoded: 1, liveTextures: 2, liveBytes: bytes });
    manager._invalidateMobileArt();
  });

  it('uses only five hair textures for a thousand poses across a hundred actions', async () => {
    const { manager, settle } = fixture();
    const equipment = new Map([[LAYER_HAIR, { itemId: 8244 }]]);
    const directions = [0, 1, 2, 3, 4];
    const hair = Object.fromEntries(directions.map(d => [d, [
      { x: d * 5, y: 36, w: 5, h: 5, cx: 2, cy: 4 },
    ]]));
    const body = {};
    for (let group = 0; group < 100; group++) {
      body[group] = Object.fromEntries(directions.map(d => [d, [0, 1].map(phase => ({
        x: phase * 8, y: 0, w: 8, h: 20, cx: 4, cy: 19, points: { head: [4, 3 + phase] },
      }))]));
    }
    manager._originalArt = { characterSets: {
      605: { world: `/custom/nodeuo-originals/characters/world-605-${'a'.repeat(64)}.json` },
    } };
    fetch.mockResolvedValueOnce(Response.json({
      format: 'nodeuo.character-world', schemaVersion: 1, wearer: 605,
      atlases: [atlas], layouts: { body, hair: { '*': hair } },
      parts: { skin: { atlas: 0, layout: 'body' }, braid: { atlas: 0, layout: 'hair', attach: 'head' } },
      looks: [{ body: 'skin', slots: { [LAYER_HAIR]: [{ items: [8244], part: 'braid' }] } }],
    }));
    const [look] = await warmCharacterSet(manager, 605);
    const track = look.slots.get(LAYER_HAIR).get(8244);
    expect(track.size).toBe(1);
    expect(track.get('*').flat()).toHaveLength(5);
    const draw = (group, direction, phase) => characterPose(manager, 605, equipment, group, direction, phase);
    expect(draw(0, 0, 0)).toBeNull();
    await settle();
    const textures = new Set(), anchors = new Set();
    for (let group = 0; group < 100; group++) for (const d of directions) for (const phase of [0, 1]) {
      const piece = draw(group, d, phase).layers.get(LAYER_HAIR);
      textures.add(piece.texture);
      anchors.add(piece.cy);
    }
    expect(textures.size).toBe(5);
    expect(anchors.size).toBe(2);
    expect(manager.gfxV2Stats).toMatchObject({ decoded: 1, liveTextures: 7, liveBytes: bytes });
    expect(manager._mobileTextures.size).toBe(7);
    manager._invalidateMobileArt();
    expect(manager.gfxV2Stats).toMatchObject({ liveBytes: 0, liveTextures: 0 });
  });

  it('keeps the whole sheet while a pooled sprite is live and retires its pixels once', async () => {
    const { manager, frame, settle } = fixture();
    manager.runtimeProfile = { originalsBytes: bytes - 1 };
    frame();
    await settle();
    const a = frame(), b = frame(next);
    const one = acquireSprite(a), two = acquireSprite(a);
    const resource = a.source.resource;
    releaseSprite(one);
    manager.trimTravelTextures(performance.now() + 90_000);
    expect(two.texture).toBe(a);
    expect(a.destroyed).toBe(false);
    expect(b.destroyed).toBe(false);
    expect(resource.close).not.toHaveBeenCalled();
    releaseSprite(two);
    manager.trimTravelTextures(performance.now() + 180_000);
    expect(a.destroyed && b.destroyed).toBe(true);
    expect(resource.close).toHaveBeenCalledOnce();
    expect(manager._originalWorldImages.size).toBe(0);
    expect(manager._gfxV2Owners.size).toBe(0);
    expect(manager._mobileTextures.size).toBe(0);
    expect(manager.gfxV2Stats).toMatchObject({ liveBytes: 0, liveTextures: 0 });
    expect(frame(next)).toBeNull();
    await settle();
    expect(frame(next).source.resource).not.toBe(resource);
    manager._invalidateMobileArt();
  });

  it('defers LRU disposal of visible frames through a cache reset', async () => {
    const { manager, frame, settle } = fixture();
    manager.runtimeProfile = { cacheLimits: { anim: 1 } };
    frame();
    await settle();
    const a = frame(), sprite = acquireSprite(a), resource = a.source.resource;
    const b = frame(next);
    expect(manager._mobileTextures.size).toBe(1);
    expect(a.destroyed).toBe(false);
    expect(b.source).toBe(a.source);
    manager._invalidateMobileArt();
    expect(b.destroyed).toBe(true);
    expect(sprite.texture.source.resource).toBe(resource);
    expect(resource.close).not.toHaveBeenCalled();
    releaseSprite(sprite);
    expect(resource.close).toHaveBeenCalledOnce();
    expect(manager.gfxV2Stats).toMatchObject({ liveBytes: 0, liveTextures: 0 });
  });

  it('counts large sheets once under the hard byte budget and protects active sprites', async () => {
    const { manager, frame, settle } = fixture();
    const sheet = { ...atlas, w: 8192, h: 4096, scale: 4 };
    const sheetBytes = sheet.w * sheet.h * 4;
    manager.runtimeProfile = { atlasBytes: 2 * sheetBytes };
    globalThis.createImageBitmap.mockImplementation(async () => bitmap(sheet.w, sheet.h));
    const load = async id => {
      const page = { ...sheet, file: `art/characters/${id}.png` };
      expect(frame(first, page)).toBeNull();
      await settle();
      return frame(first, page);
    };
    const visible = await load('elf');
    const sprite = acquireSprite(visible);
    expect(frame(next, { ...sheet, file: 'art/characters/elf.png' }).source).toBe(visible.source);
    expect(manager.gfxV2Stats.liveBytes).toBe(sheetBytes);
    const cold = await load('human');
    const latest = await load('gargoyle');
    expect(visible.destroyed).toBe(false);
    expect(cold.destroyed).toBe(true);
    expect(latest.destroyed).toBe(false);
    expect(manager.gfxV2Stats.liveBytes).toBe(2 * sheetBytes);
    releaseSprite(sprite);
    manager._invalidateMobileArt();
    expect(manager.gfxV2Stats).toMatchObject({ liveBytes: 0, liveTextures: 0 });
  });

  it('backs off after failed loads and bad sizes, then retries the entire sheet', async () => {
    const { manager, frame, settle } = fixture();
    let now = 100;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    fetch.mockResolvedValueOnce(new Response(null, { status: 404 }));
    const bad = bitmap(30, 64);
    globalThis.createImageBitmap.mockResolvedValueOnce(bad);
    for (let attempt = 1; attempt <= 2; attempt++) {
      expect(frame()).toBeNull();
      await settle();
      expect(frame(next)).toBeNull();
      await settle();
      expect(fetch).toHaveBeenCalledTimes(attempt);
      expect(manager.gfxV2Stats.liveBytes).toBe(0);
      now += 6000;
    }
    expect(bad.close).toHaveBeenCalledOnce();
    expect(frame()).toBeNull();
    await settle();
    expect(frame()).toBeInstanceOf(Texture);
    expect(manager._gfxV2RetryAt.size).toBe(0);
    expect(manager.gfxV2Stats).toMatchObject({ failures: 2, decoded: 1 });
    manager._invalidateMobileArt();
  });

  it('discards a decode completed after invalidation', async () => {
    const { manager, frame, settle } = fixture();
    const stale = bitmap();
    globalThis.createImageBitmap.mockImplementationOnce(async () => {
      manager._invalidateMobileArt();
      return stale;
    });
    frame();
    await settle();
    expect(stale.close).toHaveBeenCalledOnce();
    expect(manager._mobileTextures.size).toBe(0);
    expect(manager.gfxV2Stats).toMatchObject({ liveBytes: 0, liveTextures: 0, failures: 0 });
  });
});
