import { TILE_HALF_H, TILE_HALF_W, Z_STEP } from '../shared/iso.js';
import { FLAG_WET } from '../shared/tiledata-flags.js';

// Later isometric rows draw over this static. Earlier rows farther away
// cannot intersect its 44px footprint above the water plane.
export const SHORELINE_BACK_TILES = [[0, 0], [-1, 0], [0, -1]];
export const LAND_MESH_SUBDIVISIONS = 4;
export const isShorelineStatic = id => id >= 0x179f && id <= 0x17b2;
export const isOriginalsAcidPlane = id => (id >= 0x2e02 && id <= 0x2e0d)
  || (id >= 0x2e10 && id <= 0x2e29) || [0x2e2c, 0x2e35, 0x2e3a, 0x2e3b].includes(id);
export const isOriginalsPoolPlane = id => (id >= 0x346e && id <= 0x3473)
  || (id >= 0x347a && id <= 0x347f) || (id >= 0x3494 && id <= 0x3498)
  || (id >= 0x34b8 && id <= 0x34bb) || (id >= 0x34c7 && id <= 0x34ca);
export const isOriginalsPoolPaver = id => id >= 0x0521 && id <= 0x0524;
const hardSurface = /brick|floor|planks|flagstone|tile|cobble|marble|paver|path|obsidian|acid|lava/i;

export function shorelineGround(landAt, landRole, hasTexmap, x, y, waterZ) {
  const first = landAt(x, y);
  if (!first) return null;
  const role = landRole(first.id);
  const name = role?.name ?? '';
  const hazardous = /acid|lava/i.test(name);
  if (!hazardous && ((role?.flags & FLAG_WET) || (first.id >= 0xa8 && first.id <= 0xcc) || /water/i.test(name))) return null;
  const heights = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([dx, dy]) => (landAt(x + dx, y + dy)?.z ?? first.z) - waterZ);
  const threshold = hardSurface.test(name) ? 0 : 0.01;
  const stretched = (role?.texId ?? 0) > 0 && hasTexmap(role.texId) && heights.some(height => height !== heights[0]);
  if (!stretched) heights.fill(heights[0]);
  return Math.max(...heights) >= threshold ? { heights, threshold, stretched } : null;
}

function clipAbove(vertices, threshold) {
  const clipped = [];
  for (let i = 0; i < vertices.length; i++) {
    const a = vertices[i], b = vertices[(i + 1) % vertices.length];
    const inside = a.z >= threshold, nextInside = b.z >= threshold;
    if (inside) clipped.push(a);
    if (inside !== nextInside) {
      const t = (threshold - a.z) / (b.z - a.z);
      clipped.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: threshold });
    }
  }
  return clipped;
}

function paintTriangle(mask, width, height, a, b, c) {
  const abX = b.x - a.x, abY = b.y - a.y, acX = c.x - a.x, acY = c.y - a.y;
  const area = abX * acY - abY * acX;
  if (Math.abs(area) < 1e-7) return;
  const left = Math.max(0, Math.floor(Math.min(a.x, b.x, c.x)));
  const right = Math.min(width, Math.ceil(Math.max(a.x, b.x, c.x)));
  const top = Math.max(0, Math.floor(Math.min(a.y, b.y, c.y)));
  const bottom = Math.min(height, Math.ceil(Math.max(a.y, b.y, c.y)));
  for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
    const offset = y * width + x;
    if (mask[offset]) continue;
    const dx = x + 0.5 - a.x, dy = y + 0.5 - a.y;
    const u = (dx * acY - dy * acX) / area, v = (abX * dy - abY * dx) / area;
    if (u >= 0 && v >= 0 && u + v <= 1) mask[offset] = 1;
  }
}

function projectGround(mask, width, height, scale, { dx, dy, stretched, heights, threshold }, divisions) {
  const [top, right, left, bottom] = heights;
  const n = stretched ? divisions : 1;
  const topBottom = Math.abs(top - bottom) <= Math.abs(left - right);
  const vertex = (u, v) => {
    const a = top + (right - top) * u, b = left + (bottom - left) * u;
    const z = a + (b - a) * v;
    return { x: (1 + dx - dy + u - v) * TILE_HALF_W * scale,
      y: (height / scale + (dx + dy + u + v - 2) * TILE_HALF_H - z * Z_STEP) * scale, z };
  };
  const submit = (...triangle) => {
    const points = clipAbove(triangle, threshold);
    for (let i = 2; i < points.length; i++) paintTriangle(mask, width, height, points[0], points[i - 1], points[i]);
  };
  for (let row = 0; row < n; row++) for (let col = 0; col < n; col++) {
    const a = vertex(col / n, row / n), b = vertex((col + 1) / n, row / n);
    const c = vertex(col / n, (row + 1) / n), d = vertex((col + 1) / n, (row + 1) / n);
    if (topBottom) { submit(a, b, d); submit(a, d, c); }
    else { submit(a, b, c); submit(b, d, c); }
  }
}

export function shorelineBlockedPixels(width, height, scale, ground, divisions) {
  const blocked = new Uint8Array(width * height);
  for (const tile of ground) projectGround(blocked, width, height, scale, tile, divisions);
  return blocked;
}

export function shorelinePixelIsBlocked(blocked, width, height, x, y) {
  const p = y * width + x;
  // A single raster unit of clearance tolerates filtering at the bank.
  return blocked[p] || (x > 0 && blocked[p - 1]) || (x + 1 < width && blocked[p + 1])
    || (y > 0 && blocked[p - width]) || (y + 1 < height && blocked[p + width]);
}

function openWaterMesh(w, h, restoreTip = false) {
  const center = w / 2, middleY = h - TILE_HALF_H;
  const spread = Math.min(h, 2 * TILE_HALF_H - h) / TILE_HALF_H * center;
  const points = [[center - spread, 0]];
  if (spread > 0) points.push([center + spread, 0]);
  if (middleY > 0) points.push([w, middleY]);
  points.push([center, h]);
  if (middleY > 0) points.push([0, middleY]);
  const count = points.length;
  // Mirror just the missing cap into the source. Keep all existing UVs
  // and the bottom anchor fixed, including during wave animation.
  if (restoreTip) points.push([center, h - 2 * TILE_HALF_H]);
  const vertices = new Float32Array(points.flat());
  const uvs = new Float32Array(points.flatMap(([x, y]) => [x / w, Math.abs(y) / h]));
  const indices = new Uint32Array((points.length - 2) * 3);
  for (let i = 1; i < count - 1; i++) indices.set([0, i, i + 1], (i - 1) * 3);
  if (restoreTip) indices.set([0, count, 1], indices.length - 3);
  return { vertices, uvs, indices };
}

// On a continuous west bank these two 44x35 strips end nine pixels
// short of the adjoining diamond. Only extend over a submerged edge,
// never a corner, open water, a different crop or a dry tile.
function croppedWestBank(id, w, h, ground) {
  if ((id !== 0x17a3 && id !== 0x17a4) || w !== 44 || h !== 35 || ground.length !== 1) return false;
  const { dx, dy, heights: [top, right, left, bottom], stretched } = ground[0];
  return dx === -1 && dy === 0 && stretched && top > 0 && left > 0 && right < 0 && bottom < 0;
}

function clearTip(mask, width, height, rows) {
  for (let y = 0; y < rows; y++) {
    for (let x = width / 2 - y - 1; x <= width / 2 + y; x++) {
      if (shorelinePixelIsBlocked(mask, width, height, x, y)) return false;
    }
  }
  return true;
}

// Build exact UV strips over the surviving pixels. Joining equal consecutive
// strips keeps the geometry compact and avoids per-tile stencil passes.
export function shorelineMesh(w, h, ground, divisions, id) {
  if (!ground.length) return openWaterMesh(w, h);
  const scale = 4, width = w * scale, height = h * scale;
  const restoreTip = croppedWestBank(id, w, h, ground);
  const fullHeight = restoreTip ? 2 * TILE_HALF_H * scale : height;
  const mask = shorelineBlockedPixels(width, fullHeight, scale, ground, divisions);
  const blocked = restoreTip ? mask.subarray((fullHeight - height) * width) : mask;
  if (!blocked.some(Boolean)) return openWaterMesh(w, h, restoreTip && clearTip(mask, width, fullHeight, fullHeight - height));
  const rectangles = [];
  let previous = new Map();
  for (let y = 0; y < height; y++) {
    const row = new Map();
    const spread = (1 - Math.abs((y + 0.5) / (TILE_HALF_H * scale) - height / (TILE_HALF_H * scale) + 1)) * width / 2;
    const leftEdge = Math.max(0, Math.ceil(width / 2 - spread - 0.5));
    const rightEdge = Math.min(width, Math.floor(width / 2 + spread + 0.5));
    for (let x = leftEdge; x < rightEdge;) {
      if (shorelinePixelIsBlocked(blocked, width, height, x, y)) { x++; continue; }
      const left = x;
      do { x++; } while (x < rightEdge && !shorelinePixelIsBlocked(blocked, width, height, x, y));
      const key = left * (width + 1) + x;
      const rectangle = previous.get(key) ?? { left, right: x, top: y, bottom: y };
      if (!previous.has(key)) rectangles.push(rectangle);
      rectangle.bottom = y + 1;
      row.set(key, rectangle);
    }
    previous = row;
  }
  const vertices = new Float32Array(rectangles.length * 8), uvs = new Float32Array(vertices.length);
  const indices = new Uint32Array(rectangles.length * 6);
  for (const [i, { left, right, top, bottom }] of rectangles.entries()) {
    const xy = [left, top, right, top, right, bottom, left, bottom];
    for (let channel = 0; channel < 8; channel++) {
      vertices[i * 8 + channel] = xy[channel] / scale;
      uvs[i * 8 + channel] = xy[channel] / (channel % 2 ? height : width);
    }
    const first = i * 4;
    indices.set([first, first + 1, first + 2, first, first + 2, first + 3], i * 6);
  }
  return { vertices, uvs, indices };
}
