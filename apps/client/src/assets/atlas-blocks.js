// These formats all store one independent 4x4 pixel block in 16 bytes.
const formats = new Set([
  'bc7-rgba-unorm', 'bc7-rgba-unorm-srgb', 'bc3-rgba-unorm', 'bc3-rgba-unorm-srgb',
  'etc2-rgba8unorm', 'etc2-rgba8unorm-srgb',
]);
const MAX_BLOCKS = 512 / 4;

// Tiles are sorted by descending height, so the first tile sets the shelf height.
function place(tiles, columns) {
  let x = 0, y = 0, bottom = 0;
  for (const tile of tiles) {
    if (x + tile.w > columns) { x = 0; y = bottom; }
    if (!x) bottom = y + tile.h;
    tile.dx = x;
    tile.dy = y;
    x += tile.w;
  }
  return bottom;
}

export function canCopyAtlasBlocks(source) {
  if (!formats.has(source?.format) || source.destroyed || source.resolution !== 1
      || source.autoGenerateMipmaps || (source.mipLevelCount ?? 1) !== 1
      || (source.arrayLayerCount ?? 1) !== 1 || !Array.isArray(source.resource)
      || source.resource.length !== 1) return false;
  const { pixelWidth, pixelHeight, resource: [input] } = source;
  return [pixelWidth, pixelHeight].every(n => Number.isInteger(n) && n > 0 && n % 4 === 0)
    && input instanceof Uint8Array && input.length === pixelWidth * pixelHeight;
}

/** Repack one compressed mip level without decoding or changing the format. */
export function packAtlasBlocks(source, frames) {
  if (!canCopyAtlasBlocks(source) || !Array.isArray(frames) || !frames.length || frames.length > 64) return null;
  const { pixelWidth, pixelHeight, resource: [input] } = source;

  const tiles = [];
  let widest = 0;
  for (let i = 0; i < frames.length; i++) {
    const { x, y, width, height } = frames[i] ?? {};
    if (![x, y, width, height].every(Number.isInteger) || x < 0 || y < 0 || width < 1 || height < 1
        || x + width > pixelWidth || y + height > pixelHeight) return null;
    // Include a texel of the original filtering border before rounding out to whole blocks.
    const sx = Math.floor(Math.max(0, x - 1) / 4), sy = Math.floor(Math.max(0, y - 1) / 4);
    const w = Math.ceil(Math.min(pixelWidth, x + width + 1) / 4) - sx;
    const h = Math.ceil(Math.min(pixelHeight, y + height + 1) / 4) - sy;
    widest = Math.max(widest, w);
    tiles.push({ i, sx, sy, w, h });
  }
  tiles.sort((a, b) => b.h - a.h || b.w - a.w);
  // Try the bounded range of shelf widths without allocating candidate buffers.
  let columns = 0, rows = 0;
  for (let c = widest; c <= MAX_BLOCKS; c++) {
    const r = place(tiles, c);
    if (r > MAX_BLOCKS || c * r * 16 > input.length / 4) continue;
    if (!columns || c * r < columns * rows || (c * r === columns * rows && c + r < columns + rows)) {
      columns = c;
      rows = r;
    }
  }
  if (!columns) return null;
  place(tiles, columns);
  const data = new Uint8Array(columns * rows * 16), packed = [];
  for (const { i, sx, sy, w, h, dx, dy } of tiles) {
    const { x, y, width, height } = frames[i];
    packed[i] = { x: x + (dx - sx) * 4, y: y + (dy - sy) * 4, width, height };
    for (let row = 0; row < h; row++) {
      const start = ((sy + row) * (pixelWidth / 4) + sx) * 16;
      data.set(input.subarray(start, start + w * 16), ((dy + row) * columns + dx) * 16);
    }
  }
  return { width: columns * 4, height: rows * 4, data, frames: packed };
}
