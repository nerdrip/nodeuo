import { Graphics } from 'pixi.js';
import { worldToScreenX, worldToScreenY } from './iso.js';
import { CAVE_CUT_HEIGHT, CAVE_FLOOR_TOLERANCE, isCaveFloor } from '../shared/cave-floor.js';

// Land forms the *roof* in Trammel's mines. A cliff by itself is not a
// ceiling. Confirm an actual cave floor at the player's feet before cutting.
export function caveCeiling(land, chunk, x, y, z) {
  if (!Number.isFinite(land?.z) || land.z < z + 14 || !chunk?.ready) return null;
  for (const s of chunk._sprites ?? []) {
    if (s._worldX !== x || s._worldY !== y || s._uoKind !== 'static') continue;
    if (Math.abs(s._worldZ - z) > CAVE_FLOOR_TOLERANCE) continue;
    if (isCaveFloor(s._uoStaticArt)) return z + CAVE_CUT_HEIGHT;
  }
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

// A single underlay stays behind the walkable art. Only rebuild the mineral
// rim when resident floor geometry changes, never during camera interpolation.
export function caveBed(tiles, x, y, z, revision) {
  let bed = tiles._caveBed;
  if (z == null) {
    if (bed) bed.destroy();
    tiles._caveBed = null;
    return;
  }
  if (!bed) {
    tiles._caveBed = bed = tiles.parent.addChild(new Graphics());
    bed.zIndex = -1000000;
    bed.eventMode = 'none';
  }
  if (bed._rev === revision && bed._floor === z) return;
  bed._rev = revision;
  bed._floor = z;
  const cx = worldToScreenX(x, y),
    cy = worldToScreenY(x, y, z);
  bed
    .clear()
    .rect(cx - 8192, cy - 8192, 16384, 16384)
    .fill(0x050608);
  const floor = new Map();
  for (const c of tiles.visuals.values()) {
    if (!c.ready) continue;
    for (const s of c._sprites ?? [])
      if (s._uoKind === 'static' && isCaveFloor(s._uoStaticArt) && Math.abs(z - s._worldZ) < 8)
        floor.set((s._worldY << 16) | s._worldX, s);
  }
  // Use one bed of stone behind the diamonds. A fractional camera zoom
  // otherwise exposes a black diagonal where two alpha masks meet.
  for (const s of floor.values()) {
    const a = worldToScreenX(s._worldX, s._worldY);
    const b = worldToScreenY(s._worldX, s._worldY, s._worldZ);
    bed.poly([a, b-23, a+23, b, a, b+23, a-23, b], true).fill(s.texture?._uoGfxV2 ? 0x5b5052 : 0x716955);
  }
  for (const [key, s] of floor) {
    const u = s._worldX,
      v = s._worldY;
    for (const d of [1, -1, 65536, -65536]) {
      if (floor.has(key + d)) continue;
      const rx = worldToScreenX(u, v) + (d === 1 || d === -65536 ? 12 : -12);
      const ry = worldToScreenY(u, v, s._worldZ) + (d > 0 ? 12 : -12);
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
