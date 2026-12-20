// Portrait dimensions are in physical pixels on the shared 4x front view.
// Each reference points at original art, independently of native gump IDs.
import { clip, piece, resize, sheet, stamp } from './originals-wardrobe-sheets.mjs';

const collars = [546,525,531,944,456,471,472,1516,974,886,870,1302,1578,1680,1073,1482];
const necklaces = [493,497,494,510,507,865,439,1072,9978,9976,9972,9974,1669,1683,1685,1687,1689,1691];
const talismans = [1234,1235,1236,1237,1238,1310,1311,1312,1313,1314,1315,1316,1317];
const belts = [514,567,943,1053,1517,1519,1521,1565,1054,466];
const beltFit = [
  [173,451,100],[161,380,116],[176,445,93],[178,448,91],
  [168,458,119],[168,458,131],[168,458,115],[178,447,108],
  [205,459,190],[210,463,184],
];

function crop(book, cell) {
  const fine = book === 'trinkets', columns = fine ? 5 : 4;
  const x = cell % columns, y = Math.floor(cell / columns);
  const u = fine ? [0,263,503,y === 4 ? 738 : 748,1003,1254] : [0,314,627,941,1254];
  const v = fine ? [0,252,512,747,989,1254] : book === 'sashes'
    ? [0,314,[624,644,630,620][x],947,1254] : u;
  let cached;
  return async () => cached ??= clip(await sheet(book), [u[x],v[y],u[x+1],v[y+1]], 100);
}

function ornament(base, sprite, fit, extra = {}) {
  return {
    base, sprite, ...extra,
    async paint(target, female) {
      const wrist = female ? 99 : 116, hand = female ? 566 : 573;
      const [width,top,height,offset = 0] = typeof fit === 'function' ? fit(wrist,hand,female) : fit;
      const image = await resize(await sprite(0), width, height);
      // The loop is painted on an empty hanger. Tuck its back edge
      // behind the neck and start each strap on the sloping shoulder.
      // The raised fists no longer intersect waist accessories.
      const straps = (x,y) => {
        const row = y-top;
        if (row >= 25) return true;
        const d = Math.abs(x-365);
        return d >= (female ? 19 : 23) && row >= 16 + (d-(female ? 19 : 23))*0.52;
      };
      for (const sign of base === 'earring' ? [-1,1] : [1]) {
        stamp(target, image, Math.round(365 + sign*offset - width/2), top,
          base === 'apron' ? straps : undefined);
      }
    },
  };
}

export function accessory(layer, anim, item) {
  const gem = i => crop('trinkets', i);
  const sash = i => crop('sashes', i);
  if (layer === 10) {
    const i = collars.indexOf(anim);
    if (i >= 4 && i <= 7) return ornament('neck', crop('collars', i),
      (w,h,f) => [f ? 71 : 75,f ? 234 : 229,53], { kind: 'mempo', coversBeard: true });
    if (i >= 0) return ornament('neck', crop('collars', i),
      (w,h,f) => [f ? 101 : 113,f ? 260 : 256,64], { kind: 'gorget' });
    const j = necklaces.indexOf(anim);
    if (j >= 0) return ornament('neck', j < 16 ? crop('finery', j) : gem(j-13), [96,270,82]);
  }
  if (layer === 9 && talismans.includes(anim)) return ornament('talisman', gem(12+talismans.indexOf(anim)), [39,359,39]);
  const ring = [498,511,438].indexOf(anim);
  if (layer === 8 && ring >= 0) return ornament('ring', gem(ring), (w,h) => [17,h,14,w+8]);
  const bracelet = [495,508,436].indexOf(anim);
  if (layer === 14 && bracelet >= 0) return ornament('bracelet', sash(item === 0xb1c0 ? 15 : 12+bracelet),
    (w,h) => [44,h-56,35,-w]);
  if (layer === 18) {
    if (anim === 1063 || anim === 1064) return ornament('glasses', gem(anim-1053), (w,h,f) => [87,f ? 208 : 204,36]);
    const ear = [496,437,1504,510].indexOf(anim);
    if (ear >= 0) return ornament('earring', gem(item === 0xb448 ? 9 : 5+ear),
      (w,h,f) => [15,f ? 230 : 224,30,f ? 40 : 35]);
  }
  if ([17,19,22].includes(layer) && anim === 465) return ornament('apron', sash(10),
    (w,h,f) => f ? [183,270,391] : [203,258,410]);
  if (layer === 12 || layer === 22 && anim === 466) {
    if (anim === 490) return ornament('sash', sash(11), [165,459,127]);
    if (anim === 431) return ornament('halfApron', () => piece('halfApron'), [207,461,184]);
    if (item === 0xa1f6 || item === 0xaf05) return ornament('pouchBelt', () => piece('pouchBelt'), [181,462,87]);
    const i = belts.indexOf(anim);
    if (i >= 0) return ornament(i >= 8 ? 'halfApron' : 'pouchBelt', sash(i), beltFit[i],
      { world: [41,Math.round(beltFit[i][2]/4.5),i === 1 ? 21 : 6] });
  }
}
