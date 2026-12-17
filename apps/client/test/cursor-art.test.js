// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { assets } from '../src/assets/asset-manager.js';
import { cursorArt, cursorPngPage } from '../src/managers/cursor-art.js';
import { dragCursor } from '../src/managers/drag-cursor.js';
import { targetCursor } from '../src/managers/target-cursor.js';

function fixture() {
  const images = [];
  vi.stubGlobal('Image', class {
    width = 1024;
    set src(url) { this.url = url; images.push(this); }
  });
  const ctx = { clearRect: vi.fn(), drawImage: vi.fn(), strokeRect: vi.fn(), fillText: vi.fn() };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx);
  const drag = new dragCursor.constructor();
  drag._el = document.createElement('div');
  drag._canvas = document.createElement('canvas');
  drag._ctx = ctx;
  const item = { serial: 12, itemId: 0x0eed, amount: 8 };
  return { images, ctx, drag, item };
}

afterEach(() => {
  targetCursor._clearPreview();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('shared item cursor art', () => {
  it('uses one PNG for both cursors and snapshots the crop before the atlas is released', async () => {
    const { images, ctx, drag, item } = fixture();
    const frame = { x: 17, y: 29, width: 82, height: 110 };
    const texture = { frame, _uoAtlasPageUrl: '/assets/static-atlas-050.ktx2?v=2' };
    const lookup = vi.spyOn(assets, 'staticTexture').mockResolvedValue(texture);
    const pending = Promise.all([drag._show(item), targetCursor._setPreview(42, 0)]);
    await Promise.resolve();
    expect(lookup).toHaveBeenCalledWith(0x0eef);
    expect(images).toHaveLength(1);
    expect(images[0].url).toBe('/assets/static-atlas-050.png?v=2');
    texture.destroyed = true;
    texture.frame = null;
    frame.width = 0;
    images[0].onload();
    await pending;
    expect(ctx.drawImage).toHaveBeenCalledWith(images[0], 17, 29, 82, 110, 0, 0, 82, 110);
    expect(ctx.drawImage).toHaveBeenCalledWith(images[0], 17, 29, 82, 110, 0, 0, 64, 96);
    expect(document.querySelector('#uo-build-preview canvas')).toMatchObject({ width: 64, height: 96 });
  });

  it('retains the two last used PNG pages and refreshes recency on a hit', async () => {
    const { images } = fixture();
    async function read(id) {
      const request = cursorPngPage('/lru-' + id + '.ktx2');
      images.at(-1).onload();
      return request;
    }
    const first = await read(1);
    const second = await read(2);
    expect(await cursorPngPage('/lru-1.png')).toBe(first);
    await read(3);
    expect(await cursorPngPage('/lru-1.png')).toBe(first);
    expect(await read(2)).not.toBe(second);
    expect(images).toHaveLength(4);
  });

  it('joins older pending requests without letting late arrivals displace newer pages', async () => {
    const { images } = fixture();
    const [a, b, c] = ['a', 'b', 'c'].map(key => cursorPngPage('/pending-' + key + '.ktx2'));
    expect(cursorPngPage('/pending-a.png')).toBe(a);
    expect(images).toHaveLength(3);
    for (const index of [2, 0, 1]) images[index].onload();
    await Promise.all([a, b, c]);
    expect(cursorPngPage('/pending-c.ktx2')).toBe(c);
    expect(cursorPngPage('/pending-a.ktx2')).toBe(a);
    expect(images).toHaveLength(3);
  });

  it('lets both callers retry a failed page, even for the same held serial', async () => {
    const { images, ctx, drag, item } = fixture();
    vi.spyOn(assets, 'staticTexture').mockResolvedValue({ _uoAtlasPageUrl: '/bad.ktx2' });
    const draw = () => Promise.all([drag._show(item), targetCursor._setPreview(42, 0)]);
    const failed = draw();
    await Promise.resolve();
    images[0].onerror();
    await failed;
    expect(ctx.strokeRect).toHaveBeenCalledOnce();
    expect(ctx.drawImage).not.toHaveBeenCalled();
    const retry = draw();
    await Promise.resolve();
    expect(images).toHaveLength(2);
    images[1].onload();
    await retry;
    expect(ctx.drawImage).toHaveBeenCalledTimes(2);
  });

  it('does not paint an expired lift or placement after a delayed response', async () => {
    const { images, ctx, drag, item } = fixture();
    vi.spyOn(assets, 'staticTexture').mockResolvedValue({ _uoAtlasPageUrl: '/late.ktx2' });
    const pending = Promise.all([drag._show(item), targetCursor._setPreview(42, 0)]);
    await Promise.resolve();
    drag._hide();
    targetCursor._clearPreview();
    images[0].onload();
    await pending;
    expect(ctx.drawImage).not.toHaveBeenCalled();
    expect(document.querySelector('#uo-build-preview')).toBeNull();
  });

  it('paints high-density source pixels directly with logical cursor dimensions', async () => {
    const { images, ctx, drag, item } = fixture();
    const canvas = document.createElement('canvas');
    vi.spyOn(assets, 'staticTexture').mockResolvedValue({
      source: { resolution: 4, resource: { canvas } }, frame: { x: 3, y: 6, width: 12, height: 20 },
      _uoAtlasPageUrl: '/unused.ktx2',
    });
    await Promise.all([drag._show(item), targetCursor._setPreview(42, 0)]);
    expect(ctx.drawImage).toHaveBeenCalledTimes(2);
    expect(ctx.drawImage).toHaveBeenCalledWith(canvas, 12, 24, 48, 80, 0, 0, 12, 20);
    expect(images).toHaveLength(0);
    expect(ctx.imageSmoothingEnabled).toBe(true);
  });

  it('recognises image, bitmap and offscreen resources including legacy Pixi wrappers', () => {
    class Bitmap {}
    class Offscreen {}
    vi.stubGlobal('ImageBitmap', Bitmap);
    vi.stubGlobal('OffscreenCanvas', Offscreen);
    const image = document.createElement('img'), bitmap = new Bitmap(), canvas = new Offscreen();
    expect(cursorArt({ baseTexture: { resource: { image } } }).drawable).toBe(image);
    expect(cursorArt({ source: { resource: { bitmap } } }).drawable).toBe(bitmap);
    expect(cursorArt({ source: canvas }).drawable).toBe(canvas);
    expect(cursorArt({ destroyed: true, source: canvas })).toBeNull();
  });
});
