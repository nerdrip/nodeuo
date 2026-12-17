// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { assets } from '../src/assets/asset-manager.js';
import { clientRuntimeProfile, FrameTaskScheduler } from '../src/shared/runtime-governor.js';
import { scheduleVisibleLookahead } from '../src/renderer/terrain-prefetch.js';
import { scorePending } from '../src/renderer/stream-health.js';
import { TileRenderer } from '../src/renderer/tile-renderer.js';

const meta = { blocksWide: 16, blocksTall: 16 };
const originalMapMeta = assets.mapMeta;
const originalFacet = assets.activeFacet;
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  assets.mapMeta = originalMapMeta;
  assets.activeFacet = originalFacet;
});

function mockRanges() {
  // One 7-byte static per block. Map and statics have identical column
  // ordering. Run the real per-facet cache and HTTP range combiner.
  const staidx = new Uint8Array(16 * 16 * 8);
  const view = new DataView(staidx.buffer);
  for (let i = 0; i < 256; i++) {
    view.setUint32(i * 8, i * 7, true);
    view.setUint32(i * 8 + 4, 7, true);
  }
  assets.activeFacet = 1;
  assets.mapMeta = meta;
  const slot = {
    mapMeta: meta, staticsMeta: meta, staidx, mapRangeReady: true, staticsRangeReady: true,
    mapBlockCache: new Map(), mapBlockPending: new Map(), mapBlockLoads: new Map(),
    staticCache: new Map(), staticPending: new Map(), staticLoads: new Map(),
  };
  vi.spyOn(assets, '_facetSlot').mockReturnValue(slot);
  const requests = [];
  vi.stubGlobal('fetch', async (url, opts) => {
    const [start, end] = opts.headers.Range.slice(6).split('-').map(Number);
    requests.push({ url, start, end });
    return { ok: true, status: 206, arrayBuffer: async () => new ArrayBuffer(end - start + 1) };
  });
  return { requests, slot };
}

function fixture(coords, x = 36, y = 44) {
  const renderer = Object.assign(Object.create(TileRenderer.prototype), {
    _streamScheduler: new FrameTaskScheduler({ now: () => 0 }),
    _prefetchEpoch: 0, _visibleChunkStamp: 1, _chunkPopulateQueue: [],
    _populating: new Set(), visuals: new Map(),
  });
  for (const [cx, cy] of coords) {
    const chunk = { cx, cy, _populateQueued: true, _visibleStamp: 1 };
    renderer._chunkPopulateQueue.push(chunk);
    renderer.visuals.set((cy << 16) | cx, chunk);
  }
  scorePending(renderer._chunkPopulateQueue, 1, x, y, 0, 0);
  return renderer;
}

function readChunk(cx, cy) {
  return Promise.all([
    assets.fetchBlock(cx, cy), assets.fetchBlock(cx, cy + 1),
    assets.fetchBlock(cx + 1, cy), assets.fetchBlock(cx + 1, cy + 1),
    assets.fetchStatics(cx, cy),
  ]);
}

describe('visible terrain data lookahead', () => {
  it('lets the arrival block load its textures before starting more range requests', async () => {
    const { requests } = mockRanges();
    const renderer = fixture([[4, 5], [4, 6], [4, 7]]);
    renderer._arrival = { x: 36, y: 44 };
    const centre = renderer._chunkPopulateQueue.shift();
    centre._populateQueued = false;
    scheduleVisibleLookahead(renderer, 36, 44);
    expect(renderer._streamScheduler.stats.queued).toBe(0);
    centre.ready = true;
    scheduleVisibleLookahead(renderer, 36, 44);
    renderer._streamScheduler.drain();
    await renderer._visibleReadWindow.pending;
    expect(requests).toHaveLength(3);
  });

  it('coalesces cold range requests without reloading any block at population', async () => {
    const coords = [[4, 5], [4, 6]];
    const { slot, requests } = mockRanges();
    for (const [x, y] of coords) await readChunk(x, y);
    const bytes = () => requests.reduce((sum, r) => sum + r.end - r.start + 1, 0);
    const baseline = bytes();
    expect(requests).toHaveLength(6);
    slot.mapBlockCache.clear();
    slot.staticCache.clear();
    requests.length = 0;

    const renderer = fixture(coords);
    scheduleVisibleLookahead(renderer, 36, 44);
    renderer._streamScheduler.drain();
    // Race a real population against the pending range group.
    await Promise.all([renderer._visibleReadWindow.pending, readChunk(4, 5)]);
    await readChunk(4, 6);
    expect(requests).toHaveLength(3);
    expect(bytes()).toBe(baseline);
    expect(renderer._chunkPopulateQueue).toHaveLength(2);
    expect(renderer._populating.size).toBe(0);
  });

  it('respects visibility, cached empties, map edges and scheduler cancellation', async () => {
    const { slot, requests } = mockRanges();
    const renderer = fixture([[15, 15], [15, 14], [14, 14], [14, 15]], 124, 124);
    renderer._chunkPopulateQueue[1]._populateTier = 1;
    renderer._chunkPopulateQueue[2]._visibleStamp = 0;
    renderer._chunkPopulateQueue[3]._populateQueued = false;
    slot.staticCache.set(255, []);
    const block = vi.spyOn(assets, 'fetchBlock');
    const statics = vi.spyOn(assets, 'fetchStatics');
    const schedule = () => scheduleVisibleLookahead(renderer, 124, 124);
    schedule();
    renderer._streamScheduler.cancelOwner(renderer);
    renderer._streamScheduler.drain();
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    schedule();
    expect(renderer._streamScheduler.stats.queued).toBe(0);
    hidden.mockReturnValue(false);
    schedule();
    hidden.mockReturnValue(true);
    renderer._streamScheduler.drain();
    expect(block).not.toHaveBeenCalled();
    hidden.mockReturnValue(false);
    schedule();
    renderer._streamScheduler.drain();
    await renderer._visibleReadWindow.pending;
    expect(block.mock.calls).toEqual([[15, 15, 1]]);
    expect(statics).not.toHaveBeenCalled();
    expect(requests).toHaveLength(1);
  });

  it('drops stale work on teleport and facet changes before dispatch', () => {
    mockRanges();
    const renderer = fixture([[4, 5], [4, 6]]);
    const block = vi.spyOn(assets, 'fetchBlock');
    scheduleVisibleLookahead(renderer, 36, 44);
    renderer._arrivalPending = true;
    renderer._streamScheduler.drain();
    renderer._arrivalPending = false;
    scheduleVisibleLookahead(renderer, 36, 44);
    renderer._invalidatePrefetch();
    renderer._streamScheduler.drain();
    scheduleVisibleLookahead(renderer, 36, 44);
    assets.activeFacet = 2;
    renderer._streamScheduler.drain();
    expect(block).not.toHaveBeenCalled();
  });

  it('limits reads to the nearest visible tiles and isolates late completions after a jump', async () => {
    mockRanges();
    const renderer = fixture([[4, 8], [4, 7], [4, 6], [4, 5], [4, 4], [4, 3], [4, 2]]);
    const first = Promise.withResolvers(), second = Promise.withResolvers();
    const statics = vi.spyOn(assets, 'fetchStatics').mockReturnValue(first.promise);
    vi.spyOn(assets, 'isMapRegionLoaded').mockReturnValue(true);
    function tick() {
      scheduleVisibleLookahead(renderer, 36, 44);
      renderer._streamScheduler.drain();
    }
    tick();
    const old = renderer._visibleReadWindow.pending;
    renderer._chunkPopulateQueue.pop();
    tick();
    const limit = clientRuntimeProfile.tier === 'low' ? 2 : 4;
    expect(statics).toHaveBeenCalledTimes(limit);
    expect(statics.mock.calls[0]).toEqual([4, 5, 1]);
    renderer._invalidatePrefetch();
    statics.mockReturnValue(second.promise);
    tick();
    const next = renderer._visibleReadWindow.pending;
    first.reject(new Error('abandoned destination'));
    await old;
    expect(renderer._visibleReadWindow.pending).toBe(next);
    second.resolve([]);
    await next;
    expect(renderer._visibleReadWindow.pending).toBeNull();
  });
});
