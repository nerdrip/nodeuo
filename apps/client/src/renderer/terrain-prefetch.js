import { assets } from '../assets/asset-manager.js';
import { clientPerformanceGovernor, clientRuntimeProfile } from '../shared/runtime-governor.js';
import { arrivalStart, frequentStatics, prepareMultiTextures } from './chunk-texture-batch.js';
import { _profileStaticGraphic } from './chunk-visual.js';
import { staticEntry } from '../shared/tiledata.js';

export function loadingArrival(renderer) {
  const arrival = renderer._arrival;
  if (!arrival) return null;
  const centre = renderer.visuals.get(((arrival.y >> 3) << 16) | (arrival.x >> 3));
  return centre && centre._visibleStamp === renderer._visibleChunkStamp && !centre.ready &&
    !centre._destroyed && !centre._populateError && !centre._populateFinishedAt ? centre : null;
}

// Map blocks are stored column-first. Restrict early I/O to one contiguous
// run containing the nearest missing corner, never bridging a cached gap.
function firstColumn(land) {
  if (!land.size) return [];
  let key = land.values().next().value;
  const stride = 0x10000;
  while (land.has(key - stride)) key -= stride;
  const column = [];
  for (; land.has(key); key += stride) column.push(key);
  return column;
}

// Stage only data for the next visible chunks. Atlas decoding, sprite
// creation and activation still belong exclusively to the populate queue.
// Issue adjacent blocks in one task so FacetAssets can combine byte ranges.
export function scheduleVisibleLookahead(renderer, centerX, centerY) {
  const count = renderer._chunkPopulateQueue.length;
  if (count < 2 || globalThis.document?.hidden) return;
  const epoch = renderer._prefetchEpoch, facet = assets.activeFacet;
  const cx = Math.floor(centerX / 8), cy = Math.floor(centerY / 8);
  // ChunkVisual publishes textureBatch and starts the land texture loads
  // in the same turn. Keep the centre's network head start until then.
  const centre = loadingArrival(renderer);
  if (centre && !centre.textureBatch) return;
  const early = !!centre;
  const previous = renderer._visibleReadWindow;
  if (previous && previous.epoch === epoch && previous.facet === facet && previous.early === early &&
      (previous.pending || (previous.count === count && previous.cx === cx && previous.cy === cy))) return;

  renderer._streamScheduler.schedule('prefetch:visible', () => {
    // frame:tick drains before TileRenderer.update processes a teleport.
    if (globalThis.document?.hidden || renderer._arrivalPending || loadingArrival(renderer) !== centre ||
        epoch !== renderer._prefetchEpoch || facet !== assets.activeFacet) return;
    const batch = renderer._visibleReadWindow = {
      epoch, facet, cx, cy, early, count: renderer._chunkPopulateQueue.length,
    };
    // A zoomed-out viewport can have hundreds of queued chunks. Check
    // only the central 7×7, keeping the priority already computed for
    // the camera. The normal drain may have started some in this tick.
    const nearest = [];
    for (let x = cx - 3; x <= cx + 3; x++) {
      for (let y = cy - 3; y <= cy + 3; y++) {
        const chunk = renderer.visuals.get((y << 16) | (x & 0xffff));
        if (chunk?._populateQueued && chunk._populateTier === 0 && !chunk._destroyed && !chunk.ready
            && chunk._visibleStamp === renderer._visibleChunkStamp) nearest.push(chunk);
      }
    }
    nearest.sort((a, b) => a._populatePriority - b._populatePriority);
    const reads = [], land = new Set();
    const { blocksWide, blocksTall } = assets.mapMeta;
    const limit = clientRuntimeProfile.tier === 'low' ? 2 : 4;
    // warmArrival owns these nine blocks even before they reach the cache.
    const x0 = early && arrivalStart(renderer._arrival.x);
    const y0 = early && arrivalStart(renderer._arrival.y);
    let started = 0;
    for (const { cx: x, cy: y } of nearest.slice(0, limit * 2)) {
      const before = land.size + reads.length;
      if (!early && !assets.staticsAt(x, y, facet)) reads.push(assets.fetchStatics(x, y, facet));
      for (let bx = x; bx <= x + 1 && bx < blocksWide; bx++) {
        for (let by = y; by <= y + 1 && by < blocksTall; by++) {
          if (early && bx >= x0 && bx < x0 + 3 && by >= y0 && by < y0 + 3) continue;
          const key = (by << 16) | bx;
          if (land.has(key) || assets.isMapRegionLoaded(bx, by, bx, by, facet)) continue;
          land.add(key);
        }
      }
      if (land.size + reads.length !== before && ++started === limit) break;
    }
    for (const key of early ? firstColumn(land) : land)
      reads.push(assets.fetchBlock(key & 0xffff, key >>> 16, facet));
    // A late completion only releases its own window, never a new facet's.
    if (reads.length) {
      batch.pending = Promise.allSettled(reads).then(() => { batch.pending = null; });
    }
    if (!early && assets.graphicsVersion === 'originals' && facet !== 5) {
      const start = () => {
        if (renderer._visibleReadWindow !== batch || epoch !== renderer._prefetchEpoch
            || renderer._arrivalPending || facet !== assets.activeFacet || globalThis.document?.hidden) return;
        prepareVisibleArt(renderer, nearest);
      };
      if (batch.pending) void batch.pending.then(start);
      else start();
    }
  }, { priority: 1, owner: renderer });
}

// Overlap individual PNG reads with construction of the preceding blocks.
// The normal decode queue owns the work. Live sprites and terrain overtake
// these jobs and can promote them without requesting the same ID twice.
export function prepareVisibleArt(renderer, nearest) {
  if (renderer._visibleArtBusy || assets._decodePool.stats.queued > 0) return;
  const jobs = [];
  const limit = assets._decodePool.limit;
  for (const chunk of nearest.slice(0, 2)) {
    if (!chunk._populateQueued || chunk._destroyed || chunk._populateTier !== 0 ||
        chunk._visibleStamp !== renderer._visibleChunkStamp) continue;
    const rows = assets.staticsAt(chunk.cx, chunk.cy);
    if (!rows) continue;
    for (let i = 0; i < Math.min(rows.length, 96) && jobs.length < limit; i++) {
      const raw = rows[i].id;
      const id = _profileStaticGraphic(raw, staticEntry(assets.tiledata, raw)?.flags ?? 0);
      const job = id && assets.prepareOriginalStatic(id);
      if (job) jobs.push(job);
    }
  }
  if (jobs.length) renderer._visibleArtBusy = Promise.allSettled(jobs).then(() => { renderer._visibleArtBusy = null; });
}

export function scheduleDataPrefetch(renderer, cx, cy, priority) {
  const key = (cy << 16) | (cx & 0xffff);
  if (renderer.visuals.has(key)) return false;
  const moving = priority === 2;
  // Reuse idle work, including blocks whose data predates the current
  // ring. A waiting idle request can be promoted as the player turns.
  const cached = assets.staticsAt(cx, cy);
  if (cached && assets.isMapRegionLoaded(cx, cy, cx+1, cy+1)) {
    if (moving) queueLeadArt(renderer, cached, renderer._streamLead);
    return false;
  }
  if (renderer._prefetchDataKeys.has(key)) {
    if (!moving) return false;
    const waiting = renderer._prefetchWaiting?.get(key);
    if (waiting?.priority === 3) renderer._prefetchWaiting.delete(key);
    else if (!renderer._streamScheduler.cancel?.(`prefetch:${key}`)) return false;
  }
  renderer._prefetchDataKeys.add(key);
  if (renderer._prefetchDataKeys.size > 512) {
    renderer._prefetchDataKeys.delete(renderer._prefetchDataKeys.values().next().value);
  }
  const epoch = renderer._prefetchEpoch;
  const facet = assets.activeFacet;
  const windowKey = renderer._prefetchKey;
  const lead = renderer._streamLead;
  renderer._streamScheduler.schedule(`prefetch:${key}`, () => {
    if (epoch !== renderer._prefetchEpoch || facet !== assets.activeFacet) return;
    // The scheduler limits synchronous CPU, but promises for an entire
    // idle ring can otherwise start in one frame. Reserve two slots for
    // predicted movement. Visible chunks never pass through this gate.
    if (renderer.visuals.has(key) || globalThis.document?.hidden || renderer._streamFrameEma >= (moving ? 20 : 24)
        || (moving && lead && (lead.dx !== renderer._streamLead?.dx || lead.dy !== renderer._streamLead?.dy
          || renderer._streamLead?.until < performance.now()))
        || (!moving && (renderer._arrivalPending || loadingArrival(renderer) || renderer._streamLead?.until > performance.now()
          || windowKey !== renderer._prefetchKey))) {
      renderer._prefetchDataKeys.delete(key);
      return;
    }
    if (renderer._prefetchInFlight >= (moving ? 4 : 2)) {
      const waiting = renderer._prefetchWaiting ??= new Map();
      if (waiting.size < (moving ? 12 : 8)) waiting.set(key, { cx, cy, priority, lead, windowKey });
      else renderer._prefetchDataKeys.delete(key);
      return;
    }
    renderer._prefetchInFlight = (renderer._prefetchInFlight || 0) + 1;
    const meta = assets.mapMeta;
    const east = !meta || cx + 1 < meta.blocksWide;
    const south = !meta || cy + 1 < meta.blocksTall;
    const reads = [assets.fetchStatics(cx, cy, facet)];
    for (let x = cx; x <= cx + Number(east); x++) {
      for (let y = cy; y <= cy + Number(south); y++) {
        if (!assets.isMapRegionLoaded(x, y, x, y, facet)) reads.push(assets.fetchBlock(x, y, facet));
      }
    }
    Promise.allSettled(reads).then(results => {
      renderer._prefetchInFlight--;
      if (epoch !== renderer._prefetchEpoch || facet !== assets.activeFacet) return;
      // The facet's bounded cache owns completed entries, including
      // empty static lists. Eviction or a failed range read can retry.
      renderer._prefetchDataKeys.delete(key);
      if (moving && results[0].status === 'fulfilled') queueLeadArt(renderer, results[0].value, lead);
    });
  }, { priority, owner: renderer });
  return true;
}

function queueLeadArt(renderer, rows, lead) {
  if (!lead || lead.artQueued || !rows?.length || renderer._leadArtBusy || clientRuntimeProfile.tier === 'low') return;
  const epoch = renderer._prefetchEpoch;
  const stale = () => epoch !== renderer._prefetchEpoch || globalThis.document?.hidden || !renderer._streamLead
    || renderer._streamLead.dx !== lead.dx || renderer._streamLead.dy !== lead.dy
    || renderer._streamLead.until < performance.now() || renderer._streamFrameEma >= 18
    || clientPerformanceGovernor.level !== 'nominal' || renderer._chunkPopulateQueue?.length > 0;
  if (stale()) return;
  lead.artQueued = true;
  renderer._streamScheduler.schedule('prefetch:lead-art', () => {
    if (stale() || renderer._leadArtBusy) return;
    const ids = frequentStatics(rows, assets.tiledata, _profileStaticGraphic);
    if (!ids.size) return;
    renderer._leadArtBusy = true;
    void prepareMultiTextures(assets, ids, stale).finally(() => { renderer._leadArtBusy = false; });
  }, { priority: 3, owner: renderer });
}
