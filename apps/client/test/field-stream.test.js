// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Container } from 'pixi.js';
import { caveBed, caveCeiling } from '../src/renderer/cave-cut.js';
import { ChunkVisual, detachChunkSprites, _chunkTransitionsTick } from '../src/renderer/chunk-visual.js';
import { ChunkTextureBatch } from '../src/renderer/chunk-texture-batch.js';
import { clientPerformanceGovernor as governor } from '../src/shared/runtime-governor.js';

const initial = governor.level;
afterEach(() => {
  governor.level = initial;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function floor(x, y, z = 0) {
  return { _worldX: x, _worldY: y, _worldZ: z, _uoKind: 'static', _uoStaticArt: 0x53b };
}
const ready = (...sprites) => ({ ready: true, _sprites: sprites });

it('detaches interleaved outgoing terrain once while retaining live depth order and render groups', () => {
  const layer = new Container({ isRenderGroup: true });
  const keep = [], drop = [];
  for (let i = 0; i < 600; i++) {
    (i % 3 ? drop : keep).push(layer.addChild(new Container()));
  }
  const other = new Container();
  const moved = other.addChild(new Container());
  const added = new Container();
  const removed = vi.fn();
  layer.on('childRemoved', removed);
  drop[0].once('removed', () => layer.addChild(added));
  const bulk = vi.spyOn(layer, 'removeChildren');
  detachChunkSprites(layer, [ready(...drop.slice(0, 200)), ready(...drop.slice(200), moved, new Container())]);
  expect(bulk).toHaveBeenCalledTimes(1);
  expect(removed).toHaveBeenCalledTimes(drop.length);
  expect(layer.children).toEqual([...keep, added]);
  expect(keep.every(child => child.parent === layer && child.parentRenderGroup === layer.renderGroup)).toBe(true);
  expect(drop.every(child => child.parent === null && child.parentRenderGroup === null)).toBe(true);
  expect(moved.parent).toBe(other);
  layer.destroy({ children: true });
  other.destroy({ children: true });
});

describe('streaming a cave', () => {
  it('only updates touching rims as a seam opens, closes and changes chunk identity', () => {
    const edge = ready(floor(2559, 487));
    const tiles = { parent: new Container(), visuals: new Map([[1, edge], [2, ready(floor(2589, 487))]]) };
    const draw = rev => caveBed(tiles, 2559, 487, 0, rev);
    draw(1);
    const blocks = tiles._caveBed._blocks;
    const near = blocks.get(1), far = blocks.get(2);
    const clear = vi.spyOn(near.rim, 'clear');
    const remote = vi.spyOn(far.rim, 'clear');
    const original = near.rim.context.instructions.length;
    expect(original).toBeGreaterThan(0);
    tiles.visuals.set(3, { ready: false, _sprites: [floor(2560, 487)] });
    tiles.visuals.set(4, ready({ ...floor(2559, 486), _uoStaticArt: 1 }));
    draw(2);
    expect(clear).not.toHaveBeenCalled();
    tiles.visuals.get(3).ready = true;
    draw(3);
    expect(near.rim.context.instructions.length).toBe(original * .75);
    const removed = blocks.get(3);
    tiles.visuals.set(3, ready(floor(2560, 487, 16)));
    draw(4);
    expect(removed.ground.destroyed && removed.rim.destroyed).toBe(true);
    expect(near.rim.context.instructions.length).toBe(original);
    expect(clear).toHaveBeenCalledTimes(2);
    expect(remote).not.toHaveBeenCalled();
    caveBed(tiles, 2560, 487, 16, 5);
    expect(near.ground.destroyed && near.rim.destroyed).toBe(true);
    expect([...tiles._caveBed._blocks.keys()]).toEqual([3]);
    caveBed(tiles);
    expect(tiles.parent.children).toHaveLength(0);
  });

  it('indexes a ready floor once and keeps only copied coordinates when the sprite is recycled', () => {
    const sprite = floor(8, 8);
    const chunk = ready(sprite);
    expect(caveCeiling({ z: 40 }, chunk, 8, 8, 0)).toBe(10);
    sprite._worldY = 80;
    expect(caveCeiling({ z: 40 }, chunk, 8, 8, 0)).toBe(10);
    expect(caveCeiling({ z: 40 }, ready(sprite), 8, 8, 0)).toBeNull();
  });
});

describe('arrival animation', () => {
  it('shares the 81 slope samples and fades only alpha without resetting the range tint', () => {
    governor.level = 'nominal';
    const landAt = vi.fn(() => ({ z: 4 }));
    const chunk = new ChunkVisual(0, 0, new Container());
    const terrain = new ChunkTextureBatch({ landAt });
    expect(chunk.parent.children).toHaveLength(0);
    terrain.sampleGround(0, 0, 8);
    chunk._mountChunkShimmer(terrain);
    expect(landAt).toHaveBeenCalledTimes(81);
    const tile = { alpha: .8, tint: 0xffffff, _worldX: 0, _worldY: 0 };
    chunk._startLandReveal([tile]);
    expect(tile.alpha).toBe(0);
    tile.tint = 0x123456;
    _chunkTransitionsTick(performance.now() + 1000);
    expect(tile).toMatchObject({ alpha: .8, tint: 0x123456 });
    expect(chunk.parent.children).toHaveLength(0);
    chunk.destroy();
  });

  it.each(['critical', 'hidden', 'reduced'])('displays loaded land without a fade in %s mode', mode => {
    governor.level = mode === 'critical' ? 'critical' : 'nominal';
    vi.stubGlobal('matchMedia', () => ({ matches: mode === 'reduced' }));
    const chunk = new ChunkVisual(0, 0, new Container());
    if (mode === 'hidden') chunk.setActive(false);
    const landAt = vi.fn();
    chunk._mountChunkShimmer({ landAt });
    const tile = { alpha: 1 };
    chunk._startLandReveal([tile]);
    expect(landAt).not.toHaveBeenCalled();
    expect(tile.alpha).toBe(1);
    expect(chunk.parent.children).toHaveLength(0);
    chunk.destroy();
  });
});
