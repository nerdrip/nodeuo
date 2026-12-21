import { describe, expect, it } from 'vitest';
import { projectMulti, layoutMulti, previewMulti } from '../src/shared/multi-layout.js';

const tile = (id, x = 0, y = 0, z = 0, visible = true) => ({ id, x, y, z, visible });

describe('Asset Studio multi preview', () => {
  it('uses the game diamond, bottom-centre anchor and exact sail size before fitting', () => {
    const tiles = projectMulti(10, [tile(4), tile(5, 1, 0), tile(6, 0, 1, 2)]);
    expect(tiles.map(({ x, y }) => [x, y])).toEqual([[0, 22], [22, 44], [-22, 36]]);
    const art = new Map([
      [4, { width: 44, height: 330 }],
      [5, { width: 44, height: 44 }],
      [6, { width: 45, height: 44 }],
    ]);
    const result = layoutMulti(tiles, art);
    expect(result).toMatchObject({ left: -44, top: -308, width: 88, height: 352, scale: 1 });
    expect(result.sprites[0]).toMatchObject({ x: -22, y: -308 });
  });

  it('keeps a tall mast behind the next row and resolves floor and wall priority on one tile', () => {
    const metadata = { statics: { 6: { flags: 16 }, 7: { flags: 1 }, 9: { flags: 1024, height: 1 } } };
    const source = [tile(4, 0, 0, 30), tile(6, 1), tile(7, 1), tile(8, 1), tile(9, 1)];
    expect(projectMulti(26, source, metadata).map(t => t.id)).toEqual([4, 7, 9, 8, 6]);
  });

  it('shows the mast, wheel and fixed deck art but skips rope sockets and unrelated hidden fixtures', () => {
    const metadata = { statics: { 11: { name: 'OrcShipMainHull SOUT' }, 12: { name: 'OrcShipShipsWheel SO' },
      13: { name: 'rope' }, 14: { name: 'nodraw' } } };
    const source = [tile(10), tile(11, 1), tile(12, 2), tile(13, 3)].map(t => ({ ...t, visible: false }));
    source.push(tile(14));
    expect(projectMulti(26, source, metadata).map(t => t.id)).toEqual([10, 11, 12]);
    expect(projectMulti(100, source, metadata).map(t => t.id)).toEqual([10]);
  });

  it('keeps negotiated tiller and hatch art and ignores the two server planks', () => {
    const source = [0x3ee2, 0x3e4b, 0x3eb9, 0x3eb1, 0x3eb2].map((id, i) => tile(id, i, 0, 0, false));
    expect(projectMulti(10, source).map(t => t.index)).toEqual([0, 1, 2]);
  });

  it('labels empty footprint slots and fixture-only drawings without giving them runtime visibility', () => {
    const fixture = [tile(1, 0, 0, 0, false), tile(777, 1, 0, 0, false)];
    const metadata = { statics: { 1: { name: 'nodraw' } } };
    expect(projectMulti(203, fixture, metadata)).toEqual([]);
    expect(previewMulti(203, fixture, metadata)).toMatchObject({ mode: 'fixtures', tiles: [{ id: 777 }] });
    const foundation = [tile(0, 1), tile(0, 2)];
    expect(projectMulti(8002, foundation)).toEqual([]);
    expect(previewMulti(8002, foundation)).toMatchObject({ mode: 'footprint', tiles: [{ x: 22 }, { x: 44 }] });
  });

  it('draws past 400 pieces and bounds canvas allocation even for sparse worlds', () => {
    const tiles = projectMulti(100, [...Array.from({ length: 550 }, () => tile(1)), tile(1, 32767)]);
    const result = layoutMulti(tiles, new Map([[1, { width: 44, height: 44 }]]));
    expect(result.sprites).toHaveLength(551);
    expect(result.width).toBeLessThanOrEqual(4096);
    expect(result.height).toBeLessThanOrEqual(4096);
    expect(layoutMulti(tiles, new Map())).toBeNull();
  });
});
