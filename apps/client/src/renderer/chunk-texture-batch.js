import { staticArtEntry, staticEntry, isNoDrawStatic } from '../shared/tiledata.js';

// Limit speculative atlas work to the two most repeated graphics in a
// small sample. A single odd prop does not justify decoding another page.
export function frequentStatics(rows, data, remap) {
  const counts = new Map();
  for (let i = 0; i < Math.min(rows.length, 96); i++) {
    const raw = rows[i].id;
    counts.set(raw, (counts.get(raw) ?? 0) + 1);
  }
  const ids = new Set();
  for (const [raw, count] of [...counts].sort((a, b) => b[1] - a[1])) {
    if (count < 2 || ids.size >= 2) break;
    const id = remap(raw, staticEntry(data, raw)?.flags ?? 0);
    if (id) ids.add(id);
  }
  return ids;
}

// The closest pair of blocks changes at the midpoint of each 8-tile block.
export function arrivalStart(tile) {
  return Math.floor((tile - 4) / 8);
}

// Warm the four 8x8 blocks closest to the player's feet on a cold login
// or teleport. Their shared slope corners need a 3x3 sample. Range loaders
// coalesce adjacent requests submitted in the same turn; never create
// off-screen sprites here or block the first terrain reveal on decoration.
export function warmArrival(assets, x, y, stale, remap) {
  const { blocksWide, blocksTall } = assets.mapMeta;
  const cx = Math.floor(x / 8), cy = Math.floor(y / 8);
  const x0 = arrivalStart(x), y0 = arrivalStart(y);
  const jobs = [];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      const bx = x0 + i, by = y0 + j;
      if (bx < 0 || by < 0 || bx >= blocksWide || by >= blocksTall) continue;
      jobs.push(assets.fetchBlock(bx, by));
      if (i === 2 || j === 2) continue;
      const statics = assets.fetchStatics(bx, by);
      if (bx !== cx || by !== cy) jobs.push(statics);
      else jobs.push(Promise.resolve(statics).then((tiles) => {
        if (stale() || !tiles?.length) return;
        const ids = new Set();
        for (const tile of tiles) {
          if (isNoDrawStatic(assets.tiledata, tile.id)) continue;
          const id = remap(tile.id, staticEntry(assets.tiledata, tile.id)?.flags ?? 0);
          if (id) ids.add(id);
          if (ids.size >= 8) break;
        }
        return prepareMultiTextures(assets, ids, stale);
      }));
    }
  }
  return Promise.allSettled(jobs);
}

// A multi can contain hundreds of repeated wall, roof and floor pieces.
// Load the distinct art in a bounded window before attaching any of them.
// The caller still mounts in authored order, including equal-depth pieces.
export async function prepareMultiTextures(assets, ids, stale) {
  const queue = [];
  if (stale()) return new Map();
  const pages = new Set(), repeats = [];
  for (const id of new Set(ids)) {
    // Six neighbouring roof pieces often share a pending page request.
    // Start distinct pages first while keeping the same concurrency cap.
    const page = staticArtEntry(assets.staticAtlas, id)?.page;
    if (page == null || !pages.has(page)) {
      queue.push(id);
      if (page != null) pages.add(page);
    } else repeats.push(id);
  }
  for (const id of repeats) queue.push(id);
  const ready = new Map();
  let head = 0;
  const load = async () => {
    while (head < queue.length && !stale()) {
      const id = queue[head++];
      try {
        const tex = assets.staticTextureSync?.(id) ?? (await assets.staticTexture(id));
        ready.set(id, tex ?? null);
      } catch {
        // A missing tile must not abort an entire building. The failure is
        // local to this population, so the next refresh will retry it.
        ready.set(id, null);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, queue.length) }, load));
  return ready;
}

// Scoped to a single 8×8 population. Share atlas lookup, decode and texture
// construction; never share a mutable sprite, tile hue, depth, or placement.
// Dropping the batch after mounting also drops failures, so reloads can retry.
export class ChunkTextureBatch {
  entries = new Map();
  stats = { lookups: 0, reused: 0 };
  constructor(assets) {
    this.assets = assets;
  }
  // Each pair of adjacent land sprites shares two corner samples. Keep one
  // immutable 9×9 snapshot for this population, including the southeast edge.
  // The live editor and seasonal overlays still go through assets.landAt.
  sampleGround(x, y, size) {
    this.x = x;
    this.y = y;
    this.stride = size + 1;
    this.ground = new Array(this.stride * this.stride);
    for (let j = 0; j <= size; j++)
      for (let i = 0; i <= size; i++) {
        this.ground[j * this.stride + i] = this.assets.landAt(x + i, y + j);
      }
  }
  landAt(x, y) {
    if (!this.ground) return this.assets.landAt(x, y);
    return this.ground[(y - this.y) * this.stride + x - this.x];
  }
  resolve(kind, id) {
    const key = kind * 0x10000 + id;
    let entry = this.entries.get(key);
    if (entry) {
      this.stats.reused++;
      return entry;
    }
    this.stats.lookups++;
    const a = this.assets;
    const texture = kind === 0 ? a.landTextureSync?.(id) : kind === 1 ? a.staticTextureSync?.(id) : null;
    entry = texture
      ? { texture }
      : { pending: kind === 0 ? a.landTexture(id) : kind === 1 ? a.staticTexture(id) : a.texmapTexture(id) };
    this.entries.set(key, entry);
    return entry;
  }
}
