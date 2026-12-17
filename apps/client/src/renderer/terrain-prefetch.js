import { assets } from '../assets/asset-manager.js';
import { clientPerformanceGovernor, clientRuntimeProfile } from '../shared/runtime-governor.js';
import { frequentStatics, prepareMultiTextures } from './chunk-texture-batch.js';
import { _profileStaticGraphic } from './chunk-visual.js';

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
        || (!moving && (renderer._streamLead?.until > performance.now() || windowKey !== renderer._prefetchKey))) {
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
