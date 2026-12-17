import { stepDirection, stepRise, stepHeight } from './diorama-steps.js';
import { packNormal } from './diorama-normal.js';

// The terrain is a grid of north-west corner samples. A UO mobile is
// centred on a square, not on the corresponding sample. Reproduce the
// integer crease decision and the four triangles around a lowered centre
// from drawTerrain, including the floor operation at negative elevations.
const dry = (tile) =>
  tile?.known &&
  Number.isFinite(tile.y) &&
  !(tile.flags & 0x80) &&
  tile.id !== 0x64 &&
  tile.id !== 0x1db &&
  !/water|void|river|sea|bridge|floor/i.test(tile.name);
const clamp = (x, bound) => Math.max(-bound, Math.min(bound, x));

// Hold the stance ankle in facet coordinates while the pelvis passes it.
// The ordinary stride already cancels most straight-line motion. The lock
// absorbs the remainder on turns, then releases before the toe rolls off.
export function plantStep(m, state, dt) {
  const lift = m.lift ?? 0;
  const side = -Math.sign(lift);
  if (!side || Math.abs(lift) < 0.012 || m.sitting || m.mounted || m.seating != null ||
      m.ghost || m.centaur || !Number.isFinite(m.trackX) || !Number.isFinite(m.trackZ)) {
    delete m.support;
    delete m.plantX;
    delete m.plantZ;
    state.plant = null;
    return;
  }
  const yaw = Math.PI - (m.dir ?? 0) * Math.PI / 4 + (m.turn ?? 0);
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const size = m.size ?? 1;
  const x = side * 0.119, z = side * (m.stride ?? 0);
  const weight = Math.min(1, (Math.abs(lift) - 0.012) / (m.running ? 0.054 : 0.034));
  const load = weight * weight * (3 - 2 * weight);
  const a = state.plant;
  let dx = 0, dz = 0;
  if (a?.side === side && dt < 180) {
    const u = (a.x - m.trackX) / size, v = (a.z - m.trackZ) / size;
    dx = c * u - s * v - x;
    dz = s * u + c * v - z;
  }
  if (!a || a.side !== side || dt >= 180 || Math.abs(dx) > 0.14 || Math.abs(dz) > 0.16) {
    state.plant = { side, x: m.trackX + size * (c * x + s * z), z: m.trackZ + size * (c * z - s * x) };
    dx = dz = 0;
  }
  m.support = side * load;
  m.plantX = dx * load;
  m.plantZ = dz * load;
}

export function terrainElevation(p, q, r, s, u, v) {
  const diagonal = Math.round(Math.abs(p - r) * 7) <= Math.round(Math.abs(q - s) * 7);
  const sum = Math.round((diagonal ? p + r : q + s) * 7);
  if (sum & 1) {
    const centre = Math.floor(sum / 2) / 7;
    const edge = Math.min(u, 1 - u, v, 1 - v);
    if (edge === v) return (1 - u - v) * p + (u - v) * q + 2 * v * centre;
    if (edge === u) return (1 - u - v) * p + (v - u) * s + 2 * u * centre;
    if (edge === 1 - u) return (u - v) * q + (u + v - 1) * r + 2 * edge * centre;
    return (v - u) * s + (u + v - 1) * r + 2 * edge * centre;
  }
  if (diagonal) return u > v ? p + (q - p) * u + (r - q) * v : p + (r - s) * u + (s - p) * v;
  return u + v < 1 ? p + (q - p) * u + (s - p) * v : r + (s - r) * (1 - u) + (q - r) * (1 - v);
}

// Store only numeric samples on the actor. A pick mesh must neither
// retain the streamed neighbourhood nor serialize it into an actor key.
const floors = new WeakMap();
function supports(objects) {
  if (!objects?.length) return;
  let index = floors.get(objects);
  if (index) return index;
  index = { levels: new Map(), treads: new Map() };
  for (const o of objects) {
    if (
      (o.role === 'stair' && o.stair >= 0 && o.stair < 4) ||
      /stairs|steps|^(gargstair|gragstair)/i.test(o.name) ||
      (!o.name && o.exhibit === 'district' && o.id >= 0x360a && o.id <= 0x360d)
    ) {
      const key = o.x * 128 + o.z;
      const { treads } = index;
      if (!treads.has(key)) treads.set(key, []);
      treads.get(key).push([stepDirection(o), o.y, stepRise(o)]);
    }
    if (!(o.flags & 0x600) && !/\b(bridge|planks?|floor|deck|stairs?|steps?|boards?)\b/i.test(o.name))
      continue;
    const key = o.x * 128 + o.z;
    let levels = index.levels.get(key);
    if (!levels) index.levels.set(key, (levels = []));
    levels.push(o.y + (o.flags & 0x400 ? o.height >> 1 : (o.height ?? 0)) / 7);
  }
  floors.set(objects, index);
  return index;
}

// A three-step tile has a discrete top, even when UO reports only
// the centre bridge height. Keep the nearby storey and ignore stacked
// stairs above it. The patch owns only numbers, never house references.
function stairPatch(treads, actor, cx, cz) {
  if (!treads?.has(cx * 128 + cz)) return;
  const x = actor.x - cx + 1.5;
  const z = actor.z - cz + 1.5;
  const cells = new Array(9);
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) {
      const list = treads.get((cx + i - 1) * 128 + cz + j - 1);
      if (!list) continue;
      let best = 0.51;
      for (const step of list) {
        const gap = Math.abs(actor.y - stepHeight(step, x - i - 0.5, z - j - 0.5));
        if (gap < best) {
          best = gap;
          cells[i * 3 + j] = step;
        }
      }
    }
  if (cells[4]) return { x, z, cells };
}

function height(patch, x, z) {
  const u = patch.x + x,
    v = patch.z + z;
  const i = Math.floor(u),
    j = Math.floor(v);
  if (i < 0 || j < 0 || i > 2 || j > 2 || patch.mask & (1 << (i * 3 + j))) return;
  if (patch.cells) {
    const step = patch.cells[i * 3 + j];
    if (step) return stepHeight(step, u - i - 0.5, v - j - 0.5);
    return;
  }
  const k = i * 4 + j;
  const { grid } = patch;
  return terrainElevation(grid[k], grid[k + 4], grid[k + 5], grid[k + 1], u - i, v - j);
}

export function footprint(model, actor) {
  if (
    !model.ground?.length ||
    !Number.isInteger(model.half) ||
    actor.ghost ||
    actor.sitting ||
    actor.seating != null ||
    actor.fall != null ||
    actor.activity === 'sleeping'
  )
    return;
  const { half, ground } = model;
  const cx = Math.round(actor.x),
    cz = Math.round(actor.z);
  if (Math.abs(cx) > half || Math.abs(cz) > half) return;
  const house = model.houses?.find(
    (h) => Math.abs(h.x - actor.x) < h.w / 2 + 0.6 && Math.abs(h.z - actor.z) < h.d / 2 + 0.6,
  );
  const overlay = supports(model.objects);
  const stairs =
    stairPatch(overlay?.treads, actor, cx, cz) ?? stairPatch(supports(house?.tiles)?.treads, actor, cx, cz);
  if (stairs || house) return stairs;
  const grid = new Array(16);
  const patch = { grid, x: actor.x - cx + 1.5, z: actor.z - cz + 1.5, mask: 0 };
  const width = 2 * half + 2;
  let flat = true;
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 4; j++) {
      const x = cx + i - 1,
        z = cz + j - 1,
        k = i * 4 + j;
      const tile =
        x < -half || z < -half || x > half + 1 || z > half + 1 ? null : ground[(x + half) * width + z + half];
      grid[k] = dry(tile) ? tile.y : null;
      if (grid[k] != null && grid[k] !== actor.y) flat = false;
    }
  if (flat) return;
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) {
      const k = i * 4 + j;
      const p = grid[k],
        q = grid[k + 4],
        r = grid[k + 5],
        s = grid[k + 1];
      if (
        p == null ||
        q == null ||
        r == null ||
        s == null ||
        Math.max(p, q, r, s) - Math.min(p, q, r, s) > 0.64 ||
        overlay?.levels.get((cx + i - 1) * 128 + cz + j - 1)?.some((y) => Math.abs(y - actor.y) < 0.32)
      )
        patch.mask |= 1 << (i * 3 + j);
    }
  const centre = height(patch, 0, 0);
  // The actual standing level always wins over a nearby hillside.
  if (centre == null || Math.abs(centre - actor.y) > 0.16) return;
  return patch;
}

export function footHeight(actor, x, z, yaw, fallback = 0, limit = actor.footing?.cells ? 0.317 : 0.192) {
  if (!actor.footing) return fallback;
  const c = Math.cos(yaw),
    s = Math.sin(yaw);
  const y = height(actor.footing, x * c + z * s, z * c - x * s);
  if (y == null || Math.abs(y - actor.y) > (actor.footing.cells ? 0.51 : 0.36)) return fallback;
  return clamp(y - actor.y, limit);
}

// A swinging boot can reach the next riser before the ankle. Sample its
// leading edge and raise the swing on approach. At rest the selected
// tread stays fixed and the sole remains level.
export function supportHeight(actor, x, z, yaw, fallback, lift) {
  const base = footHeight(actor, x, z, yaw, fallback);
  if (!(lift > 0) || !actor.footing) return base;
  const toe = footHeight(actor, x, z + 0.169 * (actor.size ?? 1), yaw, base);
  if (toe <= base) return base;
  const t = Math.min(1, lift * 10);
  return base + Math.min(toe - base, actor.footing.cells ? 0.163 : 0.037) * t * t * (3 - 2 * t);
}

// Sample both edges of the sole. Limit pitch and roll, so the shoe cannot
// snap through the shin as a toe leaves a ridge.
export function shoePlane(actor, x, z, yaw, y, weight) {
  if (!actor.footing || actor.footing.cells || weight <= 0) return;
  const dx = (footHeight(actor, x + 0.08, z, yaw, y) - footHeight(actor, x - 0.08, z, yaw, y)) / 0.16;
  const dz = (footHeight(actor, x, z + 0.19, yaw, y) - footHeight(actor, x, z - 0.09, yaw, y)) / 0.28;
  if (Math.abs(dx) + Math.abs(dz) < 0.001) return;
  return [clamp(dx, 0.249) * weight, clamp(dz, 0.321) * weight];
}

// Pitch the complete shoe around its contact, including straps, cuffs and
// the sole. Positions in a triangle strip are shared, so transform a copy
// and leave the geometry builder's scratch vertices in their local frame.
export function soleGeometry(g, x, y, z, yaw, plane) {
  const c = Math.cos(yaw),
    s = Math.sin(yaw);
  const dx = plane[0] * c + plane[1] * s,
    dz = plane[1] * c - plane[0] * s;
  const cosine = 1 / Math.hypot(1, dx, dz);
  const factor = (cosine * cosine) / (1 + cosine);
  const vertices = new Map();
  const project = (point) => {
    const old = vertices.get(point);
    if (old) return old;
    const p = point.slice();
    const along = (p[0] - x) * dx + (p[2] - z) * dz;
    const shift = (p[1] - y) * cosine + along * factor;
    p[0] -= dx * shift;
    p[2] -= dz * shift;
    p[1] = y + (p[1] - y + along) * cosine;
    if (Number.isFinite(p[5])) {
      // Unfold the octahedral skin normal and apply the same rigid
      // rotation. Heel highlights should follow the boot on a slope.
      const u = (p[5] & 255) / 127.5 - 1,
        v = (p[5] >> 8) / 127.5 - 1;
      const nz = 1 - Math.abs(u) - Math.abs(v);
      const nx = nz < 0 ? (1 - Math.abs(v)) * (u < 0 ? -1 : 1) : u;
      const ny = nz < 0 ? (1 - Math.abs(u)) * (v < 0 ? -1 : 1) : v;
      const gradient = nx * dx + nz * dz;
      const slope = ny * cosine + gradient * factor;
      p[5] = packNormal(nx - dx * slope, (ny + gradient) * cosine, nz - dz * slope);
    }
    vertices.set(point, p);
    return p;
  };
  return {
    face: (a, b, c, ...args) => g.face(project(a), project(b), project(c), ...args),
    quad: (a, b, c, d, ...args) => g.quad(project(a), project(b), project(c), project(d), ...args),
  };
}
