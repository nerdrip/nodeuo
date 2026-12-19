// @vitest-environment happy-dom
import { ImageSource, Sprite, Texture } from 'pixi.js';
import { describe, expect, it, vi } from 'vitest';
import { assets } from '../src/assets/asset-manager.js';
import { ChunkVisual } from '../src/renderer/chunk-visual.js';
import { releaseLandMesh, releaseSprite } from '../src/renderer/sprite-pool.js';
import { TileRenderer } from '../src/renderer/tile-renderer.js';
import { isOriginalsAcidPlane, isOriginalsPoolPaver, isOriginalsPoolPlane, isShorelineStatic,
  shorelineBlockedPixels, shorelineGround, shorelineMesh, shorelinePixelIsBlocked }
  from '../src/renderer/water-shoreline.js';
import { FLAG_ANIMATION, FLAG_WET } from '../src/shared/tiledata-flags.js';

const side = 176;
const divisions = 4;
const at = (mask, x, y) => Boolean(shorelinePixelIsBlocked(mask, side, side, x * 4, y * 4));

describe('Originals shoreline clipping', () => {
  it.each([0x17a3, 0x17a4])('fills only the clear west-bank cap on a cropped strip %i', id => {
    // West of the Britain bridge the bank drops from 8 to -15 at water Z -5.
    const bank = { dx: -1, dy: 0, heights: [13, -10, 13, -10], threshold: .01, stretched: true };
    const before = shorelineMesh(44, 35, [bank], divisions);
    const mesh = shorelineMesh(44, 35, [bank], divisions, id);
    expect(mesh.vertices.slice(0, -2)).toEqual(before.vertices);
    expect(mesh.uvs.slice(0, -2)).toEqual(before.uvs);
    expect([...mesh.vertices.slice(-2)]).toEqual([22, -9]);
    expect(mesh.uvs.at(-1)).toBeCloseTo(9 / 35);
    expect([...mesh.indices.slice(-3)]).toEqual([0, 5, 1]);
    expect(shorelineMesh(44, 35, [], divisions, id)).toEqual(before);
    expect(shorelineMesh(44, 35, [bank], divisions, 0x179f)).toEqual(before);
    expect(shorelineMesh(44, 44, [bank], divisions, id)).toEqual(shorelineMesh(44, 44, [bank], divisions));
    for (const ground of [
      [{ ...bank, heights: [13, -10, 13, 0] }],
      [{ ...bank, dx: 0, dy: -1 }],
      [bank, { ...bank, dx: 0, heights: [2, -10, 2, -10] }],
    ]) {
      expect(shorelineMesh(44, 35, ground, divisions, id)).toEqual(shorelineMesh(44, 35, ground, divisions));
    }
  });

  it('keeps full 44x44 water tiles available to the reflection pass', () => {
    for (let id = 0x1796; id <= 0x179e; id++) expect(isShorelineStatic(id)).toBe(false);
  });

  it('projects the part of raised ground that can obscure a water plane and keeps water below the lip', () => {
    const ground = [{ dx: 0, dy: 0, heights: [5, 5, 5, 5], threshold: 0.01, stretched: false }];
    const mask = shorelineBlockedPixels(side, side, 4, ground, divisions);
    expect(at(mask, 22, 10)).toBe(true);
    expect(at(mask, 22, 38)).toBe(false);
    expect(at(mask, 0, 40)).toBe(false);
  });

  it('uses native flat versus sloped terrain and protects paved surfaces at equal elevation', () => {
    const landAt = (x, y) => ({ id: 1, z: x === 0 && y === 0 ? -6 : 3 });
    const groundInfo = () => ({ name: 'dirt', texId: 42 });
    expect(shorelineGround(landAt, groundInfo, () => false, 0, 0, 0)).toBeNull();
    expect(shorelineGround(landAt, groundInfo, () => true, 0, 0, 0)).toEqual({
      heights: [-6, 3, 3, 3], threshold: 0.01, stretched: true,
    });
    const equalHeight = () => ({ id: 3, z: -5 });
    const stone = () => ({ name: 'stone paver' });
    const sea = () => ({ name: 'water', flags: FLAG_WET });
    expect(shorelineGround(equalHeight, stone, () => false, 0, 0, -5)?.threshold).toBe(0);
    expect(shorelineGround(equalHeight, sea, () => false, 0, 0, -5)).toBeNull();
  });

  it('encodes the safe footprint as compact UV rectangles with no masked texel inside them', () => {
    const ground = [{ dx: 0, dy: 0, heights: [-5, 5, -5, 0], threshold: 0.01, stretched: true }];
    const blocked = shorelineBlockedPixels(side, side, 4, ground, divisions);
    const mesh = shorelineMesh(44, 44, ground, divisions);
    expect(mesh.indices.length).toBeLessThan(2500);
    expect([...shorelineMesh(44, 44, [], divisions).vertices]).toEqual([22, 0, 44, 22, 22, 44, 0, 22]);
    let free = 0, spill = 0;
    for (let r = 0; r < mesh.vertices.length; r += 8) {
      const [left, top, right, , , bottom] = Array.from(mesh.vertices.subarray(r, r + 8), p => p * 4);
      for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
        if (shorelinePixelIsBlocked(blocked, side, side, x, y)) spill++;
        free++;
      }
      expect(mesh.uvs[r]).toBeCloseTo(left / side);
      expect(mesh.uvs[r + 1]).toBeCloseTo(top / side);
    }
    expect(spill).toBe(0);
    expect(free).toBeGreaterThan(0);
    expect(free).toBeLessThan(side * side);
  });

  it('uses the clipped mesh only in Originals and moves the overlay UVs without changing its footprint or z order', async () => {
    const canvas = document.createElement('canvas'); canvas.width = side; canvas.height = side;
    const texture = new Texture({ source: new ImageSource({ resource: canvas, resolution: 4 }) });
    texture._uoGfxV2File = '/custom/nodeuo-originals/art/test.png';
    const previous = [assets.graphicsVersion, assets.tiledata];
    assets.graphicsVersion = 'originals';
    assets.tiledata = { land: { 1: { name: 'brick', flags: 0 } }, statics: { [0x179f]: { name: 'water', flags: FLAG_WET } } };
    vi.spyOn(assets, 'staticTextureSync').mockReturnValue(texture);
    vi.spyOn(assets, 'landAt').mockReturnValue({ id: 1, z: 5 });
    const original = { _animated: [], _water: [] }, classic = { _animated: [], _water: [] };
    let base, prior;
    try {
      base = await ChunkVisual.prototype._mountStaticSprite.call(original, 0x179f, 10, 10, 0, 0);
      expect(base).not.toBeInstanceOf(Sprite);
      const { overlay } = original._water[0];
      expect(overlay.zIndex).toBe(base.zIndex + 0.25);
      expect([overlay.position.x, overlay.position.y]).toEqual([base.position.x, base.position.y]);
      const previousUVs = Array.from(overlay.geometry.getBuffer('aUV').data);
      const geometry = Array.from(overlay.geometry.getBuffer('aPosition').data);
      ChunkVisual.prototype.tick.call(original, 1500);
      expect(Array.from(overlay.geometry.getBuffer('aUV').data)).not.toEqual(previousUVs);
      expect(Array.from(overlay.geometry.getBuffer('aPosition').data)).toEqual(geometry);
      expect(Array.from(base.geometry.getBuffer('aUV').data)).toEqual(previousUVs);
      expect([overlay.scale.x, overlay.scale.y]).toEqual([1, 1]);
      assets.graphicsVersion = 'classic';
      prior = await ChunkVisual.prototype._mountStaticSprite.call(classic, 0x179f, 10, 10, 0, 0);
      expect(prior).toBeInstanceOf(Sprite);
    } finally {
      if (base?._uoWaterOverlay) releaseLandMesh(base._uoWaterOverlay);
      if (base) releaseLandMesh(base);
      if (prior?._uoWaterOverlay) releaseSprite(prior._uoWaterOverlay);
      if (prior) releaseSprite(prior);
      [assets.graphicsVersion, assets.tiledata] = previous;
      vi.restoreAllMocks();
      texture.destroy(true);
    }
  });

  it('refreshes shoreline in a neighboring chunk when an edited back block is used', () => {
    const key = (x, y) => (y << 16) | (x & 0xffff);
    const edited = key(4, 5);
    const renderer = { _invalidateChunk: vi.fn(), visuals: new Map([
      [key(5, 5), { shorelineBackBlocks: new Set([edited]) }],
      [key(4, 6), { shorelineBackBlocks: new Set([key(7, 7)]) }],
    ]) };
    const previous = assets.graphicsVersion;
    try {
      assets.graphicsVersion = 'originals';
      TileRenderer.prototype._invalidateTerrainChunk.call(renderer, 4, 5);
      expect(renderer._invalidateChunk.mock.calls).toEqual([[4, 5], [5, 5]]);
      assets.graphicsVersion = 'classic';
      renderer._invalidateChunk.mockClear();
      TileRenderer.prototype._invalidateTerrainChunk.call(renderer, 4, 5);
      expect(renderer._invalidateChunk.mock.calls).toEqual([[4, 5]]);
    } finally { assets.graphicsVersion = previous; }
  });

  it('clips only authored acid roles against solid ground and preserves the wet overlay and acid terrain', async () => {
    for (const id of [0x2e02, 0x2e0c, 0x2e1b, 0x2e29, 0x2e35, 0x2e3b]) {
      expect(isOriginalsAcidPlane(id)).toBe(true);
    }
    for (const id of [0x2e01, 0x2e0e, 0x2e2a, 0x2e32, 0x2e38, 0x2e3c]) {
      expect(isOriginalsAcidPlane(id)).toBe(false);
    }
    const canvas = document.createElement('canvas'); canvas.width = side; canvas.height = side;
    const texture = new Texture({ source: new ImageSource({ resource: canvas, resolution: 4 }) });
    texture._uoGfxV2File = '/custom/nodeuo-originals/art/static/acid.png';
    const previous = [assets.graphicsVersion, assets.tiledata];
    const state = { _animated: [], _water: [] }, mounted = [];
    const mount = async id => {
      const node = await ChunkVisual.prototype._mountStaticSprite.call(state, id, 10, 10, 0, 0);
      mounted.push(node);
      return node;
    };
    try {
      assets.graphicsVersion = 'originals';
      assets.tiledata = { land: { 0x22d: { name: 'rock' }, 0x2e2f: { name: 'acid', flags: FLAG_WET } },
        statics: { [0x2e02]: { name: 'acid', flags: FLAG_WET }, [0x2e2a]: { name: 'acid', flags: FLAG_WET } } };
      vi.spyOn(assets, 'staticTextureSync').mockReturnValue(texture);
      const ground = vi.spyOn(assets, 'landAt').mockReturnValue({ id: 0x22d, z: 3 });
      const base = await mount(0x2e02), overlay = base._uoWaterOverlay;
      expect(base.geometry).toBeDefined();
      const positions = Array.from(base.geometry.getBuffer('aPosition').data);
      const uv = Array.from(overlay.geometry.getBuffer('aUV').data);
      ChunkVisual.prototype.tick.call(state, 1500);
      expect(Array.from(overlay.geometry.getBuffer('aPosition').data)).toEqual(positions);
      expect(Array.from(overlay.geometry.getBuffer('aUV').data)).not.toEqual(uv);
      expect(await mount(0x2e2a)).toBeInstanceOf(Sprite);
      ground.mockReturnValue({ id: 0x2e2f, z: 0 });
      expect(await mount(0x2e02)).toBeInstanceOf(Sprite);
      ground.mockReturnValue({ id: 0x22d, z: 3 });
      texture._uoGfxV2File = '/assets/gfxv2/acid.png';
      expect(await mount(0x2e02)).toBeInstanceOf(Sprite);
      texture._uoGfxV2File = '/custom/nodeuo-originals/art/static/acid.png';
      for (const mode of ['classic', 'gfxv2']) {
        assets.graphicsVersion = mode;
        expect(await mount(0x2e02)).toBeInstanceOf(Sprite);
      }
      expect(state._animated).toHaveLength(0);
    } finally {
      for (const base of mounted) {
        if (!base) continue;
        for (const node of [base._uoWaterOverlay, base]) {
          if (node) (node.geometry ? releaseLandMesh : releaseSprite)(node);
        }
      }
      [assets.graphicsVersion, assets.tiledata] = previous;
      vi.restoreAllMocks();
      texture.destroy(true);
    }
  });

  it('keeps dark pavers and raised banks visible through authored pool animations', async () => {
    for (const id of [0x346e, 0x3473, 0x347a, 0x347f, 0x3494, 0x3495, 0x3496, 0x3497, 0x3498, 0x34b8,
      0x34b9, 0x34ba, 0x34bb, 0x34c7, 0x34ca]) expect(isOriginalsPoolPlane(id)).toBe(true);
    for (const id of [0x346d, 0x3474, 0x3479, 0x3480, 0x3493, 0x3499, 0x349a, 0x34b7, 0x34bc, 0x34bd, 0x34c6,
      0x34cb]) expect(isOriginalsPoolPlane(id)).toBe(false);
    for (const id of [0x0521, 0x0522, 0x0523, 0x0524]) expect(isOriginalsPoolPaver(id)).toBe(true);
    for (const id of [0x0520, 0x0525, 0x4521]) expect(isOriginalsPoolPaver(id)).toBe(false);

    const makeTexture = file => {
      const canvas = document.createElement('canvas');
      canvas.width = side;
      canvas.height = side;
      const texture = new Texture({ source: new ImageSource({ resource: canvas, resolution: 4 }) });
      texture._uoGfxV2File = file;
      return texture;
    };
    const prior = [assets.graphicsVersion, assets.tiledata, assets.animdata];
    const baseTexture = makeTexture('/custom/nodeuo-originals/art/pool-base.png');
    const nextTexture = makeTexture('/custom/nodeuo-originals/art/pool-next.png');
    const state = { _animated: [], _water: [] }, mounted = [];
    const mount = async (id, paved = false) => {
      const node = await ChunkVisual.prototype._mountStaticSprite.call(state, id, 10, 10, 0, 0, undefined, paved);
      mounted.push(node);
      return node;
    };
    try {
      assets.graphicsVersion = 'originals';
      assets.tiledata = {
        land: { 1: { name: 'dirt' }, 2: { name: 'water', flags: FLAG_WET } },
        statics: {
          [0x346e]: { name: 'water', flags: FLAG_WET | FLAG_ANIMATION },
          [0x3494]: { name: 'water', flags: FLAG_WET | FLAG_ANIMATION },
          [0x34b8]: { name: 'water', flags: FLAG_WET | FLAG_ANIMATION },
          [0x3470]: { name: 'marker', flags: 0 },
          [0x34bd]: { name: 'water', flags: FLAG_WET },
        },
      };
      const cycle = { start: 0, interval: 6, count: 2, frames: [0, 1] };
      const pools = [0x346e, 0x3494, 0x34b8];
      assets.animdata = { entries: Object.fromEntries(pools.map(id => [id, cycle])) };
      vi.spyOn(assets, 'staticTextureSync').mockImplementation(id => pools.some(base => id === base + 1) ? nextTexture : baseTexture);
      const land = vi.spyOn(assets, 'landAt').mockReturnValue({ id: 1, z: 3 });
      expect(await mount(0x346e, true)).toBeNull();
      expect(state._animated).toHaveLength(0);
      expect(state._water).toHaveLength(0);
      const pool = await mount(0x346e), wave = pool._uoWaterOverlay;
      expect(pool.geometry).toBeDefined();
      expect(baseTexture._uoLiveSpriteRefs).toBe(2);
      const positions = [...pool.geometry.getBuffer('aPosition').data], uv = [...wave.geometry.getBuffer('aUV').data];
      ChunkVisual.prototype.tick.call(state, 2100);
      expect(pool.texture).toBe(nextTexture);
      expect(wave.texture).toBe(nextTexture);
      expect(baseTexture._uoLiveSpriteRefs).toBe(0);
      expect(nextTexture._uoLiveSpriteRefs).toBe(2);
      expect(wave.zIndex).toBe(pool.zIndex + 0.25);
      expect([...wave.geometry.getBuffer('aPosition').data]).toEqual(positions);
      expect([...wave.geometry.getBuffer('aUV').data]).not.toEqual(uv);
      for (const id of [0x3494, 0x34b8]) {
        expect(await mount(id, true)).toBeNull();
        const clipped = await mount(id), moving = clipped._uoWaterOverlay;
        const fixed = [...clipped.geometry.getBuffer('aPosition').data];
        ChunkVisual.prototype.tick.call(state, 2100);
        expect(clipped.texture).toBe(nextTexture);
        expect(moving.texture).toBe(nextTexture);
        expect([...moving.geometry.getBuffer('aPosition').data]).toEqual(fixed);
      }
      expect(await mount(0x34bd, true)).toBeInstanceOf(Sprite);
      expect(await mount(0x3470, true)).toBeInstanceOf(Sprite);
      land.mockReturnValue({ id: 2, z: 0 });
      expect(await mount(0x346e)).toBeInstanceOf(Sprite);
      baseTexture._uoGfxV2File = '/assets/gfxv2/pool.png';
      expect(await mount(0x346e, true)).toBeInstanceOf(Sprite);
      baseTexture._uoGfxV2File = '/custom/nodeuo-originals/art/pool-base.png';
      for (const mode of ['classic', 'gfxv2']) {
        assets.graphicsVersion = mode;
        for (const id of pools) expect(await mount(id, true)).toBeInstanceOf(Sprite);
      }
    } finally {
      for (const base of mounted) {
        for (const node of [base?._uoWaterOverlay, base]) {
          if (node) (node.geometry ? releaseLandMesh : releaseSprite)(node);
        }
      }
      [assets.graphicsVersion, assets.tiledata, assets.animdata] = prior;
      vi.restoreAllMocks();
      baseTexture.destroy(true);
      nextTexture.destroy(true);
    }
    expect(baseTexture._uoLiveSpriteRefs).toBe(0);
    expect(nextTexture._uoLiveSpriteRefs).toBe(0);
  });
});
