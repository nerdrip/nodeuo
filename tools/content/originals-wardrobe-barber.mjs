// Distinct styles that share a generic silhouette in the diorama catalogue.
import { clip, resize, sheet, stamp } from './originals-wardrobe-sheets.mjs';

// Cell, base, portrait width/top/height, map width/height/pivot.
const cuts = new Map([
  [0x2044, [4,'hairSpike',108,75,159, 30,46,22]],
  [0x2048, [5,'hairPart',107,152,91, 30,27,1]],
  [0x2fd0, [6,'hairKnot',115,99,144, 31,38,14]],
  [0x2fbf, [7,'hairPart',153,139,160, 37,42,5]],
  [0x2049, [0,'hairBuns',190,136,182, 45,45,5]],
  [0x2fc0, [1,'hairWaves',163,139,186, 39,46,5]],
  [0x2fc2, [2,'hairSpike',148,134,178, 36,44,6]],
  [0x2fcc, [3,'hairWaves',164,139,194, 40,47,5]],
  [0x204b, [0,'beard',83,207,67, 22,17,-14]],
  [0x204c, [1,'longBeard',92,212,87, 24,23,-15]],
  [0x2040, [2,'goatee',35,244,39, 10,10,-23]],
  [0x203f, [3,'beard',81,211,60, 22,15,-15]],
]);

export function barber(layer,item,anim) {
  const cut = cuts.get(item);
  if (!cut) return null;
  const [cell,base,width,top,height,...world] = cut;
  const beard = layer === 16;
  if (beard === base.startsWith('hair')) return null;
  const col = cell % 4;
  const cutsSheet = cell >= 4;
  const xs = cutsSheet ? [0,320,632,926,1254] : beard ? [0,456,932,1280,1774] : [0,350,640,918,1254];
  const ys = cutsSheet ? [0,416,803,1254] : beard ? [0,445,887] : [0,412,790,1254];
  const sprite = async direction => {
    const source = await sheet(cutsSheet ? 'barber-cuts' : beard ? 'barber-beards' : 'barber-hair');
    const row = beard ? Number(direction === 2) : direction === 0 ? 0 : direction <= 2 ? 1 : 2;
    return clip(source,[xs[col],ys[row],xs[col+1],ys[row+1]],85);
  };
  async function paint(flat,female) {
    const front = await resize(await sprite(0),width,height);
    stamp(flat,front,365-Math.floor(width/2),top+(female && beard ? 5 : 0));
  }
  return { base, key: 'barber'+item, hair:true, layer, anim, world, sprite, paint };
}
