import { NodeUOWorldField } from '@uo/nodeuo-protocol';
import { EntityDirty } from '../world/interest-management.js';
import { SectorIndex, sectorKeyForPosition, sectorSize } from '../world/sectors.js';
import { hasWornArt, trySendNodeUOEntityBatch, trySendNodeUOEntityRemovals } from '../net/handlers/nodeuo-modern.js';

const VIEWER_RANGE = 32;
const MAX_CACHED_SECTORS = 64;

function wireMask(dirty, entity) {
  if ((dirty & EntityDirty.Created) || dirty === EntityDirty.All) {
    return entity?.itemId != null
      ? NodeUOWorldField.Position | NodeUOWorldField.Appearance | NodeUOWorldField.Parent
      : NodeUOWorldField.Position | NodeUOWorldField.Appearance | NodeUOWorldField.Vitals | NodeUOWorldField.Status;
  }
  let mask = 0;
  if (dirty & EntityDirty.Position) mask |= NodeUOWorldField.Position;
  if (dirty & EntityDirty.Appearance) mask |= NodeUOWorldField.Appearance | NodeUOWorldField.Status;
  if (dirty & EntityDirty.Vitals) mask |= NodeUOWorldField.Vitals | NodeUOWorldField.Status;
  if (dirty & EntityDirty.Parent) mask |= NodeUOWorldField.Parent | NodeUOWorldField.Position;
  return mask;
}

function visibleTo(state, serial, kind) {
  if ((state.mobile?.serial >>> 0) === serial) return true;
  return kind === 'item' ? state._visibleItems?.has?.(serial) : state._visibleMobiles?.has?.(serial);
}

function candidateStates(ctx, row, entity, cache) {
  const location = row.location ?? (entity?.parent ? null : entity);
  if (!location || !ctx.world?._sectorIndexAuthoritative
      || !ctx.world?.sectors?.onlineMobileSerialsNear) return ctx.connections;
  const map = location.map | 0, x = location.x | 0, y = location.y | 0;
  const key = cache && x >= 0 && x <= 7167 && y >= 0 && y <= 4095
    ? sectorKeyForPosition(map, x, y) : null;
  let states = key == null ? null : cache.get(key);
  if (!states) {
    states = new Set();
    for (const serial of ctx.world.sectors.onlineMobileSerialsNear(map, x, y, VIEWER_RANGE)) {
      const state = ctx.world.mobiles.get(serial)?.client;
      if (state && ctx.connections.has(state)) states.add(state);
    }
    if (key != null && cache.size < MAX_CACHED_SECTORS) cache.set(key, states);
  }
  // An actor may have moved before its connection joined the online index.
  // Its own update must not admit that connection to adjacent actors' rows.
  if (entity?.client && !states.has(entity.client) && ctx.connections.has(entity.client)) {
    return new Set(states).add(entity.client);
  }
  return states;
}

/** Coalesces authoritative world dirty events into per-viewer enhanced deltas. */
export function installNodeUOReplication(ctx) {
  const pending = new Map(), urgent = new Map();
  const depth = () => pending.size + urgent.size;
  const stats = { drains: 0, dirtyRows: 0, viewerRows: 0, jsonBatches: 0,
    classicSkipped: 0, candidateChecks: 0, fullFanoutScans: 0, peakDepth: 0,
    peakAgeMs: 0, maxBatchRows: 0, maxDrainMs: 0 };
  let handle, cursor, urgentCursor, closed = false;
  function schedule() {
    if (!closed && !handle && depth()) handle = setImmediate(drain);
  }
  function drain() {
    handle = null;
    const start = performance.now();
    const now = Date.now();
    // Take only this turn's work. A burst can contain a whole city.
    // The iterator follows new keys, including serials reused after removal.
    const count = Math.min(depth(), 1024);
    // Keep a quarter of a busy turn for ordinary scenery so continuous
    // motion cannot indefinitely starve an item update.
    const fast = Math.min(urgent.size, count - Math.min(256, pending.size));
    stats.maxBatchRows = Math.max(stats.maxBatchRows, count);
    stats.drains++;
    stats.dirtyRows += count;
    const byViewer = new Map();
    // At a whole-sector radius every tile in a sector probes identical buckets.
    // Share only the broad phase until the first send. Visibility is per row.
    const sectors = ctx.world.sectors;
    const candidatesBySector = count > 1 && VIEWER_RANGE % sectorSize === 0
      && sectors?.constructor === SectorIndex
      && sectors.onlineMobileSerialsNear === SectorIndex.prototype.onlineMobileSerialsNear
      ? new Map() : null;
    for (let i = 0; i < count; i++) {
      const priority = (i < fast && urgent.size) || !pending.size;
      const queue = priority ? urgent : pending;
      const row = (priority ? urgentCursor ??= urgent.values() : cursor ??= pending.values()).next().value;
      queue.delete(row.serial);
      if (i === 0 || i === fast) stats.peakAgeMs = Math.max(stats.peakAgeMs, now - row.at);
      if (!ctx.connections.size) continue;
      const entity = ctx.world.mobiles.get(row.serial) ?? ctx.world.items.get(row.serial);
      // An id can be removed then recreated before the pending batch runs.
      // Match the journal and sector stream by checking the live world.
      const removed = !entity;
      const mask = removed ? 0 : wireMask(row.mask, entity);
      if (!removed && !mask) continue;
      const candidates = candidateStates(ctx, row, entity, candidatesBySector);
      if (candidates === ctx.connections) stats.fullFanoutScans++;
      for (const state of candidates) {
        stats.candidateChecks++;
        if (!visibleTo(state, row.serial, row.kind)
            && !(row.kind === 'item' && hasWornArt(entity) && visibleTo(state, entity.parent, 'mobile'))) continue;
        stats.viewerRows++;
        // Canonical UO already handles classic updates. Preserve negotiated
        // removal notifications even on a connection without JSON batches.
        if (!state.nodeUOJsonTransport && !removed) {
          stats.classicSkipped++;
          continue;
        }
        if (!state._nodeUOWorld?.ready || state._closed) continue;
        let batch = byViewer.get(state);
        if (!batch) byViewer.set(state, batch = { removed: [], updates: [] });
        if (removed) batch.removed.push(row.serial);
        else {
          const actor = state.mobile;
          const distance = actor ? Math.max(Math.abs(entity.x - actor.x), Math.abs(entity.y - actor.y)) : 0;
          batch.updates.push({ serial: row.serial, mask, distance });
        }
      }
    }
    if (!pending.size) cursor = null;
    if (!urgent.size) urgentCursor = null;
    for (const [state, { removed, updates }] of byViewer) {
      if (removed.length) trySendNodeUOEntityRemovals(state, removed);
      if (!updates.length) continue;
      updates.sort((a, b) => a.distance - b.distance);
      const pressured = (Number(state.ws?.bufferedAmount) || 0) > (state.backpressureLimits?.soft ?? Infinity);
      const chunkSize = pressured ? 32 : (state.roundTripMs ?? 0) > 250 ? 64 : 128;
      for (let offset = 0; offset < updates.length; offset += chunkSize) {
        if (trySendNodeUOEntityBatch(state, updates.slice(offset, offset + chunkSize))) stats.jsonBatches++;
      }
    }
    stats.maxDrainMs = Math.max(stats.maxDrainMs, performance.now() - start);
    schedule();
  }
  const unsubscribe = ctx.world.interest.onDirty((serial, mask, kind, _revision, change) => {
    // A later connection receives a new baseline. It cannot consume
    // pre-login deltas and does not need a backlog during shard boot.
    if (!ctx.connections.size) return;
    const priority = (mask & EntityDirty.Removed) || (kind === 'mobile' && (mask & (EntityDirty.Position | EntityDirty.Vitals)));
    const row = urgent.get(serial) ?? pending.get(serial);
    if (row) {
      row.mask = mask & EntityDirty.Created ? mask : row.mask | mask;
      row.kind = kind;
      if (change?.location) row.location = change.location;
      if (priority && pending.delete(serial)) urgent.set(serial, row);
    } else {
      (priority ? urgent : pending).set(serial, {serial, mask, kind, location: change?.location ?? null, at: Date.now()});
      stats.peakDepth = Math.max(stats.peakDepth, depth());
    }
    schedule();
  });
  return {
    close() {
      closed = true;
      unsubscribe();
      if (handle) clearImmediate(handle);
      urgentCursor = cursor = handle = null;
      urgent.clear();
      pending.clear();
    },
    diagnostics: () => ({ ...stats, pending: depth(), priorityPending: urgent.size, scheduled: !!handle }),
  };
}
