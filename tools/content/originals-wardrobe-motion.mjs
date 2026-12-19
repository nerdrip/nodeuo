// One pose sequence per protocol action. Equipment is sampled on the same
// clock even when the server overrides the number of frames in an action.
import assert from 'node:assert/strict';
import { inclination } from './originals-wardrobe-gestures.mjs';
import { canvas, clip, piece, resize, sheet, stamp } from './originals-wardrobe-sheets.mjs';

const strides = [1,1,2,2,3,3,4,4], run = [1,20,21,3,22,23];
export const cycles = {
  0: strides, 1: strides, 2: run, 3: run, 4: [0],
  5: [0,1,27,27,1,0], 6: [0,3,26,26,3,0], 7: [10], 8: [5],
  9: [10,11,11,7,12,12,10], 10: [10,13,7,7,13,10], 11: [10,11,12,12,10],
  12: [10,11,6,6,11,12,12,10], 13: [10,13,11,7,12,10], 14: [10,5,7,7,5,10],
  15: [1,2,3,4], 16: [10,27,27,28,28,7,10], 17: [10,27,6,8,8,27,10],
  18: [10,13,14,14,14,13,10], 19: [10,27,14,14,28,27,10], 20: [10,29,29,13,10],
  21: [10,29,30,31,32,32], 22: [10,29,33,33,34,34],
  23: Array(10).fill(15), 24: Array(5).fill(16), 25: [15],
  26: [15,17,17,18,18,19,15], 27: [15,16,18,18,18,16,15],
  28: [15,16,18,18,16,15], 29: [15,17,18,19,15],
  30: [10,5,13,13,5,10], 31: [10,13,7,28,7,13,10],
  32: [0,27,25,25,25,27,0], 33: [0,5,26,26,26,5,0], 34: [0,27,5,27,5,0], 255: [9],
};

// Semantic flight groups are local to Originals. A folded and an open
// wing use the same extremities, so clothing follows each elevation.
export const flight = {
  62: [36,24,35,24,36,37], 63: [36,35,24,37], 64: [24,35,24,36,37,36], 65: [24,5,10,5,24,36],
  66: [24,11,6,7,12,36,24], 67: [24,13,14,14,14,13,24], 68: [24,27,14,14,28,27,24],
  69: [24,27,27,28,28,7,24], 70: [24,27,6,8,8,27,24], 71: [24,29,29,36,24],
  72: [35,24,36,37,0], 75: [0,37,36,35,24], 76: [24,5,13,5,24],
};
export function lift(group, phase, facing) {
  if (group === 72) return [21,15,9,3,0][phase];
  if (group === 75) return [0,4,13,19,21][phase];
  if (flight[group]) return 18 + [0,3,4,2,0,-1,0][phase];
  if (group === 2 || group === 3) return [0,1,4,5,4][facing] * [0,1,0,0,1,0][phase];
  return 0;
}
export const dirs = [0,1,2,3,4];
export const facings = fn => Object.fromEntries(dirs.map(d => [d,fn(d)]));
export const mounted = g => g >= 23 && g <= 29;
const combat = g => g >= 9 && g <= 20;
const round = v => Math.round(v * 100) / 100;

// Use the wildcard to share unanimated tracks. Collapse repeated crops
// without shifting any phase boundaries.
export function track(select, frame) {
  const clips = { '*': facings(d => [frame(d, 0, 4, 0)]) };
  for (const [key, poses] of Object.entries({ ...cycles, ...flight })) {
    const group = +key;
    if (!select(group, poses)) continue;
    clips[key] = facings(d => {
      const rows = poses.map((n, k) => frame(d, n, group, k));
      const first = JSON.stringify(rows[0]);
      return rows.every(row => JSON.stringify(row) === first) ? rows.slice(0, 1) : rows;
    });
  }
  return clips;
}

// Grip in the unscaled illustration, as fractions of the trimmed rectangle.
export const grip = {
  book: [27,31,0.085,0.480], shield: [48,51,0.504,0.498], sword: [24,81,0.5,0.158],
  dagger: [17,47,0.5,0.158], hammer: [36,78,0.507,0.751], axe: [36,83,0.689,0.756],
  poleaxe: [38,147,0.657,0.72], spear: [15,138,0.512,0.787], staff: [22,139,0.507,0.600], bow: [22,102,0.287,0.505],
  torch: [24,79,0.453,0.741],
};

const arc = {
  9: [-32,18,2,-79,-123,-144,-32], 10: [-32,-8,-83,-92,-28,-32],
  11: [-32,4,-94,-116,-32], 12: [-32,12,37,18,-23,-113,-139,-32],
  13: [-32,15,28,-80,-117,-32], 14: [-32,-60,-85,-92,-70,-32],
  26: [-25,29,3,-57,-88,-128,-25], 29: [-25,16,-59,-107,-25],
};

function tip(d, n, group, k, name) {
  const blade = name === 'sword' || name === 'dagger';
  const back = d === 4;
  if (group === 66) group = 9;
  let angle = arc[group]?.[k];
  if (angle == null) {
    if (mounted(group)) angle = -25 + (group === 25 ? 0 : [0,-3,-5,-1,2][k % 5]);
    else if (group === 7 || group === 8 || combat(group)) angle = n === 6 ? 6 : -32;
    else angle = (blade ? -163 : -13) + [0,-3,1,4,0][n % 5];
  }
  if (n >= 20 && n <= 23) angle = [-48,-29,-41,-21][n-20];
  if (n === 27 || n === 28) angle = d === 0 ? -54 : -35;
  if (n === 29) angle = -115;
  if (n === 30 || n === 31 || n === 33) angle = -65;
  if (n === 32 || n === 34) angle = [75,52,75,97,-85][d] * (n === 32 ? 1 : -1);
  // The sword must pass outside the cheek. Project the near-horizontal
  // segment of a thrust down the view axis in frontal and rear views.
  if (d === 0 && angle > 0) angle = Math.min(12, angle);
  // On the cross-body parry the wrist is on the other side of the
  // face. Direct the tip outwards, allowing room for the broad axe head.
  if (n === 13 && d <= 1) angle = name === 'axe' ? 31 : 16;
  if (n === 6 && d === 1) angle = 6;
  if (d === 3 && (n === 10 || n === 15)) angle = -angle;
  if (back) angle = -angle;
  const extension = Math.sin(angle * Math.PI / 180) ** 2;
  const sy = round(1 - [0.54,0.16,0,0.16,0.54][d] * extension);
  return { turn: ((angle + (blade ? 180 : 0) + 540) % 360) - 180, sy };
}

// The polearm shares the axe blade and spear fittings, but has the grip
// and reach of a long shaft. Compose it once in the shared gear texture.
async function polearm(w,h) {
  const pole = canvas(w,h);
  const shaft = await resize(await piece('spear'), 15,h);
  const blade = await resize(await piece('axe'), 36,83);
  stamp(pole,shaft,17,0);
  stamp(pole,blade,0,14, (x,y) => y < 59);
  return pole;
}

export async function held(pack, name, off) {
  const [w,h,dx,dy] = grip[name];
  const image = name === 'poleaxe' ? await polearm(w,h) : await resize(await piece(name), w, h);
  const cx = Math.round(w * dx), cy = Math.round(h * dy);
  const shield = name === 'shield', bow = name === 'bow', book = name === 'book';
  const utility = book || name === 'torch';
  const attach = shield || (off && utility) ? 'left' : bow ? 'bow' : 'right';
  // A far-side hand can disappear behind the body. Keep its haft intact.
  const solid = pack.place(image, cx, cy);
  if (!shield) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (Math.hypot((x + 0.5 - cx) / 4.5, (y + 0.5 - cy) / (name === 'dagger' ? 2.5 : 3.5)) <= 1)
      image.data[(y * w + x) * 4 + 3] = 0;
  }
  const open = shield ? solid : pack.place(image, cx, cy);
  const clips = track((g, poses) => poses.some(n => n !== 0), (d,n,g,k) => {
    const ride = mounted(g);
    const sway = [0,2,4,1,-2][k % 5];
    if (shield) {
      if (n === 32 || n === 34) return { ...solid, turn: 22, sx: 0.94, sy: 0.55, z: -6 };
      const high = [10,11,13,14].includes(n);
      const turn = [9,4,-9,-11,-8][d] + (high ? -7 : ride ? sway : 0);
      return { ...solid, cy: high ? 15 : cy, turn, sx: [1,0.91,0.69,0.83,0.94][d],
        z: d === 4 ? -5 : d === 3 ? 10 : 18 };
    }
    const far = d === 4 || (d === 2 || d === 3) && attach === 'right';
    const frame = far ? solid : open;
    if (bow) {
      const drawn = n === 14 || n === 18;
      let turn = drawn ? (g === 19 || g === 28 || g === 68 ? -65 : -4 + k) : -19 + sway;
      if (n === 17 && d <= 1) turn = 6;
      if (d === 2 && (n === 9 || n === 5)) turn = -37;
      if (d <= 1 && (n === 5 || n === 10)) turn = -9;
      return { ...frame, turn, sx: d === 0 || d === 4 ? 0.78 : 1, sy: ride ? 0.86 : 1 };
    }
    if (utility) {
      // Present the spine when a raised book would otherwise cover the
      // eyes. Angle the flame away from the head on a forward lean.
      if (book && !off && n === 11 && d <= 1) return { ...frame, turn: -22, sx: 0.57 };
      if (book && !off && n === 14 && d === 0) return { ...frame, turn: 12 };
      let turn = (off ? 1 : -1) * (book ? 11 : 9) + (ride ? sway : 0);
      if (!book) {
        if (d === 1 && (n === 3 || n === 4) || d === 2 && (n === 4 || n === 16)) turn = -9;
        if (d === 2 && (n === 5 || n === 9 || n === 15) || d === 1 && n === 16) turn = 30;
      }
      return { ...frame, turn };
    }
    return { ...frame, ...tip(d,n,g,k,name) };
  });
  return { attach, clips };
}

export async function cloaks(pack) {
  const page = await sheet('mantles');
  const xs = [0,341,659,929,1254,1619], ys = [0,324,637,971];
  const neckX = [[169,433,701,1008,1397],[169,429,698,1003,1392],[158,419,686,994,1381]];
  const neckY = [[25,26,27,28,26],[344,344,346,347,344],[657,657,658,659,657]];
  const frames = [];
  for (const d of dirs) {
    frames[d] = [];
    for (let i = 0; i < 3; i++) {
      const crop = clip(page, [xs[d],ys[i],xs[d + 1],ys[i + 1]], 88);
      const sprite = await resize(crop, undefined, [124,120,110][i]);
      const frame = pack.place(sprite, (neckX[i][d] - crop.left) * sprite.width / crop.width,
        (neckY[i][d] - crop.top) * sprite.height / crop.height);
      assert(sprite.data[(frame.cy * sprite.width + frame.cx) * 4 + 3] >= 128, 'Empty collar ' + [d,i]);
      frames[d].push(frame);
    }
  }
  return track((g, poses) => poses.length > 1 || mounted(g), (d,n,g,k) => {
    if (n >= 30 && n <= 34) {
      const flat = n === 32 || n === 34;
      if (flat) {
        // A collapsed cloak lies along the spine. A profile mantle drawn
        // in perspective would stick up above the fallen character.
        return { ...frames[4][0], turn: inclination(d,n), sy: 0.61, sx: 0.61, z: n === 32 ? 10 : -8 };
      }
      return { ...frames[d][0], turn: inclination(d,n), sy: 0.7, sx: 0.83, z: -8 };
    }
    const ride = mounted(g), fast = g === 24 || g === 2 || g === 3 || g === 62 || g === 63;
    const strike = combat(g) && g !== 15 || ride && g >= 26 || g >= 66 && g <= 71;
    // The hem follows the shoulder with a one-beat delay.
    const lag = strike ? [0,0,1,2,2,1,0,0][k] : fast ? [1,2,2,1,1,2][k]
      : g === 4 || g === 25 ? 0 : [0,1,1,0][k % 4];
    const spread = [0,0.6,1,0.64,0][d];
    const turn = Math.round(-spread * ((ride ? 14 : 0) + lag * 4 + (fast ? 5 : 0) + (flight[g] ? 13 : 0) + (n === 25 ? 18 : 0))
      + (d === 4 || d === 0 ? [0,2,4,1,-2][k % 5] : 0));
    // In a rear view the swing is on the right. Let the cloth fall to
    // the other side instead of obscuring the blade during follow-through.
    if (d === 4 && strike) {
      return { ...frames[d][Math.min(1, lag)], turn: lag * 6, sx: 0.85, sy: ride ? 0.75 : 0.95 };
    }
    return { ...frames[d][lag], turn, sy: ride ? (fast ? 0.82 : 0.75) : 1 };
  });
}
