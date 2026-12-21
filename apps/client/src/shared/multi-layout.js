import { worldToScreen, TILE_HALF_H, depthKey, LAYER_ITEM } from './iso.js';
import { isVisibleMultiTile, isShipFitting, isTokunoShipMarker, isNoDrawStatic, staticEntry, staticPriorityZ } from './tiledata.js';

// Static sprites are anchored at the bottom centre of the art. Preserve
// source order within a depth tie, regardless of image download order.
export function projectMulti(multiId, source, tiledata, roleFor, overrides, mode = 'world') {
  const tiles = [];
  for (const [index, part] of source.entries()) {
    if (!part || (mode === 'world' && !isVisibleMultiTile(part, index)
      && !isShipFitting(part, index, multiId, tiledata))) continue;
    const id = Number(part.id);
    if (!Number.isInteger(id) || id < 0 || id > 0xffff) continue;
    if (mode !== 'footprint' && (!id || isNoDrawStatic(tiledata, id))) continue;
    if (!overrides?.[id] && isTokunoShipMarker(multiId, id, tiledata)) continue;
    const { x = 0, y = 0, z = 0 } = part;
    if (![x, y, z].every(Number.isFinite)) continue;
    const { flags = 0, height = 0 } = { ...staticEntry(tiledata, id), ...overrides?.[id]?.metadata };
    const screen = worldToScreen(x, y, z);
    const priority = staticPriorityZ(z, flags, height, roleFor?.(id));
    tiles.push({ id, index, x: screen.x, y: screen.y + TILE_HALF_H, depth: depthKey(x, y, priority, LAYER_ITEM) });
  }
  return tiles.sort((a, b) => a.depth - b.depth);
}

// A bare foundation can be just a list of zero IDs. Fixture-only
// blueprints also need a labelled inspection view, separate from runtime
// visibility. Never switch modes merely because one visible part is absent.
export function previewMulti(multiId, source, tiledata, roleFor, overrides) {
  let mode = 'world';
  if (source.every(part => part?.id === 0)) mode = 'footprint';
  else if (source.every(part => part?.visible === false) && !isVisibleMultiTile(source[0], 0)) mode = 'fixtures';
  return { mode, tiles: projectMulti(multiId, source, tiledata, roleFor, overrides, mode) };
}

// Fit the whole assembly once. A tall sail must not shrink independently
// of its mast. Bound canvas allocation even for sparse custom blueprints.
export function layoutMulti(tiles, art, maxSide = 4096) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  const sprites = [];
  for (const tile of tiles) {
    const image = art.get(tile.id);
    if (!image?.width || !image.height) continue;
    const x = tile.x - Math.floor(image.width / 2);
    const y = tile.y - image.height;
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + image.width);
    bottom = Math.max(bottom, tile.y);
    sprites.push({ image, x, y, index: tile.index });
  }
  if (!sprites.length) return null;
  const width = right - left, height = bottom - top;
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return { left, top, width: Math.ceil(width * scale), height: Math.ceil(height * scale), scale, sprites };
}
