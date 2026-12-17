// @vitest-environment happy-dom
import { Container, Texture } from 'pixi.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assets } from '../src/assets/asset-manager.js';
import { releaseSprite } from '../src/renderer/sprite-pool.js';
import { TileRenderer } from '../src/renderer/tile-renderer.js';

const atlas = new assets.constructor();
const page = 'mobiles:7';
let parent, read;
const mount = () => TileRenderer.prototype._mountCorpseSprite.call({ parent }, 6, 32, 32, 0, 0);

function frame(index) {
  const texture = atlas._registerSubTexture(new Texture(), page);
  const row = { texture, frameCount: 4, w: 40, h: 20, cx: 12 + index, cy: -6 };
  atlas._mobileTextures.set(index, row);
  return row;
}

beforeEach(() => {
  parent = new Container();
  vi.spyOn(assets, 'prefetchMobileCycle').mockResolvedValue();
  read = vi.spyOn(assets, 'mobileFrameTexture');
});

afterEach(() => {
  for (const sprite of [...parent.children]) releaseSprite(sprite);
  parent.destroy();
  atlas._capCache(atlas._mobileTextures, 0);
  vi.restoreAllMocks();
  expect(atlas._atlasPageUseCounts.size).toBe(0);
});

describe('corpse frame ownership', () => {
  it.each(['missing', 'destroyed', 'same', 'different'])('survives cache eviction with a %s final frame', async result => {
    const first = frame(0);
    read.mockResolvedValueOnce(first).mockImplementationOnce(async () => {
      atlas._capCache(atlas._mobileTextures, 0);
      expect(parent.children).toHaveLength(0);
      expect(first.texture.destroyed).toBe(false);
      expect(atlas._atlasPageUseCounts.get(page)).toBe(1);
      if (result === 'different') return frame(3);
      if (result === 'destroyed') {
        const last = frame(3);
        atlas._capCache(atlas._mobileTextures, 0);
        return last;
      }
      return result === 'same' ? first : null;
    });
    const sprite = await mount();
    expect(read.mock.calls.map(args => args[3])).toEqual([0, 3]);
    expect(first.texture.destroyed).toBe(result === 'different');
    expect(sprite.texture).toBe((result === 'different' ? atlas._mobileTextures.get(3) : first).texture);
    expect(sprite.texture._uoLiveSpriteRefs).toBe(1);
    atlas._capCache(atlas._mobileTextures, 0);
    const texture = sprite.texture;
    expect(texture.destroyed).toBe(false);
    releaseSprite(sprite);
    expect(texture.destroyed).toBe(true);
  });

  it('mounts a single frame with one live reference and one read', async () => {
    const first = frame(0);
    first.frameCount = 1;
    read.mockResolvedValueOnce(first);
    const sprite = await mount();
    expect(read).toHaveBeenCalledOnce();
    expect(sprite.texture).toBe(first.texture);
    expect(first.texture._uoLiveSpriteRefs).toBe(1);
  });

  it('allows the item fallback when the first frame is already destroyed', async () => {
    const first = frame(0);
    atlas._capCache(atlas._mobileTextures, 0);
    read.mockResolvedValueOnce(first);
    expect(await mount()).toBeNull();
    expect(read).toHaveBeenCalledOnce();
    expect(parent.children).toHaveLength(0);
  });

  it('unpins the first frame if the final read rejects', async () => {
    const first = frame(0);
    read.mockResolvedValueOnce(first).mockImplementationOnce(async () => {
      atlas._capCache(atlas._mobileTextures, 0);
      throw new Error('atlas unavailable');
    });
    await expect(mount()).rejects.toThrow('atlas unavailable');
    expect(parent.children).toHaveLength(0);
    expect(first.texture.destroyed).toBe(true);
  });
});
