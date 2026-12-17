// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { assets } from '../src/assets/asset-manager.js';
import { scheduleDataPrefetch, scheduleVisibleLookahead } from '../src/renderer/terrain-prefetch.js';
import { scorePending } from '../src/renderer/stream-health.js';
import { FrameTaskScheduler } from '../src/shared/runtime-governor.js';

const originalMapMeta = assets.mapMeta;
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  assets.mapMeta = originalMapMeta;
});

function setup(coords, x = 39, y = 44) {
  const centre = { _visibleStamp: 1 };
  const scheduler = new FrameTaskScheduler({ now: () => 0 });
  const queue = coords.map(([cx, cy]) => ({ cx, cy, _visibleStamp: 1, _populateQueued: true }));
  scorePending(queue, 1, x, y, 0, 0);
  const renderer = {
    _arrival: { x, y }, _prefetchEpoch: 0, _visibleChunkStamp: 1, _prefetchDataKeys: new Set(),
    _streamScheduler: scheduler, _chunkPopulateQueue: queue,
    visuals: new Map(queue.map(c => [(c.cy << 16) | c.cx, c])),
  };
  renderer.visuals.set(((y >> 3) << 16) | (x >> 3), centre);
  const mapMeta = assets.mapMeta = { blocksWide: 16, blocksTall: 16 };
  const slot = {
    mapMeta, mapRangeReady: true, mapBlockCache: new Map(), mapBlockPending: new Map(), mapBlockLoads: new Map(),
  };
  vi.spyOn(assets, '_facetSlot').mockReturnValue(slot);
  const statics = vi.spyOn(assets, 'fetchStatics').mockResolvedValue([]);
  const requests = [];
  vi.stubGlobal('fetch', async (_url, options) => {
    const [start, end] = options.headers.Range.slice(6).split('-').map(Number);
    requests.push([start / 196, (end + 1 - start) / 196]);
    return { ok: true, status: 206, arrayBuffer: async () => new ArrayBuffer(end + 1 - start) };
  });
  function tick() {
    scheduleVisibleLookahead(renderer, x, y);
    scheduler.drain();
    return renderer._visibleReadWindow?.pending;
  }
  return { centre, slot, statics, renderer, scheduler, requests, tick };
}

describe('terrain reads during the first texture batch', () => {
  it('gives the centre first access, then combines only new corners into one range ahead of decorations', async () => {
    const { renderer, centre, statics, requests, tick } = setup([[5, 5], [3, 5], [3, 6]]);
    scheduleDataPrefetch(renderer, 9, 8, 3);
    await tick();
    expect(requests).toEqual([]);
    expect(statics).not.toHaveBeenCalled();
    centre.textureBatch = { lookups: 1 };
    await tick();
    await tick();
    // The eastern neighbour is closer, but its entire 2x2 sample is
    // already in warmArrival's 3x3, even while the cache is empty.
    expect(requests).toEqual([[3 * 16 + 5, 3]]);
    expect(statics).not.toHaveBeenCalled();
    expect(renderer._chunkPopulateQueue).toHaveLength(3);
  });

  it('leaves cached gaps alone and clips the slope sample at the map edge', async () => {
    const { centre, slot, requests, tick } = setup([[15, 14], [15, 15], [15, 13]], 100, 116);
    centre.textureBatch = { lookups: 1 };
    slot.mapBlockCache.set(15 * 16 + 14, new DataView(new ArrayBuffer(196)));
    await tick();
    expect(requests).toEqual([[15 * 16 + 15, 1]]);
  });

  it('coalesces the remaining column when normal streaming resumes, even on a failed centre read', async () => {
    const { centre, statics, requests, tick } = setup([[2, 5], [2, 6]]);
    centre.textureBatch = { lookups: 1 };
    await tick();
    expect(requests).toEqual([[2 * 16 + 5, 3]]);
    centre._populateFinishedAt = Date.now();
    await tick();
    expect(requests).toEqual([[2 * 16 + 5, 3], [3 * 16 + 5, 3]]);
    expect(statics).toHaveBeenCalledTimes(2);
  });

  it('lets the normal window resume with an unchanged queue and an unresolved early read', async () => {
    const { centre, statics, renderer, tick } = setup([[3, 5], [3, 6]]);
    const early = Promise.withResolvers();
    const normal = Promise.withResolvers();
    centre.textureBatch = { lookups: 1 };
    vi.spyOn(assets, 'fetchBlock').mockReturnValue(early.promise);
    const first = tick();
    expect(statics).not.toHaveBeenCalled();
    centre.ready = true;
    statics.mockReturnValue(normal.promise);
    const next = tick();
    expect(statics).toHaveBeenCalledTimes(2);
    early.resolve(null);
    await first;
    expect(renderer._visibleReadWindow.pending).toBe(next);
    normal.resolve([]);
    await next;
  });

  it('drops a scheduled early read on teleport before the frame drains', () => {
    const { centre, renderer, scheduler } = setup([[3, 5], [3, 6]]);
    const block = vi.spyOn(assets, 'fetchBlock');
    centre.textureBatch = { lookups: 1 };
    scheduleVisibleLookahead(renderer, 39, 44);
    renderer._arrivalPending = true;
    scheduler.drain();
    expect(block).not.toHaveBeenCalled();
  });
});
