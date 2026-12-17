// Sleeping AI only needs the 24/48 tile bands. Build the inverse query once
// per pulse: each online player touches at most nine 64x64 cells, each NPC
// then looks up a single cell. The square is a broad phase only.
import { inWorldLayer } from './visibility.js';

const RADIUS = 48;
const CELL_BITS = 6;
const key = (map, x, y) => ((map & 15) << 20) | ((x & 1023) << 10) | (y & 1023);

// A stationary crowd often occupies the same cells through many pulses.
// Reuse the backing stores, but never retain a player's object in the pool.
// Large crowds and rare queries should not set a permanent high-water mark.
export class PlayerLists {
  constructor() {
    this.free = [];
    this.snapshots = new Map();
  }

  release(lists) {
    if (!lists) return;
    for (const list of lists.values()) {
      if (this.free.length >= 128) break;
      if (list.length <= 256) this.free.push(list.fill(null));
    }
  }

  // Only sector membership may cross a pulse boundary. Resolve each serial
  // anew before testing health, position, layer, faction or line of sight.
  nearby(sectors, id, map, x, y, radius) {
    if (this.sectors !== sectors) {
      this.snapshots.clear();
      this.sectors = sectors;
    }
    const revision = sectors.viewerRevisionForRange?.(map, x, y, radius);
    const old = this.snapshots.get(id);
    if (old && old.revision === revision) return old.serials;
    const serials = sectors.candidateSerialsNear?.('client', map, x, y, radius)
      ?? sectors.onlineMobileSerialsNear(map, x, y, radius);
    if (Number.isSafeInteger(revision) && Array.isArray(serials) && serials.length <= 256) {
      if (this.snapshots.size >= 256) this.snapshots.clear();
      this.snapshots.set(id, { revision, serials });
    } else if (old) this.snapshots.delete(id);
    return serials;
  }
}

export function playerCells(world, lists) {
  const cells = new Map();
  for (const player of world.onlineMobiles()) {
    const px = player.x | 0;
    const py = player.y | 0;
    const right = (px + RADIUS) >> CELL_BITS;
    const bottom = (py + RADIUS) >> CELL_BITS;
    for (let x = (px - RADIUS) >> CELL_BITS; x <= right; x++) {
      for (let y = (py - RADIUS) >> CELL_BITS; y <= bottom; y++) {
        const id = key(player.map, x, y);
        let bucket = cells.get(id);
        if (!bucket) {
          bucket = lists?.free.pop() ?? [];
          if (lists) bucket.used = 0;
          cells.set(id, bucket);
        }
        if (lists) bucket[bucket.used++] = player;
        else bucket.push(player);
      }
    }
  }
  if (lists) for (const bucket of cells.values()) bucket.length = bucket.used;
  return cells;
}

export function playerBand(cells, mob) {
  const candidates = cells.get(key(mob.map, mob.x >> CELL_BITS, mob.y >> CELL_BITS));
  if (!candidates) return Infinity;
  let band = Infinity;
  for (const player of candidates) {
    if (!player.client || player.map !== mob.map || !inWorldLayer(player, mob)) continue;
    const distance = Math.max(Math.abs(player.x - mob.x), Math.abs(player.y - mob.y));
    if (distance <= 24) return 24;
    if (distance <= RADIUS) band = RADIUS;
  }
  return band;
}
