import { describe, expect, it } from 'vitest';
import { packAtlasBlocks } from '../src/assets/atlas-blocks.js';

function atlas(pixelWidth = 128, pixelHeight = 64) {
  const data = new Uint8Array(new ArrayBuffer(pixelWidth * pixelHeight + 7), 7);
  return { format: 'bc7-rgba-unorm', pixelWidth, pixelHeight, resolution: 1, resource: [data] };
}
const rect = (x, y, width, height) => ({ x, y, width, height });

describe('packAtlasBlocks', () => {
  it('preserves every border block, pixel offset and frame order across shelves', () => {
    const source = atlas(1024, 512), input = source.resource[0];
    for (let i = 0; i < input.length; i++) input[i] = (i * 13 + (i >> 8) * 31 + (i >> 16)) & 255;
    const frames = [rect(0, 0, 9, 8), rect(11, 33, 263, 14), rect(1012, 496, 12, 16),
      rect(541, 19, 282, 27), rect(44, 80, 8, 12), rect(8, 8, 1, 1)];
    const before = structuredClone(frames);
    const result = packAtlasBlocks(source, frames);
    const { width, height, data, frames: packed } = result;
    expect(width % 4 + height % 4).toBe(0);
    expect(Math.max(width, height)).toBeLessThanOrEqual(512);
    expect(data.length).toBe(width * height);
    expect(data.length).toBeLessThanOrEqual(input.length / 4);
    expect(data.buffer).not.toBe(input.buffer);
    expect(packed).toHaveLength(frames.length);
    const used = new Set(), expected = new Uint8Array(data.length);
    for (const [i, frame] of before.entries()) {
      const { x, y, width: w, height: h } = frame, out = packed[i];
      expect(out).not.toBe(frames[i]);
      expect([out.width, out.height, out.x % 4, out.y % 4]).toEqual([w, h, x % 4, y % 4]);
      for (let v = Math.max(0, y - 1) & ~3; v <= Math.min(y + h, source.pixelHeight - 1); v += 4) {
        for (let u = Math.max(0, x - 1) & ~3; u <= Math.min(x + w, source.pixelWidth - 1); u += 4) {
          const dx = out.x + u - x, dy = out.y + v - y;
          if (dx < 0 || dy < 0 || dx >= width || dy >= height) throw Error('Block outside packed atlas');
          const src = v * source.pixelWidth + u * 4, dst = dy * width + dx * 4;
          if (used.has(dst)) throw Error('Overlapping packed blocks');
          used.add(dst);
          expected.set(input.subarray(src, src + 16), dst);
        }
      }
    }
    expect(data).toEqual(expected);
    packed[0].x++;
    expect(frames).toEqual(before);
    input.fill(0);
    expect(data).toEqual(expected);
  });

  it('accepts only known 16-byte RGBA formats at one mip level', () => {
    const source = atlas(), frames = [rect(3, 5, 6, 9)];
    for (const base of ['bc7-rgba-unorm', 'bc3-rgba-unorm', 'etc2-rgba8unorm']) {
      for (const suffix of ['', '-srgb']) {
        expect(packAtlasBlocks({ ...source, format: base + suffix }, frames)).not.toBeNull();
      }
    }
    const [data] = source.resource;
    for (const invalid of [{ format: 'bc1-rgba-unorm' }, { format: 'etc2-rgb8unorm' }, { format: 'rgba8unorm' },
      { destroyed: true }, { resolution: 2 }, { mipLevelCount: 2 }, { autoGenerateMipmaps: true },
      { arrayLayerCount: 6 }, { resource: [data, data] }, { resource: [data.buffer] },
      { resource: [data.subarray(1)] }, { resource: null }, { pixelWidth: 0 }, { pixelHeight: 63 }]) {
      expect(packAtlasBlocks({ ...source, ...invalid }, frames)).toBeNull();
    }
    expect(packAtlasBlocks(null, frames)).toBeNull();
  });

  it('rejects invalid frames, oversized shelves and savings below the threshold', () => {
    const source = atlas(1024, 1024), small = rect(1, 1, 2, 2);
    const square = rect(0, 0, 511, 511);
    expect(packAtlasBlocks(source, [square])).toMatchObject({ width: 512, height: 512 });
    expect(packAtlasBlocks(source, Array(64).fill(small)).frames).toHaveLength(64);
    for (const invalid of [null, [], [null], [small, {}], [rect(-1, 0, 2, 3)], [rect(0, 0, 0, 1)],
      [rect(1.5, 0, 1, 1)], [rect(1020, 1020, 1, 5)], [rect(0, 0, 512, 3)], [rect(0, 0, 3, 512)],
      [square, small], Array(65).fill(small)]) {
      expect(packAtlasBlocks(source, invalid)).toBeNull();
    }
    expect(packAtlasBlocks(atlas(512, 512), [rect(0, 0, 256, 256)])).toBeNull();
  });
});
