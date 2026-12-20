function integer(name, value, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw Error(`${name} must be an integer from ${min} to ${max}.`);
  }
}

// Keep the peak on the central tile (or both central tiles for even sizes).
function radiusAt(i, size) {
  const radius = Math.floor((size - 1) / 2);
  if (!radius) return 0;
  const delta = i - (size - 1) / 2;
  return Math.trunc(delta) / radius;
}

function smooth(t) {
  return t * t * (3 - 2 * t);
}

// Seed the phases once per selection. Low-frequency waves give a continuous
// shoreline and leave the outermost ring in the water.
function coastline(seed) {
  function phase() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296 * 2 * Math.PI;
  }
  const a = phase(), b = phase(), c = phase();
  return angle => 0.84 + 0.07 * Math.sin(3 * angle + a)
    + 0.05 * Math.sin(5 * angle + b) + 0.03 * Math.sin(8 * angle + c);
}

// Measure the beach in whole land tiles. Scaling a radial threshold by the
// width of the selection leaves gaps on curves and stretches long islands.
function islandProfile(w, h, seed) {
  const edge = coastline(seed);
  const height = new Float64Array(w * h);
  const inland = new Uint8Array(w * h);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const dx = radiusAt(i, w), dy = radiusAt(j, h), k = j * w + i;
      const depth = 1 - Math.hypot(dx, dy) / edge(Math.atan2(dy, dx));
      if (depth <= 0) continue;
      height[k] = smooth(depth);
      inland[k] = 1 + Math.min(i ? inland[k - 1] : 0, j ? inland[k - w] : 0);
    }
  }
  // Second pass includes the nearest water to the south and east.
  for (let j = h - 1; j >= 0; j--) {
    for (let i = w - 1; i >= 0; i--) {
      const k = j * w + i;
      const next = Math.min(i + 1 < w ? inland[k + 1] : 0, j + 1 < h ? inland[k + w] : 0);
      inland[k] = Math.min(inland[k], next + 1);
    }
  }
  return { height, inland };
}

/** Build a row-major draft without modifying the loaded land or queued edits. */
export function planTerrain({
  x, y, w, h, shape, tileId = null, base, rise, axis, shore = 2, seed = 0, protect = false,
}, tileAt, occupied) {
  integer('Width', w, 1, 64);
  integer('Height', h, 1, 64);
  integer('X', x, 0, 65536 - w);
  integer('Y', y, 0, 65536 - h);
  if (!['level', 'surface', 'offset', 'slope', 'hill', 'island'].includes(shape)) {
    throw Error('Choose a valid terrain shape.');
  }
  if (tileId !== null) integer('Land tile ID', tileId, 0, 0x3fff);
  if (['level', 'slope', 'island'].includes(shape)) integer('Base elevation', base, -128, 127);
  if (['offset', 'slope', 'hill'].includes(shape)) integer('Rise', rise, -255, 255);
  if (shape === 'slope' && !['x', '-x', 'y', '-y'].includes(axis)) {
    throw Error('Choose a slope direction (x, -x, y or -y).');
  }
  if (shape === 'island') {
    integer('Island rise', rise, 1, 255);
    integer('Shore width', shore, 0, 8);
    integer('Island seed', seed, 0, 2147483647);
  }
  if (typeof protect !== 'boolean' || (protect && typeof occupied !== 'function')) {
    throw Error('Cannot check which tiles are occupied.');
  }
  const island = shape === 'island' ? islandProfile(w, h, seed) : null;
  const rows = [];
  let skipped = 0, minZ = null, maxZ = null;
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const wx = x + i, wy = y + j;
      const current = tileAt(wx, wy);
      if (!current) throw Error(`No land loaded at (${wx}, ${wy}). Select a rectangle inside the loaded area.`);
      if (protect && occupied(wx, wy)) {
        skipped++;
        continue;
      }
      const [oldTile, oldZ] = current;
      let tile = tileId ?? oldTile, z = oldZ;
      if (shape === 'level') z = base;
      if (shape === 'offset') z += rise;
      if (shape === 'slope') {
        const horizontal = axis.endsWith('x');
        const span = (horizontal ? w : h) - 1;
        const index = horizontal ? i : j;
        const distance = axis.startsWith('-') ? span - index : index;
        z = base + Math.sign(rise) * Math.round(Math.abs(rise) * distance / (span || 1));
      }
      if (shape === 'hill') {
        const radius = Math.hypot(radiusAt(i, w), radiusAt(j, h));
        z += Math.sign(rise) * Math.round(Math.abs(rise) * smooth(Math.max(0, 1 - radius)));
      }
      if (island) {
        const k = j * w + i;
        if (island.height[k] === 0) {
          tile = 0xa8;
          z = base;
        } else {
          const beach = island.height[k] < 1 && island.inland[k] <= shore;
          tile = beach ? 22 : (tileId ?? 3);
          z = base + Math.max(1, Math.round(rise * island.height[k]));
        }
      }
      integer('Land tile ID', tile, 0, 0x3fff);
      integer(`Elevation at (${wx}, ${wy})`, z, -128, 127);
      if (tile === oldTile && z === oldZ) continue;
      rows.push({ x: wx, y: wy, tileId: tile, z });
      minZ = minZ === null ? z : Math.min(minZ, z);
      maxZ = maxZ === null ? z : Math.max(maxZ, z);
    }
  }
  return { rows, skipped, minZ, maxZ };
}
