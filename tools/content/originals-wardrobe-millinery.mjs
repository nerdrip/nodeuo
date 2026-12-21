// Registration for the Originals head and back plates. Rows follow the
// source art, not numeric item order. Reference fittings give the animation,
// base, physical width, top, height and optional horizontal offset. The map
// pivots and visor cutouts use these dimensions even for refitted portraits.
import sharp from '../../packages/extractor/safe-sharp.js';
import { clip, raw, resize, sheet, stamp } from './originals-wardrobe-sheets.mjs';

const cloth = [
  [492, 'bandana', 135, 146, 129, 9], [419, 'cap', 118, 135, 86],
  [404, 'hat', 171, 106, 115], [405, 'hat', 172, 109, 110], [406, 'cap', 133, 129, 85],
  [407, 'hat', 191, 47, 156], [408, 'hat', 181, 115, 106], [409, 'wizard', 197, 50, 165],
  [410, 'hat', 141, 134, 133], [411, 'hat', 180, 90, 138],
  [412, 'hat', 187, 136, 109], [413, 'hat', 179, 97, 119],
  [481, 'crown', 143, 162, 68], [694, 'crown', 142, 175, 86], [740, 'cap', 157, 88, 135, -3],
  [516, 'hat', 197, 116, 179], [1269, 'hat', 130, 73, 138], [1412, 'hat', 150, 88, 130],
  [1429, 'hood', 194, 139, 185], [1430, 'hat', 165, 85, 140],
  [1500, 'hat', 157, 113, 134, 22], [1518, 'hood', 169, 118, 197],
  [1520, 'hood', 170, 114, 198], [1524, 'fullHelm', 147, 110, 178], [1681, 'hat', 189, 121, 127],
];

const steel = [
  [561, 'helm', 140, 135, 160], [928, 'fullHelm', 116, 121, 171],
  [565, 'helm', 166, 123, 151], [929, 'helm', 168, 107, 145], [564, 'helm', 138, 108, 183],
  [563, 'fullHelm', 120, 123, 167], [562, 'helm', 154, 123, 159],
  [560, 'leatherCap', 121, 128, 139], [973, 'helm', 152, 109, 166], [566, 'helm', 177, 108, 163],
  [1675, 'fullHelm', 155, 103, 169], [866, 'helm', 176, 105, 166],
  [674, 'fullHelm', 171, 110, 170], [442, 'helm', 131, 142, 128], [443, 'helm', 131, 131, 141],
  [444, 'hat', 187, 112, 174], [445, 'hat', 196, 102, 188], [451, 'hat', 183, 81, 212],
  [446, 'hat', 182, 124, 169], [450, 'hat', 181, 123, 164],
  [462, 'helm', 164, 120, 157], [463, 'helm', 161, 130, 151],
  [869, 'helm', 156, 92, 175], [1561, 'helm', 135, 132, 145], [1562, 'leatherCap', 125, 137, 132],
];

const mask = [
  [416, 'fullHelm', 112, 159, 126], [414, 'helm', 149, 123, 154],
  [415, 'helm', 170, 88, 186], [417, 'fullHelm', 138, 132, 144], [418, 'fullHelm', 135, 147, 149],
  [713, 'fullHelm', 111, 130, 134], [692, 'fullHelm', 86, 214, 55],
  [425, 'fullHelm', 119, 145, 164], [513, 'fullHelm', 123, 151, 163], [962, 'crown', 140, 155, 64],
  [963, 'crown', 124, 120, 94], [964, 'crown', 125, 149, 72],
  [965, 'helm', 162, 106, 169], [966, 'helm', 187, 118, 170], [967, 'helm', 188, 94, 171],
  [897, 'glasses', 104, 196, 44], [1249, 'hood', 167, 127, 175], [1251, 'hood', 184, 110, 194],
  [1301, 'helm', 158, 124, 159], [1306, 'helm', 155, 115, 167],
  [1480, 'fullHelm', 146, 151, 158], [1513, 'fullHelm', 142, 128, 139],
  [1577, 'fullHelm', 150, 86, 185], [1592, 'fullHelm', 130, 91, 184],
  [682, 'fullHelm', 156, 94, 180],
];

// Portrait top, optional width and height in the straight 4x drawing.
// Fit the inside edge against the forehead. Measuring the bottom of the
// drawing would put the lining, ribbons or bells on the brow instead.
const portraitFits = {
  404: [122,150,108], 405: [128,143,93], 406: [141,115,74],
  407: [86,151,124], 408: [131,148,90], 409: [84,155,140],
  // The feather is above the brim. Register the band on the forehead
  // independently of the height of the plume and the curled sides.
  410: [152,133,120], 411: [127,129,100], 412: [157,153,92], 413: [135,136,88],
  481: [168], 740: [114,148,126], 516: [122], 1269: [84],
  1412: [116,136,118], 1429: [146], 1430: [97], 1500: [122],
  1518: [126], 1520: [126],
  560: [138], 1562: [142], 565: [130], 564: [116], 462: [128],
  444: [117], 446: [126], 450: [130],
  414: [133], 415: [96], 1301: [132], 1306: [121],
  962: [167,115,53], 963: [136,109,84], 964: [166,103,65],
  965: [116], 967: [104],
};

// Map pixels below the reference pivot, from front through back. The
// profile and rear drawings have independent bands and less exposed brow.
const brimDrop = {
  404: [3,2,1], 409: [4,3,2], 410: [3,2], 411: [2,2,1],
  412: [3,2], 413: [0,0,4,3,3], 516: [3,2], 740: [3,3,1],
  1269: [3,3], 1412: [5,4,4], 1430: [3,3], 1500: [2,2,1],
};

const mantles = [
  [468, 'cape', 414, 245, 589], [759, 'cape', 463, 248, 623],
  [887, 'quiver', 181, 170, 343, 78], [876, 'cape', 400, 247, 532],
  [896, 'quiver', 184, 165, 354, 78], [1058, 'cape', 526, 218, 405],
  [1056, 'cape', 531, 214, 416], [1523, 'cape', 366, 246, 297],
  [1583, 'cape', 479, 245, 608], [1598, 'cape', 483, 245, 611],
  [1613, 'cape', 462, 245, 610], [1628, 'cape', 477, 245, 610],
  [0, 'cape', 410, 245, 577], [448, 'cape', 383, 251, 348], [-1, 'cape', 421, 235, 479],
];

const cuts = {
  turns: [[623], [639]],
  cloth: [[268,503,750,991], [265,502,727,984]],
  'cloth-profile': [[267,502,746,990], [262,499,732,981]],
  'cloth-back': [[262,503,749,986], [267,504,730,984]],
  steel: [[253,509,747,996], [251,498,745,991]],
  'steel-profile': [[256,508,749,998], [249,499,741,989]],
  'steel-back': [[254,509,746,993], [252,500,745,992]],
  mask: [[267,505,753,991], [257,504,735,972]],
  'mask-profile': [[253,504,751,999], [260,503,734,971]],
  'mask-back': [[266,500,752,986], [259,503,733,973]],
  mantles: [[303,629,945], [311,627,942]],
  'mantles-front': [[303,630,942], [313,626,934]],
};

// The last row of the large mask sheets is staggered. Avoid clipping the
// points of the neighbouring animal pelts and elemental crests.
const contours = {
  'cloth-back': { 5: [0,269,262,504], 23: [749,984,974,1254], 24: [974,984,1254,1254] },
  mask: { 20: [0,972,265,1254], 21: [265,972,505,1254] },
  'mask-profile': { 6: [253,283,504,503], 17: [504,734,751,966], 22: [504,966,751,1254] },
  'mask-back': {
    11: [266,503,500,721], 16: [266,721,500,973], 13: [752,503,986,740], 18: [752,740,986,973],
  },
};

const heads = new Map(), backs = new Map();
for (const [file, entries] of Object.entries({ cloth, steel, mask, mantles })) {
  const designs = file === 'mantles' ? backs : heads;
  entries.forEach(([anim, ...fit], index) => designs.set(anim, { file, index, fit }));
}

// The invisible mannequin leaves the lining under a broad brim visible.
// The wearer's forehead is in front of this lining, behind the chin ties.
// Transfer the opening in portrait coordinates before making the map sprite.
const brims = {
  516: [190, 233], 444: [198, 226], 445: [204, 224],
  446: [196, 221], 450: [192, 216], 451: [204, 231],
};

function openVisor(image, anim, [, w, top, h]) {
  const opening = brims[anim];
  if (!opening && anim !== 674 && anim !== 713) return;
  const { width, height, data } = image;
  for (let y = 0; y < height; y++) {
    const row = top + (y + 0.5) * h / height;
    if (row < 188 || row > 234) continue;
    for (let x = 0; x < width; x++) {
      const dx = (x + 0.5) * w / width - w / 2;
      const i = 4 * (y * width + x);
      if (opening) {
        if (row < opening[1] && Math.hypot(dx / 35, (row - opening[0] - 25) / 25) < 1) data[i + 3] = 0;
      } else if (anim === 713) {
        if (Math.hypot((Math.abs(dx) - 17) / 11, (row - 219) / 10) < 1) data[i + 3] = 0;
      } else if (Math.hypot(dx / 30, (row - 220) / 11) < 1 &&
        (data[i] < 46 || Math.hypot(dx / 19, (row - 220) / 9.5) < 1)) data[i + 3] = 0;
    }
  }
}

// The helmets' black lining is painted continuously from the brow to
// the cheek guard. Clear the small viewing slit in the side elevation.
function openProfile({ width, height, data }, anim) {
  const aperture = {
    451: [0.20,0.65,0.09,0.063], 674: [0.225,0.61,0.11,0.075],
    513: [0.205,0.4,0.10,0.065], 713: [0.315,0.66,0.116,0.085],
  }[anim];
  if (!aperture) return;
  const [u,v,a,b] = aperture;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const gap = Math.hypot((x / width - u) / a, (y / height - v) / b);
    if (gap < 1) data[4 * (y * width + x) + 3] = 0;
  }
}

// Deviations from the head pivot are in world pixels. Asymmetrical ties,
// open visors and side-swept brims have a different centre in profile.
const pivots = {
  492: { 2: [-4,0], 3: [-3,0], 4: [-3,0] }, 1500: { 2: [-4,0], 3: [5,0], 4: [5,0] },
  408: { 2: [0,1] }, 445: { 2: [1,2] }, 446: { 2: [1,0] },
  451: { 2: [-7,1] }, 674: { 1: [4,0], 2: [-5,-1] },
  692: { 0: [0,-2], 1: [3,-2], 2: [2,-1] },
  425: { 2: [-2,0] }, 513: { 2: [-2,1] },
  897: { 0: [0,-1], 1: [0,-1], 2: [2,3] },
  713: { 1: [4,0], 2: [2,0] },
};
const images = new Map();
async function drawing(name, index, anim, fit) {
  const key = name + '/' + index;
  if (!images.has(key)) {
    const src = await sheet('millinery-' + name);
    const [xs, ys] = cuts[name];
    const x = index % (xs.length + 1), y = Math.floor(index / (xs.length + 1));
    const box = [xs[x - 1] ?? 0, ys[y - 1] ?? 0, xs[x] ?? src.width, ys[y] ?? src.height];
    const image = clip(src, contours[name]?.[index] ?? box, 98);
    if (name === 'cloth' || name === 'steel' || name === 'mask') openVisor(image, anim, fit);
    if (name.endsWith('-profile')) openProfile(image, anim);
    images.set(key, image);
  }
  return images.get(key);
}

async function sling(src) {
  const { data, info } = await sharp(src.data, raw(src.width, src.height))
    .rotate(22, { background: '#00000000' }).raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

// The wearable linen pack takes the cloak slot, independently of the
// inventory container. Let the roll show above the shoulders in front.
async function packView(d) {
  const panel = await sheet('journey-pack');
  const [left,right] = d === 0 ? [940,1536] : d < 3 ? [591,940] : [0,591];
  return clip(panel,[left,0,right,panel.height],96);
}

export function millinery(layer, anim) {
  if (layer === 20 && anim === 1639) return {
    base:'travelPack', sprite:packView,
    async paint(flat) {
      stamp(flat,await resize(await packView(0),196,218),267,236);
    },
  };
  const design = (layer === 6 ? heads : layer === 20 ? backs : undefined)?.get(anim);
  if (!design) return;
  const { file, index, fit: [base, w, top, h, dx = 0] } = design;
  const sprite = d => {
    // The backs of the masks are secured by ties and bands, with hair
    // exposed behind. The bonnet and straw hat need a full profile opening.
    if (d >= 3 && anim === 713) return drawing('turns', 0);
    if (d >= 3 && anim === 692) return drawing('turns', 1);
    if (d === 2 && anim === 410) return drawing('turns', 2);
    if (d === 2 && anim === 516) return drawing('turns', 3);
    const view = layer === 20 ? (d < 2 ? '-front' : '') : d < 2 ? '' : d === 2 ? '-profile' : '-back';
    return drawing(file + view, index, anim, design.fit);
  };
  const paint = async (target, female) => {
    const src = await sprite(0);
    const fit = layer === 6 ? portraitFits[anim] : undefined;
    const [y = top, width = w, height = h] = fit ?? [];
    const panel = await resize(base === 'quiver' ? await sling(src) : src, width, height);
    const dy = female && layer === 6 ? (fit ? 6 : 4) : 0;
    stamp(target, panel, Math.round(365 + dx - width / 2), y + dy);
  };
  if (layer === 20) return { base, sprite, paint };
  const coversHair = base !== 'crown' && ![897,692,713].includes(anim);
  const coversBeard = base === 'fullHelm' && anim !== 713;
  // Register the map eye line 15 px below the head anchor. The fourth
  // coordinate is the front pivot shift for non-centred ties and plumes.
  const scale = v => Math.round(v * 0.286);
  const world = [scale(w), scale(h), scale(219 - top) - 15, -scale(dx)];
  return { base, sprite, paint, world, coversHair, coversBeard, pivot: pivots[anim], brimDrop: brimDrop[anim] };
}
