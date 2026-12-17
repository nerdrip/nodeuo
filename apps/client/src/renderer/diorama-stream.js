import { createSceneryBuilder } from './diorama-mesh.js';
import { bus } from '../core/event-bus.js';
import { loadDioramaOverrides, workerModels } from './diorama-overrides.js';
import { sampleNeighbourhood, sameScenery } from './diorama-model.js';
import { aheadLoader } from './diorama-residency.js';

export function needsOrigin(origin, player, map, range = 4) {
  // A teleport can change floors without leaving the same map cell.
  if (origin && Math.abs(player.z - origin.sampleZ) >= 16) return true;
  if (origin?.tunnels && origin.map === map) {
    const x = player.x - origin.ox + origin.half, z = player.y - origin.oz + origin.half;
    const tile = origin.ground[x * (2 * origin.half + 2) + z];
    if (!!tile?.tunnel !== origin.insideTunnel) return true;
  }
  return (
    !origin ||
    origin.map !== map ||
    Math.max(Math.abs(origin.ox - player.x), Math.abs(origin.oz - player.y)) >= range
  );
}
// Warm only local map blocks. The game server still decides which entities
// this player receives. Requests share the isometric renderer’s range cache.
async function warm(assets, { ox: x, oz: y, map }, radius) {
  const jobs = [];
  for (let cx = (x - radius) >> 3; cx <= (x + radius + 1) >> 3; cx++)
    for (let cy = (y - radius) >> 3; cy <= (y + radius + 1) >> 3; cy++) {
      if (cx < 0 || cy < 0) continue;
      if (!assets.landAt(cx * 8, cy * 8, map)) jobs.push(assets.fetchBlock?.(cx, cy, map));
      if (!assets.staticsAt(cx, cy, map)) jobs.push(assets.fetchStatics?.(cx, cy, map));
    }
  if (jobs.length) await Promise.allSettled(jobs);
}
export function createSceneStream({ scene, world, assets, custom, apply, onError, getLocalCatalogue }) {
  const stats = {
    prefetched: 0, prefetchErrors: 0,
    builds: 0, discarded: 0, invalidations: 0, skipped: 0, retries: 0, workerFallbacks: 0, workerTimeouts: 0, workerRecoveries: 0,
    landHits: 0, landReads: 0, terrainHits: 0, propHits: 0, reusedTriangles: 0,
    sampleMs: 0, meshMs: 0, totalMs: 0, peakMs: 0, gaps: 0,
  };
  let localBuild;
  const warmAhead = aheadLoader(assets, stats);
  let worker = null,
    threaded = typeof Worker === 'function',
    closed = false,
    pending = null,
    dirty = true,
    last = -Infinity;
  let revision = -1,
    previous = [],
    origin = null,
    waiter = null,
    lateTimer = null,
    retryAt = Infinity,
    retryDelay = 400;
  const invalidateGround = (event) => {
    if (event?.facet != null && event.facet !== world.mapId) return;
    origin = null;
    retryAt = Infinity;
    invalidate();
  };
  const invalidate = () => {
    dirty = true;
    stats.invalidations++;
  };
  const overrides = loadDioramaOverrides(invalidate);
  const offs = [
    bus.on('house:design', invalidate),
    bus.on('facet:changed', invalidateGround),
    bus.on('chunk:invalidate', invalidateGround),
  ];
  function finish(value) {
    if (waiter) {
      clearTimeout(waiter.timer);
      waiter.resolve(value);
      waiter = null;
    }
  }
  function stopWorker(disable = true) {
    clearTimeout(lateTimer);
    lateTimer = null;
    if (disable && threaded && !closed) {
      threaded = false;
      stats.workerFallbacks++;
    }
    if (worker) {
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      worker.terminate();
    }
    worker = null;
    finish(null);
  }
  // A slow first module load can exceed the mesh deadline under load.
  // Build locally without queueing behind the late job. If it does finish,
  // discard its stale geometry and reuse the worker for later requests.
  function missedDeadline() {
    stats.workerTimeouts++;
    lateTimer = setTimeout(stopWorker, 6000);
    finish(null);
  }
  function background(model) {
    if (!threaded || lateTimer !== null) return null;
    try {
      if (!worker) {
        worker = new Worker(new URL('./diorama-worker.js', import.meta.url), { type: 'module' });
        worker.onmessage = (e) => {
          if (lateTimer === null) return finish(e.data);
          clearTimeout(lateTimer);
          lateTimer = null;
          stats.workerRecoveries++;
        };
        worker.onerror = worker.onmessageerror = () => stopWorker();
      }
      return new Promise((resolve) => {
        waiter = { resolve, timer: setTimeout(missedDeadline, 6000) };
        try {
          worker.postMessage(workerModels(model));
        } catch {
          stopWorker();
        }
      });
    } catch {
      stopWorker();
      return null;
    }
  }
  async function rebuild(now) {
    const target = { map: world.mapId, ox: world.player.x, oz: world.player.y };
    pending = target;
    dirty = false;
    const began = performance.now();
    const stale = () => closed || pending !== target || !world.player;
    try {
      const half = 25;
      await warm(assets, target, half);
      if (stale()) return;
      if (needsOrigin(target, world.player, world.mapId, 10)) return discard();
      const capture = [];
      const nextRevision = world._itemSpatialRevision;
      const start = performance.now();
      const model = sampleNeighbourhood(scene, world, assets, half, custom, {
        includePeople: false, capture, previous: origin, stats,
        localCatalogue: getLocalCatalogue?.() === true,
      });
      model.overrides = overrides.value;
      const preparation = performance.now() - start;
      const result = await background(model);
      if (stale()) return;
      // Do not publish a now-invalid ground patch or stale house design.
      if (dirty || needsOrigin(model, world.player, world.mapId, 10)) return discard();
      const mesh = result ?? (localBuild ??= createSceneryBuilder())(model);
      stats.builds++;
      stats.sampleMs = preparation;
      stats.meshMs = mesh.ms;
      stats.totalMs = performance.now() - began;
      stats.peakMs = Math.max(stats.peakMs, stats.totalMs);
      stats.terrainHits += mesh.reuse.terrain;
      stats.propHits += mesh.reuse.props;
      stats.reusedTriangles += mesh.reuse.triangles;
      stats.gaps = model.gaps + model.missingLand;
      // An interrupted range download can leave a hole without ever changing
      // the world item revision. Retry independently with a bounded backoff.
      retryAt = stats.gaps ? now + retryDelay : Infinity;
      retryDelay = stats.gaps ? Math.min(8000, retryDelay * 2) : 400;
      mesh.ms += preparation;
      mesh.threaded = !!result;
      origin = model;
      previous = capture;
      revision = nextRevision;
      apply(model, mesh);
    } catch (e) {
      if (!stale()) onError(e);
    } finally {
      if (pending === target) pending = null;
    }
  }
  function discard() {
    stats.discarded++;
    dirty = true;
    last = -Infinity;
  }
  function tick(now) {
    if (closed || !world.player) return;
    if (pending) {
      if (!needsOrigin(pending, world.player, world.mapId, 10)) return;
      // Teleports must not wait on a remote facet's range requests or mesh.
      pending = null;
      stopWorker(false);
      discard();
    }
    const shifted = needsOrigin(origin, world.player, world.mapId);
    if (!shifted && !dirty) warmAhead(origin, world.player, now);
    const retry = now >= retryAt;
    if (!dirty && !shifted && !retry && revision === world._itemSpatialRevision) return;
    if (now - last < (dirty ? 140 : shifted ? 300 : 750)) return;
    last = now;
    if (!dirty && !shifted && !retry && sameScenery(world, origin, previous)) {
      stats.skipped++;
      revision = world._itemSpatialRevision;
      return;
    }
    if (retry) stats.retries++;
    void rebuild(now);
  }
  return {
    stats,
    tick,
    refresh() {
      overrides.reload();
      invalidateGround();
      last = -Infinity;
      tick(performance.now());
    },
    destroy() {
      closed = true;
      overrides.destroy();
      stopWorker();
      for (const off of offs) off();
      origin = null;
      localBuild = null;
    },
  };
}
