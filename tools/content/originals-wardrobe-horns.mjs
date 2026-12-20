// The creator sends the same item (0x42b0) for a crown and for jaw
// spurs. Keep the two sockets separate on the paperdoll and the map.
import { canvas, clip, facingPiece, resize, sheet, stamp } from './originals-wardrobe-sheets.mjs';

// Each cell contains independent left and right horns. The roots are
// registered to the temple, not the bounding rectangle of the pair.
// [item, cell, width of one, height, inner edge from centre, bottom, hair]
const crests = [
  [0x4258, 0, 42, 64, 28, 192, 'hairSpike'],
  [0x4259, 1, 66, 45, 28, 193, 'hairPart'],
  [0x425a, 2, 43, 107, 24, 188, 'hairSpike'],
  [0x425b, 3, 54, 60, 33, 215, 'hairPart'],
  [0x425c, 4, 58, 64, 35, 205, 'hairKnot'],
  [0x425d, 5, 37, 97, 30, 190, 'hairKnot'],
  [0x425e, 6, 61, 93, 24, 186, 'hairSpike'],
  [0x425f, 7, 51, 74, 29, 192, 'hairSpike'],
  [0x4261, 8, 29, 36, 30, 179, 'hairPart'],
  [0x4262, 9, 42, 119, 26, 179, 'hairPart'],
  [0x4273,10, 53, 78, 28, 197, 'hairPart'],
  [0x4274,11, 40, 100, 26, 179, 'hairKnot'],
  [0x4275,12, 30, 110, 30, 181, 'hairSpike'],
  [0x42b0,13, 61, 89, 21, 183, 'hairPart'],
  [0x42b1,14, 63, 83, 34, 222, 'hairSpike'],
  [0x42aa,15, 54, 57, 34, 206, 'hairPart'],
  [0x42ab,16, 49, 98, 29, 196, 'hairKnot'],
  [0xa1b8,17, 47, 86, 27, 194, 'hairSpike'],
  [0xa1b9,18, 46, 83, 26, 192, 'hairKnot'],
  [0xa1ba,19, 52, 60, 29, 191, 'hairPart'],
  [0xa1bb, 4, 56, 55, 33, 217, 'hairSpike'],
  [0xa1c0,17, 41, 97, 30, 190, 'hairKnot'],
  [0xa1c1,18, 34, 86, 28, 180, 'hairPart'],
  [0xa1c2,19, 46, 50, 26, 190, 'hairKnot'],
  [0xa1c3, 6, 53, 80, 29, 188, 'hairPart'],
];
const spurs = [
  [0x42ad,20, 25, 45, 22, 276],
  [0x42ae,21, 35, 61, 17, 290],
  [0x42af,22, 24, 82, 21, 311],
  [0x42b0,23, 33, 58, 19, 289],
  [0xa1bc,24, 31, 69, 19, 298],
  [0xa1bd,21, 28, 44, 21, 274],
  [0xa1be,24, 25, 45, 22, 276],
  [0xa1bf,23, 28, 81, 21, 311],
];

const hairline = {
  hairSpike: [121,132,117], hairPart: [119,142,113], hairKnot: [128,118,126],
};

async function readPair(cell,w,h) {
  const src = await sheet('gargoyle-horns');
  const xs = [0,246,510,737,1004,1254];
  const ys = [0,248,492,733,980,1254];
  const col=cell%5, row=Math.floor(cell/5);
  const mid = [129,380,626,876,1126][col];
  const one = (left,right) => resize(clip(src,[left,ys[row],right,ys[row+1]],138),w,h);
  return Promise.all([one(xs[col],mid),one(mid,xs[col+1])]);
}

function design([item,cell,w,h,gap,bottom,hair],layer,anim) {
  const base = hair ? 'horns' : 'jawHorns';
  const [hw,hy,hh] = hair ? hairline[hair] : [0,bottom-h,0];
  const top = Math.min(hy,bottom-h), height = Math.max(hy+hh,bottom)-top;
  const centre = Math.max(gap+w,Math.ceil(hw/2));
  const world = [Math.round(centre/2),Math.round(height/4),Math.round((153-top)/4)];
  const pivot = hair ? { 1:[-3,1], 2:[-3,1] } : { 1:[-2,1], 2:[-6,1] };
  let pair;
  async function sprite(d) {
    const [far,near] = await (pair ??= readPair(cell,w,h));
    const dst = canvas(centre*2,height);
    const y = bottom-h-top;
    if (!hair) {
      // Only the near tusk remains visible in profile. In three-quarter
      // view, pull the opposite root towards the narrow side of the jaw.
      if (d===2) stamp(dst,near,centre-Math.floor(w/2),y);
      else {
        stamp(dst,far,d===1 ? 10 : 0,y);
        stamp(dst,near,centre+gap,y);
      }
      return dst;
    }
    const profile=d===2, angled=d===1 || d===3;
    const locks = await resize(await facingPiece(hair,d===1 ? 2 : d),hw,hh);
    const scalp = () => stamp(dst,locks,centre-Math.floor(hw/2),hy-top);
    if (!profile && !angled) {
      scalp();
      stamp(dst,far,centre-gap-w,y);
      stamp(dst,near,centre+gap,y);
    } else {
      // The far horn recedes behind the hair as the wearer turns.
      if (angled) stamp(dst,far,centre-gap-w,y);
      scalp();
      stamp(dst,near,centre+(profile ? -9 : 9),y);
      if (d<3) {
        // Lift the near lock above the line of sight on the turned face.
        const ex=centre-(d===1 ? 8 : 11)*4, ey=225-top;
        for (let j=0;j<height;j++) for (let i=0;i<dst.width;i++) {
          const r=Math.hypot((i-ex)/19,(j-ey)/23);
          if (r<1) dst.data[4*(j*dst.width+i)+3]*=Math.max(0,5*(r-0.8));
        }
      }
    }
    return dst;
  }
  async function paint(flat,female) {
    const front = await sprite(0);
    stamp(flat,front,365-centre,top+(!hair && female ? 5 : 0));
  }
  return { base, key: base.toLowerCase()+item, hair:true, layer, anim, world, pivot, sprite, paint };
}

export function horns(layer,item,anim) {
  // The static table lists these three jaw IDs under hair too.
  const legacyJaw = layer===11 && item>=0x42ad && item<=0x42af;
  const catalogue=layer===16 || legacyJaw ? spurs : layer===11 ? crests : null;
  const cut = catalogue?.find(([id]) => id===item);
  return cut ? design(cut,layer,anim) : null;
}
