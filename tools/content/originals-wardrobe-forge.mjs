// Front plates, grouped in reading order on each of the 4 × 4 source sheets.
// The same cut supplies the walking rig and the two portrait registrations.
import { clip, half, piece, resize, sheet, stamp } from './originals-wardrobe-sheets.mjs';

const plates = new Map();
const center = 365;

function register(layer, animation, base, file, cell, edge) {
  let source;
  async function cut() {
    if (!file) return piece(base);
    const sheetImage = await sheet('forge-' + file);
    const x = cell % 4, y = Math.floor(cell / 4);
    const xs = [0, 313, 626, 941, 1254], ys = [0, 313, 627, 940, 1254];
    return clip(sheetImage, [xs[x], ys[y], xs[x + 1], ys[y + 1]], 158);
  }
  const sprite = () => source ??= cut();
  plates.set(layer + ':' + animation, {
    base, sprite,
    async paint(target, female, anatomy) {
      const art = await sprite();
      if (layer === 3 || base === 'gloves' || base === 'sleeves') {
        await pair(target, art, female, base, edge, animation);
      } else {
        await lower(target, art, female, anatomy, base, edge);
      }
      lining(target, anatomy, female, base, edge);
    },
  });
}

// Negative keys distinguish articles without an animation in the source metadata.
// The last coordinate for footwear is the boot opening, for skirts it is the hem.
register(3, 477, 'boots', null, 0, 742);
register(3, 480, 'shoes', null, 0, 830);
register(7, 545, 'gloves');
[
  [476, 625], [762, 625], [482, 770], [941, 706],
  [-1, 836], [569, 802], [-2, 735], [572, 718],
  [875, 748], [1049, 765], [1051, 758], [1502, 762],
  [1498, 765], [716, 810], [1267, 810], [479, 830],
].forEach(([id, top], i) => register(3, id,
  [-1, 569, 479].includes(id) ? 'sandals' : [716, 1267].includes(id) ? 'shoes' : 'boots', 'foot', i, top));
[
  524, 530, 557, 681, 677, 0, 760, 424,
  873, 945, 969, 979, 1556, 1563, 1580, 1679,
].forEach((id, i) => register(7, id, 'gloves', 'hands', i));
[
  544, 523, 550, 528, 556, 679, 1564, 1557,
  872, 947, 975, 989, 1307, 1579, 1677, 1591,
].forEach((id, i) => register(19, id, 'sleeves', 'arms', i));
[
  599, 600, 585, 586, 591, 592, 654, 655,
  676, 0, 695, 473, 474, 478,
].forEach((id, i) => register(19, id, 'sleeves', 'arms-east', i));
register(7, 1590, 'skirt', 'arms-east', 14, 685);
register(7, 596, 'skirt', 'arms-east', 15, 685);
[
  543, 522, 549, 529, 555, 683, 540, 1558,
  874, 946, 976, 995, 1305, 1582, 1678, 1589,
].forEach((id, i) => register(4, id, legCut(id), 'legs', i));
[
  609, 610, 589, 590, 597, 598, 660, 661,
  487, 488, 489, 678, 491, 512, 506, -2,
].forEach((id, i) => register(4, id, legCut(id), 'legs-east', i));
[
  431, 715, -1, 693, 423, 552, 920, 1414,
  430, 927, 1298, 1297,
].forEach((id, i) => register(4, id, legCut(id), 'pants', i));
[[926, 669], [996, 685], [1299, 850], [1300, 680]]
  .forEach(([id, hem], i) => register(4, id, 'skirt', 'pants', i + 12, hem));
[
  [603, 680], [604, 689], [595, 690], [663, 678],
  [664, 695], [658, 675], [659, 675], [448, 866],
  [449, 845], [455, 675], [484, 689], [971, 675],
  [518, 841], [1271, 690], [1273, 677], [1275, 691],
].forEach(([id, hem], i) => register(i < 7 ? 7 : i === 7 ? 4 : 23, id, 'skirt', 'kilts', i, hem));
plates.set('24:543', plates.get('4:543'));

function legCut(id) {
  if ([430, 927, 1298].includes(id)) return 'shorts';
  if ([-1, 431, 552, 660, 661, 678, 693, 715, 920, 1414].includes(id)) return 'pants';
  if ([423, 487, 488, 491, 512, 522, 543, 589, 590, 976, 995, 1297, 1558].includes(id)) return 'leatherLegs';
  return 'plateLegs';
}

export function forge(layer, animation) {
  return plates.get(layer + ':' + animation);
}

// Each stop is [portrait row, inner radius, outer radius] relative to the
// spine. The two bases have different wrists, stance, calf and hip widths.
function fit(y, stops) {
  let k = 1;
  while (k < stops.length - 1 && y > stops[k][0]) k++;
  const [a, l, r = 0] = stops[k - 1], [b, u, v = 0] = stops[k];
  const f = Math.max(0, Math.min(1, (y - a) / (b - a)));
  return [l + f * (u - l), r + f * (v - r)];
}

// Distances from the centre of each cut to its ankle differ between a
// riding boot and a curled shoe. Widths are for the men's portrait. The
// other columns give lateral corrections at the knee, calf, ankle and toe.
const shoeFits = {
  477: [74, 3, 3, 4, 1], 480: [65, 6, 6, 6, 0],
  479: [67, 0, 0, 0, 0], [-1]: [67, 0, 0, 0, 0],
  476: [105, 7, 10, 12, 9], 762: [105, 3, 3, 4, 0],
  482: [84, 0, 0, 0, 0], 941: [98, 8, 11, 12, 9],
  569: [75, 4, 4, 4, 0], [-2]: [85, 5, 5, 4, 1],
  572: [82, 0, 0, 0, 0], 875: [77, 2, 2, 2, 0],
  1049: [77, 1, 1, 1, 0], 1051: [77, 1, 1, 1, 0],
  1502: [77, 1, 1, 1, 0], 1498: [84, 0, 0, 0, 0],
  716: [86, 2, 2, 2, 0], 1267: [89, 8, 8, 8, 0],
};

function footwear(id, female) {
  const ankle = female ? 49 : 62;
  const [width, knee, calf, heel, toe] = shoeFits[id];
  return { width: Math.round(width * (female ? 0.91 : 1)), points: [
    [631, (female ? 37 : 47) + knee], [735, (female ? 46 : 58) + calf],
    [813, ankle + heel], [845, ankle + heel], [890, ankle + 15 + toe],
  ] };
}

async function pair(target, art, female, base, opening, id) {
  const sleeves = base === 'sleeves', gloves = base === 'gloves';
  const hand = female ? 566 : 573;
  const top = sleeves ? 284 : gloves ? hand - 81 : opening;
  const bottom = sleeves ? 535 : gloves ? hand + 46 : 906;
  const foot = !sleeves && !gloves && footwear(id, female);
  const width = foot ? foot.width : Math.round((sleeves ? 97 : 65) * (female ? 0.86 : 1));
  const points = sleeves
    ? (female ? [[292, 55], [378, 71], [450, 82], [528, 100]] : [[292, 71], [378, 91], [450, 104], [528, 120]])
    : gloves
      ? (female ? [[500, 97], [563, 99], [608, 94]] : [[500, 116], [563, 115], [611, 108]])
      : foot.points;
  // On the sleeves the cuff sometimes leans inward under the pauldron.
  let offsets;
  if (sleeves && [523, 528, 544, 550, 556, 679, 989, 1307, 1557].includes(id)) {
    const f = female ? 0.6 : 1;
    offsets = [[302, 0], [387, -5 * f], [472, -9 * f], [537, -6 * f]];
  }
  if (sleeves && [586, 591, 592, 600, 1591].includes(id)) {
    offsets = [[352, 0], [460, id === 586 ? 11 : 4], [534, 6]];
  }
  for (const sign of [-1, 1]) {
    const right = sign > 0;
    const part = await resize(half(art, right), width, bottom - top);
    const rowBytes = part.width * 4;
    for (let y = 0; y < part.height; y++) {
      const row = top + y;
      const [radius] = fit(row, points);
      const shift = offsets ? fit(row, offsets)[0] : 0;
      const x = center + sign * (radius + shift);
      const data = part.data.subarray(y * rowBytes, (y + 1) * rowBytes);
      const visible = X => {
        const u = (X - x) / part.width, v = y / part.height;
        if (id === 480) return (u + sign * 0.095) ** 2 / 0.085 + (v - 0.041) ** 2 / 0.057 > 1;
        if (id === 477) return u * u / 0.085 + (v - 0.015) ** 2 / 0.002 > 1;
        return true;
      };
      stamp(target, { width: part.width, height: 1, data }, Math.round(x - part.width / 2), top + y, visible);
    }
  }
}

// Measure a rolling contour instead of fitting individual pixels. This leaves
// the inked folds, fur and spikes free to extend beyond the underlying leg.
function contour(src) {
  const { data, width, height } = src;
  const mid = width / 2, rows = [];
  for (let y = 0; y < height; y++) {
    let near = mid, far = 0;
    for (let x = 0; x < width; x++) {
      if (data[4 * (width * y + x) + 3] < 160) continue;
      const d = Math.abs(x + 0.5 - mid);
      near = Math.min(near, d);
      far = Math.max(far, d);
    }
    rows.push([Math.max(0, near - 0.5), far + 0.5]);
  }
  const radius = Math.round(height * 0.04);
  return y => {
    const start = Math.min(height - 3 * radius, Math.max(2, y - radius));
    let near = 0, far = 0;
    for (let k = start; k < start + 2 * radius; k++) {
      near += rows[k][0];
      far += rows[k][1];
    }
    return [near / (2 * radius), far / (2 * radius)];
  };
}

async function lower(target, art, female, anatomy, base, hem) {
  const top = female ? 462 : 465;
  const skirt = base === 'skirt';
  const bottom = hem ?? (base === 'shorts' ? 682 : 856);
  const full = bottom > 730;
  const stops = skirt
    ? [[top, 0, female ? 66 : 72], [495, 0, 79], [530, 0, 91], [610, 0, 109], [bottom, 0, full ? 151 : 121]]
    : female
      ? [[top, 0, 66], [510, 0, 80], [553, 0, 85], [588, 0, 81], [600, 4, 79], [635, 9, 74],
        [677, 13, 69], [731, 17, 74], [771, 27, 70], [811, 32, 65], [856, 30, 68]]
      : [[top, 0, 73], [510, 0, 82], [568, 0, 90], [590, 0, 90], [605, 2, 89], [636, 8, 83],
        [662, 18, 79], [696, 24, 84], [732, 26, 88], [771, 37, 84], [811, 44, 80], [856, 43, 82]];
  const src = await resize(art, undefined, bottom - top);
  const ranges = contour(src);
  for (let y = 0; y < src.height; y++) {
    const row = y + top;
    const [near, far] = ranges(y);
    const [inside, outside] = fit(row, stops);
    const scale = (far - near) / (outside - inside);
    const hand = row <= (female ? 599 : 607);
    for (let x = center - 190; x < center + 190; x++) {
      const d = x + 0.5 - center, r = Math.abs(d);
      const tx = (row * target.width + x) * 4;
      if (hand && r > (female ? 76 : 85) && anatomy.data[tx + 3] > 120) continue;
      // Hide the inside of the waistband behind the body.
      if (y < src.height * 0.047 * (1 - (r / 63) ** 2)) continue;
      const offset = near + (r - inside) * scale;
      if (offset < 0 || offset >= src.width / 2) continue;
      const sx = Math.floor(src.width / 2 + Math.sign(d) * offset);
      const px = (y * src.width + sx) * 4;
      if (src.data[px + 3] > 40) src.data.copy(target.data, tx, px, px + 4);
    }
  }
}

// A close fitting leather lining is visible under overlapping plates and
// between talons. Mask to bare limbs, never to the wings or the other hand.
function lining(target, anatomy, female, base, edge) {
  const arm = base === 'sleeves', hand = base === 'gloves';
  const foot = ['boots', 'shoes', 'sandals'].includes(base);
  const top = arm ? 316 : hand ? 510 : foot ? edge + 22 : 485;
  const bottom = arm ? 527 : hand ? (female ? 598 : 606) : foot ? 899
    : base === 'skirt' ? 638 : base === 'shorts' ? 651 : 841;
  const armpit = female ? [[330, 54], [399, 53], [454, 59], [490, 73], [527, 79]]
    : [[330, 70], [399, 68], [454, 74], [490, 84], [527, 90]];
  const data = target.data;
  for (let y = top; y < bottom; y++) {
    const min = arm ? fit(y, armpit)[0] : hand ? (female ? 79 : 88) : 0;
    const max = hand || arm || foot || y > 608 ? 138 : female ? 76 : 84;
    for (let x = center - max; x <= center + max; x++) {
      const i = 4 * (y * target.width + x);
      if (data[i + 3] > 45 || anatomy.data[i + 3] < 110 || Math.abs(x - center) < min) continue;
      data[i] = 45;
      data[i + 1] = 34;
      data[i + 2] = 37;
      data[i + 3] = anatomy.data[i + 3];
    }
  }
}
