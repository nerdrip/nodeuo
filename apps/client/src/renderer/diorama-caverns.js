// In the Minoc mines the land mesh is the top of the mountain. The
// traversable layer is made of cave floor statics 60+ Z below it. Lower
// all four *render* corners of each passage tile to expose that layer.
// Never modify cached samples, the 2D map or the movement data.
const originals = new WeakMap();
export const uncutLand = tile => originals.get(tile) ?? tile;
export function cutPassages(ground, objects, half, feet) {
  const stride = 2 * half + 2;
  const key = (x, z) => (x + half) * stride + z + half;
  let tunnels = false;
  for (const o of objects) {
    if (o.serial || o.name !== 'cave floor' || Math.abs(o.y - feet) > 1) continue;
    const index = key(o.x, o.z);
    const top = uncutLand(ground[index]);
    if (!top.known || top.y - o.y < 16 / 7) continue;
    tunnels = true;
    for (const offset of [0, 1, stride, stride + 1]) {
      const t = ground[index + offset];
      const copy = { ...t, y: Math.min(t.y, o.y - 0.045), name: 'cave floor', passage: true, crown: t.crown ?? t.y };
      if (!offset) copy.tunnel = true;
      originals.set(copy, uncutLand(t));
      ground[index + offset] = copy;
    }
  }
  return { tunnels, insideTunnel: !!ground[key(0, 0)]?.tunnel };
}

// Tile 0x1db is the cut through a rock face in the Britannia landscape.
// The land corners describe the top of the hill. The passage itself lies
// below them, level with the adjacent path. Never interpolate across it.
export function caveMouth(g, t, corners, at, noise, rock, ox, oz) {
  if (t.id !== 0x1db || t.name !== 'noname') return false;
  const [p, q, r, u] = corners;
  const high = Math.max(...corners.map((v) => v[1]));
  const low = Math.min(...corners.map((v) => v[1]));
  if (high - low < 1.65) return false;
  const east = q[1] + r[1] < p[1] + u[1];
  const south = r[1] + u[1] < p[1] + q[1];
  const axis = Math.abs(q[1] + r[1] - p[1] - u[1]) > Math.abs(r[1] + u[1] - p[1] - q[1]);
  const sign = (axis ? east : south) ? 1 : -1;
  const point = (side, depth, h) =>
    axis
      ? [t.x + sign * (0.5 - depth), low + h, t.z + side]
      : [t.x + side, low + h, t.z + sign * (0.5 - depth)];
  function quad(a, b, c, d, shade, col = 0x8e8070) {
    g.quad(point(...a), point(...b), point(...c), point(...d), col, shade, 21);
  }
  const span = high - low;
  const edges = [];
  for (const s of [-1, 1]) {
    const a = at(t.x + (axis ? 0 : s), t.z + (axis ? s : 0));
    const end = a?.id !== t.id;
    const top = axis ? (east ? (s < 0 ? p : u) : s < 0 ? q : r) : south ? (s < 0 ? p : q) : s < 0 ? u : r;
    const h = Math.max(1.86, top[1] - low);
    const edge = s * 0.5;
    const seed = noise(t.x + ox + (axis ? 0 : s), t.z + oz + (axis ? s : 0));
    edges.push([edge, h, end ? Math.min(h, 1.93) : Math.min(h - 0.05, 2.52)]);
    if (!end) continue;
    quad([edge, 0, -0.2], [edge, 0, span], [edge, 1, span], [edge, 1, -0.2], 0.54);
    for (let i = 0; i < 6; i++) {
      const n = noise(i + ox + t.x, oz + t.z);
      const v = point(edge + s * (0.14 + n * 0.31), 0.21 - n * 0.6, i * 0.43 + 0.12);
      rock(g, ...v, seed + n, 0.48 + n * 0.73);
    }
    for (let i = 0; i < 6; i++)
      rock(
        g,
        ...point(edge + s * (0.11 + i * 0.29), -1.11 * seed, 0.12),
        seed + i,
        0.19 + 0.42 * noise(i, t.z + oz),
      );
  }
  const [[a, b, c], [d, e, f]] = edges;
  quad([a, 1, b], [a, 0.18, c], [d, 0.18, f], [d, 1, e], 0.85);
  const n = noise(t.x + ox, t.z + oz);
  rock(g, ...point(-0.04, 0.04, (c + f) * 0.5 + 0.29), n, 0.81 + n * 0.21);
  for (let i = 0; i < 3; i++) {
    const j = i * 0.33 + 0.08;
    g.cone(
      ...point(a + j, 0.43, c + (f - c) * j - 0.16 * n),
      0.016,
      0.14,
      0.29 + 0.23 * n,
      0x65594b,
      5,
      0.44,
      21,
    );
  }
  for (let i = 0; i < 6; i++) {
    const j = i * 0.8,
      k = j + 0.8,
      l = (1 - i / 6) ** 2;
    quad([a, j, 0], [d, j, 0], [d, k, 0], [a, k, 0], l * 0.65, 0x78543b);
    quad([a, j, c], [a, k, c], [d, k, f], [d, j, f], l * 0.28);
    if (edges[0][2] <= 1.94) quad([a, j, 0], [a, k, 0], [a, k, c], [a, j, c], l * 0.34);
    if (edges[1][2] <= 1.94) quad([d, j, 0], [d, k, 0], [d, k, f], [d, j, f], l * 0.34);
  }
  quad([a, 4.8, 0], [d, 4.8, 0], [d, 4.8, f], [a, 4.8, c], 0);
  return true;
}

// Wall panels share both upper vertices with the roof. Leave exposed
// entrances open and give the seam a broken stone face on the inside.
function galleryWall(g, neighbour, floor, a, b, seed) {
  if (!neighbour || neighbour.tunnel || (neighbour.crown ?? neighbour.y) - floor < 2.45) return;
  const u = [a[0], floor - 0.19, a[2]], v = [b[0], floor - 0.19, b[2]];
  const m = [(a[0] + b[0]) * 0.5 - (b[2] - a[2]) * (0.06 + seed * 0.135),
    floor + 1.11 + 1.47 * seed, (a[2] + b[2]) * 0.5 + (b[0] - a[0]) * (0.06 + seed * 0.135)];
  const stone = seed > 0.6 ? 0x7f7268 : 0x807769;
  g.face(a, b, m, stone, 0.72, 21);
  g.face(b, v, m, stone, 0.89, 21);
  g.face(v, u, m, stone, 0.81, 21);
  g.face(u, a, m, stone, 0.93, 21);
}

// Ground the props in UO coordinates so they never follow the camera.
// Only brace complete, relatively level spans with rock on both sides.
function timbers(g, model, at) {
  const { half, oz } = model;
  let budget = 8;
  for (let z = -half; z <= half && budget; z++) {
    if ((z + oz) % 5 !== 1) continue;
    for (let x = -half + 1; x < half && budget; x++) {
      if (!at(x, z).tunnel || at(x - 1, z).tunnel) continue;
      const left = x, y = at(x, z).y + 0.09;
      while (x <= half && at(x, z).tunnel) x++;
      const width = x - left;
      const wall = t => (t.crown ?? t.y) - y > 2.45;
      if (width < 4 || width > 21 || x > half || !wall(at(left - 1, z)) || !wall(at(x, z))
          || Math.abs(at(x - 1, z).y - y) > 0.35 || g.remaining < 2400) continue;
      budget--;
      const mid = (left + x - 1) * 0.5;
      g.box(mid, y + 2.97, z, width + 0.15, 0.29, 0.32, 0x865637, 1, 3);
      for (const sign of [-1, 1]) {
        const post = mid + sign * (width * 0.5 - 0.14);
        g.box(post, y - 0.11, z, 0.258, 3.17, 0.267, 0x784c30, 1, 3);
        g.box(post, y + 2.82, z, 0.46, 0.15, 0.35, 0x926542, 1, 3);
        for (const h of [0.19, 2.68]) {
          g.box(post, y + h, z, 0.301, 0.101, 0.296, 0x595450, 1, 16);
          g.box(post, y + h + 0.026, z, 0.042, 0.043, 0.341, 0xa48962, 1, 16);
        }
        const brace = (f, side, sideZ) => [post - sign * (f + 0.03), y + 2.15 + f + side * 0.112, z + sideZ * 0.092];
        for (const d of [-1, 1]) {
          g.quad(brace(0,-1,d), brace(0,1,d), brace(0.91,1,d), brace(0.91,-1,d), 0x8d5a39, 1, 3);
          g.quad(brace(0,d,-1), brace(0,d,1), brace(0.91,d,1), brace(0.91,d,-1), 0x704128, 1, 3);
        }
      }
    }
  }
}

// The ceiling is a continuous surface in world coordinates. In cutaway
// orbit the vertex shader removes ceiling material (24/25) only.
export function vault(g, model, at, noise) {
  if (!model.underground && !model.tunnels) return;
  const { ox, oz, half } = model;
  const masonry = model.objects.some((t) => t.name.startsWith('dungeon '));
  const top = (x, z) => {
    const u = x + ox,
      v = z + oz;
    const h = at(x, z).y;
    if (model.tunnels) {
      const f = at(x, z);
      const y = f.passage ? h + 3.65 + noise(u, v) * 0.62 + Math.sin(u * 0.87 + v * 0.54) * 0.27 : h;
      return [x - 0.5, y, z - 0.5];
    }
    if (masonry) {
      const a = Math.sin((u * Math.PI) / 6),
        b = Math.sin((v * Math.PI) / 6);
      return [x - 0.5, 3.32 + Math.max(a * a, b * b) * 0.92 + Math.max(0, h - 0.6), z - 0.5];
    }
    // A ridge extends into the ceiling. Do not copy its peaks into the
    // roof, which would leave open slits above a cave.
    let low = h;
    for (let i = -2; i <= 2; i++)
      for (let j = -2; j <= 2; j++) {
        const t = at(x + i, z + j);
        if (t) low = Math.min(t.y, low);
      }
    return [
      x - 0.5,
      Math.min(h + 3.66, low + 4.18) -
        (h - low) * 0.24 +
        noise(u, v) * 0.62 +
        Math.sin(u * 0.87 + v * 0.54) * 0.27,
      z - 0.5,
    ];
  };
  const corners = [];
  for (let x = -half; x <= half + 1; x++) {
    let left;
    for (let z = -half; z <= half + 1; z++) {
      const p = top(x, z),
        k = z + half,
        n = noise(x + ox, z + oz);
      if (x > -half && z > -half && (!model.tunnels || at(x - 1, z - 1).tunnel)) {
        g.quad(left, corners[k], p, corners[k - 1], masonry ? 0x796c60 : 0x73665e, 0.82, masonry ? 25 : 24);
        if (model.tunnels) {
          const floor = at(x - 1, z - 1).y;
          galleryWall(g, at(x - 1, z - 2), floor, left, corners[k - 1], n);
          galleryWall(g, at(x, z - 1), floor, corners[k - 1], p, n);
          galleryWall(g, at(x - 1, z), floor, p, corners[k], n);
          galleryWall(g, at(x - 2, z - 1), floor, corners[k], left, n);
        }
        if (!masonry && n > 0.82 && Math.abs(x) + Math.abs(z) < 24) {
          const h = 0.14 + 0.74 * noise(x + ox, oz + z + 198);
          g.cone(p[0], p[1] - h, p[2], 0.016, 0.26, h + 0.25, 0x908176, 6, 0.88, 24);
        }
      }
      left = corners[k];
      corners[k] = p;
    }
  }
  if (model.tunnels) timbers(g, model, at);
}
