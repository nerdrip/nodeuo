// Original frontal clothing and armour on the common four-times paperdoll canvas.
// The two body silhouettes are shared by all three races.
import { canvas, clip, half, piece, resize, sheet, stamp } from './originals-wardrobe-sheets.mjs';

// Each sheet is read in row order. The first three fields are equipment layer,
// animation and the name of the world rig. Measurements in the fourth field
// are source pixels from the centre to the waist seam on cuirasses and robes,
// or to the centre of a long sleeve at the forearm on shirts.
const sheets = {
  cuirass: [
    [13, 538, 'plate', 55], [13, 548, 'plate', 64], [13, 521, 'leather', 67], [13, 554, 'plate', 64],
    [13, 680, 'plate', 63], [13, 675, 'plate', 66], [13, 695, 'plate', 71], [13, 457, 'leather', 72],
    [13, 458, 'leather', 71], [13, 459, 'plate', 74], [13, 426, 'leather', 67], [13, 571, 'tunic', 70],
    [13, 871, 'plate', 68], [13, 942, 'plate', 64], [13, 948, 'plate', 57], [13, 968, 'leather', 68],
  ],
  ancient: [
    [13, 602, 'plate', 73], [13, 601, 'plate', 65], [13, 587, 'leather', 68], [13, 588, 'leather', 69],
    [13, 593, 'plate', 65], [13, 594, 'plate', 63], [13, 656, 'leather', 69], [13, 657, 'leather', 74],
    [13, 542, 'leather', 72], [13, 1581, 'plate', 63], [13, 1588, 'plate', 64], [13, 1676, 'plate', 71],
    [13, 978, 'leather', 66], [13, 997, 'leather', 67], [13, 1559, 'leather', 68], [13, 1560, 'leather', 68],
  ],
  harness: [
    [13, 921, 'leather', 61], [13, 922, 'plate', 55], [13, 923, 'leather', 60], [13, 924, 'leather', 61],
    [13, 925, 'leather', 56], [13, 977, 'leather', 57], [13, 1295, 'leather', 61], [13, 1296, 'leather', 54],
    [13, 1303, 'leather', 70], [13, 1304, 'leather', 71], [13, 527, 'plate', 57], [5, 921, 'leather', 63],
    [5, 922, 'leather', 59], [5, 684, 'leather', 68], [5, 685, 'leather', 60], [5, 686, 'leather', 66],
  ],
  shirts: [
    [5, 911, 'shirt', 93], [5, 733, 'shirt', 106], [5, 734, 'shirt', 100], [5, 735, 'shirt'],
    [5, 736, 'shirt', 103], [5, 691, 'shirt', 103], [5, 907, 'shirt', 97], [5, 908, 'blouse', 96],
    [5, 914, 'shirt', 102], [5, 915, 'blouse', 101], [5, 1413, 'shirt', 103], [17, 486, 'tunic', 102],
    [17, 909, 'tunic'], [17, 912, 'tabard'], [17, 910, 'tabard'], [17, 568, 'coat', 72],
  ],
  regalia: [
    [17, 490, 'upperSash'], [17, 1065, 'upperSash'], [17, 1066, 'upperSash'], [17, 1533, 'upperSash'],
    [17, 1534, 'upperSash'], [17, 1535, 'upperSash'], [17, 1536, 'upperSash'], [22, 1259, 'epaulet'],
    [22, 1257, 'epaulet'], [22, 1506, 'epaulet'], [5, 913, 'tunic', 59], [17, 913, 'tunic'],
    [22, 990, 'coat'], [22, 991, 'coat'], [22, 994, 'coat'], [22, 1522, 'tabard'],
  ],
  gowns: [
    [22, 447, 'shortDress'], [22, 1278, 'dress', 25], [22, 1284, 'dress', 24], [22, 1411, 'dress', 25],
    [22, 559, 'dress', 28], [22, -2, 'dress', 28], [22, 558, 'robe', 28], [22, -1, 'robe', 28],
    [22, 553, 'shortDress'], [22, 690, 'robe', 27], [22, 517, 'coat', 29], [22, 341, 'dress', 25],
    [22, 1673, 'dress', 25], [22, 1674, 'dress', 24], [22, 1671, 'robe', 26], [22, 1672, 'robe', 28],
  ],
  robes: [
    [22, 469, 'robe', 30], [22, 970, 'robe', 30], [22, 731, 'robe', 30], [22, 732, 'robe', 30],
    [22, 987, 'robe', 31], [22, 761, 'robe', 28], [22, 898, 'robe', 26], [22, 899, 'robe', 25],
    [22, 342, 'robe', 26], [22, 1249, 'robe', 32], [22, 1261, 'robe', 31], [22, 1435, 'robe', 31],
    [22, 1437, 'robe', 30], [22, 1439, 'robe', 29], [22, 1443, 'robe', 30], [22, 1445, 'robe', 29],
  ],
  original: [[5, 434, 'shirt', 77], [5, 435, 'blouse', 84], [22, 448, 'dress', 32]],
};

const styles = new Map();
for (const [file, entries] of Object.entries(sheets)) {
  entries.forEach(([layer, anim, base, measure], index) => {
    styles.set(layer + '/' + anim, { file, index, base, measure });
  });
}

async function sprite({ file, index, base }) {
  if (file === 'original') return piece(base);
  const x = [0, 313, 627, 940, 1254];
  const y = file === 'shirts' ? [0, 313, 627, 936, 1254] : x;
  const col = index % 4, row = Math.floor(index / 4);
  const source = clip(await sheet('tailor-' + file), [x[col], y[row], x[col + 1], y[row + 1]], 88);
  return matchSet(source, sheets[file][index][1]);
}

const center = 365;

// Match the plate, elven leather, stone and gargoyle tunics to the
// gauntlets and greaves. Preserve the ink, gold ornaments and original alpha.
function matchSet(src, anim) {
  if (![871, 978, 602, 656, 657].includes(anim)) return src;
  const p = src.data;
  const clamp = x => Math.max(0, Math.min(1, x));
  const color = x => Math.round(Math.min(255, x));
  for (let i = 0; i < p.length; i += 4) {
    if (!p[i + 3]) continue;
    const r = p[i], g = p[i + 1], b = p[i + 2];
    if (anim === 656 || anim === 657) {
      const wine = anim === 656;
      const t = clamp((wine ? g - r : b - g) / 16);
      p[i] = color((1 - t) * r + t * b * (wine ? 1.53 : 0.63));
      p[i + 1] = color((1 - t) * g + t * b * (wine ? 0.59 : 1.18));
      p[i + 2] = color((1 - t) * b + t * b * (wine ? 0.65 : 1.07));
      continue;
    }
    if (anim === 602) {
      p[i + 1] = color(g * (1 - 0.26 * clamp((r - g - 25) / 80)));
      continue;
    }
    const silver = anim === 871;
    const t = clamp((g - r + (silver ? 17 : 5)) / 16);
    const gold = (silver ? 0.2 : 0.08) * clamp((r - 55) / 75);
    p[i] = color(r * (1 - t) * (1 + gold) + t * g * (silver ? 1.42 : 0.64));
    p[i + 1] = color(g * (1 - t) * (1 + gold) + t * g * (silver ? 1.39 : 0.91));
    p[i + 2] = color(b * (1 - t) + t * g * (silver ? 1.43 : 1.42));
  }
  return src;
}

// Line up the collar, armpits, belt, cuffs and hem independently. Stops are
// [portrait row, fraction of sprite height, horizontal scale, sleeve inset].
// Remap at working resolution before the final antialiased reduction to 1x.
async function fitted(source, stops) {
  const src = await resize(source, source.width * 2, source.height * 2);
  const width = 560, top = stops[0][0];
  const out = canvas(width, stops.at(-1)[0] - top);
  const from = new Uint32Array(src.data.buffer, src.data.byteOffset, src.width * src.height);
  const to = new Uint32Array(out.data.buffer, out.data.byteOffset, width * out.height);
  for (let y = top, k = 1; y < top + out.height; y++) {
    while (y >= stops[k][0]) k++;
    const [a, u, s, p = 0] = stops[k - 1], [b, v, t, q = 0] = stops[k];
    const f = (y + 0.5 - a) / (b - a);
    const row = Math.floor(src.height * (u + f * (v - u)));
    const scale = s + f * (t - s), inset = p + f * (q - p);
    for (let x = 0; x < width; x++) {
      const dx = x - width / 2 + 0.5;
      const arm = Math.sign(dx) * Math.max(0, Math.min(1, (Math.abs(dx) - 53) / 37));
      const sx = Math.floor(src.width / 2 + 2 * (dx + arm * inset) / scale);
      if (sx >= 0 && sx < src.width) to[(y - top) * width + x] = from[row * src.width + sx];
    }
  }
  return out;
}

// The base wears a linen underlayer. Raise the shoulder outside the collar
// just enough to follow its slope. The asymmetric pelts have a shifted axis.
function shoulders(part, top, axis, female) {
  const { width, data } = part;
  const pixels = new Uint32Array(data.buffer, data.byteOffset, width * part.height);
  const reach = female ? 53 : 64;
  for (const sign of [-1, 1]) {
    let lift = 0;
    for (let d = 33; d <= reach; d++) {
      let y = 0;
      const x = axis + sign * d;
      while (y < 44 && data[4 * (y * width + x) + 3] < 128) y++;
      const line = female ? 275 + 0.39 * d : 262 + 0.46 * d;
      lift = Math.max(lift, top + y - line);
    }
    lift = Math.min(24, lift);
    if (lift < 1) continue;
    for (let d = 22; d < 145; d++) {
      const x = axis + sign * d;
      const amplitude = lift * Math.min(1, (d - 22) / 17, (145 - d) / (145 - reach));
      for (let y = 0; y < 102; y++) {
        const shift = Math.round(amplitude * Math.min(1, y / 12, (102 - y) / 65));
        pixels[y * width + x] = pixels[(y + shift) * width + x];
      }
    }
  }
}

// A long sleeve and the bodice separate below the armpit. Preserve the
// transparent space between them where the body has the same opening.
// Stretch only the last few pixels of each seam to meet the silhouette.
function armholes(part, top, anatomy, female, end) {
  const { width, data } = part;
  const pixels = new Uint32Array(data.buffer, data.byteOffset, width * part.height);
  for (let y = 346; y < end; y++) for (const side of [-1, 1]) {
    const row = (y - top) * width + width / 2;
    const visible = d => data[4 * (row + side * d) + 3] >= 100;
    const body = d => anatomy.data[4 * (y * anatomy.width + center + side * d) + 3] >= 100;
    const limit = female ? 95 : 116;
    let left = 35, right;
    while (left < limit && visible(left)) left++;
    if (left === limit) continue;
    right = left;
    while (right < limit && !visible(right)) right++;
    if (right === limit || right - left < 2) continue;
    const middle = Math.floor((left + right) / 2);
    let seam = left, sleeve = right;
    while (seam < middle && body(seam)) seam++;
    while (sleeve > middle && body(sleeve - 1)) sleeve--;
    while (seam < sleeve && body(seam)) seam++;
    while (sleeve > seam && body(sleeve - 1)) sleeve--;
    for (let d = seam - 1; d >= left - 12; d--) {
      const origin = left - 1 - Math.floor((seam - 1 - d) * 12 / (12 + seam - left));
      pixels[row + side * d] = pixels[row + side * origin];
    }
    for (let d = sleeve; d < right + 12; d++) {
      const origin = right + Math.floor((d - sleeve) * 12 / (12 + right - sleeve));
      pixels[row + side * d] = pixels[row + side * origin];
    }
  }
}

function cuirass(female, waist, anim) {
  const top = anim === 538 ? 279 : 272;
  const tall = anim === 568;
  return [
    [top, 0, female ? 0.88 : 1.03],
    [310, 0.18, female ? 0.93 : 1.1],
    [360, 0.35, female ? 0.88 : 1.04],
    [400, 0.48, (female ? 62 : 75) / (waist + 7)],
    [436, 0.60, (female ? 55 : 67) / waist],
    [480, 0.76, (female ? 74 : 79) / (waist + 12)],
    [tall ? 670 : 545, 1, female ? 1.03 : 1.1],
  ];
}

// Separate the front seam from the elbow. Sleeves may be much wider than
// the torso, even on a closely fitted tunic. Offsets are measured in the
// portrait, so preserving the placket does not pull the cuff out of place.
function shirt(female, arm, base, anim) {
  const short = !arm;
  const adjust = anim === 434 || anim === 435 ? 1.25 : 1;
  const hem = base === 'tabard' ? 624 : short ? 565 : 539;
  const cuff = (arm || 100) * adjust;
  const end = female ? 102 : 119;
  const shoulders = [
    [275, 0, adjust * (female ? 0.96 : 1.13)],
    [309, 0.16, adjust * (female ? 1.09 : 1.34)],
    [369, 0.36, adjust * (female ? 1.06 : 1.33), 6],
    [410, 0.51, adjust * (female ? 1.05 : 1.32), 9],
  ];
  if (anim === 912) return [
    ...shoulders, [458, 0.61, female ? 1.18 : 1.39],
    [519, 0.76, female ? 1.11 : 1.24], [654, 1, female ? 1.11 : 1.21],
  ];
  if (anim === 915) return [
    ...shoulders, [439, 0.60, female ? 1.28 : 1.58, 24],
    [463, 0.66, female ? 1.48 : 1.68, 34],
    [508, 0.82, female ? 1.52 : 1.61, 43],
    [565, 1, female ? 1.16 : 1.27, 10],
  ];
  const narrow = [691, 908, 486].includes(anim);
  const waist = female ? (anim === 914 ? 1.22 : 1.08) : 1.34;
  return [
    ...shoulders,
    [441, 0.64, adjust * waist, narrow ? 18 : 11],
    [482, anim === 913 ? 0.74 : 0.81, adjust * (female ? 1.22 : 1.34), short ? 0 : cuff * (female ? 1.22 : 1.34) - end + (narrow ? 3 : 0)],
    [hem, 1, adjust * (female ? 1.17 : 1.25), short ? 0 : cuff * (female ? 1.17 : 1.25) - end],
  ];
}

function robe(female, waist, base, anim) {
  const s = (male, woman) => female ? woman : male;
  if (anim === 448) return [
    [275, 0, s(1.86, 1.5)], [326, 0.12, s(2.1, 1.77)],
    [374, 0.20, s(2.78, 2.26), s(35, 32)],
    [414, 0.27, s(2.56, 2.0), s(50, 37)],
    [462, 0.34, s(2.02, 1.78), 22],
    [526, 0.47, s(1.56, 1.36)], [665, 0.69, s(1.58, 1.48)], [852, 1, s(1.68, 1.54)],
  ];
  if (anim === 553) return [
    [275, 0, s(1.98, 1.76)], [312, 0.13, s(2.29, 1.82)],
    [363, 0.24, s(2.34, 1.89), 8], [406, 0.32, s(2.36, 1.84), 18],
    [458, 0.43, s(1.97, 1.64), 8], [522, 0.565, s(1.81, 1.55)],
    [600, 0.70, s(1.94, 1.72)], [725, 1, s(2, 1.78)],
  ];
  if (anim === 994) return [
    [273, 0, s(1.5, 1.22)], [315, 0.16, s(1.61, 1.32)],
    [370, 0.32, s(1.62, 1.32), 15], [422, 0.45, s(1.6, 1.25), 22],
    [482, 0.61, s(1.37, 1.18), 9], [535, 0.74, s(1.23, 1.08)],
    [630, 0.87, s(1.39, 1.31)], [728, 1, s(1.5, 1.38)],
  ];
  const short = base === 'shortDress';
  const coat = anim === 990 || anim === 991;
  const tabard = base === 'tabard';
  const normal = !short && !coat && !tabard;
  const ratio = waist ? 28 / waist : 1;
  const scale = coat ? 0.72 : tabard ? 0.61 : short ? 0.93 : 1;
  const hem = tabard ? 695 : short ? 720 : coat ? 770 : 853;
  const slim = [1278, 1674].includes(anim);
  const lace = anim === 1284 || anim === 1411;
  const elbow = slim ? 24 : lace ? 16 : short ? 17 : 0;
  const obi = anim === 559 || anim === -2;
  const body = obi ? s(2.55, 1.99) : slim || lace ? s(2.83, 2.29) : short ? s(2.67, 2.06) : s(2.3, 1.93);
  const fur = anim === 1435;
  return [
    [274, 0, s(2.03, 1.75) * scale],
    [312, normal ? 0.09 : 0.16, (obi ? s(2.57, 1.97) : s(2.32, 1.93)) * scale],
    [375, obi ? 0.145 : normal ? 0.19 : 0.26, body * scale, elbow * 0.6],
    [408, obi ? 0.205 : normal ? 0.25 : 0.33, (slim ? s(2.96, 2.36) : body) * scale, elbow],
    [434, obi ? 0.257 : normal ? 0.30 : 0.39, s(2.35, 1.95) * scale * ratio, elbow],
    [484, obi ? 0.37 : normal ? 0.39 : 0.51, s(2.28, 2.16) * scale, slim ? 10 : 0],
    [536, normal ? (fur ? 0.56 : 0.48) : 0.60, s(2.18, 2) * scale, fur ? 20 : 0],
    [623, normal ? (fur ? 0.68 : 0.62) : 0.75, s(2.1, 1.9) * scale],
    [hem, 1, s(2.04, 1.9) * scale],
  ];
}

// The front rim is visible while the hollow interior is behind the neck.
// Positive depths in the source registration describe rounded gorgets,
// negative depths describe the tapered V of a robe or an open shirt.
const openings = {
  cuirass: [17, 20, 20, 17, 18, 19, 20, 21, 21, 17, 15, -36, 17, 18, 19, 20],
  ancient: [17, 17, 19, 18, 16, 16, 16, 16, 16, 17, 17, 14, 15, 15, -32, 14],
  harness: [14, 11, 12, 12, 13, 14, 13, 13, 16, 20, 12, 14, 13, 13, 15, 12],
  shirts: [-45, -41, -38, -27, 11, -30, -30, 12, 14, 18, 14, 12, -30, 12, 10, 13],
  gowns: [0, 0, 0, 0, -22, -19, -20, -20, -21, -28, -27, 14, 14, 13, -25, -24],
  robes: [-34, -34, -34, -32, -31, -32, -30, -32, 17, -31, -32, -26, -27, -29, -26, -26],
  original: [-42, -46, 0],
};

async function paint(target, female, anatomy, style, anim, src) {
  const { base, file, index, measure } = style;
  if (base === 'epaulet') {
    for (const sign of [-1, 1]) {
      const at = center + sign * (female ? 73 : 91);
      const side = await resize(half(src, sign > 0), female ? 83 : 98);
      stamp(target, side, at - Math.floor(side.width / 2), 275);
    }
    return;
  }
  if (base === 'upperSash') {
    const width = female ? 164 : 193;
    const cloth = await resize(src, width, female ? 259 : 276);
    stamp(target, cloth, center - Math.floor(width / 2), 276);
    return;
  }
  const gown = file === 'robes' || file === 'gowns' || base === 'dress' || anim === 1522
    || [990, 991, 994].includes(anim);
  const sleeved = (file === 'shirts' && anim !== 568) || base === 'shirt' || base === 'blouse'
    || (anim === 913 && !measure);
  const stops = gown ? robe(female, measure, base, anim)
    : sleeved ? shirt(female, measure, base, anim)
      : cuirass(female, measure, anim);
  const part = await fitted(src, stops);
  const top = stops[0][0];
  const depth = openings[file]?.[index] ?? 12;
  const wrist = female ? 101 : 119;
  const shift = anim === 1295 ? 18 : anim === 968 ? -13 : 0;
  if (anim !== 447 && anim !== 448) shoulders(part, top, part.width / 2 - shift, female);
  if (gown || sleeved) {
    const end = anim === 1284 ? 464 : sleeved && !measure ? 390 : 498;
    armholes(part, top, anatomy, female, end);
  }
  stamp(target, part, center + shift - part.width / 2, top, (x, y) => {
    const dx = Math.abs(x - center);
    const opening = depth < 0 ? -depth - dx * 1.15 : depth - 0.013 * dx * dx;
    if (y < top + opening && dx < (female ? 18 : 23)) return false;
    const cuff = anim === 994 ? 513 : 536 + (gown ? 0.70 * (wrist - dx) : 0);
    if (y < Math.max(513, cuff) || y > (female ? 601 : 609) || dx <= (female ? 78 : 89)) return true;
    return anatomy.data[(y * anatomy.width + x) * 4 + 3] <= 120;
  });
}

export function tailor(layer, anim) {
  const style = styles.get(layer + '/' + anim);
  if (!style) return undefined;
  let front;
  const source = () => front ??= sprite(style);
  return {
    base: style.base,
    sprite: source,
    paint: async (target, female, anatomy) => paint(target, female, anatomy, style, anim, await source()),
    coversShirt: layer === 22 ? style.base !== 'epaulet' && anim !== 1522
      : layer === 17 && style.base !== 'upperSash' && anim !== 568,
  };
}
