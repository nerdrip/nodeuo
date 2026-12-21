// Tiledata accessor. Centralises the two quirks every consumer hits:
//
//   1. Land vs static lookup tables — tiledata.json ships
//      `{land: [...], statics: [...]}` and the indexes differ in
//      semantics: a land id N maps to `land[N]`, while a static graphic
//      id can show up at EITHER `statics[id]` (LOCAL) or
//      `statics[id + 0x4000]` (GLOBAL, post-extract). The dual lookup
//      avoids the "renamed dump" foot-gun where one surface reads
//      LOCAL and the other GLOBAL and they silently disagree on
//      height / flags / name.
//   2. Some grandfathered admin code uses `LAND_COUNT = 16384` as a
//      magic-number alias for 0x4000. Both spellings are exported here
//      so neither side has to switch.
//
// SHARED MODULE: takes the parsed tiledata.json as a plain object and
// returns plain numbers / strings. No fetch, no Pixi, no Node. Caller
// owns the JSON (asset-manager.js on the client, AT.tiledata in the
// admin editor) and just hands it in.

import { FLAG_INTERNAL, FLAG_PARTIAL_HUE, FLAG_NO_DIAGONAL } from './tiledata-flags.js';

/** Local→global static graphic offset. CUO + ServUO + extractor all
 *  use 0x4000 as the boundary between land (0..0x3FFF) and static
 *  (0x4000+) ids inside a unified `tiledata` table. */
export const LAND_COUNT = 0x4000;

// Some classic archives only ship the newer wedding candelabra.
// Preserve the two-frame cycle and the separate unlit state.
const weddingLights = { 0x9eaa: 0x9ef2, 0x9eab: 0x9ef1, 0x9eac: 0x9ef1, 0x9ead: 0x9ef2, 0x9eaf: 0x9ef4 };

export function staticArtId(atlas, id) {
  if (id < 0x9eaa || id > 0x9eaf || atlas?.tiles?.[id + LAND_COUNT]) return id;
  return weddingLights[id] ?? id;
}

/** Network, multi, map and animdata graphics are all local. The extractor
 * stores art.mul keys after the land block. A high local ID must never fall
 * back to an unrelated image 0x4000 slots earlier, even on a sparse page.
 * Low unshifted keys come from older compact atlases, as in gfxv2.js. */
export function staticArtEntry(atlas, id) {
  const tiles = atlas?.tiles;
  if (!tiles || !Number.isInteger(id) || id < 0 || id > 0xffff) return null;
  return tiles[staticArtId(atlas, id) + LAND_COUNT] ?? (id < LAND_COUNT ? tiles[id] : null) ?? null;
}

/** Resolve a static entry from tiledata regardless of whether the
 *  caller passed a LOCAL or GLOBAL id. Returns `null` when the entry
 *  isn't catalogued (silent-fallback callers are then free to render
 *  "static 0x????" placeholders).
 *  @param {{land?: any[], statics?: any[]}} tiledata
 *  @param {number} id  LOCAL static graphic id (0..0xBFFF) or already-shifted GLOBAL
 *  @returns {{ name?: string, height?: number, flags?: number, layer?: number } | null} */
export function staticEntry(tiledata, id) {
  const t = tiledata?.statics;
  if (!t) return null;
  const idx = id | 0;
  return t[idx] ?? t[idx + LAND_COUNT] ?? null;
}

/** Resolve a land entry. tileId is the raw 14-bit land id from map.mul
 *  (already in the 0..0x3FFF range — no shift needed). */
export function landEntry(tiledata, id) {
  return tiledata?.land?.[id | 0] ?? null;
}

/** Display name with a graceful fallback. Mirrors the admin editor
 *  default ("static 0x100") so palette / inspector tooltips look the
 *  same in both surfaces. */
export function staticNameOf(tiledata, id) {
  const e = staticEntry(tiledata, id);
  return e?.name ?? `static 0x${(id | 0).toString(16)}`;
}

/** Implementation-marker art is present under both `nodraw` and
 * `no draw` spellings (plus suffixes such as `nodraw_hover`). The exact
 * Hover Over tile also marks flight height in the map data. */
export function isNoDrawStatic(tiledata, id) {
  const entry = staticEntry(tiledata, id);
  const name = String(entry?.name ?? '').trim();
  return /^no\s*draw(?:\b|_)/i.test(name)
    || (id === 0x5690 && /^hover over$/i.test(name) && (entry.flags & FLAG_NO_DIAGONAL) !== 0);
}

/** ClassicUO Item.LoadMulti uses the first non-visible record at the
 * origin as the item's own MultiGraphic. On small ships this is the
 * mast and the central piece of deck. Later hidden records are slots
 * for separate objects (planks, hold, tillerman), never extra art. */
export function isVisibleMultiTile(tile, index) {
  if (!tile || !(tile.id > 0)) return false;
  if (tile.visible !== false) return true;
  return index === 0 && tile.id > 2 && tile.x === 0 && tile.y === 0 && tile.z === 0;
}

// Two internal Tokuno slots have no static art in the shipped atlas.
// Keep genuine replacement graphics if an operator assigned them.
export function isTokunoShipMarker(multiId, id, tiledata) {
  if (multiId !== 0x39 || (id !== 0x95f6 && id !== 0x95f7)) return false;
  const marker = staticEntry(tiledata, id);
  return marker?.flags === (FLAG_INTERNAL | FLAG_PARTIAL_HUE) && marker.flagsHi === 2
    && marker.height === 0 && marker.name === 'NoName';
}

// North, east, south and west. NodeUO sends no separate interactive
// tiller or hatch on classic hulls. Other servers can send their own.
const SHIP_TILLER_ART = [0x3e4e, 0x3e55, 0x3e4b, 0x3e50];
const SHIP_HATCH_ART = [0x3eae, 0x3e65, 0x3eb9, 0x3e93];
export function isShipFitting(tile, index, multiId, tiledata) {
  if (!tile || tile.visible !== false) return false;
  // High Seas marks complete sections of the hull and wheel as
  // fixtures. NodeUO sends planks and cannons separately, never those
  // pieces. Keep decorative rope sockets out of the picture.
  if ((multiId >= 0x18 && multiId <= 0x3b) || (multiId >= 0x40 && multiId <= 0x47)) {
    const name = staticEntry(tiledata, tile.id)?.name ?? '';
    return /^(OrcShip|Gargoyle|Tokuno|Ship|BritanianShip).*(Hull|Wheel|MainHu|Sails|Storag|PropsD|Weapon)/i.test(name);
  }
  return multiId >= 0 && multiId <= 0x17 && (
    (index === 1 && tile?.id === SHIP_TILLER_ART[multiId & 3]) ||
    (index === 2 && tile?.id === SHIP_HATCH_ART[multiId & 3])
  );
}

// Order components on the same isometric row. Floors sit under
// decorations, including zero-height wall and roof tiles.
export function staticPriorityZ(z, flags, height, role) {
  if (height === 0 && ((flags & 0x10000010) || role === 'wall' || role === 'roof')) return z + 1;
  if ((flags & 0x400) || role === 'stair') return z - 1;
  return z - (flags & 1) + (height > 0 ? 1 : 0);
}

export function landNameOf(tiledata, id) {
  const e = landEntry(tiledata, id);
  return e?.name ?? `land 0x${(id | 0).toString(16)}`;
}

/** Static height (Z extent). Used by movement.js AABB blocker check
 *  and by the admin editor's z-stack visualiser. */
export function staticHeight(tiledata, id) {
  return (staticEntry(tiledata, id)?.height) | 0;
}

/** Tile flags as a single integer. JS i32 sign-flips on bit 31
 *  (0x80000000 = FLAG_STAIR_RIGHT) — we `>>> 0` so callers can mask
 *  with the unsigned constants from tiledata-flags.js. */
export function staticFlags(tiledata, id) {
  return (staticEntry(tiledata, id)?.flags >>> 0) | 0;
}

export function landFlags(tiledata, id) {
  return (landEntry(tiledata, id)?.flags >>> 0) | 0;
}
