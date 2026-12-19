// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { assets } from '../src/assets/asset-manager.js';
import { disposeGfxV2Texture, loadGfxV2Texture } from '../src/assets/gfxv2.js';
import { extendTentColumns, overlapTentBitmap, tentOverlap } from '../src/assets/originals-tent-edges.js';

const source = id => `gfxv2/ai4x/hd/static/${(id + 0x4000).toString(16)}.png`;
afterEach(() => vi.unstubAllGlobals());

describe('Originals canvas roofs', () => {
  it('only matches known static panels at their original registration', () => {
    expect(tentOverlap(source(0x5ff), 4, 50, 63)).toEqual([50, 63, 4, 180]);
    expect(tentOverlap(source(0x5ff).replace('static', 'land'), 4, 50, 63)).toBeUndefined();
    expect(tentOverlap(source(0x5ff), 2, 50, 63)).toBeUndefined();
    expect(tentOverlap(source(0x5ff), 4, 49, 63)).toBeUndefined();
    expect(tentOverlap(source(0x5ff), 4, 50, 62)).toBeUndefined();
    expect(tentOverlap(source(0x604), 4, 48, 76)).toBeUndefined();
  });

  it('covers the next four texels behind the neighbour, skipping eaves, gaps and empty columns', () => {
    const data = new Uint32Array(8 * 12);
    data[8] = 0xff012345;
    data[10] = 0xffff1100;
    data[26] = 0xff789abc;
    data[11 * 8 + 4] = 0xffaabbcc;
    data[13] = 0xff778899;
    const expected = data.slice();
    for (let y = 4; y <= 7; y++) expected[y * 8 + 2] = 0xff789abc;
    extendTentColumns(data, [2, 3, 1, 5]);
    expect(data).toEqual(expected);
  });

  it('keeps the original source on a browser without OffscreenCanvas', () => {
    vi.stubGlobal('OffscreenCanvas', undefined);
    const raw = { close: vi.fn() };
    expect(overlapTentBitmap(raw, [2, 3, 1, 5])).toBe(raw);
    expect(raw.close).not.toHaveBeenCalled();
  });

  it('isolates two edge masks and a plain alias of one PNG, sharing only matching bitmaps', async () => {
    const manager = new assets.constructor();
    manager.graphicsVersion = 'originals';
    const file = '/custom/nodeuo-originals/art/statics/46/' + 'a'.repeat(64) + '.png';
    const ids = [0x600, 0x606, 0x699, 0x618];
    const record = { file, w: 48, h: 63, scale: 4 };
    manager._originalArt = { replacements: Object.fromEntries(ids.map(id => [source(id), record])) };
    const createBitmap = () => Object.assign(document.createElement('canvas'), {
      width: 192, height: 252, close: vi.fn(),
    });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Blob(['png']), {
      headers: { 'content-type': 'image/png' },
    })));
    vi.stubGlobal('createImageBitmap', vi.fn(async () => createBitmap()));
    vi.stubGlobal('OffscreenCanvas', class {
      getContext() {
        return {
          drawImage() {},
          getImageData: () => ({ data: new Uint8ClampedArray(192 * 252 * 4) }),
          putImageData() {},
        };
      }
      transferToImageBitmap() { return createBitmap(); }
    });
    const load = id => loadGfxV2Texture(manager, source(id), { width: 48, height: 63, scale: 4 });
    const [left, right, plain, alias] = await Promise.all(ids.map(load));
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(globalThis.createImageBitmap).toHaveBeenCalledTimes(3);
    expect(left.source).toBe(alias.source);
    expect(new Set([left.source, right.source, plain.source]).size).toBe(3);
    expect(manager._originalWorldImages.size).toBe(3);
    const held = alias.source.resource;
    disposeGfxV2Texture(manager, left);
    expect(held.close).not.toHaveBeenCalled();
    for (const texture of [right, plain, alias]) disposeGfxV2Texture(manager, texture);
    expect(held.close).toHaveBeenCalledOnce();
    expect(manager._originalWorldImages.size).toBe(0);
    expect(manager.gfxV2Stats.liveBytes).toBe(0);
  });
});
