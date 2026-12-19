// @vitest-environment happy-dom
import { Container, ImageSource, Texture } from 'pixi.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assets } from '../src/assets/asset-manager.js';
import { profile } from '../src/managers/profile-manager.js';
import { ChunkVisual } from '../src/renderer/chunk-visual.js';
import { depthKey, LAYER_LAND, LAYER_STATIC } from '../src/renderer/iso.js';
import { rootShadowLight, syncRootShadows } from '../src/renderer/originals-root-shadows.js';
import { FLAG_FOLIAGE, FLAG_IMPASSABLE, FLAG_WET } from '../src/shared/tiledata-flags.js';

const trunk = 0xcdd, leaves = 0xcde, sapling = 0xcea;
const block = [
  { id: leaves, x: 7, y: 7, z: 0 },
  { id: trunk, x: 7, y: 7, z: 0 },
  { id: sapling, x: 7, y: 7, z: 0 },
  { id: sapling, x: 0, y: 1, z: 0 },
];

describe('Originals ground contact under vegetation', () => {
  let chunk, art, previous;
  beforeEach(() => {
    previous = [assets.graphicsVersion, assets.tiledata];
    assets.graphicsVersion = 'originals';
    assets.tiledata = {
      land: { 199: { name: 'forest', flags: 0 } },
      statics: {
        [trunk]: { name: 'oak tree', flags: FLAG_IMPASSABLE, height: 20 },
        [leaves]: { name: 'oak leaves', flags: FLAG_FOLIAGE, height: 2 },
        [sapling]: { name: 'sapling', flags: 1, height: 6 },
      },
    };
    const canvas = document.createElement('canvas');
    canvas.width = 528;
    canvas.height = 672;
    art = new Texture({ source: new ImageSource({ resource: canvas, resolution: 4 }) });
    art._uoGfxV2File = '/custom/nodeuo-originals/art/statics/4c/tree.png';
    vi.spyOn(assets, 'fetchBlock').mockResolvedValue({});
    vi.spyOn(assets, 'fetchStatics').mockResolvedValue(block);
    vi.spyOn(assets, 'landAt').mockReturnValue({ id: 199, z: 0 });
    vi.spyOn(assets, 'landTextureSync').mockReturnValue(art);
    vi.spyOn(assets, 'staticTextureSync').mockReturnValue(art);
    chunk = new ChunkVisual(0, 0, new Container());
    vi.spyOn(chunk, '_mountChunkShimmer').mockImplementation(() => {});
    vi.spyOn(chunk, '_startLandReveal').mockImplementation(() => {});
  });
  afterEach(() => {
    if (!chunk._destroyed) chunk.destroy();
    chunk.parent.destroy();
    art.destroy(true);
    [assets.graphicsVersion, assets.tiledata] = previous;
    vi.restoreAllMocks();
  });

  it('keeps one shared, non-interactive stamp per root behind the trunk in standard 2D', async () => {
    await chunk.populate();
    const contacts = chunk._rootShadows;
    expect(contacts).toHaveLength(2);
    const { shade, sprite } = contacts[0];
    expect(sprite._uoStaticArt).toBe(trunk);
    expect(shade.texture).toBe(contacts[1].shade.texture);
    expect(shade.eventMode).toBe('none');
    expect(shade.zIndex).toBeGreaterThan(depthKey(7, 7, 0, LAYER_LAND));
    expect(shade.zIndex).toBeLessThan(depthKey(7, 7, 0, LAYER_STATIC));
    expect(shade.x).toBe(sprite.x);
    const pixels = shade.texture.source.resource;
    expect(pixels[3]).toBe(0);
    expect(pixels[(16 * 64 + 32) * 4 + 3]).toBeGreaterThan(240);
    syncRootShadows(contacts, 1);
    const full = shade.alpha;
    sprite.alpha = .35;
    syncRootShadows(contacts, 1);
    expect(shade.alpha).toBeCloseTo(full * .35);
    sprite.renderable = false;
    syncRootShadows(contacts, 1);
    expect(shade.visible).toBe(false);
    chunk.setActive(false);
    expect(shade.parent).toBeNull();
    chunk.setActive(true);
    expect(shade.parent).toBe(chunk.parent);
    const shared = shade.texture;
    chunk.destroy();
    expect(shared._uoLiveSpriteRefs).toBe(0);
    expect(chunk.parent.children).toHaveLength(0);
  });

  it.each(['classic', 'fallback', 'water', 'slope', 'raised', 'stumps', 'hidden'])('skips %s', async mode => {
    vi.mocked(assets.fetchStatics).mockResolvedValue(block.slice(0, 2));
    if (mode === 'classic') assets.graphicsVersion = 'classic';
    if (mode === 'fallback') delete art._uoGfxV2File;
    if (mode === 'water') assets.tiledata.land[199].flags = FLAG_WET;
    if (mode === 'slope' || mode === 'raised') {
      vi.mocked(assets.landAt).mockImplementation((x, y) => ({
        id: 199, z: mode === 'raised' || (x === 8 && y === 8) ? 5 : 0,
      }));
    }
    if (mode === 'stumps' || mode === 'hidden') {
      vi.spyOn(profile, 'get').mockImplementation(key => key === (mode === 'stumps' ? 'ui.treeToStumps' : 'ui.hideVegetation'));
    }
    await chunk.populate();
    expect(chunk._rootShadows).toBeUndefined();
  });

  it('honours both shadow switches and softens contact at night and under projected sunlight', () => {
    const on = { get: () => true };
    const day = rootShadowLight(on, { lightLevel: 0 });
    expect(rootShadowLight(on, { lightLevel: 24 })).toBeLessThan(day);
    expect(rootShadowLight(on, { sun: { opacity: .4 } })).toBeLessThan(day);
    for (const key of ['experimental.enableShadows', 'experimental.shadowsStatics']) {
      expect(rootShadowLight({ get: path => path !== key }, {})).toBe(0);
    }
  });
});
