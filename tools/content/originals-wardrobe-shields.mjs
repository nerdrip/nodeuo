// Originals shields, handheld mask and blunt weapons. All views share the same
// cell order. Each painting is trimmed before the socket is applied.
import { clip, sheet } from './originals-wardrobe-sheets.mjs';

const square = [0, 314, 627, 940, 1254];
const cuts = {
  brass: [square, [0, 307, 625, 933, 1254]],
  'brass-side': [square, [0, 310, 626, 933, 1254]],
  'brass-back': [square, [0, 305, 625, 930, 1254]],
  silver: [square, [0, 312, 625, 939, 1254]],
  'silver-side': [square, [0, 312, 627, 941, 1254]],
  'silver-back': [square, [0, 313, 625, 939, 1254]],
  maces: [[0, 269, 507, 745, 992, 1254], [0, 413, 825, 1254]],
  hammers: [[0, 279, 517, 748, 982, 1254], [0, 414, 817, 1254]],
};

const cache = new Map();
async function sprite(file, index) {
  const key = file + '/' + index;
  if (!cache.has(key)) {
    const [xs, ys] = cuts[file];
    const col = index % (xs.length - 1), row = Math.floor(index / (xs.length - 1));
    const image = await sheet('shields-' + file);
    cache.set(key, clip(image, [xs[col], ys[row], xs[col + 1], ys[row + 1]], 120));
  }
  return cache.get(key);
}

const designs = new Map();

// Animation, world width/height, centre of the transverse grip (front and
// back), and centre of the leather loop on the right edge in profile.
function plates(file, rows) {
  rows.forEach(([key, w, h, v, ...sideGrip], index) => {
    designs.set(key, {
      id: 's' + key,
      grip: [w, h, 0.5, v],
      sideGrip,
      attach: key === 433 ? 'right' : 'left',
      sprite: (d = 0) => sprite(file + (d === 2 ? '-side' : d >= 3 ? '-back' : ''), index),
    });
  });
}

plates('brass', [
  [579, 34, 35, 0.51, 0.95, 0.49], [576, 48, 49, 0.51, 0.94, 0.50], [577, 49, 50, 0.51, 0.94, 0.49], [578, 47, 48, 0.51, 0.92, 0.50],
  [580, 39, 65, 0.43, 0.93, 0.45], [581, 42, 65, 0.43, 0.90, 0.45], [582, 47, 57, 0.43, 0.92, 0.45], ['582v', 46, 58, 0.43, 0.92, 0.46],
  [339, 36, 36, 0.50, 0.94, 0.48], [338, 42, 50, 0.50, 0.91, 0.48], [337, 45, 62, 0.49, 0.92, 0.47], [340, 50, 61, 0.49, 0.92, 0.46],
  [335, 54, 65, 0.43, 0.89, 0.48], [336, 46, 55, 0.44, 0.92, 0.44], [343, 49, 60, 0.46, 0.94, 0.46], [344, 50, 60, 0.44, 0.92, 0.44],
]);
plates('silver', [
  [0, 48, 49, 0.55, 0.92, 0.42], [605, 39, 58, 0.54, 0.91, 0.45], [433, 30, 39, 0.54, 0.91, 0.47], [888, 44, 57, 0.53, 0.92, 0.43],
  [992, 44, 59, 0.51, 0.92, 0.43], [993, 49, 59, 0.49, 0.92, 0.43], [1263, 53, 60, 0.50, 0.88, 0.44], [1265, 47, 60, 0.51, 0.87, 0.43],
  [1586, 42, 65, 0.47, 0.93, 0.41], [1601, 43, 65, 0.47, 0.91, 0.40], [1616, 43, 65, 0.47, 0.91, 0.41], [1631, 43, 65, 0.47, 0.91, 0.42],
  [1529, 48, 48, 0.51, 0.87, 0.43], [1571, 46, 59, 0.49, 0.92, 0.39],
]);

// The socket is on the shaft, including for asymmetric heads. For nunchaku
// use the right stick so the free stick hangs clear of the body.
function hafts(file, rows) {
  rows.forEach(([key, ...grip], index) => {
    designs.set(key, { id: 's' + key, grip, sprite: () => sprite(file, index) });
  });
}

hafts('maces', [
  [587, 27, 75, 0.50, 0.76], [631, 23, 73, 0.50, 0.74], [642, 31, 78, 0.50, 0.75],
  [667, 33, 79, 0.50, 0.75], ['674d', 30, 78, 0.50, 0.75],
  [744, 35, 78, 0.51, 0.76], [956, 27, 75, 0.50, 0.75], [583, 15, 98, 0.52, 0.77],
  [589, 31, 86, 0.46, 0.78], [592, 26, 81, 0.50, 0.78],
  [601, 32, 87, 0.49, 0.78], [620, 21, 76, 0.47, 0.79], ['620e', 7, 75, 0.50, 0.78],
  [536, 22, 65, 0.85, 0.75], [745, 26, 64, 0.46, 0.75],
]);
hafts('hammers', [
  [585, 47, 81, 0.50, 0.76], [600, 44, 84, 0.48, 0.76], [625, 39, 77, 0.445, 0.75],
  [633, 34, 76, 0.51, 0.75], [640, 36, 81, 0.49, 0.76],
  ['640s', 28, 59, 0.48, 0.74], [646, 36, 82, 0.51, 0.75], [674, 40, 82, 0.49, 0.76],
  [1037, 42, 76, 0.50, 0.75], [1046, 46, 80, 0.50, 0.76],
  ['646a', 41, 82, 0.495, 0.75], ['646w', 42, 82, 0.51, 0.75],
  ['646e', 41, 82, 0.50, 0.75], ['646f', 42, 82, 0.485, 0.75],
]);

// Only these graphics break the ordinary one-animation-per-design rule.
// The pairs are two ground orientations of one equipped item.
const exceptions = new Map([
  [0xb1df, '582v'], [0xb1e0, '582v'], // Victor Blackthorn
  [0xb4c1, '620e'], [0xb4c2, '620e'], // escrima
  [0x13e3, '640s'], [0x13e4, '640s'], // smith's hammer
  [0xaea4, '646a'], [0xaeb3, '646w'], [0xaec2, '646e'], [0xaed1, '646f'], // elemental paladin hammers
  [0x0903, '674d'], [0x406e, '674d'], // disc mace shares 674 with the Gargish otsuchi
]);

export function shields({ layer, itemId, anim, art }) {
  if (layer !== 1 && layer !== 2) return;
  const plate = ['shield', 'kiteShield', 'buckler'].includes(art);
  if (!plate && !['hammer', 'club', 'mace'].includes(art)) return;
  if (anim === 0 && itemId !== 0x1bc6 && itemId !== 0x1bc7) return;
  const design = designs.get(exceptions.get(itemId) ?? anim);
  if (design && plate === !!design.sideGrip) return { ...design, base: art };
}
