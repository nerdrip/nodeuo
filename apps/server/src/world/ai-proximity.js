// Sleeping AI only needs the 24/48 tile bands. Build the inverse query once
// per pulse: each online player touches at most nine 64x64 cells, each NPC
// then looks up a single cell. The square is a broad phase only.
import { inWorldLayer } from './visibility.js';

const RADIUS = 48;
const CELL_BITS = 6;
const key = (map, x, y) => ((map & 15) << 20) | ((x & 1023) << 10) | (y & 1023);

export function playerCells(world) {
  const cells = new Map();
  for (const player of world.onlineMobiles()) {
    const px = player.x | 0;
    const py = player.y | 0;
    const right = (px + RADIUS) >> CELL_BITS;
    const bottom = (py + RADIUS) >> CELL_BITS;
    for (let x = (px - RADIUS) >> CELL_BITS; x <= right; x++) {
      for (let y = (py - RADIUS) >> CELL_BITS; y <= bottom; y++) {
        const id = key(player.map, x, y);
        const bucket = cells.get(id);
        if (bucket) bucket.push(player);
        else cells.set(id, [player]);
      }
    }
  }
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
