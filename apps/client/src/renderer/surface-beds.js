import { landEntry } from '../shared/tiledata.js';
import { FLAG_WET } from '../shared/tiledata-flags.js';

// Keep only potential receivers from the block's 9×9 height sample. No
// additional map requests, and a terrain edit remounts this index too.
export function surfaceBeds(batch, data) {
  const beds = [];
  const { ground, stride } = batch;
  for (let j = 0; j < stride - 1; j++) {
    for (let i = 0; i < stride - 1; i++) {
      const k = j * stride + i;
      const tile = ground[k];
      if (!tile) continue;
      const meta = landEntry(data, tile.id);
      const x = batch.x + i, y = batch.y + j;
      if ((meta?.flags & FLAG_WET) || (tile.id >= 0xa8 && tile.id <= 0xab)) {
        if (!/lava|acid|swamp|marsh/i.test(meta?.name)) beds.push({ x, y, tile, water: true });
        continue;
      }
      const hash = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663)) >>> 0;
      const classic = hash % 13 === 0;
      const z = tile.z;
      const east = ground[k + 1]?.z ?? z;
      const south = ground[k + stride]?.z ?? z;
      const far = ground[k + stride + 1]?.z ?? z;
      const slope = Math.max(z, east, south, far) - Math.min(z, east, south, far);
      // Favour the low side of a gentle slope. A steep face drains, while
      // flatter paving keeps a sparse, deterministic scattering of water.
      const basin = z <= Math.min(east, south, far) && east + south + far > 3 * z;
      const pool = slope <= 2 && (classic || (basin && hash % 3 === 0));
      if (pool || classic) beds.push({ x, y, tile, classic, pool, hash });
    }
  }
  return beds;
}
