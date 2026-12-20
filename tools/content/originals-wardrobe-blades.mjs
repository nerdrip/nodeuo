import { clip, sheet } from './originals-wardrobe-sheets.mjs';

// Animation alone cannot distinguish the two lengths of Japanese sword,
// the four western hilts or the three types of whip. Some orientations
// also have misleading TileData names. Use their physical item IDs.
const variants = new Map([
  [0xb4bf, '519a'], [0xb4c0, '519a'], [0x27a2, '519b'], [0x27ed, '519b'],
  [0x0f5e, '618a'], [0x0f5f, '618a'], [0x0f60, '618b'], [0x0f61, '618b'],
  [0x13b7, '618c'], [0x13b8, '618c'], [0xa341, '618d'], [0xa342, '618d'],
  [0xb4c9, '673a'], [0xb4ca, '673a'], [0xa345, '691a'], [0xa346, '691a'],
  [0xb4c7, '954a'], [0xb4c8, '954a'], [0xb4cd, '1034a'], [0xb4ce, '1034a'],
  [0xa28a, '1486a'], [0xa292, '1486a'], [0xa28b, '1486b'], [0xa293, '1486b'],
]);

// The pommel is at the top in every cell. Each pair of rows has its own
// gutters. Sizes are 3x world pixels and grips use the trimmed drawing.
// Use the actual shaft centre for offset blades, tassels and basket hilts.
const plates = [
  ['knight', 621, [216, 428, 641, 836, 1045], [221, 418, 627, 824, 1045], [
    [0, 25, 82, 0.50, 0.16], ['618a', 27, 79, 0.49, 0.16],
    ['618b', 27, 86, 0.50, 0.16], ['618c', 24, 86, 0.50, 0.16],
    ['618d', 27, 85, 0.50, 0.16], [643, 21, 78, 0.49, 0.16],
    [584, 31, 92, 0.50, 0.15], [594, 17, 64, 0.51, 0.15],
    [664, 23, 80, 0.50, 0.15], [666, 15, 60, 0.49, 0.15],
    [940, 31, 92, 0.50, 0.15], [630, 21, 66, 0.50, 0.15],
  ]],
  ['sylvan', 625, [221, 421, 627, 836, 1038], [222, 418, 627, 836, 1030], [
    [655, 29, 85, 0.50, 0.16], [656, 29, 85, 0.50, 0.16],
    [657, 29, 85, 0.51, 0.16], [658, 29, 85, 0.51, 0.16],
    [937, 30, 85, 0.54, 0.16], [952, 31, 89, 0.50, 0.16],
    [954, 26, 69, 0.49, 0.15], [955, 18, 68, 0.60, 0.15],
    [958, 33, 91, 0.49, 0.15], [959, 24, 80, 0.50, 0.15],
    [961, 19, 67, 0.52, 0.15], [637, 23, 79, 0.45, 0.15],
  ]],
  ['gargish', 620, [240, 418, 630, 836, 1041], [232, 421, 627, 836, 1045], [
    [668, 32, 80, 0.50, 0.16], [670, 25, 85, 0.49, 0.16],
    [671, 31, 88, 0.50, 0.16], [690, 26, 88, 0.50, 0.16],
    [691, 28, 84, 0.50, 0.16], ['691a', 29, 84, 0.50, 0.16],
    [1033, 32, 88, 0.50, 0.14], [1034, 25, 89, 0.51, 0.14],
    ['1034a', 23, 78, 0.50, 0.14], [1035, 18, 51, 0.50, 0.14],
    [678, 18, 59, 0.49, 0.15], [673, 19, 49, 0.50, 0.17],
  ]],
  ['east', 627, [209, 418, 627, 836, 1045], [209, 418, 627, 836, 1045], [
    [464, 14, 64, 0.50, 0.16], [467, 14, 76, 0.50, 0.16],
    [470, 24, 88, 0.50, 0.15], ['519a', 19, 89, 0.50, 0.14],
    ['519b', 22, 98, 0.50, 0.15], [660, 25, 98, 0.50, 0.15],
    [627, 17, 90, 0.49, 0.16], ['673a', 16, 44, 0.51, 0.21],
    ['954a', 11, 42, 0.49, 0.21], [953, 17, 55, 0.48, 0.19],
    [537, 18, 57, 0.49, 0.19], [622, 17, 47, 0.50, 0.20],
  ]],
  ['butcher', 621, [314, 627, 941], [314, 627, 941], [
    [619, 15, 47, 0.33, 0.23], [629, 9, 44, 0.32, 0.21],
    [638, 11, 38, 0.55, 0.25], [623, 23, 69, 0.44, 0.18],
    [1030, 15, 49, 0.41, 0.18], [1032, 20, 54, 0.46, 0.20],
    [596, 29, 77, 0.50, 0.16], [533, 21, 50, 0.50, 0.18],
  ]],
  ['unusual', 631, [314, 627, 941], [316, 644, 941], [
    [1486, 27, 68, 0.49, 0.19], ['1486a', 26, 69, 0.53, 0.18],
    ['1486b', 25, 68, 0.50, 0.18], [1043, 24, 52, 0.50, 0.20],
    [520, 34, 54, 0.51, 0.20], [1044, 35, 55, 0.50, 0.22],
    [669, 30, 43, 0.14, 0.30], [672, 33, 53, 0.49, 0.24],
  ]],
];

const styles = new Map();
for (const [file, split, upper, lower, cells] of plates) {
  const columns = upper.length + 1;
  cells.forEach(([key, ...grip], i) => {
    const row = i >= columns, col = i % columns;
    const xs = [0, ...(row ? lower : upper), 1254];
    const bounds = [xs[col], row ? split : 0, xs[col + 1], row ? 1254 : split];
    let image;
    async function sprite() {
      return image ??= clip(await sheet('blades-' + file), bounds, 158);
    }
    styles.set(key, { id: 'b' + key, grip, sprite });
  });
}

const families = new Set(['sword', 'katana', 'scimitar', 'dagger']);

export function blades({ layer, itemId, anim, art }) {
  if (layer !== 1 && layer !== 2) return;
  // GargishCleaver faces east under the old GargoyleAxe name.
  const base = itemId === 0x48ae ? 'sword' : art;
  if (!families.has(base) || (anim === 0 && itemId !== 0x257d)) return;
  const style = styles.get(variants.get(itemId) ?? anim);
  if (style) return { ...style, base };
}
