// The standard UO tile numbers are authoritative even if a shard localizes
// the names. World positions here are relative to the terrain worker origin.
import { rig, tint } from './diorama-craft.js';
import { drawTrade, wheel } from './diorama-trades.js';

const east = Math.PI / 2;
const iron = 0x45454a,
  steel = 0x898c8b,
  edge = 0xc3c4b8,
  brass = 0xc19651,
  oak = 0x92603e,
  char = 0x292321;
const coals = 30;

// Each of four large-forge orientations has three components with four
// frames each. Only the firebox lights up, not the bellows or end brick.
function smithy(id) {
  return id === 0xfb1 || id === 0x2dd8;
}
function large(id) {
  return id >= 0x197a && id <= 0x19a9;
}
function component(id) {
  return Math.floor(((id - 0x197a) % 12) / 4);
}
export function workshopLamp({ id, x, y, z }) {
  if (smithy(id) || (large(id) && component(id) === 1)) return { x, y: y + 1, z, magic: false };
  return null;
}

// A regional cue can only modulate a real firebox in the current mesh.
// Check the live item as well, since the worker can be a generation behind.
export function forgeHeat(world, model, fixtures, still = false) {
  const cue = world.minocForges;
  if (!cue?.hearths?.length || cue.map !== model.map || cue.map !== world.mapId || !fixtures.length) return;
  const units = v => Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
  const result = [];
  for (const lamp of fixtures) {
    if (!lamp.serial || (lamp.art !== 0xfb1 && lamp.art !== 0x197e)) continue;
    const h = cue.hearths.find(point => point.serial === lamp.serial);
    if (!h || h.x !== lamp.x + model.ox || h.y !== lamp.z + model.oz || h.z !== lamp.baseZ + model.height)
      continue;
    const o = world.items?.get(h.serial);
    if (!o || o.parent || o.hidden || (o.map ?? world.mapId) !== cue.map || o.itemId !== lamp.art ||
        o.x !== h.x || o.y !== h.y || (o.z ?? 0) !== h.z) continue;
    const heat = units(h.heat);
    const power = heat * (1 + (still ? 0 : 0.87 * units(h.flare)));
    result.push({ x: lamp.x, y: lamp.y, z: lamp.z, serial: h.serial, power });
    if (result.length === 4) break;
  }
  if (result.length) return result;
}

function isAnvil(id) {
  return id === 0xfaf || id === 0xfb0 || id === 0x2dd5 || id === 0x2dd6 || (id >= 0xa102 && id <= 0xa10d);
}

function anvil({ taper, block, link }, near, elven) {
  const feet = elven ? 0x48806d : iron;
  const h = 5 / 7;
  const n = near ? 10 : 6;
  taper(0, 0, 0, 0.298, 0.257, 0.243, 0.23, 0.337, elven ? 0x655339 : oak, 20, n);
  if (near) {
    for (const y of [0.054, 0.254]) {
      const w = 0.308 - 0.157 * y,
        d = 0.262 - 0.08 * y;
      taper(0, y, 0, w, d, w - 0.004, d - 0.003, 0.041, feet, 16, n, 0, 0, 0);
      for (const s of [-1, 1]) block(0, y + 0.008, s * (d - 0.009), 0.043, 0.025, 0.026, brass, 16);
    }
  }
  // Forged feet, pinched waist, heel, pointed horn and a bright planishing face.
  taper(0, 0.333, 0, 0.219, 0.163, 0.126, 0.101, 0.091, feet, 16, 4);
  taper(0, 0.422, 0, 0.127, 0.1, 0.129, 0.094, 0.081, feet, 16, 4);
  taper(0, 0.502, 0, 0.129, 0.094, 0.271, 0.13, 0.112, feet, 16, 4, 0.037);
  block(0.051, 0.607, 0, 0.623, 0.081, 0.271, feet, 16);
  block(0.051, 0.682, 0, 0.628, h - 0.682, 0.279, elven ? brass : edge, 16);
  link([-0.219, 0.607, 0], [-0.553, 0.684, 0], 0.106, 0, steel, 16, near ? 10 : 5);
  if (near) {
    block(0.305, h, 0.043, 0.053, 0.002, 0.048, char);
    for (const s of [-1, 1]) {
      block(0.045, 0.677, s * 0.136, 0.588, 0.012, 0.007, steel, 16);
      link([-0.098, 0.479, s * 0.096], [0.098, 0.479, s * 0.096], 0.009, 0.009, brass, 16, 4);
      for (const t of [-1, 1]) block(t * 0.126, 0.318, s * 0.161, 0.036, 0.047, 0.054, feet, 16);
    }
  }
}

function embers({ taper, block }) {
  block(0, 0.687, 0.047, 0.76, 0.045, 0.586, 0xfa6727, coals);
  // A staggered bed of ash-crusted clinker. Its exposed cracks are lit by
  // the fragment shader, so no terrain geometry needs rebuilding each frame.
  for (let i = 0; i < 16; i++) {
    const x = -0.277 + (i % 4) * 0.174 + Math.sin(7 * i) * 0.044;
    const z = -0.141 + Math.floor(i / 4) * 0.126 + Math.sin(3 * i) * 0.037;
    const h = 0.07 + 0.049 * Math.sin(i * 15);
    taper(
      x,
      0.721,
      z,
      0.117,
      0.103,
      0.071,
      0.061,
      h,
      i % 3 ? 0x3e3028 : 0xff9f33,
      i % 3 ? 21 : coals,
      5,
      0.021,
      -0.018,
    );
  }
  for (const s of [-1, 1]) {
    taper(s * 0.277, 0.748, -0.109, 0.064, 0.043, 0, 0, 0.213, 0xff7834, coals, 5, -0.047, 0.013);
    taper(s * 0.227, 0.746, 0.028, 0.048, 0.045, 0, 0, 0.136, 0xffd768, coals, 5, 0.035, 0.01);
  }
}

function forge(r, near, small, end) {
  const { block, taper, link } = r;
  const brick = 0xa2694b;
  block(0, 0, 0, 0.944, 0.637, 0.882, brick, 8);
  block(0, 0.572, 0, 0.979, 0.088, 0.924, iron, 16);
  block(0, 0.65, 0, 0.973, 0.064, 0.92, 0x776a5d, 21);
  if (end) {
    taper(0, 0.688, 0, 0.46, 0.399, 0.324, 0.289, 0.182, brick, 8, 4);
    block(0, 0.856, 0, 0.712, 0.078, 0.667, iron, 16);
    return;
  }
  if (!near) {
    block(0, 0.169, 0.448, 0.518, 0.322, 0.059, iron, 16);
    block(0, 0.323, 0.483, 0.412, 0.064, 0.012, 0xec6023, coals);
    block(0, 0.714, 0.047, 0.76, 0.099, 0.586, 0xf48224, coals);
    block(0, 0.71, -0.37, 0.96, small ? 0.616 : 0.336, 0.178, brick, 8);
    if (small) {
      taper(0, 1.31, -0.264, 0.456, 0.208, 0.182, 0.152, 0.42, brick, 8, 4, 0, -0.041);
      block(0, 1.723, -0.305, 0.37, 0.428, 0.313, brick, 8);
    }
    return;
  }
  // Ash drawer and vents in the apron.
  block(0, 0.169, 0.448, 0.518, 0.322, 0.059, iron, 16);
  block(0, 0.297, 0.484, 0.43, 0.153, 0.023, char);
  block(0, 0.207, 0.489, 0.222, 0.037, 0.054, brass, 16);
  block(0, 0.323, 0.499, 0.421, 0.069, 0.004, 0xde4616, coals);
  for (let i = -2; i <= 2; i++) block(0.082 * i, 0.291, 0.501, 0.031, 0.169, 0.015, steel, 16);
  for (const s of [-1, 1]) block(s * 0.372, 0.017, 0.441, 0.067, 0.607, 0.042, iron, 16);
  // Iron lips frame the clinker. A small forge is free-standing, while a
  // large one can join a run of fireboxes across multiple map tiles.
  for (const s of [-1, 1]) {
    block(s * 0.417, 0.709, 0.033, 0.08, 0.113, 0.702, iron, 16);
    block(0, 0.708, 0.046 + s * 0.318, 0.835, 0.068, 0.075, iron, 16);
  }
  embers(r);
  // Soot under the lip and hearth rivets, without adding another lamp.
  for (const side of [-1, 1]) {
    block(side * 0.37, 0.664, 0.455, 0.14, 0.032, 0.031, char, 21);
    for (const z of [-0.206, 0.271])
      taper(side * 0.417, 0.82, z, 0.024, 0.024, 0.016, 0.016, 0.017, steel, 16, 5);
  }
  if (small) {
    block(0, 0.711, -0.376, 0.96, 0.584, 0.17, brick, 8);
    for (const s of [-1, 1]) block(s * 0.404, 0.812, -0.224, 0.139, 0.458, 0.171, brick, 8);
    block(0, 1.255, -0.264, 0.98, 0.097, 0.438, iron, 16);
    r.quad(
      [-0.334, 0.77, -0.289],
      [0.334, 0.77, -0.289],
      [0.334, 1.256, -0.286],
      [-0.334, 1.256, -0.286],
      0x773c2d,
      8,
      0.74,
    );
    r.quad(
      [-0.329, 1.061, -0.283],
      [0.329, 1.061, -0.283],
      [0.329, 1.255, -0.147],
      [-0.329, 1.255, -0.147],
      char,
      21,
      0.7,
    );
    taper(0, 1.342, -0.264, 0.456, 0.208, 0.182, 0.152, 0.39, brick, 8, 4, 0, -0.041);
    block(0, 1.731, -0.305, 0.364, 0.367, 0.304, brick, 8);
    block(0, 2.073, -0.305, 0.438, 0.08, 0.379, 0x736658, 21);
    block(0, 2.151, -0.305, 0.297, 0.005, 0.258, char);
    for (const s of [-1, 1]) {
      link([s * 0.421, 0.814, 0.165], [s * 0.421, 1.259, -0.111], 0.023, 0.022, iron, 16);
      block(s * 0.419, 1.286, -0.042, 0.045, 0.039, 0.017, brass, 16);
    }
    block(0, 1.29, -0.041, 0.124, 0.027, 0.014, brass, 16);
    block(0, 1.741, -0.305, 0.385, 0.044, 0.32, iron, 16);
  } else block(0, 0.71, -0.37, 0.978, 0.336, 0.178, brick, 8);
}

function bellows({ block, taper, link }, near, frame) {
  block(0, 0, 0, 0.529, 0.516, 0.489, oak, 3);
  block(0, 0.501, 0, 0.68, 0.079, 0.634, iron, 16);
  const h = [0.097, 0.078, 0.049, 0.062][frame];
  const n = near ? 6 : 2;
  for (let i = 0; i < n; i++) {
    const r = i % 2 ? 0.32 : 0.257,
      t = 0.577 - r;
    taper(
      -0.086,
      0.576 + (i * h * 6) / n,
      0,
      r,
      r,
      t,
      t,
      (h * 6) / n,
      i % 2 ? 0x9b5031 : 0x60311f,
      17,
      near ? 8 : 6,
      0,
      0,
      0,
    );
  }
  const top = 0.576 + 6 * h;
  taper(-0.086, top, 0, 0.326, 0.326, 0.326, 0.326, 0.046, oak, 3, 8);
  block(-0.245, top + 0.035, 0, 0.486, 0.058, 0.081, oak, 3);
  link([0.113, 0.721, 0], [0.524, 0.739, 0], 0.147, 0.071, brass, 16, 8);
  if (near) {
    block(0, 0.034, 0, 0.557, 0.071, 0.519, iron, 16);
    taper(-0.086, top - 0.037, 0, 0.313, 0.313, 0.307, 0.307, 0.039, iron, 16, 8, 0, 0, 0);
    for (const s of [-1, 1]) {
      block(0.194, 0.531, s * 0.183, 0.058, 0.385, 0.059, iron, 16);
      block(-0.086, top - 0.026, s * 0.288, 0.039, 0.027, 0.029, brass, 16);
    }
  }
}

function hammer({ block, link }, near, long, color) {
  link([-0.164, 0.062, 0], [long ? 0.447 : 0.265, 0.036, 0], 0.024, 0.028, oak, 3, 6);
  block(-0.144, 0, 0, 0.112, 0.128, 0.241, color ?? iron, 16);
  if (near) {
    for (const s of [-1, 1]) block(-0.144, 0.001, s * 0.128, 0.121, 0.134, 0.031, steel, 16);
    block(-0.141, 0.127, 0, 0.045, 0.009, 0.037, oak, 3);
  }
}
function tongs({ link, block }) {
  for (const s of [-1, 1]) {
    link([0.315, 0.026, 0.067 * s], [-0.191, 0.023, -0.05 * s], 0.019, 0.015, steel, 16);
    link([-0.191, 0.023, -0.05 * s], [-0.252, 0.023, -0.018 * s], 0.017, 0.02, steel, 16);
    block(0.241, 0.004, 0.057 * s, 0.147, 0.045, 0.045, 0x603827, 17);
  }
  block(-0.048, 0.033, 0, 0.039, 0.023, 0.039, brass, 16);
}

function ingots({ taper }, id, color, near) {
  const k = id - 0x1be3;
  const metal = color ?? [0xbd6c47, 0xe7ae39, steel, edge][Math.floor(k / 6)];
  const count = near ? 1 + (k % 3) : 1;
  for (let n = 0; n < count; n++) {
    const z = n === 2 || count === 1 ? 0 : n === 0 ? -0.074 : 0.074;
    const y = n === 2 ? 0.077 : 0;
    taper(0, y, z, 0.214, 0.072, 0.193, 0.054, 0.082, metal, 16, 4);
    if (near) taper(0, y + 0.082, z, 0.193, 0.054, 0.185, 0.049, 0.008, tint(metal, 1.26), 16, 4);
  }
}
function ore({ taper }, id, color, near) {
  const count = near ? [1, 6, 3, 4][id - 0x19b7] : 1;
  for (let j = 0; j < count; j++) {
    const x = j ? Math.sin(2.4 * j) * 0.191 : 0;
    const z = j ? Math.cos(2.4 * j) * 0.176 : 0;
    const h = j ? 0.13 + 0.06 * Math.sin(j * 9) : 0.243;
    taper(x, 0, z, 0.133, 0.125, 0.061, 0.092, h, color ?? 0x615550, 21, 5, 0.021, -0.011);
    if (near)
      taper(
        x + 0.02,
        h - 0.001,
        z - 0.012,
        0.067,
        0.093,
        0,
        0,
        0.056,
        tint(color ?? steel, 1.28),
        16,
        5,
        -0.034,
        0.022,
      );
  }
}
function cart(r, near, end) {
  const { block, link, taper } = r;
  if (end > 0) {
    for (const s of [-1, 1])
      link([-0.513, 0.357, s * 0.298], [0.323, 0.426, s * 0.298], 0.051, 0.045, oak, 3, 6);
    return;
  }
  if (end < 0) {
    block(0.351, 0.343, 0, 0.371, 0.082, 0.66, oak, 3);
    block(0.215, 0.273, 0, 0.089, 0.256, 0.1, iron, 16);
    return;
  }
  block(0, 0.274, 0, 1.102, 0.128, 0.65, oak, 3);
  taper(0, 0.383, 0, 0.485, 0.285, 0.625, 0.375, 0.327, oak, 3, 4);
  block(0, 0.706, 0, 1.288, 0.057, 0.781, iron, 16);
  block(0, 0.761, 0, 1.146, 0.006, 0.645, char);
  for (const s of [-1, 1]) {
    wheel(r, 0, 0.285, s * 0.379, 0.282, near);
    if (near)
      for (const t of [-1, 1])
        link([t * 0.451, 0.365, s * 0.292], [t * 0.535, 0.728, s * 0.381], 0.032, 0.032, iron, 16, 4);
  }
}

function rack({ block }) {
  block(0, 0.012, 0, 0.536, 0.091, 0.439, oak, 3);
  block(0, 0.09, 0, 0.106, 1.472, 0.099, oak, 3);
  block(0, 1.315, 0, 0.774, 0.064, 0.083, oak, 3);
}
// Britain pairs ringmail with a peg board. Leave them separate so the
// picking buffer still resolves each item's original server serial.
function mailRig(g, x, y, z, yaw) {
  // Map the links along the widest horizontal axis of each facet.
  // A diagonal projection stretches the rings on an octagonal torso.
  function face(a, b, c, color, brightness, material) {
    if (material === 26) {
      const span = (i) => Math.max(a[i], b[i], c[i]) - Math.min(a[i], b[i], c[i]);
      const axis = span(0) >= span(2) ? 0 : 2;
      const origin = axis === 0 ? x : z;
      for (const p of [a, b, c]) {
        p[3] = (p[axis] - origin) * 1.59;
        p[4] = (p[1] - y) * 1.31;
      }
    }
    g.face(a, b, c, color, brightness, material);
  }
  return rig({ face }, x, y, z, yaw);
}
function mail({ block, link, taper }, near, color) {
  const links = near ? 26 : 16;
  taper(0, 0.571, 0, 0.262, 0.169, 0.213, 0.137, 0.349, color, links, 8);
  taper(0, 0.907, 0, 0.213, 0.137, 0.327, 0.182, 0.404, color, links, 8);
  taper(0, 1.309, 0, 0.327, 0.182, 0.128, 0.106, 0.091, color, 16, 8);
  taper(0, 0.898, 0, 0.226, 0.155, 0.235, 0.159, 0.079, 0x523224, 17, 8);
  block(0, 0.905, 0.149, 0.106, 0.062, 0.025, brass, 16);
  for (const s of [-1, 1]) {
    link([s * 0.262, 1.226, 0], [s * 0.369, 0.901, 0], 0.129, 0.105, color, links, 8);
    if (near) {
      link([s * 0.361, 0.921, 0], [s * 0.376, 0.878, 0], 0.112, 0.112, brass, 16, 8);
      taper(s * 0.283, 1.173, 0, 0.137, 0.148, 0.086, 0.093, 0.132, tint(color, 0.7), 16, 8, -s * 0.024);
      taper(s * 0.283, 1.163, 0, 0.142, 0.152, 0.14, 0.15, 0.022, brass, 16, 8);
    }
  }
  if (near) {
    taper(0, 1.386, 0, 0.165, 0.122, 0.152, 0.106, 0.062, brass, 16, 8);
    taper(0, 0.561, 0, 0.264, 0.17, 0.262, 0.169, 0.043, brass, 16, 8);
    for (let i = 0; i < 5; i++) {
      const y = 0.994 + i * 0.059;
      block(0, y, 0.141 + i * 0.007, 0.024, 0.021, 0.022, brass, 16);
    }
  }
}

const tileKey = (o, offset = 0) => o.x + '/' + o.z + '/' + (Math.round(o.y * 7) - offset);

// Only paired props need spatial lookups. Build once per streamed region,
// independent of static order or how many loose tools players dropped.
export function workshopIndex(objects) {
  const index = new Map();
  for (const o of objects) {
    const id = o.id;
    if (!isAnvil(id) && id !== 0xc39 && id !== 0xc3a && !large(id) && id !== 0x974 && id !== 0x975) continue;
    const key = tileKey(o);
    const entry = index.get(key) ?? {};
    if (id === 0xc39 || id === 0xc3a) entry.board = id;
    else if (id === 0x974 || id === 0x975) entry.cauldron = true;
    else if (large(id)) entry.hearth = true;
    else entry.anvil = true;
    index.set(key, entry);
  }
  return index;
}

export function drawWorkshop(g, o, near = true, index) {
  const { x, y, z, id, color } = o;
  const at = (yaw = 0, lift = 0) => rig(g, x, y + lift, z, yaw);
  if (id === 0x970 && index?.get(tileKey(o, 8))?.cauldron) {
    const r = at(0, 0.739 - 8 / 7);
    r.taper(0, 0, 0, 0.281, 0.281, 0.279, 0.279, 0.009, 0x985922, 15, 12);
    for (let i = 0; i < 6; i++)
      r.oval(
        Math.sin(i * 2.39) * 0.174,
        0.008,
        Math.cos(i * 2.39) * 0.164,
        0.036,
        0.026,
        0.041,
        i % 2 ? 0xee9c33 : 0x9ea143,
        15,
        5,
      );
    return true;
  }
  // The Britain kitchen reuses the same firebox as the large smithy. Rods
  // and roasts drawn on different map layers need support above the coals.
  if ([0x9b7, 0x9f2, 0xdf0, 0x1044].includes(id)) {
    const level = [3, 4, 5, 6, 7, 9, 12].find((h) => index?.get(tileKey(o, h))?.hearth);
    if (level) {
      const { link, oval, block } = at(0, -level / 7);
      if (id === 0xdf0) {
        const depth = level % 2 ? 0.18 : -0.14;
        link([-0.46, 0.91, depth], [0.46, 0.91, depth], 0.024, 0.024, iron, 16);
      } else {
        const height = level / 7;
        for (const s of [-1, 1]) {
          block(s * 0.391, 0.683, 0, 0.052, height - 0.623, 0.068, iron, 16);
          block(s * 0.391, height - 0.06, 0, 0.067, 0.052, 0.494, iron, 16);
        }
        for (const t of [-0.187, -0.062, 0.062, 0.187])
          block(0, height - 0.032, t, 0.94, 0.036, 0.034, iron, 16);
        if (id === 0x9b7) {
          oval(0, height + 0.111, 0, 0.226, 0.141, 0.184, 0xb0682c, 15, 8);
          for (const s of [-1, 1])
            link(
              [0.08, height + 0.129, s * 0.12],
              [0.288, height + 0.168, s * 0.161],
              0.083,
              0.028,
              0xcd864b,
              15,
            );
        } else
          for (const t of [-0.19, -0.061, 0.077, 0.19])
            link([t, height + 0.043, -0.195], [t, height + 0.05, 0.18], 0.067, 0.056, 0x97442b, 15);
      }
      return true;
    }
  }
  if (id === 0x9c0 && index?.get(tileKey({ ...o, z: o.z - 1 }, 15))?.hearth) {
    const { link, block } = at();
    block(0, 0.468, 0, 0.44, 0.036, 0.057, iron, 16);
    for (const s of [-1, 1]) {
      link([s * 0.179, 0.47, 0], [s * 0.179, 0.761, 0], 0.014, 0.014, iron, 16);
      link([s * 0.096, 0.47, 0], [s * 0.096, 0.273, 0], 0.009, 0.009, steel, 16);
      link([s * 0.096, 0.289, 0], [s * 0.063, 0, 0], 0.052, 0.049, 0xb14a30, 15, 7);
    }
    return true;
  }
  if (isAnvil(id)) {
    const across = id === 0xfaf || id === 0x2dd5 || id === 0xa102 || id >= 0xa109;
    anvil(at(across ? east : 0), near, id === 0x2dd5 || id === 0x2dd6);
  } else if (smithy(id)) forge(at(), near, true, false);
  else if (large(id)) {
    const direction = Math.floor((id - 0x197a) / 12);
    const part = component(id);
    const facing = direction === 1 || direction === 2 ? east : 0;
    if (part === 0)
      bellows(at(facing + (direction === 1 || direction === 3 ? Math.PI : 0)), near, (id - 0x197a) % 4);
    else forge(at(facing), near, false, part === 2);
  } else if (
    id === 0xfb4 ||
    id === 0xfb5 ||
    id === 0x13e3 ||
    id === 0x13e4 ||
    id === 0x102a ||
    id === 0x102b
  ) {
    hammer(
      at(id === 0x13e3 || id === 0xfb4 || id === 0x102a ? -0.371 : east - 0.371),
      near,
      id === 0xfb4 || id === 0xfb5,
      color,
    );
  } else if (id === 0xfbb || id === 0xfbc) {
    // At Britain the tongs are at z=3 on a five-unit anvil. Only raise
    // them on a matching support below, never the source item or hitbox.
    let lift = 0;
    for (let h = 0; h < 5; h++) {
      if (index?.get(tileKey(o, h))?.anvil) {
        lift = (5 - h) / 7;
        break;
      }
    }
    tongs(at(id === 0xfbb ? -0.245 : east - 0.245, lift));
  } else if (id === 0xfb7 || id === 0xfb8) {
    const r = at(id === 0xfb7 ? east : 0);
    r.taper(0, 0, 0.037, 0.331, 0.049, 0.306, 0.042, 0.063, color ?? 0xff9135, coals, 4);
    r.block(0.209, 0, 0.037, 0.171, 0.071, 0.104, iron, 16);
  } else if (id === 0x1876) {
    const r = at();
    if (near) {
      const coil = (i) => [0.131 * Math.cos(i * 0.698), 0.019 + 0.004 * i, 0.131 * Math.sin(i * 0.698)];
      for (let i = 0; i < 27; i++) r.link(coil(i), coil(i + 1), 0.019, 0.019, steel, 16, 4);
    } else r.taper(0, 0, 0, 0.161, 0.161, 0.149, 0.149, 0.118, steel, 16, 8);
  } else if (id >= 0x1be3 && id <= 0x1bfa) ingots(at((id - 0x1be3) % 6 >= 3 ? east : 0), id, color, near);
  else if (id >= 0x19b7 && id <= 0x19ba) ore(at(), id, color, near);
  else if (
    id === 0x1a82 ||
    id === 0x1a83 ||
    id === 0x1a86 ||
    id === 0x1a87 ||
    id === 0x1a88 ||
    id === 0x1a8b
  ) {
    const center = id < 0x1a87 ? 0x1a83 : 0x1a88;
    cart(at(id < 0x1a87 ? -east : 0), near, center - id);
  } else if (id === 0xc39 || id === 0xc3a) {
    rack(at(id === 0xc39 ? 0 : east));
  } else if (id === 0x13e7 || id === 0x13e8) {
    const board = index?.get(tileKey(o))?.board;
    if (!board) return false;
    mail(mailRig(g, x, y, z, board === 0xc39 ? 0 : east), near, color ?? steel);
  } else return drawTrade(g, o, near);
  return true;
}
