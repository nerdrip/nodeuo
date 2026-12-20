// The arrow, string and stock are small rasterized game primitives. Their
// lengths come from the distance between the two painted hands. Reuse the
// existing bow limb texture and the equipment shader, with no new world slot.
import { canvas, piece, resize, stamp } from './originals-wardrobe-sheets.mjs';

function line(image, x0, y0, x1, y1, thickness, color) {
  const dx = x1-x0, dy = y1-y0, length = dx*dx+dy*dy || 1;
  for (let y = Math.max(0, Math.floor(Math.min(y0,y1)-thickness)); y <= Math.max(y0,y1)+thickness && y < image.height; y++)
    for (let x = Math.max(0, Math.floor(Math.min(x0,x1)-thickness)); x <= Math.max(x0,x1)+thickness && x < image.width; x++) {
      const t = Math.max(0, Math.min(1, ((x-x0)*dx + (y-y0)*dy)/length));
      const coverage = Math.min(1, thickness/2 + 0.5 - Math.hypot(x-x0-t*dx, y-y0-t*dy));
      if (coverage <= 0) continue;
      const i = 4*(image.width*y+x);
      const alpha = Math.max(image.data[i+3], Math.round(255*coverage));
      for (let c = 0; c < 3; c++) image.data[i+c] = color[c]*coverage + image.data[i+c]*(1-coverage);
      image.data[i+3] = alpha;
    }
}

const iron = [49,38,34], gold = [201,151,82], walnut = [114,66,34], flax = [231,211,169];
async function draw(pack, distance, crossbow, loose, style) {
  const w = crossbow ? 16 : 22, h = crossbow ? 62 : 102;
  const x = 26, y = 55, end = x+distance;
  const image = canvas(end+12,110);
  const grip = style ? Math.round(w * style.grip[2]) : Math.round(w*0.287);
  const tipX = style ? x - grip + w - 2 : x + w*0.57;
  const string = loose ? Math.round(tipX) : end-3;
  if (style && crossbow) {
    // Turn the actual stock into the line between the two hands.
    const bolt = await resize(await style.sprite(0),62,distance+23);
    for (let j=0; j<bolt.height; j++) for (let i=0; i<bolt.width; i++) {
      const px = 4*(bolt.width*j+i);
      bolt.data.copy(image.data,4*((y+30-i)*image.width+x-16+j),px,px+4);
    }
  } else {
    const wood = await resize(await (style?.sprite(0) ?? piece('bow')), w,h);
    // Trim only the straight carrying string between the limb tips.
    stamp(image,wood,x-grip,y-h/2, (X,Y) => !style || X < tipX-2 || Math.abs(Y-y) > h*0.43);
    for (const sign of [-1,1]) {
      const tip = y + sign * (h/2-4);
      line(image,tipX,tip,string,y,2,iron);
      line(image,tipX,tip,string,y,1,flax);
    }
  }
  if (!style && crossbow) {
    line(image,x-10,y,end+5,y,9,iron);
    line(image,x-10,y,end+5,y,7,walnut);
    line(image,x-10,y-2,end+3,y-2,1.5,gold);
    line(image,x+5,y-3,x+5,y+3,3,gold);
  }
  if (!loose) {
    const rail = y-3;
    line(image,6,rail,end-4,rail,3,iron);
    line(image,6,rail,end-4,rail,1.5,flax);
    for (const sign of [-1,1]) {
      line(image,2,rail,10,rail+sign*3,2,iron);
      line(image,end-13,rail,end-6,rail+sign*2,2,gold);
    }
    line(image,3,rail,9,rail,1.5,flax);
  }
  // The grip and nocking fingers occlude the wood and string.
  for (let j = -3; j <= 3; j++) for (let i = -4; i <= 4; i++) {
    if (i*i+j*j > 15) continue;
    for (const hand of [x,end]) image.data[4*((y+j)*image.width+hand+i)+3] = 0;
  }
  return pack.place(image,x,y);
}

export async function archeryFrames(pack, drawings, style) {
  const samples = new Map(), frames = new Map();
  for (const pose of [14,18]) for (let d=0; d<5; d++) {
    const { points } = drawings[pose === 14 && d === 1 ? 2 : d][pose].rect;
    const [x,y] = points.bow;
    const [u,v] = pose === 14 ? points.right : points.left;
    const length = Math.round(Math.hypot(u-x,v-y));
    const turn = Math.round(Math.atan2(v-y,u-x)*180/Math.PI);
    for (const cross of style ? [style.base === 'crossbow'] : [false,true]) for (const loose of [false,true]) {
      const key = [length,cross,loose].join('/');
      if (!samples.has(key)) samples.set(key, await draw(pack,length,cross,loose,style));
      frames.set([pose,d,cross,loose].join('/'), { ...samples.get(key), turn });
    }
  }
  return (pose,d,cross,loose) => frames.get([pose,d,style ? style.base === 'crossbow' : cross,loose].join('/'));
}
