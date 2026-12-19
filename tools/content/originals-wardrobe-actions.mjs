// Source pixels, one row per facing. Each registration starts at the crown,
// belt, dominant and supporting hand. Mounted poses add seat and near knee.
import { canvas, clip } from './originals-wardrobe-sheets.mjs';

const fighters = [
  [[144,9,142,128,107,135,169,81], [390,10,388,126,349,40,418,96], [622,44,625,145,582,183,697,104], [859,9,854,127,881,85,908,62], [1093,8,1091,127,1063,65,1194,60]],
  [[125,270,144,384,100,382,146,342], [375,273,383,383,325,286,408,352], [596,292,627,392,545,433,714,357], [852,270,868,386,874,340,902,316], [1090,271,1097,386,1067,326,1185,329]],
  [[123,521,151,639,92,584,147,642], [357,524,379,637,314,533,371,604], [572,532,637,643,518,674,703,620], [850,519,865,639,846,596,884,573], [1109,520,1122,638,1143,569,1020,580]],
  [[117,775,143,888,175,898,76,834], [362,774,383,887,319,790,338,856], [575,791,629,887,528,917,696,882], [850,774,863,888,898,853,804,843], [1109,775,1123,892,1142,820,1015,826]],
  [[142,1021,145,1130,180,1143,92,1070], [374,1024,383,1129,411,1031,328,1118], [620,1028,619,1129,690,1148,561,1093], [864,1020,864,1130,906,1092,816,1067], [1120,1024,1120,1131,1142,1065,1031,1073]],
];

const riders = [
  [[111,33,111,160,79,160,142,160,111,199,168,195], [331,54,332,162,295,153,372,153,332,199,390,195], [552,30,553,158,516,19,590,160,554,199,613,195], [770,32,772,159,718,104,812,160,774,199,833,196], [995,54,996,165,948,196,1031,160,996,199,1055,195]],
  [[95,315,114,437,55,437,125,440,117,482,158,475], [319,335,342,440,261,428,326,427,344,481,379,474], [544,313,554,436,512,300,587,434,554,481,600,474], [768,316,786,436,690,381,811,434,788,482,825,475], [979,337,1013,441,919,471,1018,440,1012,481,1050,475]],
  [[110,593,127,715,61,710,77,716,128,760,62,754], [318,614,369,714,244,696,266,704,362,760,286,754], [555,592,575,719,508,580,559,714,570,760,505,754], [787,596,800,719,677,658,791,713,798,760,725,754], [992,614,1037,719,917,734,1015,714,1038,760,963,754]],
  [[105,875,135,1000,162,985,63,990,134,1044,55,1041], [319,894,366,1000,268,975,241,980,364,1045,274,1042], [540,875,566,996,510,860,515,994,563,1044,494,1041], [771,876,799,999,673,921,835,983,797,1044,723,1041], [978,895,1033,1000,923,1007,980,1010,1032,1044,942,1041]],
  [[110,1163,110,1287,164,1276,58,1276,110,1330,170,1320], [332,1183,332,1287,377,1234,288,1234,332,1330,391,1320], [547,1162,553,1288,568,1147,504,1280,553,1330,614,1320], [771,1161,773,1289,842,1217,718,1276,773,1330,834,1320], [994,1180,996,1289,1064,1285,950,1281,996,1330,1057,1320]],
];

export function actionRegistration(female, d, n) {
  const seat = n >= 15, col = n % 5;
  const x = seat ? [0,221,443,661,887,1108] : [0,250,489,766,989,1254];
  const y = !seat ? [0,262,517,773,1018,1254]
    : female ? [0,289,578,866,1152,1419] : [0,280,558,839,1121,1419];
  const anchors = [...(seat ? riders : fighters)[d][col]];
  if (seat && female) {
    const diff = [5,13,22,27,27][d];
    anchors[1] += [-3,4,12,20,27][d];
    anchors[3] += diff;
    anchors[5] = col === 2 ? [19,302,596,881,1167][d] : anchors[5] + diff;
    anchors[7] += diff;
    anchors[9] = [204,494,789,1073,1361][d];
    anchors[11] += diff;
  }
  return { file: (seat ? 'riders' : 'fighters') + (female ? '-f' : ''), anchors,
    bounds: [x[col], y[d], x[col+1], y[d+1]] };
}

// Arms and boots of neighbouring rows overlap the rectangular cell margins.
// Follow the connected silhouette seeded at the belt, then trim its bounds.
export function isolatedPose(source, bounds, bx, by) {
  const cel = clip(source, bounds, 72);
  const { width: w, height: h, data } = cel;
  const queue = new Uint32Array(w * h), marked = new Uint8Array(w * h);
  let length = 0;
  function visit(i) {
    if (!marked[i] && data[4 * i + 3] >= 36) {
      marked[i] = 1;
      queue[length++] = i;
    }
  }
  visit((by - cel.top) * w + bx - cel.left);
  for (let k = 0; k < length; k++) {
    const i = queue[k];
    if (i % w) visit(i - 1);
    if (i % w < w - 1) visit(i + 1);
    if (i >= w) visit(i - w);
    if (i < w * (h - 1)) visit(i + w);
  }
  for (let i = 0; i < marked.length; i++) if (!marked[i]) data[4 * i + 3] = 0;
  const out = clip(cel, [0,0,w,h], 72);
  out.left += cel.left;
  out.top += cel.top;
  return out;
}

// Small differences between sheets after rounding to the 3x world atlas.
// Keep hand contacts inside the knuckles and collars on opaque fabric.
const offsets = [
  { right: [[4,13,-4,0],[4,14,6,0]], back: [[3,15,-2,0],[2,17,-2,6]] },
  { right: [[0,2,-1,-2],[3,10,-1,0],[4,13,-6,0],[4,5,-1,0],[4,14,7,1],[3,15,-2,-1]],
    left: [[0,4,1,-2],[0,12,-3,0],[1,12,-2,0],[3,12,-1,-1],[0,13,-1,1]],
    back: [[3,3,-1,1],[3,4,-1,2],[2,10,-1,1],[1,13,-2,0],[2,14,-1,1],[3,15,-3,0],
      [2,16,-3,6],[3,16,-1,4],[2,19,-2,7]] },
];
export function registerContacts(points, female, d, n) {
  for (const [part, corrections] of Object.entries(offsets[Number(female)])) {
    for (const [dir, cel, dx, dy] of corrections) if (dir === d && cel === n) {
      points[part][0] += dx;
      points[part][1] += dy;
    }
  }
  if (d === 4 && n === 13) points.right[2] = -4;
}

// Register the painted leg to the horse before extracting clothing masks.
// Keep the full width of a boot, with a separate knee and ankle offset.
// The far leg disappears behind the horse in the oblique views.
export function fitStirrups(src, female, d, n, seatX, seatY, kneeX) {
  const extra = (female ? [1,4,5,5,18] : [6,9,5,10,11])[d];
  const out = canvas(src.width, src.height + extra);
  const two = d === 0 || d === 4;
  const kneeShift = two ? -5 : [0,16,-14,-21][d] - (kneeX - seatX);
  const ankleShift = two ? -7 : [0,6,6,-13][d] - (kneeX - seatX);
  const start = seatY - (n === 19 ? 5 : 17);
  const knee = seatY + 6, ankle = src.height - 14;
  for (let y = 0; y < out.height; y++) {
    const row = y < knee ? y : knee + (y - knee) * (ankle - knee) / (ankle + extra - knee);
    const sy = y > ankle + extra ? y - extra : Math.round(row);
    const shift = y < knee ? kneeShift * Math.max(0, (y - start) / (knee - start))
      : kneeShift + (ankleShift - kneeShift) * Math.min(1, (row - knee) / (ankle - knee));
    for (let x = 0; x < out.width; x++) {
      const side = Math.max(-1, Math.min(1, (x - seatX) / 14));
      const rear = Math.max(0, Math.min(1, (seatX + 18 - x) / 31));
      const below = Math.max(0, Math.min(1, (row - knee) / 15));
      const weight = two ? side : d === 2 ? rear + below * (1 - rear)
        : Math.max(0, Math.min(1, (d === 1 ? side : -side) + 0.48));
      const sx = x - Math.round(shift * weight);
      if (sx < 0 || sx >= src.width) continue;
      const i = 4 * (sy * src.width + sx);
      src.data.copy(out.data, 4 * (y * out.width + x), i, i + 4);
    }
  }
  return { sprite: out, kneeShift };
}
