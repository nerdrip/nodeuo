import { Container, Graphics } from 'pixi.js';
import { worldToScreenX, worldToScreenY } from './iso.js';
import { CAVE_CUT_HEIGHT, CAVE_FLOOR_TOLERANCE, isCaveFloor } from '../shared/cave-floor.js';

// A ready ChunkVisual has immutable static placements. Facet, season and
// editor changes replace the chunk. Never keep a pooled sprite in this index.
const floors = new WeakMap();
const steps = [1, -1, 65536, -65536];
function caveTiles(chunk) {
  let rows = floors.get(chunk);
  if (rows) return rows;
  rows = [];
  for (const s of chunk._sprites ?? []) {
    if (s._uoKind !== 'static' || !isCaveFloor(s._uoStaticArt)) continue;
    rows.push({ x: s._worldX, y: s._worldY, z: s._worldZ, dark: !!s.texture?._uoGfxV2 });
  }
  floors.set(chunk, rows);
  return rows;
}

// Land forms the *roof* in Trammel's mines. A cliff by itself is not a
// ceiling. Confirm an actual cave floor at the player's feet before cutting.
export function caveCeiling(land, chunk, x, y, z) {
  if (!Number.isFinite(land?.z) || land.z < z + 14 || !chunk?.ready) return null;
  for (const s of caveTiles(chunk))
    if (s.x === x && s.y === y && Math.abs(s.z - z) <= CAVE_FLOOR_TOLERANCE) return z + CAVE_CUT_HEIGHT;
  return null;
}

export function cutCaveLand(chunk, ceiling) {
  if ((chunk._caveCeiling ?? null) === ceiling) return;
  restoreCaveLand(chunk);
  chunk._caveCeiling = ceiling;
  if (ceiling == null) return;
  for (const s of chunk._sprites ?? []) {
    if (!(s._worldZ >= ceiling)) continue;
    if (!s._uoKind?.startsWith('land') && s._uoKind !== 'static') continue;
    // The automatic roof cut independently restores .visible on tall
    // statics. Keep the two owners separate and restore before pooling.
    const flag = s._uoKind === 'static' ? 'renderable' : 'visible';
    if (!s[flag]) continue;
    s[flag] = false;
    (chunk._caveHidden ??= []).push(s);
  }
}

export function restoreCaveLand(chunk) {
  for (const s of chunk._caveHidden ?? [])
    if (!s.destroyed) s[s._uoKind === 'static' ? 'renderable' : 'visible'] = true;
  chunk._caveCeiling = chunk._caveHidden = null;
}

// The background, floor and rim share a depth key behind the walkable
// art. Keep the two drawing layers separate so a late floor never draws
// over an existing rock. Pixi can retain unmodified chunk geometry.
export function caveBed(tiles, x, y, z, revision) {
  let bed = tiles._caveBed;
  if (bed && bed._floor !== z) {
    bed.destroy({ children: true });
    tiles._caveBed = bed = null;
  }
  if (z == null) {
    tiles._caveBed = null;
    return;
  }
  if (!bed) {
    tiles._caveBed = bed = tiles.parent.addChild(new Container());
    bed.zIndex = -1000000;
    bed.eventMode = 'none';
    bed.addChild(new Graphics())
      .rect(worldToScreenX(x, y) - 8192, worldToScreenY(x, y, z) - 8192, 16384, 16384).fill(0x050608);
    bed._floor = z;
    bed._blocks = new Map();
    bed._owners = new Map();
    bed._ground = bed.addChild(new Container());
    bed._rim = bed.addChild(new Container());
  }
  if (revision != null && bed._rev === revision) return;
  bed._rev = revision;
  const dirty = new Set();
  const owners = bed._owners;
  function markAdjacent(key) {
    for (const d of steps) {
      const neighbor = owners.get(key + d);
      if (neighbor) dirty.add(neighbor);
    }
  }
  for (const [id, block] of bed._blocks) {
    if (tiles.visuals.get(id) === block.chunk && block.chunk.ready) continue;
    for (const key of block.cells.keys()) owners.delete(key);
    for (const key of block.cells.keys()) markAdjacent(key);
    dirty.delete(block);
    block.ground.destroy();
    block.rim.destroy();
    bed._blocks.delete(id);
  }
  for (const [id, chunk] of tiles.visuals) {
    if (!chunk.ready || bed._blocks.has(id)) continue;
    const rows = caveTiles(chunk);
    if (!rows.length) continue;
    const cells = new Map();
    for (const s of rows)
      if (Math.abs(z - s.z) < 8) cells.set((s.y << 16) | s.x, s);
    if (!cells.size) continue;
    const ground = bed._ground.addChild(new Graphics());
    const rim = bed._rim.addChild(new Graphics());
    const block = { chunk, cells, ground, rim };
    bed._blocks.set(id, block);
    dirty.add(block);
    for (const [key, s] of cells) {
      markAdjacent(key);
      owners.set(key, block);
      const a = worldToScreenX(s.x, s.y), b = worldToScreenY(s.x, s.y, s.z);
      // One pixel of overlap hides fractional zoom seams.
      ground.poly([a, b-23, a+23, b, a, b+23, a-23, b], true).fill(s.dark ? 0x5b5052 : 0x716955);
    }
  }
  for (const block of dirty) drawRim(block.rim.clear(), block.cells, owners);
}

function drawRim(bed, cells, owners) {
  for (const [key, s] of cells) {
    const u = s.x, v = s.y;
    for (const d of steps) {
      if (owners.has(key + d)) continue;
      const rx = worldToScreenX(u, v) + (d === 1 || d === -65536 ? 12 : -12);
      const ry = worldToScreenY(u, v, s.z) + (d > 0 ? 12 : -12);
      let seed = (Math.imul(u, 374761393) ^ Math.imul(v, 668265263) ^ d) >>> 0;
      const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 8) / 16777216;
      for (let j = 0; j < 4; j++) {
        const w = 12 + rand() * 12,
          h = 10 + rand() * 19;
        const a = rx + (rand() - 0.5) * 43,
          b = ry + (rand() - 0.5) * 33;
        const crest = b - h,
          waist = b - h * 0.57;
        bed
          .poly([
            a - w,
            b,
            a - w * 0.8,
            waist,
            a - w * 0.3,
            crest,
            a + w * 0.45,
            crest + 3,
            a + w,
            b - 5,
            a,
            b + 6,
          ])
          .fill(j % 2 ? 0x252326 : 0x15161a);
        bed
          .poly([
            a - w * 0.8,
            waist,
            a - w * 0.3,
            crest,
            a + w * 0.45,
            crest + 3,
            a + w * 0.13,
            waist + 2,
            a - w * 0.16,
            b - 3,
          ])
          .fill(j % 2 ? 0x363333 : 0x282728);
        bed
          .poly([a - w * 0.3, crest, a + w * 0.45, crest + 3, a + w * 0.13, waist + 2])
          .fill(j % 2 ? 0x514943 : 0x383332);
      }
    }
  }
}
