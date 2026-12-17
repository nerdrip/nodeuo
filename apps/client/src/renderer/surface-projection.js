// Geometric reflections. A small fixed strip is clipped against both the
// receiving diamond and the reflected sprite. Empty rows degenerate; the
// mesh always has the same layout so Pixi can reuse the same GPU buffers.
export const SLICES = 10;
const clamp = (n, low, high) => Math.min(high, Math.max(low, n));

// Joined, asymmetric banks in normalized space. A single contour clips
// sprite reflections, the wet fill and the thin streaks from nearby lamps.
const banks = Array.from({ length: 16 }, (_, variant) => {
  const phase = variant * 2.4;
  return Array.from({ length: SLICES + 1 }, (_, i) => {
    const t = 2 * i / SLICES - 1;
    const w = Math.sqrt(Math.max(0, 1 - t*t));
    return w * (.84 + .1 * Math.sin(i * 1.37 + phase) + .06 * Math.sin(i * 2.43 - phase));
  });
});

export function poolEdge(tile, y, side) {
  const lane = clamp((y - tile.cy) / tile.ry * .5 + .5, 0, 1) * SLICES;
  const i = Math.min(SLICES - 1, Math.floor(lane));
  const edge = side < 0 ? tile.left : tile.right;
  const width = edge[i] + (edge[i + 1] - edge[i]) * (lane - i);
  return tile.cx + side * tile.rx * width;
}

export function shapePool(tile, seed, amount) {
  const scale = Math.sqrt(amount);
  tile.film = amount;
  tile.rx = (14 + (seed & 3)) * scale;
  tile.ry = (6 + ((seed >>> 2) & 3)) * scale;
  tile.left = banks[(seed >>> 4) & 15];
  tile.right = banks[(seed >>> 12) & 15];
  const path = tile.path = [];
  for (const side of [-1, 1]) {
    for (let i = 0; i < SLICES; i++) {
      const y = tile.cy + side * tile.ry * (1 - 2 * i / SLICES);
      path.push(poolEdge(tile, y, side), y);
    }
  }
}

export function mirrorStrip(pos, uv, tile, source, phase) {
  const {cx, cy, rx, ry} = tile;
  const {left, top, width, height, mirror} = source;
  const start = Math.max(cy - ry, top);
  const end = Math.min(cy + ry, top + height);
  if (!(height > 0 && width > 0 && end > start)) return false;
  let visible = false;
  for (let i=0;i<=SLICES;i++) {
    const index = i*4;
    const y = tile.path
      ? clamp(cy - ry + i*2*ry/SLICES, start, end)
      : start + i*(end-start)/SLICES;
    const dy = Math.abs((y-cy)/ry);
    const extent = tile.path ? 0 : rx * (tile.puddle ? Math.sqrt(Math.max(0, 1-dy*dy)) : Math.max(0, 1-dy));
    const dx = Math.sin(phase + y*.39) * (tile.puddle ? .45 : 1.15);
    const x0 = left+dx;
    const min = tile.path ? poolEdge(tile, y, -1) : cx-extent;
    const max = tile.path ? poolEdge(tile, y, 1) : cx+extent;
    const lo = clamp(x0, min, max);
    const hi = clamp(x0+width, min, max);
    if (hi-lo > .01) visible = true;
    pos[index] = lo;
    pos[index+1] = pos[index+3] = y;
    pos[index+2] = hi;
    const u0 = clamp((lo-x0)/width,0,1), u1 = clamp((hi-x0)/width,0,1);
    uv[index] = mirror ? 1-u0 : u0;
    uv[index+2] = mirror ? 1-u1 : u1;
    uv[index+1] = uv[index+3] = clamp(1 - (y-top)/height,0,1);
  }
  return visible;
}

export function triangleStripIndices(n) {
  const data = new Uint32Array(6*n);
  for (let i=0;i<n;i++) {
    const a=2*i;
    data.set([a,a+1,a+2,a+1,a+3,a+2], i*6);
  }
  return data;
}

export function weatherCover(previous, elapsedMs, snow, outdoors) {
  const elapsed = Math.max(0,Math.min(2000,elapsedMs));
  const rate = outdoors && snow ? 1/30000 : -1/60000;
  return clamp(previous + rate*elapsed, 0, 1);
}
