// Upright Originals, ordered by cell within each 4 x 4 source drawing.
// Each tuple gives the animation or variant, width and height at map
// resolution (3x), then the grip as fractions of the fitted illustration.
// The optional last tuple overrides the straight part of the shaft to extend.
import { canvas, clip, resize, sheet } from './originals-wardrobe-sheets.mjs';

const plates = [
  ['spears', [0.55, 0.75, 1.05], [
    [693, 32, 139, 0.63, 0.70], [645, 22, 135, 0.50, 0.70],
    ['air', 39, 139, 0.50, 0.70], [1045, 47, 136, 0.50, 0.70],
    [639, 18, 104, 0.50, 0.70, [0.41, 0.72, 0.57]],
    [675, 15, 136, 0.51, 0.51, [0.35, 0.63, 0.85]],
    [636, 28, 135, 0.51, 0.70], [641, 16, 144, 0.41, 0.73, [0.71, 0.78, 0.88]],
    ['yari', 14, 145, 0.50, 0.70, [0.69, 0.75, 0.90]], [588, 22, 138, 0.50, 0.70, [0.58, 0.74, 0.90]],
    [598, 40, 138, 0.50, 0.70], [626, 20, 118, 0.25, 0.74, [0.65, 0.77, 0.65]],
    [659, 19, 143, 0.30, 0.68, [0.46, 0.74, 0.78]],
    [0, 20, 135, 0.54, 0.70], [663, 26, 142, 0.30, 0.71, [0.64, 0.78, 0.83, [0.48, 1]]],
    [934, 12, 151, 0.51, 0.72],
  ]],
  ['arcane', [0.53, 0.62, 0.92], [
    [957, 36, 149, 0.49, 0.57, [0.55, 0.70, 0.62]],
    [676, 29, 142, 0.50, 0.57], [677, 35, 144, 0.51, 0.59, [0.57, 0.66, 0.59]],
    [617, 18, 141, 0.51, 0.56], ['crook', 23, 138, 0.30, 0.56],
    [648, 8, 136, 0.51, 0.55, null], ['bo', 7, 142, 0.52, 0.52, null],
    [628, 22, 141, 0.47, 0.57, [0.45, 0.70, 0.65]],
    [586, 35, 146, 0.50, 0.58], [590, 28, 143, 0.50, 0.57],
    [597, 35, 143, 0.50, 0.58], [603, 34, 144, 0.51, 0.58, [0.61, 0.74, 0.72]],
    [604, 41, 146, 0.51, 0.57, [0.36, 0.71, 0.27]],
    ['skull', 33, 143, 0.50, 0.58], ['bat', 42, 144, 0.50, 0.58],
    [1042, 27, 141, 0.47, 0.57, [0.55, 0.70, 0.62]],
  ]],
  ['axes', [0.62, 0.84, 0.37], [
    [615, 34, 86, 0.67, 0.75], [644, 36, 82, 0.66, 0.75],
    [593, 36, 80, 0.59, 0.77, [0.75, 0.88, 0.22]], [595, 33, 81, 0.65, 0.76],
    null, // The Gargish cleaver pair belongs to the blade sheet.
    [613, 46, 95, 0.50, 0.75], [653, 27, 79, 0.81, 0.74],
    [634, 50, 95, 0.51, 0.75], [611, 49, 102, 0.53, 0.76],
    [612, 50, 107, 0.51, 0.75, [0.50, 0.78, 0.57]], [599, 40, 92, 0.59, 0.74],
    [602, 44, 94, 0.54, 0.76], [960, 41, 94, 0.58, 0.75],
    [1028, 47, 97, 0.50, 0.75], [1047, 38, 84, 0.52, 0.75], ['hand', 31, 65, 0.64, 0.76, null],
  ]],
  ['riders', null, [
    [635, 49, 78, 0.51, 0.76], [662, 47, 81, 0.59, 0.75],
    ['twin', 54, 59, 0.50, 0.54], [654, 29, 66, 0.78, 0.74],
    [931, 33, 67, 0.73, 0.76], [1029, 40, 68, 0.68, 0.76],
    [930, 49, 140, 0.78, 0.69, [0.37, 0.72, 0.86]],
    [1041, 55, 141, 0.73, 0.69, [0.42, 0.68, 0.86]],
    [614, 38, 147, 0.75, 0.72, [0.49, 0.67, 0.83, [0, 0.60]]],
    [624, 45, 147, 0.53, 0.72, [0.57, 0.69, 0.80]],
    [591, 39, 146, 0.66, 0.72, [0.52, 0.67, 0.83, [0, 0.48]]],
    [1027, 49, 147, 0.54, 0.72, [0.51, 0.67, 0.83, [0, 0.40]]],
    [936, 25, 148, 0.50, 0.81], [1036, 29, 147, 0.51, 0.80],
    [1040, 27, 146, 0.45, 0.71, [0.54, 0.67, 1.05]], [535, 35, 61, 0.88, 0.74],
  ]],
  ['rods', [0.54, 0.74, 0.89], [
    [668, 44, 145, 0.50, 0.57], [669, 36, 144, 0.50, 0.57],
    [670, 57, 144, 0.495, 0.57], [671, 56, 145, 0.50, 0.57],
    [932, 29, 83, 0.51, 0.76, null], [933, 25, 141, 0.50, 0.59],
    [935, 18, 145, 0.50, 0.50, [0.37, 0.47, 0.75]],
    [526, 31, 145, 0.51, 0.50, [0.30, 0.69, 0.63]],
    [1554, 27, 133, 0.44, 0.56, [0.41, 0.70, 0.56]],
    [1555, 27, 133, 0.38, 0.56, [0.46, 0.72, 0.56]],
    [621, 22, 136, 0.29, 0.57, [0.44, 0.64, 0.88]], [972, 29, 119, 0.13, 0.84, null],
    ['tide', 37, 139, 0.50, 0.70], ['stone', 41, 139, 0.50, 0.70],
    ['fire', 40, 139, 0.50, 0.70],
  ]],
];

// TileData reuses animations for unrelated weapons, including 662 for
// both a war pick and paired axes. Bo staves also span two animations.
const variants = new Map([
  [0x0f43, 'hand'], [0x0f44, 'hand'], [0x08fd, 'twin'], [0x4068, 'twin'],
  [0x0e81, 'crook'], [0x0e82, 'crook'], [0xb4c3, 'bo'], [0xb4c4, 'bo'],
  [0xb4c5, 'yari'], [0xb4c6, 'yari'], [0xa343, 'skull'], [0xa344, 'skull'],
  [0xa347, 'bat'], [0xa348, 'bat'], [0xaea5, 'air'], [0xaeb4, 'tide'],
  [0xaec3, 'stone'], [0xaed2, 'fire'],
]);

// The short reference drawings fit square cells. Extend only the measured
// straight shaft, keeping the shape of the blades, inlays and end caps.
async function extend(image, [start, end, extra, side]) {
  const { width, height, data } = image;
  const stride = 4 * width, a = Math.round(start * height), b = Math.round(end * height);
  const added = Math.round(extra * height);
  const shaft = { width, height: b - a, data: data.subarray(a * stride, b * stride) };
  const middle = await resize(shaft, width, shaft.height + added);
  const out = canvas(width, height + added);
  data.copy(out.data, 0, 0, a * stride);
  middle.data.copy(out.data, a * stride);
  data.copy(out.data, (b + added) * stride, b * stride);
  // A low blade or pennant can hang beside the section being extended.
  // Leave the original side strip intact, including its negative space.
  if (side) {
    const [from, to] = side.map(x => 4 * Math.round(width * x));
    for (let y = a; y < out.height; y++) {
      const i = y * stride;
      if (y < height) data.copy(out.data, i + from, i + from, i + to);
      else out.data.fill(0, i + from, i + to);
    }
  }
  return out;
}

const styles = new Map();
for (const [file, shaft, cells] of plates) {
  const xs = [0, 314, 627, 941, 1254];
  const ys = [0, file === 'riders' ? 309 : 313, 627, ['axes', 'riders'].includes(file) ? 939 : 940, 1254];
  cells.forEach((cell, index) => {
    if (!cell) return;
    const [key, w, h, x, y, stretch = shaft] = cell;
    const col = index % 4, row = Math.floor(index / 4);
    let illustration;
    async function sprite() {
      if (!illustration) {
        const image = clip(await sheet('poles-' + file), [xs[col], ys[row], xs[col + 1], ys[row + 1]], 120);
        illustration = stretch ? await extend(image, stretch) : image;
      }
      return illustration;
    }
    styles.set(key, { id: 'p' + key, grip: [w, h, x, y], sprite });
  });
}

const families = new Set(['staff', 'spear', 'halberd', 'axe', 'pickaxe', 'fishingRod']);
const poleaxes = new Set([614, 624, 591, 930, 1027, 1041]);

export function poles({ layer, itemId, anim, art }) {
  if ((layer !== 1 && layer !== 2) || !families.has(art)) return;
  if (anim === 0 && itemId !== 0x257a) return;
  const style = styles.get(variants.get(itemId) ?? anim);
  if (!style) return;
  // Some NPC presets equip the scepter in the opposite hand as a spear.
  const base = anim === 932 ? 'staff' : poleaxes.has(anim) ? 'poleaxe' : art;
  return { ...style, base };
}
