import { describe, expect, it, vi } from 'vitest';
import { planTerrain } from '../src/admin/map-terrain.js';

const selection = { x: 8, y: 12, w: 3, h: 2, shape: 'level', base: 2, tileId: null };
const ground = () => [3, 0];
const plan = (options, tileAt = ground, occupied) =>
  planTerrain({ ...selection, ...options }, tileAt, occupied);

describe('terrain draft', () => {
  it('levels existing surfaces, skips protected cells and returns only changes in row order', () => {
    const tiles = [[1, 0], [2, 2], [3, 5], [4, 8], [5, -2], [6, 2]].map(Object.freeze);
    const read = (x, y) => tiles[(y - 12) * 3 + x - 8];
    expect(plan({ protect: true }, read, (x, y) => x === 8 && y === 13)).toEqual({
      rows: [{ x: 8, y: 12, tileId: 1, z: 2 }, { x: 10, y: 12, tileId: 3, z: 2 },
        { x: 9, y: 13, tileId: 5, z: 2 }],
      skipped: 1, minZ: 2, maxZ: 2,
    });
  });

  it('paints land tile zero without changing the existing elevations', () => {
    const occupied = vi.fn();
    expect(plan({ shape: 'surface', tileId: 0, h: 1, base: NaN, rise: NaN },
      x => [x - 8, x === 8 ? 127 : x - 12], occupied)).toEqual({
      rows: [{ x: 9, y: 12, tileId: 0, z: -3 }, { x: 10, y: 12, tileId: 0, z: -2 }],
      skipped: 0, minZ: -3, maxZ: -2,
    });
    expect(occupied).not.toHaveBeenCalled();
  });

  it('distinguishes no-op drafts from fully protected drafts', () => {
    const empty = { rows: [], minZ: null, maxZ: null };
    expect(plan({ shape: 'surface' })).toEqual({ ...empty, skipped: 0 });
    expect(plan({ protect: true }, ground, () => true)).toEqual({ ...empty, skipped: 6 });
  });

  it('offsets loaded elevations and supports the full address, tile and Z ranges', () => {
    const result = plan({ x: 65472, y: 65472, w: 64, h: 64, shape: 'offset', rise: -255,
      tileId: 0x3fff, base: NaN, axis: null, shore: NaN, seed: -1 }, () => [0, 127]);
    expect(result.rows).toHaveLength(4096);
    expect(result.rows.at(-1)).toEqual({ x: 65535, y: 65535, tileId: 0x3fff, z: -128 });
  });

  it.each([
    ['x', [2, 5, 7, 2, 5, 7]], ['-x', [7, 5, 2, 7, 5, 2]],
    ['y', [2, 2, 2, 7, 7, 7]], ['-y', [7, 7, 7, 2, 2, 2]],
  ])('slopes along %s including both endpoints', (axis, heights) => {
    const { rows } = plan({ shape: 'slope', rise: 5, axis });
    expect(rows.map(row => row.z)).toEqual(heights);
  });

  it('supports downhill slopes and a single tile along the slope', () => {
    const slope = { shape: 'slope', axis: '-x', rise: -5, h: 1 };
    expect(plan(slope).rows.map(row => row.z)).toEqual([-3, -1, 2]);
    expect(plan({ ...slope, w: 1 }).rows[0].z).toBe(2);
  });

  it('applies radial hills and depressions relative to the existing surface', () => {
    const hill = { shape: 'hill', w: 5, h: 5, rise: 8 };
    const terrain = x => [3, x];
    const result = plan(hill, terrain);
    expect(result.rows.every(({ x, y }) => x > 8 && x < 12 && y > 12 && y < 16)).toBe(true);
    expect(result.rows.filter(row => row.y === 14).map(row => row.z)).toEqual([13, 18, 15]);
    const pit = plan({ ...hill, rise: -8 }, terrain);
    expect(pit.rows).toEqual(result.rows.map(row => ({ ...row, z: 2 * row.x - row.z })));
    const { rows } = plan({ ...hill, w: 4, h: 4 });
    expect(rows.map(row => row.z)).toEqual([8, 8, 8, 8]);
  });

  it('reproduces a seeded island in local coordinates with water, beach and a dry peak', () => {
    const options = { shape: 'island', w: 25, h: 21, seed: 2147483647, base: -5, rise: 16, shore: 2 };
    const { rows, minZ, maxZ } = plan(options, () => [0, 0]);
    expect(rows).toHaveLength(25 * 21);
    expect([minZ, maxZ]).toEqual([-5, 11]);
    expect(rows[10 * 25 + 12]).toEqual({ x: 20, y: 22, tileId: 3, z: 11 });
    expect(rows.filter(r => r.x === 8 || r.y === 12 || r.x === 32 || r.y === 32)
      .every(r => r.tileId === 0xa8 && r.z === -5)).toBe(true);
    expect(rows.some(r => r.tileId === 22)).toBe(true);
    expect(rows.every(r => r.tileId === 0xa8 ? r.z === -5 : r.z > -5)).toBe(true);
    expect(plan({ ...options, x: 0, y: 0 }, () => [0, 0]).rows)
      .toEqual(rows.map(row => ({ ...row, x: row.x - 8, y: row.y - 12 })));
    expect(plan({ ...options, seed: 0 }, () => [0, 0]).rows.map(row => row.tileId))
      .not.toEqual(rows.map(row => row.tileId));
    const bare = plan({ ...options, tileId: 7, shore: 0 });
    expect(new Set(bare.rows.map(row => row.tileId))).toEqual(new Set([7, 0xa8]));
  });

  it('keeps the peak on tiny islands and allows a full-height rise', () => {
    const { rows } = plan({ shape: 'island', w: 1, h: 1, base: -128, rise: 255, shore: 8 });
    expect(rows).toEqual([{ x: 8, y: 12, tileId: 3, z: 127 }]);
  });

  it('keeps a one-tile shore continuous even on a long and narrow island', () => {
    const w = 48;
    const { rows } = plan({ w, h: 18, shape: 'island', rise: 10, shore: 1 });
    const land = rows.map(r => r.tileId);
    for (const [k, id] of land.entries()) {
      if (id === 0xa8) continue;
      const coastal = [k - 1, k + 1, k - w, k + w].some(i => land[i] === 0xa8);
      expect(id).toBe(coastal ? 22 : 3);
    }
  });

  it.each([
    { x: -1 }, { y: 65535 }, { x: 65534 }, { y: NaN }, { w: 0 }, { h: 65 }, { w: 2.5 },
    { shape: 'unknown' }, { tileId: -1 }, { tileId: 16384 }, { base: 128 }, { protect: true },
    { shape: 'slope', rise: 4, axis: 'z' }, { shape: 'hill', rise: 2.5 }, { shape: 'offset' },
    { shape: 'island', rise: 0 }, { shape: 'island', rise: 1, shore: 9 },
    { shape: 'island', rise: 3, seed: 2147483648 },
  ])('rejects invalid input %j before reading the map', options => {
    const tileAt = vi.fn(ground);
    expect(() => plan(options, tileAt)).toThrow();
    expect(tileAt).not.toHaveBeenCalled();
  });

  it('rejects missing data and overflow instead of creating a partial or clipped plan', () => {
    expect(() => plan({}, (x, y) => y === 13 && x === 9 ? null : [3, 0])).toThrow(/9, 13/);
    expect(() => plan({ shape: 'offset', rise: 2 }, x => [3, x === 10 ? 126 : 0])).toThrow(/10, 12/);
    expect(() => plan({ shape: 'hill', rise: -129 })).toThrow(/Elevation/);
    expect(() => plan({ shape: 'island', rise: 126 })).toThrow(/Elevation/);
  });
});
